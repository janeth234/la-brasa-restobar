import { ahora, uid, calcularTotales, consolidar, montoEnLetras, validarCliente, armarCliente, soles } from "./utils.js";
import { DISTRITOS_REPARTO, PEDIDO_MINIMO_DELIVERY, METODOS_ONLINE, MESAS } from "./data.js";

/* Reglas del negocio en un solo lugar.
   Las usa el SERVIDOR (server/server.js) y también el modo demo sin servidor.
   aplicar(estado, accion) -> { estado: nuevoEstado, resultado } */

export const ESTADO_INICIAL = {
  productos: [],     // la carta: {id, cat, nombre, precio, desc, disponible, foto, arte, tags}
  comandas: [],      // {id, mesa | null, web?, items, nota, origen: "qr"|"mozo"|"web", estado, creado, comprobanteId?}
                     // web = {codigo, tipo: "delivery"|"recojo", nombre, telefono, direccion, distrito, referencia}
  solicitudes: [],   // {id, mesa, tipo: "mozo"|"cuenta", datos, creado}
  comprobantes: [],  // boletas y facturas emitidas
  correlativos: { B001: 0, F001: 0 },
  resenas: [],       // {id, mesa, estrellas, comentario, compId, fecha}
  mesas: {},         // {"3": {estado: "ocupada", desde}}; si una mesa no está, está libre
  movimientos: [],   // inventario: {id, productoId, nombre, cantidad (+/-), motivo, stock, compId, fecha} (últimos 200)
};

/* Regla del restobar: COCINA SOLO PREPARA LO QUE YA ESTÁ PAGADO.
   Una comanda sin comprobanteId está "pendiente de pago" (no aparece en cocina).
   Al emitir la boleta/factura, sus comandas reciben comprobanteId y pasan a cocina. */
export const porPagar = (c) => !c.comprobanteId;
const porPagarDe = (e, mesa) => e.comandas.filter((c) => mesa && c.mesa === mesa && porPagar(c));
/* ESTADO DE LAS MESAS
   libre      -> sin clientes, lista para sentar
   ocupada    -> con clientes (se marca sola cuando llega un pedido)
   cancelada  -> los clientes ya cancelaron (pagaron) toda la cuenta; falta que se retiren y el mozo la libere
   reservada  -> apartada para un cliente */
export const ESTADOS_MESA = {
  libre: "Libre",
  ocupada: "Ocupada",
  cancelada: "Cuenta cancelada",
  reservada: "Reservada",
};
export const estadoMesa = (e, m) => (e.mesas && e.mesas[m] && e.mesas[m].estado) || "libre";
const conMesa = (e, m, estado) => ({ ...(e.mesas || {}), [m]: { estado, desde: ahora() } });

export const ESTADOS_VALIDOS = ["nuevo", "preparando", "listo", "en_camino", "entregado"];

/* CONTROL DE STOCK
   p.stock = null  -> el producto no lleva control (se vende sin límite)
   p.stock = número -> unidades en almacén. Se DESCUENTA AL COBRAR (primero se paga).
   Los pedidos registrados y aún no pagados RESERVAN unidades: no se puede pedir más de lo que queda libre.
   Con stock 0 el producto sale de la carta solo y vuelve cuando se repone. */
export const conStock = (p) => p && p.stock !== null && p.stock !== undefined;
export const enVenta = (p) => !!(p && p.disponible && (!conStock(p) || p.stock > 0));
export const STOCK_BAJO = 5;
const reservado = (e, id) => e.comandas.filter(porPagar).reduce((s, c) => s + c.items.filter((i) => i.id === id).reduce((a, i) => a + i.cant, 0), 0);
const sumarPorProducto = (items) => items.reduce((m, i) => ({ ...m, [i.id]: (m[i.id] || 0) + i.cant }), {});

