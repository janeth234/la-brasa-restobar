import { useState, useEffect, useRef } from "react";

/* ALERTAS DEL MOZO
   - "listo":   cocina terminó un pedido pagado -> el mozo debe llevarlo (botón Entregado)
   - "mozo":    una mesa llama al mozo          -> botón Atendido
   - "cuenta":  una mesa pide pagar en caja     -> botón Atendido
   - "nuevo":   una mesa pidió por QR           -> botón Visto (se recuerda en este dispositivo)
   - Los pedidos por internet listos también avisan (Despachar / Entregado)
   Cuando aparece una alerta nueva: sonido, vibración (celular) y notificación del sistema
   si el mozo las activó con el botón "Activar alertas". */

const leer = (k, def) => { try { const v = localStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch (e) { return def; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin storage */ } };

/* Sonidos de alerta (se generan en el navegador, no necesitan archivos).
   Cada uno: forma de onda, notas en Hz [normal] y [urgente], separación y duración de cada nota (s), volumen. */
export const SONIDOS = {
  campanita: { nombre: "Campanita", onda: "sine", normal: [660, 880], urgente: [880, 1175, 880, 1175], paso: 0.18, dura: 0.16, vol: 0.35 },
  timbre:    { nombre: "Timbre (ding-dong)", onda: "triangle", normal: [784, 523], urgente: [784, 523, 784, 523], paso: 0.42, dura: 0.4, vol: 0.45 },
  pitido:    { nombre: "Pitido fuerte", onda: "square", normal: [1000, 1000], urgente: [1000, 1000, 1000, 1000, 1000], paso: 0.14, dura: 0.09, vol: 0.18 },
  cocina:    { nombre: "Campana de cocina", onda: "sine", normal: [1568, 2093], urgente: [1568, 2093, 1568, 2093, 2637], paso: 0.12, dura: 0.5, vol: 0.3 },
  sirena:    { nombre: "Sirena (muy fuerte)", onda: "sawtooth", normal: [600, 900, 600], urgente: [600, 900, 600, 900, 600, 900], paso: 0.22, dura: 0.21, vol: 0.15 },
};
let audio = null;
let tonoActual = (() => { try { const v = JSON.parse(localStorage.getItem("pos_alertas_tono")); return SONIDOS[v] ? v : "campanita"; } catch (e) { return "campanita"; } })();
function sonar(urgente, tono = tonoActual) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
    const s = SONIDOS[tono] || SONIDOS.campanita;
    (urgente ? s.urgente : s.normal).forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain();
      const t = audio.currentTime + i * s.paso;
      o.type = s.onda; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(s.vol, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + s.dura);
      o.connect(g).connect(audio.destination);
      o.start(t); o.stop(t + s.dura + 0.01);
    });
  } catch (e) { /* el navegador no permite sonido */ }
  try { if (navigator.vibrate) navigator.vibrate(urgente ? [250, 120, 250, 120, 250] : [200]); } catch (e) { /* nada */ }
}

function notificar(texto) {
  try {
    if (document.visibilityState === "visible") return;
    if ("Notification" in window && Notification.permission === "granted") new Notification("La Brasa Restobar", { body: texto, tag: texto });
  } catch (e) { /* sin notificaciones */ }
}

// Qué alertas recibe cada área
const ALERTAS_POR_ROL = {
  admin: ["listo", "mozo", "cuenta", "nuevo"],
  mozo: ["listo", "mozo", "cuenta", "nuevo"],
  caja: ["cuenta", "nuevo"],
  delivery: ["listo-web"],
  cocina: ["cocina"],
};

