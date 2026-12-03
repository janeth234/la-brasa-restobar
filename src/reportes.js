/* REPORTES Y BITÁCORA (los usa el servidor y el modo demo)
   - resumenVentas: totales, ticket promedio, por método de pago, por tipo, por origen, por día, por hora y productos más vendidos
   - describirAccion: texto legible de cada acción para la bitácora ("Cobró B001-00000012 · Mesa 3 · S/ 34.00 · Efectivo")
   Todas las fechas se agrupan en hora de Perú (America/Lima, UTC-5 todo el año). */
import { soles } from "./utils.js";

export const ZONA = "America/Lima";
// "2026-11-30" del instante dado, en hora de Perú
export const diaPeru = (fecha = new Date()) => new Date(fecha).toLocaleDateString("en-CA", { timeZone: ZONA });
const horaPeru = (fecha) => Number(new Date(fecha).toLocaleString("en-US", { timeZone: ZONA, hour: "2-digit", hourCycle: "h23" }));
// Inicio y fin (exclusivo) de un rango de días de Perú, como instantes ISO
export const rangoDias = (desde, hasta) => ({
  inicio: new Date(`${desde}T00:00:00-05:00`).toISOString(),
  fin: new Date(new Date(`${hasta}T00:00:00-05:00`).getTime() + 86400000).toISOString(),
});
export const sumarDias = (dia, n) => new Date(new Date(`${dia}T12:00:00-05:00`).getTime() + n * 86400000).toLocaleDateString("en-CA", { timeZone: ZONA });
const r2 = (x) => Math.round(x * 100) / 100;

export function resumenVentas(comprobantes) {
  const porMetodo = {}, porTipo = { boleta: { n: 0, total: 0 }, factura: { n: 0, total: 0 } }, porOrigen = {}, porDia = {}, porHora = {}, prods = {};
  let total = 0, igv = 0;
  for (const c of comprobantes) {
    total += c.total; igv += c.igv || 0;
    const m = (c.pago && c.pago.metodo) || "—";
    porMetodo[m] = porMetodo[m] || { n: 0, total: 0 }; porMetodo[m].n++; porMetodo[m].total += c.total;
    const t = c.tipo === "factura" ? "factura" : "boleta"; porTipo[t].n++; porTipo[t].total += c.total;
    const o = c.origen === "web" ? "Internet" : c.origen === "qr" ? "QR de mesa" : "Caja";
    porOrigen[o] = porOrigen[o] || { n: 0, total: 0 }; porOrigen[o].n++; porOrigen[o].total += c.total;
    const d = diaPeru(c.fecha); porDia[d] = porDia[d] || { n: 0, total: 0 }; porDia[d].n++; porDia[d].total += c.total;
    const h = horaPeru(c.fecha); porHora[h] = (porHora[h] || 0) + c.total;
    for (const i of c.items || []) {
      prods[i.id] = prods[i.id] || { id: i.id, nombre: i.nombre, cant: 0, total: 0 };
      prods[i.id].cant += i.cant; prods[i.id].total += i.cant * i.precio;
    }
  }
  const redondear = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, { n: v.n, total: r2(v.total) }]));
  return {
    n: comprobantes.length, total: r2(total), igv: r2(igv), ticket: comprobantes.length ? r2(total / comprobantes.length) : 0,
    porMetodo: redondear(porMetodo), porTipo: redondear(porTipo), porOrigen: redondear(porOrigen),
    porDia: Object.entries(porDia).sort(([a], [b]) => (a < b ? -1 : 1)).map(([dia, v]) => ({ dia, n: v.n, total: r2(v.total) })),
    porHora: Object.entries(porHora).map(([h, v]) => ({ hora: Number(h), total: r2(v) })).sort((a, b) => a.hora - b.hora),
    productos: Object.values(prods).map((p) => ({ ...p, total: r2(p.total) })).sort((a, b) => b.cant - a.cant || b.total - a.total),
  };
}

// Lo que ve el cierre de caja: cada comprobante en una línea
export const lineaComprobante = (c) => ({
  id: c.id, numero: `${c.serie}-${c.numero}`, tipo: c.tipo, fecha: c.fecha, total: c.total,
  metodo: (c.pago && c.pago.metodo) || "—", operacion: (c.pago && c.pago.operacion) || "",
  donde: c.web ? `Web #${c.web.codigo}` : c.mesa ? `Mesa ${c.mesa}` : "Caja", cliente: (c.cliente && c.cliente.nombre) || "",
});

const ESTADO_TXT = { nuevo: "Nuevo", preparando: "En preparación", listo: "Listo", en_camino: "En camino", entregado: "Entregado" };
const MESA_TXT = { libre: "Libre", ocupada: "Ocupada", reservada: "Reservada", cancelada: "Cuenta cancelada" };
const lista = (items) => (items || []).map((i) => `${i.cant}× ${i.nombre}`).join(", ");
const nombreProd = (e, id) => ((e.productos || []).find((p) => p.id === id) || {}).nombre || id;