// ¿Alcanza el stock? libres = stock - lo reservado por pedidos sin pagar (excepto al cobrar esos mismos pedidos)
function verificarStock(e, items, { yaReservados = false } = {}) {
  for (const [id, cant] of Object.entries(sumarPorProducto(items))) {
    const p = e.productos.find((x) => x.id === id);
    if (!conStock(p)) continue;
    const libres = p.stock - (yaReservados ? 0 : reservado(e, id));
    if (cant > libres)
      throw new Error(libres > 0 ? `Solo quedan ${libres} de "${p.nombre}".` : `"${p.nombre}" se agotó.`);
  }
}

// Descuenta del stock lo vendido y anota cada movimiento
function descontarStock(e, items, compId) {
  const cuanto = sumarPorProducto(items);
  const movs = [];
  const productos = e.productos.map((p) => {
    if (!conStock(p) || !cuanto[p.id]) return p;
    const stock = p.stock - cuanto[p.id];
    movs.push({ id: uid(), productoId: p.id, nombre: p.nombre, cantidad: -cuanto[p.id], motivo: "venta", stock, compId, fecha: ahora() });
    return { ...p, stock };
  });
  return { productos, movimientos: [...movs, ...(e.movimientos || [])].slice(0, 200), ultimosMovs: movs };
}

// Nombre y precio se toman de la carta (nunca del celular) para que nadie cambie precios
function limpiarItems(e, items) {
  if (!Array.isArray(items) || !items.length) throw new Error("Pedido vacío");
  return items.map((i) => {
    const p = e.productos.find((x) => x.id === i.id);
    if (!enVenta(p)) throw new Error(`"${(p && p.nombre) || i.nombre || i.id}" ya no está disponible.`);
    const cant = Math.floor(Number(i.cant));
    if (!(cant > 0 && cant <= 50)) throw new Error("Cantidad inválida.");
    return { id: p.id, nombre: p.nombre, precio: p.precio, cant };
  });
}

// Arma la boleta/factura (valida RUC/DNI, numera la serie). No cambia el estado.
function crearComprobante(e, { items, datosCliente, pago: p = {}, origen, mesa = null, web = null }) {
  const tot = calcularTotales(items);
  const dc = { tipo: "boleta", doc: "", nombre: "", direccion: "", ...(datosCliente || {}) };
  const err = validarCliente(dc, tot.total);
  if (err) throw new Error(err);
  const tc = dc.tipo === "factura" ? "factura" : "boleta";
  const recibido = Math.max(Number(p.recibido) || tot.total, tot.total);
  const pago = { metodo: String(p.metodo || "Efectivo"), recibido, vuelto: Math.round((recibido - tot.total) * 100) / 100,
    operacion: p.operacion ? String(p.operacion).slice(0, 30) : undefined };
  const serie = tc === "factura" ? "F001" : "B001";
  const numero = (e.correlativos[serie] || 0) + 1;
  const comp = {
    id: uid(), tipo: tc, serie, numero: String(numero).padStart(8, "0"),
    fecha: ahora(), mesa, cliente: armarCliente(dc), items, ...tot, pago, origen,
    letras: montoEnLetras(tot.total),
    ...(web ? { web: { codigo: web.codigo, tipo: web.tipo, ...(web.clienteWebId ? { clienteWebId: web.clienteWebId } : {}) } } : {}),
  };
  return { comp, correlativos: { ...e.correlativos, [serie]: numero } };
}

// Código corto para seguir un pedido por internet (sin letras que se confunden)
function codigoPedido(e) {
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (;;) {
    let c = "";
    for (let i = 0; i < 6; i++) c += letras[Math.floor(Math.random() * letras.length)];
    if (!e.comandas.some((x) => x.web && x.web.codigo === c)) return c;
  }
}

