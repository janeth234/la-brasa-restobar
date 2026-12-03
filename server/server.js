/* Servidor de La Brasa Restobar (Node.js)
   - Sirve la web compilada (dist/) a la caja, la cocina y los celulares de los clientes.
   - Guarda todo en PostgreSQL (variable DATABASE_URL) o, si no hay, en server/datos.json.
   - API:
       GET    /api/info                 -> ¿hay servidor? + dirección para los QR
       GET    /api/estado?mesa=7        -> cliente: carta + su mesa          (sin clave)
       GET    /api/estado?web=1         -> página de pedidos por internet: solo la carta
       GET    /api/pedido/:codigo       -> seguimiento de un pedido por internet
       POST   /api/login {usuario,clave}-> sesión del personal (token); cada área ve solo lo suyo
       GET    /api/yo                   -> datos del usuario de la sesión
       GET    /api/estado?token=…       -> personal: datos según su área
       GET    /api/stream?mesa=7|web=1|token= -> cambios en tiempo real (Server-Sent Events)
       GET/POST /api/usuarios           -> administrar usuarios (solo Administración)
       POST   /api/cliente/ingresar {telefono,pin} -> cliente web con datos guardados
       GET    /api/cliente/yo           -> datos guardados + pedidos anteriores
       POST   /api/accion  {tipo,datos} -> enviarACocina, emitir, guardarProducto…
       GET    /api/fotos/:id            -> foto del producto
       POST   /api/fotos/:id {dataUrl}  -> subir foto (personal)
       DELETE /api/fotos/:id            -> quitar foto (personal)
       POST   /api/bot {mesa, mensaje, historial} -> respuesta del bot con IA (Ollama)
       GET    /api/reporte?desde=AAAA-MM-DD&hasta=…   -> ventas del rango (solo Administración)
       GET    /api/bitacora?desde=…&hasta=…           -> quién hizo qué y cuándo (solo Administración)
       GET/POST /api/cierres {dia, contado, nota}     -> cierre de caja / arqueo (solo Administración)
   Variables de entorno: PORT, DATABASE_URL, CLAVE_PERSONAL (clave inicial de los usuarios), SESION_SECRETO, PUBLIC_URL,
                         OLLAMA_URL, OLLAMA_MODELO, OLLAMA_API_KEY (ver server/ollama.js) */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { aplicar, vistaPublica, vistaPedidoWeb, vistaPersonal, puede, historialClienteWeb, ACCIONES_PUBLICAS } from "../src/logica.js";
import { MESAS, METODOS_ONLINE, ROLES } from "../src/data.js";
import { resumenVentas, lineaComprobante, describirAccion, ACCIONES_BITACORA, rangoDias, diaPeru } from "../src/reportes.js";
import { consultaActiva, puedeConsultar, consultarDocumento } from "./consulta.js";
import { cifrarClave, verificarClave, crearToken, leerToken, bloqueado, registrarFallo, limpiarFallos } from "./seguridad.js";
import { abrirBaseDeDatos } from "./db.js";
import { ollama, revisarOllama, preguntarOllama } from "./ollama.js";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(DIR, "..", "dist");
const PORT = Number(process.env.PORT) || 3000;
const db = await abrirBaseDeDatos();
let estado = await db.cargar();
let usuarios = await db.cargarUsuarios();          // personal (no se envía a las pantallas)
let clientesWeb = await db.cargarClientesWeb();    // cuentas de clientes web
const conectados = new Set();   // {res, rol: "personal" | "mesa" | "web", mesa, usuario}
await revisarOllama();
// Si la IA no respondió al arrancar, se vuelve a intentar cada 5 minutos
setInterval(() => { if (!ollama.activo) revisarOllama(); }, 5 * 60000).unref();
setInterval(revisarOllama, 60000);   // si enciendes Ollama después, se conecta solo

// Límite de mensajes al bot por celular (evita abusos): 15 por minuto
const usoBot = new Map();
function puedeUsarBot(ip) {
  const ahora = Date.now();
  const lista = (usoBot.get(ip) || []).filter((t) => ahora - t < 60000);
  lista.push(ahora);
  usoBot.set(ip, lista);
  return lista.length <= 15;
}

