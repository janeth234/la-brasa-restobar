/* Consulta de DNI (RENIEC) y RUC (SUNAT) para llenar solos los datos de la boleta o factura.
   Usa el servicio Decolecta (https://decolecta.com): se crea una cuenta gratis y se copia el token.
   Variables: CONSULTA_TOKEN (obligatoria para que funcione) y CONSULTA_URL (opcional, por defecto Decolecta).
   Sin token la página sigue funcionando: el cliente escribe sus datos a mano. */
import { validarRUC, validarDNI } from "../src/utils.js";

const BASE = (process.env.CONSULTA_URL || "https://api.decolecta.com").replace(/\/$/, "");
const TOKEN = process.env.CONSULTA_TOKEN || "";
const cache = new Map();                       // "dni:12345678" -> {hasta, datos}
const usos = new Map();                        // ip -> {n, desde}
const TTL = 24 * 3600 * 1000;

export const consultaActiva = () => !!TOKEN;

// Evita que alguien use la página para recorrer miles de documentos: 30 consultas cada 10 minutos por IP
export function puedeConsultar(ip) {
  const u = usos.get(ip);
  if (!u || Date.now() - u.desde > 10 * 60000) { usos.set(ip, { n: 1, desde: Date.now() }); return true; }
  return ++u.n <= 30;
}

const limpiar = (t) => String(t || "").replace(/\s+/g, " ").trim();
const mayus = (t) => limpiar(t).toLocaleUpperCase("es-PE");

async function pedir(ruta, numero) {
  const r = await fetch(`${BASE}${ruta}?numero=${numero}`, {
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (r.status === 404 || r.status === 422) return null;            // el documento no existe
  if (r.status === 401 || r.status === 403) throw new Error("El token de consulta no es válido");
  if (r.status === 429) throw new Error("Se acabó el límite de consultas del plan");
  if (!r.ok) throw new Error(`El servicio respondió ${r.status}`);
  return r.json();
}

// tipo: "dni" | "ruc". Devuelve {nombre, direccion?, aviso?} o null si no existe.
export async function consultarDocumento(tipo, numero) {
  numero = String(numero || "");
  if (tipo === "dni" ? !validarDNI(numero) : !(tipo === "ruc" && validarRUC(numero))) throw Object.assign(new Error("Documento inválido"), { codigo: 400 });
  const clave = tipo + ":" + numero;
  const guardado = cache.get(clave);
  if (guardado && guardado.hasta > Date.now()) return guardado.datos;

  let datos = null;
  if (tipo === "dni") {
    const d = await pedir("/v1/reniec/dni", numero);
    const nombre = d && (limpiar([d.first_name, d.first_last_name, d.second_last_name].filter(Boolean).join(" ")) || limpiar(d.full_name));
    if (nombre) datos = { nombre: mayus(nombre) };
  } else {
    const d = await pedir("/v1/sunat/ruc", numero);
    if (d && (d.razon_social || d.nombre)) {
      const estado = mayus(d.estado), condicion = mayus(d.condicion);
      const avisos = [];
      if (estado && estado !== "ACTIVO") avisos.push(`SUNAT lo muestra como ${estado}`);
      if (condicion && condicion !== "HABIDO") avisos.push(`condición ${condicion}`);
      datos = {
        nombre: mayus(d.razon_social || d.nombre),
        direccion: limpiar([d.direccion, d.distrito].filter((x, i) => x && (i === 0 || !String(d.direccion || "").toUpperCase().includes(String(x).toUpperCase()))).join(" - ")),
        ...(avisos.length ? { aviso: avisos.join(", ") } : {}),
      };
    }
  }
  cache.set(clave, { hasta: Date.now() + TTL, datos });
  return datos;
}
