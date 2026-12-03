import { useState, useEffect, useRef } from "react";
import { aplicar, ESTADO_INICIAL, vistaPedidoWeb, vistaPersonal, historialClienteWeb } from "./logica.js";
import { PRODUCTOS_INICIALES, ROLES } from "./data.js";
import { resumenVentas, lineaComprobante, describirAccion, ACCIONES_BITACORA, rangoDias, diaPeru } from "./reportes.js";

/* Conexión con los datos del restobar.
   - MODO SERVIDOR (web publicada o npm start): los datos viven en la base de datos del servidor
     y llegan en tiempo real a todos los dispositivos.
       · rol "cliente"  (QR #mesa-7): sin clave, solo ve la carta y su propia mesa.
       · rol "web"      (#pedir): solo la carta; pedidos por internet y cuenta del cliente.
       · rol "personal" (cada área): entra con SU usuario y clave y ve solo lo de su área.
   - MODO DEMO (sin servidor): todo en este navegador (localStorage); el área se elige sin clave. */
const CLAVE_LOCAL = "pos_estado";
const leer = (k, def) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } };
const escribir = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* nada */ } };
const leerLocal = () => {
  const s = { ...ESTADO_INICIAL, ...leer(CLAVE_LOCAL, {}) };
  if (!s.productos || !s.productos.length) s.productos = PRODUCTOS_INICIALES;
  return s;
};