export function aplicar(e, { tipo, datos = {} }) {
  switch (tipo) {
    case "enviarACocina": {
      const { mesa, items, nota, origen } = datos;
      if (!mesa) throw new Error("Falta la mesa.");
      const limpios = limpiarItems(e, items);
      verificarStock(e, limpios);   // reserva: no se puede pedir más de lo que queda
      const comanda = {
        id: uid(), mesa, items: limpios, nota: String(nota || "").slice(0, 200),
        origen: origen === "mozo" ? "mozo" : "qr", estado: "nuevo", creado: ahora(),
      };
      const mesas = estadoMesa(e, mesa) === "ocupada" ? e.mesas : conMesa(e, mesa, "ocupada");
      return { estado: { ...e, comandas: [...e.comandas, comanda], mesas }, resultado: comanda };
    }
    case "cambiarEstado": {
      const { id, estado } = datos;
      if (!ESTADOS_VALIDOS.includes(estado)) throw new Error("Estado inválido.");
      const actual = e.comandas.find((c) => c.id === id);
      if (!actual) throw new Error("La comanda ya no existe.");
      if (porPagar(actual)) throw new Error("Esta comanda aún no está pagada: cocina la prepara cuando se cobre.");
      if (estado === "en_camino" && !(actual.web && actual.web.tipo === "delivery")) throw new Error("Solo un delivery puede salir en camino.");
      // al entregarla, sale de las pantallas (en la base de datos queda como "entregado")
      if (estado === "entregado") return { estado: { ...e, comandas: e.comandas.filter((c) => c.id !== id) } };
      return { estado: { ...e, comandas: e.comandas.map((c) => (c.id === id ? { ...c, estado, [estado]: ahora() } : c)) } };
    }
    case "solicitar": {
      const { mesa, tipo: t, datos: d } = datos;
      if (!["mozo", "cuenta"].includes(t)) throw new Error("Solicitud inválida.");
      const solicitudes = [...e.solicitudes.filter((s) => !(s.mesa === mesa && s.tipo === t)),
        { id: uid(), mesa, tipo: t, datos: d || null, creado: ahora() }];
      return { estado: { ...e, solicitudes } };
    }
    case "atender":
      return { estado: { ...e, solicitudes: e.solicitudes.filter((s) => s.id !== datos.id) } };

    case "emitir": {
      // Emite boleta (B001) o factura (F001) y cierra la cuenta de la mesa
      const { mesa, datosCliente, origen } = datos;
      const items = consolidar(porPagarDe(e, mesa));
      if (!items.length) throw new Error("La mesa no tiene pedidos pendientes de pago.");
      verificarStock(e, items, { yaReservados: true });
      const { comp, correlativos } = crearComprobante(e, { items, datosCliente, pago: datos.pago, origen, mesa });
      return {
        estado: {
          ...e,
          ...descontarStock(e, items, comp.id),   // al cobrar sale del almacén
          correlativos,
          comprobantes: [comp, ...e.comprobantes],
          // las comandas pagadas pasan a cocina (el cronómetro de cocina empieza al pagar)
          comandas: e.comandas.map((c) => (c.mesa === mesa && porPagar(c) ? { ...c, comprobanteId: comp.id, pagadoEn: comp.fecha } : c)),
          solicitudes: e.solicitudes.filter((s) => s.mesa !== mesa),
          mesas: conMesa(e, mesa, "cancelada"),   // toda la cuenta quedó pagada
        },
        resultado: comp,
      };
    }
    case "pedidoWeb": {
      // Pedido por internet: se paga al pedir y pasa directo a cocina (primero se paga)
      const { items, nota, entrega = {}, datosCliente, pago = {} } = datos;
      const limpios = consolidar([{ items: limpiarItems(e, items) }]);   // une productos repetidos
      const tipo = entrega.tipo === "delivery" ? "delivery" : "recojo";
      const nombre = String(entrega.nombre || "").trim().slice(0, 80);
      const telefono = String(entrega.telefono || "").replace(/\D/g, "");
      if (nombre.length < 2) throw new Error("Escribe tu nombre.");
      if (!/^9\d{8}$/.test(telefono)) throw new Error("El celular debe tener 9 dígitos y empezar con 9.");
      let direccion = "", distrito = "", referencia = "";
      if (tipo === "delivery") {
        distrito = String(entrega.distrito || "");
        direccion = String(entrega.direccion || "").trim().slice(0, 200);
        referencia = String(entrega.referencia || "").trim().slice(0, 200);
        if (!DISTRITOS_REPARTO.includes(distrito)) throw new Error("Elige un distrito de reparto.");
        if (direccion.length < 5) throw new Error("Escribe la dirección de entrega.");
        if (calcularTotales(limpios).total < PEDIDO_MINIMO_DELIVERY)
          throw new Error(`El pedido mínimo para delivery es ${soles(PEDIDO_MINIMO_DELIVERY)}.`);
      }
      if (!METODOS_ONLINE.includes(pago.metodo)) throw new Error("Elige cómo pagar: " + METODOS_ONLINE.join(", ") + ".");
      verificarStock(e, limpios);
      const web = { codigo: codigoPedido(e), tipo, nombre, telefono, direccion, distrito, referencia,
        ...(datos.clienteWebId ? { clienteWebId: datos.clienteWebId } : {}) };
      const { comp, correlativos } = crearComprobante(e, { items: limpios, datosCliente, pago, origen: "web", web });
      const comanda = {
        id: uid(), mesa: null, web, items: limpios, nota: String(nota || "").slice(0, 200),
        origen: "web", estado: "nuevo", creado: comp.fecha, comprobanteId: comp.id, pagadoEn: comp.fecha,
      };
      return {
        estado: { ...e, ...descontarStock(e, limpios, comp.id), correlativos, comprobantes: [comp, ...e.comprobantes], comandas: [...e.comandas, comanda] },
        resultado: { codigo: web.codigo, comprobante: comp, comanda },
      };
    }
    case "calificar": {
      const { mesa, compId } = datos;
      const estrellas = Math.round(Number(datos.estrellas));
      if (!(estrellas >= 1 && estrellas <= 5)) throw new Error("La calificación debe ser de 1 a 5 estrellas.");
      const r = { id: uid(), mesa, estrellas, comentario: String(datos.comentario || "").slice(0, 300), compId: compId || null, fecha: ahora() };
      return { estado: { ...e, resenas: [r, ...e.resenas] } };
    }
    case "guardarProducto": {
      // crea o edita un producto de la carta
      const p = limpiarProducto(datos.producto);
      const existe = e.productos.some((x) => x.id === p.id);
      const productos = existe ? e.productos.map((x) => (x.id === p.id ? { ...x, ...p, foto: x.foto } : x)) : [...e.productos, { ...p, stock: null }];
      return { estado: { ...e, productos }, resultado: p };
    }
    case "disponibilidad": {
      // Cocina o Administración: el plato se puede pedir o está agotado hoy (no cambia precio ni nada más)
      const p = e.productos.find((x) => x.id === datos.id);
      if (!p) throw new Error("Ese producto no existe.");
      const disponible = !!datos.disponible;
      return { estado: { ...e, productos: e.productos.map((x) => (x.id === p.id ? { ...x, disponible } : x)) }, resultado: { id: p.id, disponible } };
    }
    case "stock": {
      // Administración: ingreso de mercadería (+), merma (-), fijar el conteo, o dejar de controlar
      const { id, modo } = datos;
      const p = e.productos.find((x) => x.id === id);
      if (!p) throw new Error("Ese producto no existe.");
      const n = Math.floor(Number(datos.cantidad));
      const actual = conStock(p) ? p.stock : 0;
      let nuevo, motivo;
      if (modo === "sinControl") { nuevo = null; motivo = "ajuste"; }
      else {
        if (!(n >= 0 && n <= 100000) || (modo !== "fijar" && n === 0)) throw new Error("Escribe una cantidad válida.");
        if (modo === "ingreso") { nuevo = actual + n; motivo = "ingreso"; }
        else if (modo === "merma") {
          if (n > actual) throw new Error(`Solo hay ${actual} de "${p.nombre}".`);
          nuevo = actual - n; motivo = "merma";
        } else if (modo === "fijar") { nuevo = n; motivo = "ajuste"; }
        else throw new Error("Movimiento de stock inválido.");
      }
      const delta = (nuevo === null ? 0 : nuevo) - actual;
      const movs = delta ? [{ id: uid(), productoId: p.id, nombre: p.nombre, cantidad: delta, motivo, stock: nuevo, compId: null, fecha: ahora(),
        nota: String(datos.nota || "").slice(0, 100) }] : [];
      return {
        estado: {
          ...e,
          productos: e.productos.map((x) => (x.id === id ? { ...x, stock: nuevo } : x)),
          movimientos: [...movs, ...(e.movimientos || [])].slice(0, 200),
          ultimosMovs: movs,
        },
        resultado: { id, stock: nuevo, delta },
      };
    }
    case "eliminarProducto":
      return { estado: { ...e, productos: e.productos.filter((x) => x.id !== datos.id) } };
    case "fijarFoto":   // foto = URL (servidor) o dataURL (modo demo); null para quitarla
      return { estado: { ...e, productos: e.productos.map((x) => (x.id === datos.id ? { ...x, foto: datos.foto || null } : x)) } };

    case "estadoMesa": {
      // El mozo marca la mesa como libre, ocupada o reservada
      const { mesa, estado } = datos;
      if (!MESAS.includes(String(mesa))) throw new Error("Esa mesa no existe.");
      if (!["libre", "ocupada", "reservada"].includes(estado)) throw new Error("Estado de mesa inválido.");
      const pendientes = porPagarDe(e, mesa);
      const enCocina = e.comandas.filter((c) => c.mesa === mesa && !porPagar(c));
      if (estado !== "ocupada" && pendientes.length)
        throw new Error(`La mesa ${mesa} tiene ${soles(calcularTotales(consolidar(pendientes)).total)} por cobrar. Cóbrala en caja antes de ${estado === "libre" ? "liberarla" : "reservarla"}.`);
      if (estado !== "ocupada" && enCocina.length)
        throw new Error(`La mesa ${mesa} aún tiene pedidos en cocina o por servir. Márcalos como entregados primero.`);
      let mesas = { ...(e.mesas || {}) };
      if (estado === "libre") delete mesas[mesa];
      else mesas = conMesa(e, mesa, estado);
      return {
        estado: { ...e, mesas, solicitudes: estado === "libre" ? e.solicitudes.filter((s) => s.mesa !== mesa) : e.solicitudes },
        resultado: { mesa, estado },
      };
    }

    case "reiniciar":   // borra pedidos, comprobantes y reseñas; la carta se mantiene
      return { estado: { ...ESTADO_INICIAL, productos: e.productos } };
    default:
      throw new Error("Acción desconocida: " + tipo);
  }
}

