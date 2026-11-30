/* Seguridad: claves cifradas y sesiones firmadas (solo con node:crypto, sin librerías).
   - Las claves del personal y los PIN de clientes se guardan con scrypt + sal (nunca en texto).
   - La sesión es un JSON Web Token (JWT) firmado con HS256: no se guarda en el servidor y sigue valiendo
     aunque Render reinicie la página. Para invalidar todas las sesiones, cambia SESION_SECRETO. */
import crypto from "node:crypto";

const SECRETO = process.env.SESION_SECRETO
  || crypto.createHash("sha256").update("la-brasa:" + (process.env.DATABASE_URL || "") + (process.env.CLAVE_PERSONAL || "")).digest("hex");

export function cifrarClave(clave) {
  const sal = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(clave), sal, 32).toString("hex");
  return `scrypt$${sal}$${hash}`;
}

export function verificarClave(clave, guardado) {
  try {
    const [tipo, sal, hash] = String(guardado || "").split("$");
    if (tipo !== "scrypt") return false;
    const calc = crypto.scryptSync(String(clave), sal, 32);
    return crypto.timingSafeEqual(calc, Buffer.from(hash, "hex"));
  } catch (e) {
    return false;
  }
}

/* ---------------------------------------------------------------------------
   JSON Web Token (JWT, estándar RFC 7519) firmado con HS256 (HMAC-SHA256).
   Formato:  cabecera.datos.firma   (cada parte en base64url)
     cabecera: {"alg":"HS256","typ":"JWT"}
     datos:    {"sub":"4","tipo":"personal","rol":"mozo","iss":"la-brasa-restobar","iat":...,"exp":...}
     firma:    HMAC-SHA256(cabecera + "." + datos, SESION_SECRETO)
   Los datos se pueden LEER (no van cifrados, por eso nunca llevan la clave),
   pero no se pueden CAMBIAR: si alguien edita el rol o el id, la firma ya no coincide.
   Puedes pegar un token en https://jwt.io para ver su contenido.
--------------------------------------------------------------------------- */
const EMISOR_JWT = "la-brasa-restobar";
const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const firmar = (texto) => crypto.createHmac("sha256", SECRETO).update(texto).digest("base64url");
const TIPOS = { u: "personal", c: "cliente" };

// datos: {t: "u" (personal) | "c" (cliente web), id, rol?}
export function crearToken(datos, dias) {
  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = b64({ alg: "HS256", typ: "JWT" });
  const carga = b64({
    sub: String(datos.id),
    tipo: TIPOS[datos.t],
    ...(datos.rol ? { rol: datos.rol } : {}),
    iss: EMISOR_JWT,
    iat: ahora,
    exp: ahora + dias * 86400,
  });
  return `${cabecera}.${carga}.${firmar(cabecera + "." + carga)}`;
}

// Devuelve {t, id, rol} si el JWT es válido, está firmado por este servidor y no venció; si no, null.
export function leerToken(token) {
  try {
    const partes = String(token || "").split(".");
    if (partes.length !== 3) return null;
    const [cabecera, carga, firma] = partes;
    const esperada = firmar(cabecera + "." + carga);
    if (firma.length !== esperada.length || !crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) return null;
    const cab = JSON.parse(Buffer.from(cabecera, "base64url").toString());
    if (cab.alg !== "HS256" || cab.typ !== "JWT") return null;   // rechaza "alg: none" y otros algoritmos
    const d = JSON.parse(Buffer.from(carga, "base64url").toString());
    if (d.iss !== EMISOR_JWT || !(d.exp > Date.now() / 1000)) return null;
    const t = Object.keys(TIPOS).find((k) => TIPOS[k] === d.tipo);
    const id = Number(d.sub);
    if (!t || !Number.isInteger(id)) return null;
    return { t, id, rol: d.rol };
  } catch (e) {
    return null;
  }
}

// Límite de intentos fallidos (evita adivinar claves o PIN): 8 fallos -> espera 15 minutos
const fallos = new Map();
export function bloqueado(clave) {
  const f = fallos.get(clave);
  return !!(f && f.n >= 8 && Date.now() - f.desde < 15 * 60000);
}
export function registrarFallo(clave) {
  const f = fallos.get(clave);
  if (!f || Date.now() - f.desde > 15 * 60000) fallos.set(clave, { n: 1, desde: Date.now() });
  else f.n++;
}
export const limpiarFallos = (clave) => fallos.delete(clave);