/* Texto de la bitácora para una acción ya aplicada.
   antes = estado antes de la acción, resultado = lo que devolvió aplicar() */
export function describirAccion(accion, antes, resultado, despues) {
  const d = accion.datos || {};
  switch (accion.tipo) {
    case "enviarACocina": {
      const tot = (resultado && resultado.items || []).reduce((s, i) => s + i.cant * i.precio, 0);
      return `Pedido de mesa ${d.mesa} (${d.origen === "mozo" ? "mozo" : "QR"}): ${lista(resultado && resultado.items)} · ${soles(tot)}`;
    }
    case "cambiarEstado": {
      const c = (antes.comandas || []).find((x) => x.id === d.id);
      const quien = c ? (c.web ? `pedido web #${c.web.codigo}` : `mesa ${c.mesa}`) : "comanda";
      return `Cocina/servicio: ${quien} → ${ESTADO_TXT[d.estado] || d.estado}`;
    }
    case "solicitar": return d.tipo === "cuenta" ? `Mesa ${d.mesa} pidió la cuenta` : `Mesa ${d.mesa} llamó al mozo`;
    case "atender": {
      const s = (antes.solicitudes || []).find((x) => x.id === d.id);
      return s ? `Atendió el aviso de la mesa ${s.mesa} (${s.tipo === "cuenta" ? "cuenta" : "llamado"})` : "Atendió un aviso";
    }
    case "emitir": {
      const c = resultado || {};
      return `Cobró ${c.serie}-${c.numero} · Mesa ${c.mesa} · ${soles(c.total || 0)} · ${(c.pago || {}).metodo}${c.origen === "qr" ? " (pagó el cliente desde el QR)" : ""}`;
    }
    case "pedidoWeb": {
      const c = (resultado && resultado.comprobante) || {};
      const w = (resultado && resultado.comanda && resultado.comanda.web) || {};
      return `Pedido web #${w.codigo} (${w.tipo === "delivery" ? `delivery a ${w.distrito}` : "recojo"}) · ${c.serie}-${c.numero} · ${soles(c.total || 0)} · ${(c.pago || {}).metodo}`;
    }
    case "calificar": return `Mesa ${d.mesa} calificó con ${d.estrellas} estrella${Number(d.estrellas) === 1 ? "" : "s"}`;
    case "guardarProducto": {
      const p = resultado || {};
      const prev = (antes.productos || []).find((x) => x.id === p.id);
      if (!prev) return `Agregó "${p.nombre}" a la carta (${soles(p.precio)})`;
      const cambios = [];
      if (prev.precio !== p.precio) cambios.push(`precio ${soles(prev.precio)} → ${soles(p.precio)}`);
      if (prev.nombre !== p.nombre) cambios.push(`nombre "${prev.nombre}" → "${p.nombre}"`);
      if (prev.disponible !== p.disponible) cambios.push(p.disponible ? "disponible" : "agotado");
      return `Editó "${p.nombre}"${cambios.length ? ": " + cambios.join(", ") : ""}`;
    }
    case "eliminarProducto": return `Eliminó "${nombreProd(antes, d.id)}" de la carta`;
    case "fijarFoto": return `${d.foto ? "Cambió" : "Quitó"} la foto de "${nombreProd(antes, d.id)}"`;
    case "disponibilidad": return `Marcó "${nombreProd(antes, d.id)}" como ${d.disponible ? "disponible" : "agotado"}`;
    case "stock": {
      const r = resultado || {};
      const n = nombreProd(antes, d.id);
      if (d.modo === "sinControl") return `Dejó de controlar el stock de "${n}"`;
      const que = { ingreso: "ingreso", merma: "merma", fijar: "conteo" }[d.modo] || d.modo;
      return `Stock de "${n}": ${que} ${r.delta > 0 ? "+" : ""}${r.delta} (queda ${r.stock})${d.nota ? " · " + d.nota : ""}`;
    }
    case "estadoMesa": return `Mesa ${d.mesa} → ${MESA_TXT[d.estado] || d.estado}`;
    case "reiniciar": return "Reinició los datos del día (pedidos y comprobantes)";
    default: return accion.tipo;
  }
}

export const ACCIONES_BITACORA = {
  enviarACocina: "Pedido", cambiarEstado: "Cocina", solicitar: "Aviso", atender: "Aviso", emitir: "Cobro", pedidoWeb: "Pedido web",
  calificar: "Reseña", guardarProducto: "Carta", eliminarProducto: "Carta", fijarFoto: "Carta", disponibilidad: "Carta", stock: "Stock",
  estadoMesa: "Mesa", reiniciar: "Sistema", ingreso: "Ingreso", ingresoFallido: "Ingreso", usuarios: "Usuarios", cierre: "Cierre de caja",
};