export function usePOS({ rol, mesa }) {
  const [modo, setModo] = useState("cargando");          // "cargando" | "servidor" | "local"
  const [estado, setEstado] = useState(ESTADO_INICIAL);
  const [sesion, setSesion] = useState(() => leer("pos_sesion", null));   // {token, usuario:{nombre, rol, …}}
  const [errorIngreso, setErrorIngreso] = useState("");
  const [info, setInfo] = useState(null);
  const modoRef = useRef("cargando");
  const estadoRef = useRef(estado);
  const usuarioRef = useRef(null);   // quién hace cada acción (bitácora del modo demo)
  estadoRef.current = estado;
  const token = sesion && sesion.token;

  const guardarSesion = (s) => { escribir("pos_sesion", s); setSesion(s); };

  // 1. ¿Hay servidor?
  useEffect(() => {
    fetch("/api/info")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("sin servidor"))))
      .then((i) => { modoRef.current = "servidor"; setModo("servidor"); setInfo(i); })
      .catch(() => { modoRef.current = "local"; setModo("local"); });
  }, []);

  // 2. Cargar datos y escuchar cambios en tiempo real
  useEffect(() => {
    if (modo === "local") {
      setEstado(leerLocal());
      const f = (ev) => { if (ev.key === CLAVE_LOCAL) setEstado(leerLocal()); };
      window.addEventListener("storage", f);
      return () => window.removeEventListener("storage", f);
    }
    if (modo !== "servidor" || rol === "ninguno") return undefined;
    if (rol === "personal" && !token) return undefined;

    const qs = rol === "cliente" ? `mesa=${encodeURIComponent(mesa)}` : rol === "web" ? "web=1" : `token=${encodeURIComponent(token)}`;
    let fuente = null, vivo = true;
    if (rol === "personal")   // refresca nombre y área (Administración pudo cambiarlos)
      fetch("/api/yo", { headers: { Authorization: `Bearer ${token}` } })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (vivo && j) guardarSesion({ token, usuario: j.usuario }); })
        .catch(() => {});
    fetch(`/api/estado?${qs}`)
      .then((r) => {
        if (r.status === 401) { guardarSesion(null); setErrorIngreso("Tu sesión venció. Vuelve a ingresar."); return null; }
        return r.json();
      })
      .then((s) => {
        if (!s || !vivo) return;
        setEstado(s);
        fuente = new EventSource(`/api/stream?${qs}`);
        fuente.onmessage = (ev) => setEstado(JSON.parse(ev.data));
      })
      .catch(() => {});
    return () => { vivo = false; if (fuente) fuente.close(); };
  }, [modo, rol, mesa, token]);

  const cabeceras = () => ({
    "Content-Type": "application/json", "x-mesa": mesa || "",
    ...(rol === "personal" && token ? { Authorization: `Bearer ${token}` } : {}),
  });

  // Ejecuta una acción del negocio y devuelve su resultado (p. ej. el comprobante emitido)
  const accion = async (tipo, datos) => {
    if (modoRef.current === "servidor") {
      const r = await fetch("/api/accion", { method: "POST", headers: cabeceras(), body: JSON.stringify({ tipo, datos }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Error del servidor");
      if (j.estado) setEstado(j.estado);
      return j.resultado;
    }
    const antes = estadoRef.current;
    const { estado: nuevo, resultado } = aplicar(antes, { tipo, datos });
    // modo demo: la bitácora también se guarda en este navegador
    const u = usuarioRef.current;
    const bit = leer("pos_demo_bitacora", []);
    bit.unshift({ id: String(Date.now()) + Math.random().toString(36).slice(2, 6), fecha: new Date().toISOString(),
      origen: u ? "personal" : "cliente", usuario: u ? u.nombre : null, rol: u ? u.rol : null,
      accion: ACCIONES_BITACORA[tipo] || tipo, detalle: describirAccion({ tipo, datos }, antes, resultado, nuevo) });
    escribir("pos_demo_bitacora", bit.slice(0, 1000));
    estadoRef.current = nuevo;
    setEstado(nuevo);
    escribir(CLAVE_LOCAL, nuevo);
    return resultado;
  };
  const enSegundoPlano = (tipo, datos) => accion(tipo, datos).catch((e) => console.error(e));

  // Fotos: en el servidor se guardan en la base de datos; en modo demo, en el navegador
  const subirFoto = async (id, dataUrl) => {
    if (modoRef.current === "servidor") {
      const r = await fetch(`/api/fotos/${encodeURIComponent(id)}`, { method: "POST", headers: cabeceras(), body: JSON.stringify({ dataUrl }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo subir la foto");
      setEstado(j.estado);
      return;
    }
    await accion("fijarFoto", { id, foto: dataUrl });
  };
  const quitarFoto = async (id) => {
    if (modoRef.current === "servidor") {
      const r = await fetch(`/api/fotos/${encodeURIComponent(id)}`, { method: "DELETE", headers: cabeceras() });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo quitar la foto");
      setEstado(j.estado);
      return;
    }
    await accion("fijarFoto", { id, foto: null });
  };

  /* ---------- ingreso del personal por área ---------- */
  const entrar = async (usuario, clave) => {
    setErrorIngreso("");
    try {
      const r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ usuario, clave }) });
      const j = await r.json();
      if (!r.ok) return setErrorIngreso(j.error || "No se pudo ingresar.");
      guardarSesion({ token: j.token, usuario: j.usuario });
    } catch (e) { setErrorIngreso("No hay conexión con el servidor."); }
  };
  // Modo demo: se entra a un área sin clave (solo para mostrar el sistema)
  const entrarDemo = (r) => guardarSesion({ token: null, usuario: { nombre: ROLES[r].nombre, rol: r, usuario: r, demo: true } });
  const salir = () => { guardarSesion(null); setEstado(modoRef.current === "local" ? leerLocal() : ESTADO_INICIAL); };

  const usuario = sesion && sesion.usuario;
  usuarioRef.current = rol === "personal" ? usuario : null;
  const necesitaIngreso = rol === "personal" && modo !== "cargando" &&
    (!usuario || (modo === "servidor" && !token) || (modo === "local" && !usuario.demo));

  /* ---------- administración de usuarios (solo Administración, con servidor) ---------- */
  /* ---------- control de Administración: ventas, bitácora y cierre de caja ---------- */
  const pedirAdmin = async (ruta, opciones) => {
    const r = await fetch(ruta, { headers: cabeceras(), ...(opciones || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "No se pudo cargar.");
    return j;
  };
  const enRango = (desde, hasta) => {
    const { inicio, fin } = rangoDias(desde, hasta);
    return (x) => x.fecha >= inicio && x.fecha < fin;
  };
  const reporte = async (desde, hasta) => {
    if (modoRef.current === "servidor") return pedirAdmin(`/api/reporte?desde=${desde}&hasta=${hasta}`);
    const comps = estadoRef.current.comprobantes.filter(enRango(desde, hasta)).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    return { desde, hasta, resumen: resumenVentas(comps), comprobantes: comps.map(lineaComprobante) };
  };
  const bitacora = async (desde, hasta) => {
    if (modoRef.current === "servidor") return pedirAdmin(`/api/bitacora?desde=${desde}&hasta=${hasta}`);
    return { desde, hasta, registros: leer("pos_demo_bitacora", []).filter(enRango(desde, hasta)) };
  };
  const cierresDemo = () => leer("pos_demo_cierres", []).map((c) => ({
    ...c, esperado: Math.round(estadoRef.current.comprobantes.filter((x) => x.pago && x.pago.metodo === "Efectivo" && diaPeru(x.fecha) === c.dia)
      .reduce((s, x) => s + x.total, 0) * 100) / 100,
  }));
  const cierres = async () => (modoRef.current === "servidor" ? pedirAdmin("/api/cierres") : { cierres: cierresDemo() });
  const guardarCierre = async (datos) => {
    if (modoRef.current === "servidor")
      return pedirAdmin("/api/cierres", { method: "POST", headers: { ...cabeceras(), "Content-Type": "application/json" }, body: JSON.stringify(datos) });
    const contado = Math.round(Number(datos.contado) * 100) / 100;
    if (!(contado >= 0)) throw new Error("Escribe el efectivo contado.");
    const lista = leer("pos_demo_cierres", []);
    lista.unshift({ id: Date.now(), dia: datos.dia, contado, nota: datos.nota || "", usuario: (usuarioRef.current || {}).nombre || "", creado: new Date().toISOString() });
    escribir("pos_demo_cierres", lista);
    return { cierres: cierresDemo() };
  };

  const listarUsuarios = async () => {
    if (modoRef.current !== "servidor") return Object.entries(ROLES).map(([k, v], i) => ({ id: i + 1, usuario: k, nombre: v.nombre, rol: k, activo: true }));
    const r = await fetch("/api/usuarios", { headers: cabeceras() });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    return j.usuarios;
  };
  const guardarUsuario = async (u) => {
    if (modoRef.current !== "servidor") throw new Error("En la demo no se guardan usuarios: funciona con el servidor (npm start o Render).");
    const r = await fetch("/api/usuarios", { method: "POST", headers: cabeceras(), body: JSON.stringify(u) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    return j.usuarios;
  };

  /* ---------- cliente web: guardar datos para volver a pedir ---------- */
  const cuentasDemo = () => leer("pos_demo_cuentas", {});
  const respuestaDemo = (tel) => {
    const c = cuentasDemo()[tel];
    return { token: "demo:" + tel, cliente: c.datos, historial: historialClienteWeb(estadoRef.current, "d" + tel) };
  };
  const ingresarCliente = async (telefono, pin) => {
    if (modoRef.current === "servidor") {
      const r = await fetch("/api/cliente/ingresar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ telefono, pin }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      return j;
    }
    const c = cuentasDemo()[telefono];
    if (!c || c.pin !== pin) throw new Error("Celular o PIN incorrectos.");
    return respuestaDemo(telefono);
  };
  const cuentaCliente = async (tk) => {
    if (!tk) return null;
    if (modoRef.current === "servidor") {
      const r = await fetch("/api/cliente/yo", { headers: { Authorization: `Bearer ${tk}` } });
      return r.ok ? r.json() : null;
    }
    const tel = String(tk).replace(/^demo:/, "");
    return cuentasDemo()[tel] ? respuestaDemo(tel) : null;
  };
  // Pedido por internet. datos.cuenta = {token} o {guardar: true, pin}. Devuelve {codigo, comprobante, cuenta}
  const pedidoWeb = async (datos) => {
    if (modoRef.current === "servidor") {
      const r = await fetch("/api/accion", { method: "POST", headers: cabeceras(), body: JSON.stringify({ tipo: "pedidoWeb", datos }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Error del servidor");
      return { ...j.resultado, cuenta: j.cuenta };
    }
    const { cuenta = {}, ...d } = datos;
    const cuentas = cuentasDemo();
    let tel = null, nueva = false;
    if (cuenta.token && String(cuenta.token).startsWith("demo:")) tel = cuenta.token.slice(5);
    else if (cuenta.guardar) {
      tel = d.entrega.telefono;
      if (!/^\d{4}$/.test(String(cuenta.pin || ""))) throw new Error("El PIN debe tener 4 números.");
      if (cuentas[tel]) throw new Error("Ese celular ya tiene datos guardados. Ingresa con tu celular y PIN para usarlos.");
      nueva = true;
    }
    const r = await accion("pedidoWeb", { ...d, ...(tel ? { clienteWebId: "d" + tel } : {}) });
    if (tel) {
      const e = d.entrega, dc = d.datosCliente || {};
      const previo = cuentas[tel] || {};
      cuentas[tel] = {
        pin: nueva ? cuenta.pin : previo.pin,
        datos: { nombre: e.nombre, telefono: tel,
          distrito: e.tipo === "delivery" ? e.distrito : (previo.datos || {}).distrito || "",
          direccion: e.tipo === "delivery" ? e.direccion : (previo.datos || {}).direccion || "",
          referencia: e.tipo === "delivery" ? e.referencia : (previo.datos || {}).referencia || "",
          comp: { tipo: dc.tipo || "boleta", doc: dc.doc || "", nombre: dc.nombre || "", direccion: dc.direccion || "" } },
      };
      escribir("pos_demo_cuentas", cuentas);
    }
    return { codigo: r.codigo, comprobante: r.comprobante, cuenta: tel ? { ...respuestaDemo(tel), nueva } : null };
  };

  // En modo demo, cada área ve solo lo suyo igual que con servidor
  const visible = rol === "personal" && usuario && modo === "local" ? vistaPersonal(estado, usuario.rol) : estado;

  return {
    ...visible,
    modo, usuario, necesitaIngreso, errorIngreso, entrar, entrarDemo, salir,
    botIA: !!(info && info.bot === "ollama"), modeloIA: info && info.modelo,
    pedidosDe: (m) => estado.comandas.filter((c) => c.mesa === m),                 // por pagar y en cocina
    porPagarDe: (m) => estado.comandas.filter((c) => c.mesa === m && !c.comprobanteId),
    enviarACocina: (m, items, nota, origen) => accion("enviarACocina", { mesa: m, items, nota, origen }),   // lanza error si no hay stock
    cambiarEstado: (id, est) => enSegundoPlano("cambiarEstado", { id, estado: est }),
    solicitar: (m, tipo, datos) => enSegundoPlano("solicitar", { mesa: m, tipo, datos }),
    atender: (id) => enSegundoPlano("atender", { id }),
    estadoMesa: (m, est) => accion("estadoMesa", { mesa: m, estado: est }),   // lanza error si no se puede
    calificar: (m, estrellas, comentario, compId) => enSegundoPlano("calificar", { mesa: m, estrellas, comentario, compId }),
    reiniciar: () => enSegundoPlano("reiniciar"),
    emitir: (datos) => accion("emitir", datos),
    disponibilidad: (id, disponible) => accion("disponibilidad", { id, disponible }),
    stock: (id, modo, cantidad, nota) => accion("stock", { id, modo, cantidad, nota }),                        // devuelve el comprobante
    pedidoWeb, ingresarCliente, cuentaCliente,
    // Seguimiento de un pedido por internet; null si ya se entregó o no existe
    seguirPedido: async (codigo) => {
      if (modoRef.current === "servidor") {
        const r = await fetch(`/api/pedido/${encodeURIComponent(codigo)}`);
        if (r.status === 404) return null;
        if (!r.ok) throw new Error("No se pudo consultar el pedido");
        return r.json();
      }
      return vistaPedidoWeb(estadoRef.current, codigo);
    },
    guardarProducto: (producto) => accion("guardarProducto", { producto }),
    eliminarProducto: (id) => accion("eliminarProducto", { id }),
    subirFoto, quitarFoto, listarUsuarios, guardarUsuario, reporte, bitacora, cierres, guardarCierre,
  };
}