/* ---------- utilidades ---------- */
// Qué datos ve cada conexión: el personal según su área; una mesa, solo lo suyo; la página web, solo la carta
const vistaPara = (c) => (c.rol === "personal" ? vistaPersonal(estado, c.usuario.rol) : vistaPublica(estado, c.rol === "mesa" ? c.mesa : null));
function difundir() {
  for (const c of conectados) {
    if (c.rol === "personal" && !usuarioActivo(c.usuario.id)) { c.res.end(); conectados.delete(c); continue; }
    c.res.write(`data: ${JSON.stringify(vistaPara(c))}\n\n`);
  }
}
const usuarioActivo = (id) => usuarios.find((u) => u.id === id && u.activo) || null;
const usuarioPublico = (u) => ({ id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol, activo: u.activo });
// Sesión del personal: token en "Authorization: Bearer …" o en ?token= (para el tiempo real)
function sesion(req, url) {
  const h = String(req.headers.authorization || "");
  const t = leerToken(h.startsWith("Bearer ") ? h.slice(7) : url.searchParams.get("token"));
  if (!t || t.t !== "u") return null;
  return usuarioActivo(t.id);      // si el usuario fue desactivado, su sesión deja de valer
}
const clientePublico = (c) => ({ nombre: c.nombre, telefono: c.telefono, distrito: c.distrito, direccion: c.direccion, referencia: c.referencia, comp: c.comp });
const sesionCliente = (token) => { const t = leerToken(token); return t && t.t === "c" ? clientesWeb.find((c) => c.id === t.id) || null : null; };
const respuestaCliente = (c) => ({ token: crearToken({ t: "c", id: c.id }, 180), cliente: clientePublico(c), historial: historialClienteWeb(estado, c.id) });
function ipLocal() {
  for (const lista of Object.values(os.networkInterfaces()))
    for (const i of lista || []) if (i.family === "IPv4" && !i.internal) return i.address;
  return "localhost";
}
function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}
function leerCuerpo(req, limite) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > limite) { reject(new Error("Archivo demasiado grande.")); req.destroy(); }
    });
    req.on("end", () => { try { resolve(JSON.parse(body || "{}")); } catch (e) { reject(new Error("Datos inválidos.")); } });
  });
}
const mesaValida = (m) => (MESAS.includes(String(m || "")) ? String(m) : null);

// Cola: las acciones se aplican y guardan de una en una (así la numeración B001/F001 nunca se repite)
let cola = Promise.resolve();
const enCola = (fn) => { const p = cola.then(fn, fn); cola = p.catch(() => {}); return p; };

// Bitácora: cada acción queda registrada con quién la hizo (si falla el registro, la venta no se pierde)
async function registrar(quien, accion, detalle) {
  try {
    await db.registrar({ usuarioId: quien && quien.id, origen: quien ? (quien.id ? "personal" : quien.origen || "cliente") : "sistema",
      accion: ACCIONES_BITACORA[accion] || accion, detalle });
  } catch (e) { console.error("Bitácora:", e.message); }
}

async function ejecutar(accion, quien) {
  const antes = estado;
  const r = aplicar(estado, accion);          // reglas del negocio (lanza error si algo no cuadra)
  await db.guardar(accion, r.estado, r.resultado);   // primero la base de datos…
  estado = r.estado;                           // …y solo si se guardó, se actualiza la memoria
  difundir();
  await registrar(quien, accion.tipo, describirAccion(accion, antes, r.resultado, r.estado));
  return r.resultado;
}

/* Pedido por internet desde la página pública.
   Opcional: datos.cuenta = { token }  (cliente que ya guardó sus datos)
                        o { guardar: true, pin }  (crear cuenta con celular + PIN) */