export function useAlertasMozo(pos, activo, rol = "mozo") {
  const tiposRol = ALERTAS_POR_ROL[rol] || [];
  const [vistos, setVistos] = useState(() => leer("pos_alertas_vistas", []));
  const [sonido, setSonido] = useState(() => leer("pos_alertas_sonido", false));
  const conocidas = useRef(null);   // ids ya avisados (para sonar solo con las nuevas)

  // Armar la lista de alertas a partir de los datos en tiempo real
  const todas = [
    ...pos.comandas.filter((c) => c.comprobanteId && c.estado === "nuevo").map((c) => ({
      id: "cocina-" + c.id, tipo: "cocina", mesa: c.web ? "WEB" : c.mesa, desde: c.pagadoEn || c.creado, urgente: true,
      texto: c.web ? `Nuevo pedido pagado: ${c.web.tipo === "delivery" ? "Delivery" : "Recojo"} #${c.web.codigo}` : `Nuevo pedido pagado: Mesa ${c.mesa}`,
      detalle: c.items.map((i) => `${i.cant}× ${i.nombre}`).join(", "),
      accion: "Empezar", hacer: () => pos.cambiarEstado(c.id, "preparando"),
    })),
    ...pos.comandas.filter((c) => c.comprobanteId && c.estado === "listo").map((c) => {
      const w = c.web, delivery = w && w.tipo === "delivery";
      return {
        id: "listo-" + c.id, tipo: "listo", mesa: w ? "WEB" : c.mesa, desde: c.listo || c.pagadoEn || c.creado, urgente: true,
        texto: !w ? `Mesa ${c.mesa}: pedido LISTO para servir`
          : delivery ? `Delivery #${w.codigo} LISTO: entregar al repartidor (${w.distrito})` : `Recojo #${w.codigo} LISTO: el cliente ${w.nombre} viene a recogerlo`,
        detalle: c.items.map((i) => `${i.cant}× ${i.nombre}`).join(", "),
        accion: delivery ? "Despachar" : "Entregado", hacer: () => pos.cambiarEstado(c.id, delivery ? "en_camino" : "entregado"),
      };
    }),
    ...pos.solicitudes.map((s) => ({
      id: "sol-" + s.id, tipo: s.tipo, mesa: s.mesa, desde: s.creado, urgente: s.tipo === "mozo",
      texto: s.tipo === "cuenta" ? `Mesa ${s.mesa} quiere pagar en caja` : `Mesa ${s.mesa} llama al mozo`,
      detalle: s.tipo === "cuenta" && s.datos ? (s.datos.tipo === "factura" ? "Pide factura" : "Pide boleta") : "",
      accion: "Atendido", hacer: () => pos.atender(s.id),
    })),
    ...pos.comandas.filter((c) => c.origen === "qr" && !c.comprobanteId && !vistos.includes(c.id)).map((c) => ({
      id: "nuevo-" + c.id, tipo: "nuevo", mesa: c.mesa, desde: c.creado, urgente: false,
      texto: `Mesa ${c.mesa}: nuevo pedido por QR (pendiente de pago)`, detalle: c.items.map((i) => `${i.cant}× ${i.nombre}`).join(", "),
      accion: "Visto", hacer: () => setVistos((v) => { const n = [...v, c.id].slice(-200); guardar("pos_alertas_vistas", n); return n; }),
    })),
  ].sort((a, b) => new Date(a.desde) - new Date(b.desde));
  const alertas = todas.filter((a) => tiposRol.includes(a.tipo) || (a.tipo === "listo" && tiposRol.includes("listo-web") && a.mesa === "WEB"));

  // Sonar / vibrar / notificar cuando aparece una alerta que no estaba antes
  const ids = alertas.map((a) => a.id).join("|");
  useEffect(() => {
    if (!activo) return;
    const actuales = new Set(alertas.map((a) => a.id));
    if (conocidas.current === null) { conocidas.current = actuales; return; }   // al abrir no suena lo que ya había
    const nuevas = alertas.filter((a) => !conocidas.current.has(a.id));
    conocidas.current = actuales;
    if (!nuevas.length) return;
    if (sonido) sonar(nuevas.some((a) => a.urgente));
    nuevas.forEach((a) => notificar(a.texto));
  }, [ids, activo]);

  // Título de la pestaña con el número de alertas (se ve aunque esté en otra pestaña)
  useEffect(() => {
    if (!activo) return undefined;
    const base = "La Brasa Restobar";
    document.title = alertas.length ? `(${alertas.length}) ${base}` : base;
    return () => { document.title = base; };
  }, [alertas.length, activo]);

  const activarSonido = async () => {
    setSonido(true); guardar("pos_alertas_sonido", true);
    sonar(false);   // el navegador exige un toque del usuario para permitir sonido
    try { if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission(); } catch (e) { /* nada */ }
  };
  const desactivarSonido = () => { setSonido(false); guardar("pos_alertas_sonido", false); };

  // Tras recargar la página, el primer toque en cualquier parte vuelve a habilitar el audio
  useEffect(() => {
    if (!sonido) return undefined;
    const desbloquear = () => { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) { /* nada */ } };
    window.addEventListener("pointerdown", desbloquear, { once: true });
    return () => window.removeEventListener("pointerdown", desbloquear);
  }, [sonido]);

  const [tono, setTono] = useState(tonoActual);
  const cambiarTono = (t) => {
    if (!SONIDOS[t]) return;
    tonoActual = t; setTono(t); guardar("pos_alertas_tono", t);
    sonar(true, t);   // se escucha al elegirlo
  };

  return { alertas, sonido, activarSonido, desactivarSonido, probar: () => sonar(true), tono, cambiarTono };
}