export function limpiarProducto(p = {}) {
  const nombre = String(p.nombre || "").trim();
  const precio = Math.round(Number(p.precio) * 100) / 100;
  const cat = String(p.cat || "").trim();
  if (!nombre) throw new Error("El producto necesita un nombre.");
  if (!cat) throw new Error("El producto necesita una categoría.");
  if (!(precio > 0)) throw new Error("El precio debe ser mayor a 0.");
  return {
    id: p.id || "p" + uid(),
    cat, nombre, precio,
    desc: String(p.desc || "").trim(),
    disponible: p.disponible !== false,
    foto: p.foto || null,
    arte: p.arte || { forma: "hamburguesa", c: ["#7a3b22", "#7cc35a", "#e04b3a"] },
    tags: Array.isArray(p.tags) ? p.tags : String(p.tags || "").split(",").map((t) => t.trim()).filter(Boolean),
  };
}

/* Lo que puede ver un cliente desde el QR: la carta y SOLO lo de su mesa
   (no ve comprobantes ni datos de otros clientes) */
export function vistaPublica(e, mesa) {
  return {
    ...ESTADO_INICIAL,
    productos: e.productos.filter(enVenta),
    comandas: mesa ? e.comandas.filter((c) => c.mesa === mesa) : [],
    solicitudes: mesa ? e.solicitudes.filter((s) => s.mesa === mesa) : [],
  };
}