async function pedidoWebPublico(res, accion) {
  const d = { ...(accion.datos || {}) };
  const cuenta = d.cuenta || {};
  delete d.cuenta; delete d.clienteWebId;           // el vínculo con la cuenta lo pone solo el servidor
  let cli = sesionCliente(cuenta.token);
  let nuevaCuenta = false;
  if (!cli && cuenta.guardar) {
    const tel = String((d.entrega || {}).telefono || "");
    if (!/^\d{4}$/.test(String(cuenta.pin || ""))) return json(res, 400, { error: "El PIN debe tener 4 números." });
    if (clientesWeb.some((x) => x.telefono === tel))
      return json(res, 409, { error: "Ese celular ya tiene datos guardados. Ingresa con tu celular y PIN para usarlos." });
    nuevaCuenta = true;
  }
  aplicar(estado, { tipo: "pedidoWeb", datos: d });   // valida el pedido antes de crear la cuenta (no cambia nada)
  const datosGuardar = (pinHash) => {
    const e = d.entrega || {}, dc = d.datosCliente || {};
    return {
      telefono: nuevaCuenta ? e.telefono : cli.telefono, nombre: String(e.nombre || "").trim().slice(0, 80), pinHash,
      distrito: e.tipo === "delivery" ? e.distrito : (cli && cli.distrito) || "",
      direccion: e.tipo === "delivery" ? String(e.direccion || "").trim() : (cli && cli.direccion) || "",
      referencia: e.tipo === "delivery" ? String(e.referencia || "").trim() : (cli && cli.referencia) || "",
      comp: { tipo: dc.tipo === "factura" ? "factura" : "boleta", doc: dc.doc || "", nombre: dc.nombre || "", direccion: dc.direccion || "" },
    };
  };
  if (nuevaCuenta) {
    const id = await enCola(() => db.guardarClienteWeb(datosGuardar(cifrarClave(cuenta.pin))));
    clientesWeb = await db.cargarClientesWeb();
    cli = clientesWeb.find((x) => x.id === id);
  }
  if (cli) d.clienteWebId = cli.id;
  const resultado = await enCola(() => ejecutar({ tipo: "pedidoWeb", datos: d }, { origen: "cliente" }));
  if (cli && !nuevaCuenta) {   // actualiza sus datos guardados con los de este pedido
    await enCola(() => db.guardarClienteWeb(datosGuardar(cli.pinHash)));
    clientesWeb = await db.cargarClientesWeb();
    cli = clientesWeb.find((x) => x.id === cli.id);
  }
  return json(res, 200, {
    resultado: { codigo: resultado.codigo, comprobante: resultado.comprobante },
    cuenta: cli ? { ...respuestaCliente(cli), nueva: nuevaCuenta } : null,
  });
}

/* ---------- rutas ---------- */
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".json": "application/json", ".woff2": "font/woff2",
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const ruta = url.pathname;
  try {
    if (ruta === "/api/info")
      return json(res, 200, {
        ok: true, url: process.env.PUBLIC_URL || `http://${ipLocal()}:${PORT}/`, baseDeDatos: db.tipo,
        bot: ollama.activo ? "ollama" : "reglas", modelo: ollama.modelo, ia: ollama.motivo,
        consultaDniRuc: consultaActiva() ? "activa" : "sin CONSULTA_TOKEN (se escribe a mano)",
      });

    // Datos de un DNI o RUC (RENIEC / SUNAT) para llenar la boleta o factura
    if (ruta === "/api/documento" && req.method === "GET") {
      if (!consultaActiva()) return json(res, 200, { disponible: false });
      const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
      if (!puedeConsultar(ip)) return json(res, 429, { error: "Demasiadas consultas, espera unos minutos." });
      try {
        const datos = await consultarDocumento(url.searchParams.get("tipo"), url.searchParams.get("numero"));
        return json(res, 200, { disponible: true, encontrado: !!datos, ...(datos || {}) });
      } catch (e) {
        if (e.codigo === 400) return json(res, 400, { error: e.message });
        console.error("Consulta de documento:", e.message);
        return json(res, 200, { disponible: true, encontrado: false, fallo: true });
      }
    }

    if (ruta === "/api/bot" && req.method === "POST") {
      if (!ollama.activo) return json(res, 503, { error: "IA no disponible: " + ollama.motivo });
      const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
      if (!puedeUsarBot(ip)) return json(res, 429, { error: "Demasiados mensajes, espera un momento." });
      const { mesa, mensaje, historial } = await leerCuerpo(req, 20000);
      const m = mesaValida(mesa);
      if (!m || !mensaje) return json(res, 400, { error: "Falta la mesa o el mensaje." });
      try {
        return json(res, 200, await preguntarOllama(estado, m, mensaje, Array.isArray(historial) ? historial : []));
      } catch (e) {
        console.error("Bot (Ollama):", e.message);
        return json(res, 502, { error: "La IA no respondió." });
      }
    }

    /* ---------- personal: ingreso por área ---------- */
    if (ruta === "/api/login" && req.method === "POST") {
      const { usuario, clave } = await leerCuerpo(req, 5000);
      const nombre = String(usuario || "").trim().toLowerCase();
      if (bloqueado("u:" + nombre)) return json(res, 429, { error: "Demasiados intentos. Espera 15 minutos." });
      const u = usuarios.find((x) => x.usuario === nombre && x.activo);
      if (!u || !verificarClave(clave, u.claveHash)) {
        registrarFallo("u:" + nombre);
        await registrar(null, "ingresoFallido", `Clave incorrecta para el usuario "${nombre.slice(0, 30)}"`);
        return json(res, 401, { error: "Usuario o clave incorrectos." });
      }
      limpiarFallos("u:" + nombre);
      await registrar(u, "ingreso", `${u.nombre} ingresó (${ROLES[u.rol].nombre})`);
      return json(res, 200, { token: crearToken({ t: "u", id: u.id, rol: u.rol }, 30), usuario: usuarioPublico(u) });
    }
    if (ruta === "/api/yo") {
      const u = sesion(req, url);
      return u ? json(res, 200, { usuario: usuarioPublico(u) }) : json(res, 401, { error: "Sesión vencida." });
    }
    if (ruta === "/api/usuarios") {
      const u = sesion(req, url);
      if (!u || u.rol !== "admin") return json(res, 403, { error: "Solo Administración." });
      if (req.method === "POST") {
        const d = await leerCuerpo(req, 5000);
        const datos = {
          id: d.id ? Number(d.id) : undefined,
          usuario: String(d.usuario || "").trim().toLowerCase(), nombre: String(d.nombre || "").trim(),
          rol: String(d.rol || ""), activo: d.activo !== false,
        };
        if (!/^[a-z0-9._-]{3,30}$/.test(datos.usuario)) return json(res, 400, { error: "Usuario: de 3 a 30 letras minúsculas o números, sin espacios." });
        if (datos.nombre.length < 2) return json(res, 400, { error: "Escribe el nombre." });
        if (!ROLES[datos.rol]) return json(res, 400, { error: "Elige un área." });
        if (usuarios.some((x) => x.usuario === datos.usuario && x.id !== datos.id)) return json(res, 400, { error: "Ese usuario ya existe." });
        if (d.clave) {
          if (String(d.clave).length < 4) return json(res, 400, { error: "La clave debe tener al menos 4 caracteres." });
          datos.claveHash = cifrarClave(d.clave);
        } else if (!datos.id) return json(res, 400, { error: "Escribe una clave para el usuario nuevo." });
        const quedanAdmins = usuarios.filter((x) => x.rol === "admin" && x.activo && x.id !== datos.id).length + (datos.rol === "admin" && datos.activo ? 1 : 0);
        if (!quedanAdmins) return json(res, 400, { error: "Debe quedar al menos un usuario de Administración activo." });
        const previo = usuarios.find((x) => x.id === datos.id);
        await enCola(() => db.guardarUsuario(datos));
        usuarios = await db.cargarUsuarios();
        await registrar(u, "usuarios", !previo ? `Creó el usuario "${datos.usuario}" (${ROLES[datos.rol].nombre})`
          : `Editó el usuario "${datos.usuario}"${previo.rol !== datos.rol ? ` · área ${ROLES[previo.rol].nombre} → ${ROLES[datos.rol].nombre}` : ""}${previo.activo !== datos.activo ? (datos.activo ? " · activado" : " · desactivado") : ""}${d.clave ? " · cambió la clave" : ""}`);
        difundir();   // cierra el tiempo real de usuarios desactivados
      }
      return json(res, 200, { usuarios: usuarios.map(usuarioPublico) });
    }

    /* ---------- cliente web: datos guardados para volver a pedir ---------- */
    if (ruta === "/api/cliente/ingresar" && req.method === "POST") {
      const { telefono, pin } = await leerCuerpo(req, 2000);
      const tel = String(telefono || "").replace(/\D/g, "");
      if (bloqueado("c:" + tel)) return json(res, 429, { error: "Demasiados intentos. Espera 15 minutos." });
      const c = clientesWeb.find((x) => x.telefono === tel);
      if (!c || !verificarClave(pin, c.pinHash)) {
        registrarFallo("c:" + tel);
        return json(res, 401, { error: "Celular o PIN incorrectos." });
      }
      limpiarFallos("c:" + tel);
      return json(res, 200, respuestaCliente(c));
    }
    if (ruta === "/api/cliente/yo") {
      const h = String(req.headers.authorization || "");
      const c = sesionCliente(h.startsWith("Bearer ") ? h.slice(7) : "");
      return c ? json(res, 200, respuestaCliente(c)) : json(res, 401, { error: "Vuelve a ingresar." });
    }

    if (ruta === "/api/estado" && req.method === "GET") {
      const mesa = mesaValida(url.searchParams.get("mesa"));
      if (mesa) return json(res, 200, vistaPublica(estado, mesa));
      if (url.searchParams.get("web")) return json(res, 200, vistaPublica(estado, null));
      const u = sesion(req, url);
      if (!u) return json(res, 401, { error: "Ingresa con tu usuario." });
      return json(res, 200, vistaPersonal(estado, u.rol));
    }

    const seguir = ruta.match(/^\/api\/pedido\/([A-Za-z0-9]{6})$/);
    if (seguir && req.method === "GET") {
      const v = vistaPedidoWeb(estado, seguir[1]);
      return v ? json(res, 200, v) : json(res, 404, { error: "Pedido entregado o no encontrado." });
    }

    if (ruta === "/api/stream") {
      const mesa = mesaValida(url.searchParams.get("mesa"));
      const rol = mesa ? "mesa" : url.searchParams.get("web") ? "web" : "personal";
      const usuario = rol === "personal" ? sesion(req, url) : null;
      if (rol === "personal" && !usuario) return json(res, 401, { error: "Ingresa con tu usuario." });
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
      const c = { res, rol, mesa, usuario };
      res.write(`data: ${JSON.stringify(vistaPara(c))}\n\n`);
      conectados.add(c);
      const ping = setInterval(() => res.write(": ping\n\n"), 25000);
      req.on("close", () => { clearInterval(ping); conectados.delete(c); });
      return;
    }

    if (ruta === "/api/accion" && req.method === "POST") {
      const accion = await leerCuerpo(req, 200000);
      const usuario = sesion(req, url);
      const personal = !!usuario;
      let mesaCliente = null;
      if (personal && !puede(estado, usuario.rol, accion))
        return json(res, 403, { error: `Tu área (${ROLES[usuario.rol].nombre}) no puede hacer esta acción.` });
      if (!personal && accion.tipo === "pedidoWeb") return pedidoWebPublico(res, accion);
      if (!personal) {
        // Un cliente (QR) solo puede hacer estas acciones y solo para su mesa
        mesaCliente = mesaValida(req.headers["x-mesa"]);
        const d = accion.datos || {};
        if (!ACCIONES_PUBLICAS.includes(accion.tipo) || accion.tipo === "pedidoWeb" || !mesaCliente || d.mesa !== mesaCliente)
          return json(res, 403, { error: "No autorizado." });
        if (accion.tipo === "enviarACocina") d.origen = "qr";
        if (accion.tipo === "emitir") {
          d.origen = "qr";
          if (!METODOS_ONLINE.includes(d.pago && d.pago.metodo)) return json(res, 400, { error: "Método de pago no válido." });
        }
      }
      const quien = personal ? usuario : { origen: "cliente" };
      const resultado = await enCola(() => ejecutar(accion, quien));
      return json(res, 200, { estado: personal ? vistaPersonal(estado, usuario.rol) : vistaPublica(estado, mesaCliente), resultado });
    }

    /* ---------- control de Administración ---------- */
    if (ruta === "/api/reporte" || ruta === "/api/bitacora" || ruta === "/api/cierres") {
      const u = sesion(req, url);
      if (!u || u.rol !== "admin") return json(res, 403, { error: "Solo Administración." });
      const hoy = diaPeru();
      const dia = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : hoy);
      const desde = dia(url.searchParams.get("desde")), hasta = dia(url.searchParams.get("hasta") || desde);
      const { inicio, fin } = rangoDias(desde <= hasta ? desde : hasta, desde <= hasta ? hasta : desde);
      if (ruta === "/api/reporte") {
        const comps = await db.ventas(inicio, fin);
        return json(res, 200, { desde, hasta, resumen: resumenVentas(comps), comprobantes: comps.map(lineaComprobante) });
      }
      if (ruta === "/api/bitacora") return json(res, 200, { desde, hasta, registros: await db.bitacora(inicio, fin, 1000) });
      if (req.method === "POST") {
        const d = await leerCuerpo(req, 5000);
        const contado = Math.round(Number(d.contado) * 100) / 100;
        if (!(contado >= 0 && contado < 1e7)) return json(res, 400, { error: "Escribe el efectivo contado." });
        const diaCierre = dia(d.dia);
        await db.guardarCierre({ dia: diaCierre, usuarioId: u.id, contado, nota: String(d.nota || "").slice(0, 200) });
        const c = (await db.cierres(1))[0] || {};
        const dif = Math.round((contado - (c.esperado || 0)) * 100) / 100;
        await registrar(u, "cierre", `Cierre de caja del ${diaCierre}: contó S/ ${contado.toFixed(2)}, esperado S/ ${(c.esperado || 0).toFixed(2)}, ${dif === 0 ? "cuadra" : dif > 0 ? `sobra S/ ${dif.toFixed(2)}` : `falta S/ ${(-dif).toFixed(2)}`}`);
      }
      return json(res, 200, { cierres: await db.cierres(60) });
    }

    const foto = ruta.match(/^\/api\/fotos\/([^/]+)$/);
    if (foto) {
      const id = decodeURIComponent(foto[1]);
      if (req.method === "GET") {
        const f = await db.fotoLeer(id);
        if (!f) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { "Content-Type": f.mime, "Cache-Control": "public, max-age=31536000, immutable" });
        return res.end(f.buffer);
      }
      const u = sesion(req, url);
      if (!u || u.rol !== "admin") return json(res, 403, { error: "Solo Administración puede cambiar fotos." });
      if (!estado.productos.some((p) => p.id === id)) return json(res, 404, { error: "Producto no encontrado." });
      let nuevaUrl = null;
      if (req.method === "POST") {
        const { dataUrl } = await leerCuerpo(req, 4 * 1024 * 1024);
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || "");
        if (!m) return json(res, 400, { error: "La foto debe ser JPG, PNG o WebP." });
        nuevaUrl = await enCola(() => db.fotoGuardar(id, m[2], m[1]));
      } else if (req.method === "DELETE") {
        await enCola(() => db.fotoBorrar(id));
      } else {
        res.writeHead(405); return res.end();
      }
      estado = { ...estado, productos: estado.productos.map((p) => (p.id === id ? { ...p, foto: nuevaUrl } : p)) };
      if (db.guardarTodo) await db.guardarTodo(estado);
      difundir();
      await registrar(u, "fijarFoto", `${nuevaUrl ? "Cambió" : "Quitó"} la foto de "${(estado.productos.find((p) => p.id === id) || {}).nombre || id}"`);
      return json(res, 200, { estado });
    }

    if (ruta.startsWith("/api/")) return json(res, 404, { error: "Ruta no encontrada." });

    // Archivos de la web (dist/). Cualquier otra ruta devuelve index.html
    let archivo = path.join(DIST, decodeURIComponent(ruta));
    if (!archivo.startsWith(DIST)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) archivo = path.join(DIST, "index.html");
    if (!fs.existsSync(archivo)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Falta compilar la web: ejecuta  npm run build");
    }
    const ext = path.extname(archivo);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=86400",
    });
    fs.createReadStream(archivo).pipe(res);
  } catch (e) {
    console.error(e.message);
    if (!res.headersSent) json(res, 400, { error: e.message });
  }
});

server.listen(PORT, () => {   // sin host: escucha en IPv4 e IPv6 (localhost en Windows puede ser ::1)
  console.log("\n  La Brasa Restobar en línea");
  console.log(`  Datos:              ${db.tipo}`);
  console.log(`  En esta PC:         http://localhost:${PORT}`);
  console.log(`  Celulares (Wi-Fi):  http://${ipLocal()}:${PORT}`);
  console.log(`  Bot con IA:         ${ollama.activo ? `Ollama (${ollama.modelo})` : `sin IA, responde por reglas — Ollama ${ollama.motivo}`}`);
  console.log(`  Usuarios:           ${usuarios.filter((u) => u.activo).map((u) => u.usuario).join(", ")}`);
  if (!process.env.CLAVE_PERSONAL) console.log("  (sin CLAVE_PERSONAL: la clave inicial de los usuarios es 1234; cámbiala en la pestaña Usuarios)");
  console.log("");
});