/* Seguimiento de un pedido por internet (solo quien tiene el código lo ve).
   Devuelve null si ya fue entregado o no existe. */
export function vistaPedidoWeb(e, codigo) {
  const c = e.comandas.find((x) => x.web && x.web.codigo === String(codigo || "").toUpperCase());
  if (!c) return null;
  const comp = e.comprobantes.find((x) => x.id === c.comprobanteId) || null;
  return {
    codigo: c.web.codigo, tipo: c.web.tipo, estado: c.estado, creado: c.creado, items: c.items,
    total: calcularTotales(c.items).total, nombre: c.web.nombre, distrito: c.web.distrito, direccion: c.web.direccion,
    comprobante: comp,
  };
}

/* PERMISOS POR ÁREA (los aplica el servidor): qué rol puede hacer cada acción */
export const PERMISOS = {
  enviarACocina: ["admin", "mozo", "caja"],
  cambiarEstado: ["admin", "cocina", "mozo", "delivery"],
  solicitar: ["admin", "mozo", "caja"],
  atender: ["admin", "mozo", "caja"],
  stock: ["admin"],
  disponibilidad: ["admin", "cocina"],
  estadoMesa: ["admin", "mozo", "caja"],
  emitir: ["admin", "caja"],
  pedidoWeb: ["admin", "caja"],
  guardarProducto: ["admin"],
  eliminarProducto: ["admin"],
  fijarFoto: ["admin"],
  reiniciar: ["admin"],
};
// Qué cambios de estado puede hacer cada área
const ESTADOS_POR_ROL = {
  admin: ["preparando", "listo", "en_camino", "entregado"],
  cocina: ["preparando", "listo", "en_camino", "entregado"],
  mozo: ["en_camino", "entregado"],
  delivery: ["en_camino", "entregado"],     // y solo pedidos por internet
};
export function puede(e, rol, { tipo, datos = {} }) {
  if (!(PERMISOS[tipo] || []).includes(rol)) return false;
  if (tipo === "cambiarEstado") {
    if (!(ESTADOS_POR_ROL[rol] || []).includes(datos.estado)) return false;
    const c = e.comandas.find((x) => x.id === datos.id);
    if (rol === "delivery" && !(c && c.web)) return false;
  }
  return true;
}
// Lo que ve cada área: boletas, facturas y reseñas solo Administración y Caja
export function vistaPersonal(e, rol) {
  return rol === "admin" || rol === "caja" ? e : { ...e, comprobantes: [], resenas: [] };
}

// Acciones que un cliente puede hacer desde su celular sin clave
export const ACCIONES_PUBLICAS = ["enviarACocina", "solicitar", "emitir", "calificar", "pedidoWeb"];

/* Historial de pedidos por internet de un cliente con cuenta (para "Pedir de nuevo") */
export function historialClienteWeb(e, clienteWebId, max = 10) {
  return e.comprobantes
    .filter((c) => c.web && c.web.clienteWebId === clienteWebId)
    .slice(0, max)
    .map((c) => ({ codigo: c.web.codigo, tipo: c.web.tipo, fecha: c.fecha, total: c.total,
      items: c.items.map((i) => ({ id: i.id, nombre: i.nombre, cant: i.cant })) }));
}
