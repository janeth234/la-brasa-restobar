/* Capa de datos del servidor.
   - Si existe la variable DATABASE_URL  -> PostgreSQL (Supabase, Neon, local…)
   - Si no existe                        -> archivo server/datos.json (para practicar sin base de datos)
   Ambas ofrecen lo mismo: cargar(), guardar(), fotoGuardar(), fotoLeer(), fotoBorrar(). */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESTADO_INICIAL } from "../src/logica.js";
import { PRODUCTOS_INICIALES, CATEGORIAS_BASE, MESAS, IGV, DISTRITOS_REPARTO } from "../src/data.js";
import { calcularTotales, montoEnLetras, armarCliente } from "../src/utils.js";
import { cifrarClave } from "./seguridad.js";

// Usuarios que se crean la primera vez (uno por área). Clave inicial: CLAVE_PERSONAL (o 1234).
// Luego Administración cambia cada clave en la pestaña "Usuarios".
const USUARIOS_INICIALES = [
  { usuario: "admin", nombre: "Administración", rol: "admin" },
  { usuario: "caja", nombre: "Caja", rol: "caja" },
  { usuario: "cocina", nombre: "Cocina", rol: "cocina" },
  { usuario: "mozo", nombre: "Mozo", rol: "mozo" },
  { usuario: "delivery", nombre: "Delivery", rol: "delivery" },
];
const claveInicial = () => process.env.CLAVE_PERSONAL || "1234";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const num = (v) => (v === null || v === undefined ? v : Number(v));
const iso = (v) => (v ? new Date(v).toISOString() : v);
const urlFoto = (id, version) => (version > 0 ? `/api/fotos/${encodeURIComponent(id)}?v=${version}` : null);

export async function abrirBaseDeDatos() {
  return process.env.DATABASE_URL ? abrirPostgres(process.env.DATABASE_URL) : abrirArchivo();
}

/* =====================================================================
   PostgreSQL / Supabase — esquema normalizado (3FN), ver schema.sql
   ===================================================================== */
const TIPO_DOC = { DNI: "1", RUC: "6" };                 // catálogo 06 SUNAT
const NOMBRE_DOC = { 1: "DNI", 6: "RUC" };
const SIN_NOMBRE = "CLIENTES VARIOS";
const fotoVersion = "(extract(epoch from clock_timestamp()) * 1000)::bigint";

async function abrirPostgres(url) {
  const { default: pg } = await import("pg");
  const local = /localhost|127\.0\.0\.1/.test(url);
  const pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 5 });

  // Ejecuta varias consultas en una transacción: o se guardan todas o ninguna
  async function transaccion(fn) {
    const cli = await pool.connect();
    try {
      await cli.query("BEGIN");
      const r = await fn((sql, params) => cli.query(sql, params));
      await cli.query("COMMIT");
      return r;
    } catch (e) {
      await cli.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      cli.release();
    }
  }

  /* ---------- escritura de entidades ---------- */
  async function idCategoria(q, nombre) {
    const { rows } = await q(
      `INSERT INTO categorias (nombre, orden) VALUES ($1, (SELECT COALESCE(MAX(orden), 0) + 1 FROM categorias))
       ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id`, [nombre]);
    return rows[0].id;
  }
  async function guardarProducto(q, p) {
    const cat = await idCategoria(q, p.cat);
    const [c1, c2, c3] = (p.arte && p.arte.c) || [];
    await q(
      `INSERT INTO productos (id, categoria_id, nombre, descripcion, precio, disponible, activo, dibujo, color_1, color_2, color_3)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET categoria_id = EXCLUDED.categoria_id, nombre = EXCLUDED.nombre,
         descripcion = EXCLUDED.descripcion, precio = EXCLUDED.precio, disponible = EXCLUDED.disponible,
         activo = TRUE, dibujo = EXCLUDED.dibujo, color_1 = EXCLUDED.color_1, color_2 = EXCLUDED.color_2, color_3 = EXCLUDED.color_3`,
      [p.id, cat, p.nombre, p.desc || "", p.precio, p.disponible !== false, (p.arte && p.arte.forma) || "hamburguesa",
        c1 || null, c2 || null, c3 || null]);
    await q("DELETE FROM producto_etiquetas WHERE producto_id = $1", [p.id]);
    for (const tag of [...new Set((p.tags || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))]) {
      const { rows } = await q("INSERT INTO etiquetas (nombre) VALUES ($1) ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id", [tag]);
      await q("INSERT INTO producto_etiquetas (producto_id, etiqueta_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [p.id, rows[0].id]);
    }
  }
  // Devuelve el id del cliente (lo crea o actualiza); null si no hay documento
  async function guardarCliente(q, c) {
    const tipo = c && TIPO_DOC[c.tipoDoc];
    if (!tipo || !c.doc || c.doc === "-") return null;
    const { rows } = await q(
      `INSERT INTO clientes (tipo_documento, numero_documento, nombre, direccion) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tipo_documento, numero_documento) DO UPDATE SET
         nombre = CASE WHEN EXCLUDED.nombre = '${SIN_NOMBRE}' THEN clientes.nombre ELSE EXCLUDED.nombre END,
         direccion = COALESCE(EXCLUDED.direccion, clientes.direccion)
       RETURNING id`,
      [tipo, c.doc, (c.nombre || SIN_NOMBRE).slice(0, 150), c.direccion || null]);
    return rows[0].id;
  }

  // 1. Crear tablas, catálogos, mesas y la carta inicial (solo la primera vez)
  await pool.query(fs.readFileSync(path.join(DIR, "schema.sql"), "utf8"));
  await transaccion(async (q) => {
    for (const m of MESAS) await q("INSERT INTO mesas (id) VALUES ($1) ON CONFLICT (id) DO NOTHING", [Number(m)]);
    for (const dz of DISTRITOS_REPARTO) await q("INSERT INTO distritos_reparto (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING", [dz]);
    const { rows: [{ u }] } = await q("SELECT count(*)::int AS u FROM usuarios");
    if (u === 0) {
      for (const x of USUARIOS_INICIALES)
        await q("INSERT INTO usuarios (usuario, nombre, rol, clave_hash) VALUES ($1, $2, $3, $4)", [x.usuario, x.nombre, x.rol, cifrarClave(claveInicial())]);
      console.log("  Usuarios creados: admin, caja, cocina, mozo, delivery (clave inicial = CLAVE_PERSONAL o 1234).");
    }
    const { rows: [{ n }] } = await q("SELECT count(*)::int AS n FROM productos");
    if (n === 0) {
      for (const c of CATEGORIAS_BASE) await idCategoria(q, c);
      for (const p of PRODUCTOS_INICIALES) await guardarProducto(q, p);
      console.log(`  Carta inicial cargada en la base de datos (${PRODUCTOS_INICIALES.length} productos).`);
    }
  });

  // Fotos iniciales: si la base de datos aún no tiene ninguna foto, copia las de public/fotos/<id>.jpg
  const { rows: [{ fotos }] } = await pool.query("SELECT count(*)::int AS fotos FROM producto_fotos");
  if (fotos === 0) {
    const carpeta = path.join(DIR, "..", "public", "fotos");
    const { rows: existentes } = await pool.query("SELECT id FROM productos WHERE activo");
    let n = 0;
    for (const { id } of existentes) {
      const archivo = path.join(carpeta, `${id}.jpg`);
      if (!fs.existsSync(archivo)) continue;
      await pool.query(
        `INSERT INTO producto_fotos (producto_id, imagen, tipo_mime, version)
         VALUES ($1, decode($2, 'base64'), 'image/jpeg', ${fotoVersion}) ON CONFLICT (producto_id) DO NOTHING`,
        [id, fs.readFileSync(archivo).toString("base64")]);
      n++;
    }
    if (n) console.log(`  Fotos de la carta cargadas en la base de datos (${n}).`);
  }

  const datosSolicitud = (r) => (r.tipo_comprobante ? {
    tipo: r.tipo_comprobante === "01" ? "factura" : "boleta",
    doc: r.numero_documento || "",
    nombre: r.cliente_nombre && r.cliente_nombre !== SIN_NOMBRE ? r.cliente_nombre : "",
    direccion: r.direccion || "",
  } : null);
  const items = (lista) => (lista || []).map((i) => ({ id: i.id, nombre: i.nombre, precio: num(i.precio), cant: num(i.cant) }));
  const SQL_COMPROBANTES = `
          SELECT v.id, v.serie, v.numero, v.tipo_comprobante, v.fecha_emision, v.mesa_id, v.origen, v.codigo_web, v.tipo_entrega, v.cliente_web_id,
                 v.tipo_documento, v.numero_documento, v.cliente, v.direccion,
                 mp.nombre AS metodo, pg.monto, pg.monto_recibido, pg.numero_operacion,
                 COALESCE((SELECT json_agg(json_build_object('id', d.producto_id, 'nombre', d.descripcion,
                           'precio', d.precio_unitario, 'cant', d.cantidad) ORDER BY d.descripcion)
                           FROM v_comprobante_detalle d WHERE d.comprobante_id = v.id), '[]'::json) AS items
          FROM v_comprobantes v
          LEFT JOIN pagos pg ON pg.comprobante_id = v.id
          LEFT JOIN metodos_pago mp ON mp.id = pg.metodo_pago_id`;
  const mapComprobante = (r) => {
    const its = items(r.items);
    const tot = calcularTotales(its);   // los importes se calculan del detalle (no se guardan)
    return {
      id: r.id, tipo: r.tipo_comprobante === "01" ? "factura" : "boleta", serie: r.serie.trim(),
      numero: String(r.numero).padStart(8, "0"), fecha: iso(r.fecha_emision), mesa: r.mesa_id ? String(r.mesa_id) : null, origen: r.origen,
      ...(r.codigo_web ? { web: { codigo: r.codigo_web.trim(), tipo: r.tipo_entrega, ...(r.cliente_web_id ? { clienteWebId: num(r.cliente_web_id) } : {}) } } : {}),
      cliente: r.numero_documento
        ? { tipoDoc: NOMBRE_DOC[r.tipo_documento], doc: r.numero_documento, nombre: r.cliente, ...(r.direccion ? { direccion: r.direccion } : {}) }
        : { tipoDoc: "-", doc: "-", nombre: SIN_NOMBRE },
      items: its, ...tot, letras: montoEnLetras(tot.total),
      pago: {
        metodo: r.metodo, recibido: num(r.monto_recibido), vuelto: Math.round((num(r.monto_recibido) - num(r.monto)) * 100) / 100,
        ...(r.numero_operacion ? { operacion: r.numero_operacion } : {}),
      },
    };
  };

  return {
    tipo: "PostgreSQL",

    // Lee lo necesario para trabajar: carta, pedidos (por pagar y en cocina), avisos, últimos comprobantes y reseñas
    async cargar() {
      const [prod, com, sol, ser, comp, res, mes, mov] = await Promise.all([
        pool.query(`
          SELECT p.id, c.nombre AS categoria, p.nombre, p.descripcion, p.precio, p.disponible,
                 CASE WHEN p.controla_stock THEN (SELECT COALESCE(SUM(m.cantidad), 0)::int FROM movimientos_stock m WHERE m.producto_id = p.id) END AS stock,
                 p.dibujo, p.color_1, p.color_2, p.color_3, pf.version AS foto_version,
                 COALESCE((SELECT json_agg(e.nombre ORDER BY e.nombre) FROM producto_etiquetas pe
                           JOIN etiquetas e ON e.id = pe.etiqueta_id WHERE pe.producto_id = p.id), '[]'::json) AS tags
          FROM productos p
          JOIN categorias c ON c.id = p.categoria_id
          LEFT JOIN producto_fotos pf ON pf.producto_id = p.id
          WHERE p.activo
          ORDER BY c.orden, p.orden`),
        pool.query(`
          SELECT co.id, co.mesa_id, co.estado, co.origen, co.nota, co.creado, co.comprobante_id, cp.fecha_emision AS pagado_en,
                 pw.codigo AS web_codigo, pw.tipo_entrega, pw.nombre_contacto, pw.telefono, pw.direccion, pw.referencia,
                 dr.nombre AS distrito,
                 COALESCE((SELECT json_agg(json_build_object('id', ci.producto_id, 'nombre', p.nombre,
                           'precio', ci.precio_unitario, 'cant', ci.cantidad) ORDER BY p.nombre)
                           FROM comanda_items ci JOIN productos p ON p.id = ci.producto_id
                           WHERE ci.comanda_id = co.id), '[]'::json) AS items
          FROM comandas co LEFT JOIN comprobantes cp ON cp.id = co.comprobante_id
          LEFT JOIN pedidos_web pw ON pw.id = co.pedido_web_id
          LEFT JOIN distritos_reparto dr ON dr.id = pw.distrito_id
          WHERE co.estado <> 'entregado'      -- pendientes de pago y las que cocina aún no entrega
          ORDER BY co.creado`),
        pool.query(`
          SELECT s.id, s.mesa_id, s.tipo, s.creado, s.tipo_comprobante,
                 cl.numero_documento, cl.nombre AS cliente_nombre, cl.direccion
          FROM solicitudes s LEFT JOIN clientes cl ON cl.id = s.cliente_id ORDER BY s.creado`),
        pool.query("SELECT serie, ultimo_numero FROM series"),
        pool.query(SQL_COMPROBANTES + " ORDER BY v.fecha_emision DESC LIMIT 500"),
        pool.query(`
          SELECT r.id, r.comprobante_id, r.estrellas, r.comentario, r.fecha,
                 (SELECT co.mesa_id FROM comandas co WHERE co.comprobante_id = r.comprobante_id LIMIT 1) AS mesa_id
          FROM resenas r ORDER BY r.fecha DESC LIMIT 500`),
        pool.query("SELECT id, estado, estado_desde FROM mesas WHERE estado <> 'libre'"),
        pool.query(`SELECT m.id, m.producto_id, p.nombre, m.cantidad, m.motivo, m.comprobante_id, m.nota, m.fecha
                    FROM movimientos_stock m JOIN productos p ON p.id = m.producto_id ORDER BY m.fecha DESC, m.id DESC LIMIT 200`),
      ]);

      return {
        ...ESTADO_INICIAL,
        productos: prod.rows.map((r) => ({
          id: r.id, cat: r.categoria, nombre: r.nombre, desc: r.descripcion, precio: num(r.precio), disponible: r.disponible,
          stock: r.stock === null || r.stock === undefined ? null : Number(r.stock),
          arte: { forma: r.dibujo, c: [r.color_1, r.color_2, r.color_3].filter(Boolean) },
          tags: r.tags || [], foto: urlFoto(r.id, num(r.foto_version) || 0),
        })),
        comandas: com.rows.map((r) => ({
          id: r.id, mesa: r.mesa_id ? String(r.mesa_id) : null, estado: r.estado, origen: r.origen, nota: r.nota, creado: iso(r.creado), items: items(r.items),
          ...(r.comprobante_id ? { comprobanteId: r.comprobante_id, pagadoEn: iso(r.pagado_en) } : {}),
          ...(r.web_codigo ? { web: { codigo: r.web_codigo.trim(), tipo: r.tipo_entrega, nombre: r.nombre_contacto, telefono: r.telefono,
            direccion: r.direccion || "", distrito: r.distrito || "", referencia: r.referencia || "" } } : {}),
        })),
        solicitudes: sol.rows.map((r) => ({ id: r.id, mesa: String(r.mesa_id), tipo: r.tipo, datos: datosSolicitud(r), creado: iso(r.creado) })),
        correlativos: Object.fromEntries(ser.rows.map((r) => [r.serie.trim(), num(r.ultimo_numero)])),
        comprobantes: comp.rows.map(mapComprobante),
        movimientos: mov.rows.map((r) => ({ id: "m" + r.id, productoId: r.producto_id, nombre: r.nombre, cantidad: Number(r.cantidad),
          motivo: r.motivo, stock: null, compId: r.comprobante_id, nota: r.nota || "", fecha: iso(r.fecha) })),
        mesas: Object.fromEntries(mes.rows.map((r) => [String(r.id), { estado: r.estado, desde: iso(r.estado_desde) }])),
        resenas: res.rows.map((r) => ({
          id: r.id, mesa: r.mesa_id ? String(r.mesa_id) : null, estrellas: num(r.estrellas), comentario: r.comentario, compId: r.comprobante_id, fecha: iso(r.fecha),
        })),
      };
    },

    // Guarda en la base de datos el efecto de una acción (ver src/logica.js)
    async guardar({ tipo, datos }, despues, resultado) {
      // copia a la tabla mesas el estado que quedó en memoria
      const guardarMesa = (q, m) => {
        const x = (despues.mesas || {})[m];
        return q("UPDATE mesas SET estado = $2, estado_desde = $3 WHERE id = $1 AND estado IS DISTINCT FROM $2",
          [Number(m), x ? x.estado : "libre", x ? x.desde : new Date().toISOString()]);
      };
      // anota en la base los movimientos de stock que hizo esta acción
      const guardarMovs = async (q) => {
        for (const m of despues.ultimosMovs || [])
          await q("INSERT INTO movimientos_stock (producto_id, cantidad, motivo, comprobante_id, nota, fecha) VALUES ($1, $2, $3, $4, $5, $6)",
            [m.productoId, m.cantidad, m.motivo, m.compId || null, m.nota || null, m.fecha]);
      };
      await transaccion(async (q) => {
        switch (tipo) {
          case "enviarACocina": {
            const c = resultado;
            await q("INSERT INTO comandas (id, mesa_id, estado, origen, nota, creado) VALUES ($1, $2, $3, $4, $5, $6)",
              [c.id, Number(c.mesa), c.estado, c.origen, c.nota, c.creado]);
            for (const i of c.items)
              await q("INSERT INTO comanda_items (comanda_id, producto_id, cantidad, precio_unitario) VALUES ($1, $2, $3, $4)",
                [c.id, i.id, i.cant, i.precio]);
            await guardarMesa(q, c.mesa);
            break;
          }
          case "cambiarEstado":
            await q("UPDATE comandas SET estado = $2, actualizado = now() WHERE id = $1", [datos.id, datos.estado]);
            break;
          case "solicitar": {
            const s = despues.solicitudes.find((x) => x.mesa === datos.mesa && x.tipo === datos.tipo);
            let tipoComp = null, clienteId = null;
            if (s.datos) {
              tipoComp = s.datos.tipo === "factura" ? "01" : "03";
              clienteId = await guardarCliente(q, armarCliente({ tipo: "boleta", doc: "", nombre: "", direccion: "", ...s.datos }));
            }
            await q("DELETE FROM solicitudes WHERE mesa_id = $1 AND tipo = $2", [Number(s.mesa), s.tipo]);
            await q("INSERT INTO solicitudes (id, mesa_id, tipo, tipo_comprobante, cliente_id, creado) VALUES ($1, $2, $3, $4, $5, $6)",
              [s.id, Number(s.mesa), s.tipo, tipoComp, clienteId, s.creado]);
            break;
          }
          case "atender":
            await q("DELETE FROM solicitudes WHERE id = $1", [datos.id]);
            break;
          case "emitir": {
            const c = resultado;
            const mesa = Number(c.mesa);
            await q("UPDATE series SET ultimo_numero = $2 WHERE serie = $1", [c.serie, Number(c.numero)]);
            const clienteId = await guardarCliente(q, c.cliente);
            await q(`INSERT INTO comprobantes (id, serie, numero, fecha_emision, cliente_id, tasa_igv, origen)
                     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [c.id, c.serie, Number(c.numero), c.fecha, clienteId, IGV, c.origen === "qr" ? "qr" : "caja"]);
            await q("UPDATE comandas SET comprobante_id = $1, actualizado = now() WHERE mesa_id = $2 AND comprobante_id IS NULL", [c.id, mesa]);
            await q(`INSERT INTO pagos (comprobante_id, metodo_pago_id, monto, monto_recibido, numero_operacion)
                     VALUES ($1, (SELECT id FROM metodos_pago WHERE nombre = $2), $3, $4, $5)`,
              [c.id, c.pago.metodo, c.total, c.pago.recibido, c.pago.operacion || null]);
            await q("DELETE FROM solicitudes WHERE mesa_id = $1", [mesa]);
            await guardarMesa(q, c.mesa);
            await guardarMovs(q);
            break;
          }
          case "disponibilidad":
            await q("UPDATE productos SET disponible = $2 WHERE id = $1", [datos.id, !!datos.disponible]);
            break;
          case "stock": {
            const p = despues.productos.find((x) => x.id === datos.id);
            await q("UPDATE productos SET controla_stock = $2 WHERE id = $1", [datos.id, !!p && p.stock !== null && p.stock !== undefined]);
            await guardarMovs(q);
            break;
          }
          case "estadoMesa":
            await guardarMesa(q, String(datos.mesa));
            if (datos.estado === "libre") await q("DELETE FROM solicitudes WHERE mesa_id = $1", [Number(datos.mesa)]);
            break;
          case "pedidoWeb": {
            const { comprobante: c, comanda: co } = resultado;
            const w = co.web;
            await q("UPDATE series SET ultimo_numero = $2 WHERE serie = $1", [c.serie, Number(c.numero)]);
            const clienteId = await guardarCliente(q, c.cliente);
            await q(`INSERT INTO comprobantes (id, serie, numero, fecha_emision, cliente_id, tasa_igv, origen)
                     VALUES ($1, $2, $3, $4, $5, $6, 'web')`, [c.id, c.serie, Number(c.numero), c.fecha, clienteId, IGV]);
            await q(`INSERT INTO pagos (comprobante_id, metodo_pago_id, monto, monto_recibido, numero_operacion)
                     VALUES ($1, (SELECT id FROM metodos_pago WHERE nombre = $2), $3, $4, $5)`,
              [c.id, c.pago.metodo, c.total, c.pago.recibido, c.pago.operacion || null]);
            const pwId = "w" + co.id;
            await q(`INSERT INTO pedidos_web (id, codigo, tipo_entrega, nombre_contacto, telefono, distrito_id, direccion, referencia, cliente_web_id, creado)
                     VALUES ($1, $2, $3, $4, $5, (SELECT id FROM distritos_reparto WHERE nombre = $6), $7, $8, $9, $10)`,
              [pwId, w.codigo, w.tipo, w.nombre, w.telefono, w.distrito || null, w.direccion || null, w.referencia || null, w.clienteWebId || null, co.creado]);
            await q(`INSERT INTO comandas (id, mesa_id, pedido_web_id, estado, origen, nota, creado, comprobante_id)
                     VALUES ($1, NULL, $2, 'nuevo', 'web', $3, $4, $5)`, [co.id, pwId, co.nota, co.creado, c.id]);
            for (const i of co.items)
              await q("INSERT INTO comanda_items (comanda_id, producto_id, cantidad, precio_unitario) VALUES ($1, $2, $3, $4)",
                [co.id, i.id, i.cant, i.precio]);
            await guardarMovs(q);
            break;
          }
          case "calificar": {
            const r = despues.resenas[0];
            if (!r.compId) throw new Error("La reseña debe estar asociada a un comprobante.");
            await q("INSERT INTO resenas (id, comprobante_id, estrellas, comentario, fecha) VALUES ($1, $2, $3, $4, $5)",
              [r.id, r.compId, r.estrellas, r.comentario || null, r.fecha]);
            break;
          }
          case "guardarProducto":
            await guardarProducto(q, resultado);
            break;
          case "eliminarProducto":   // baja lógica: el historial de ventas sigue apuntando al producto
            await q("UPDATE productos SET activo = FALSE, disponible = FALSE WHERE id = $1", [datos.id]);
            await q("DELETE FROM producto_fotos WHERE producto_id = $1", [datos.id]);
            break;
          case "reiniciar":
            // el inventario queda con el stock actual (un solo ajuste por producto), sin el historial de ventas borradas
            await q("DELETE FROM movimientos_stock");
            for (const pr of despues.productos)
              if (pr.stock > 0) await q("INSERT INTO movimientos_stock (producto_id, cantidad, motivo, nota) VALUES ($1, $2, 'ajuste', 'stock al reiniciar')", [pr.id, pr.stock]);
            await q("DELETE FROM resenas");
            await q("DELETE FROM solicitudes");
            await q("DELETE FROM comandas");          // borra también comanda_items (CASCADE)
            await q("DELETE FROM pedidos_web");
            await q("DELETE FROM comprobantes");      // borra también pagos (CASCADE)
            // conserva los clientes que tienen cuenta web (sus datos de boleta/factura guardados)
            await q("DELETE FROM clientes WHERE id NOT IN (SELECT cliente_id FROM clientes_web WHERE cliente_id IS NOT NULL)");
            await q("UPDATE series SET ultimo_numero = 0");
            await q("UPDATE mesas SET estado = 'libre', estado_desde = now()");
            break;
          default:
            throw new Error("Acción sin guardar: " + tipo);
        }
      });
    },

    /* ---------- control de administración ---------- */
    // comprobantes emitidos entre dos instantes (para reportes y cierre de caja)
    async ventas(inicio, fin) {
      const { rows } = await pool.query(SQL_COMPROBANTES + " WHERE v.fecha_emision >= $1 AND v.fecha_emision < $2 ORDER BY v.fecha_emision", [inicio, fin]);
      return rows.map(mapComprobante);
    },
    async registrar(b) {
      await pool.query("INSERT INTO bitacora (fecha, usuario_id, origen, accion, detalle) VALUES ($1, $2, $3, $4, $5)",
        [b.fecha || new Date().toISOString(), b.usuarioId || null, b.origen, String(b.accion).slice(0, 20), String(b.detalle).slice(0, 300)]);
    },
    async bitacora(inicio, fin, limite = 500) {
      const { rows } = await pool.query(`
        SELECT b.id, b.fecha, b.origen, b.accion, b.detalle, u.nombre AS usuario, u.rol
        FROM bitacora b LEFT JOIN usuarios u ON u.id = b.usuario_id
        WHERE b.fecha >= $1 AND b.fecha < $2 ORDER BY b.fecha DESC, b.id DESC LIMIT $3`, [inicio, fin, limite]);
      return rows.map((r) => ({ id: String(r.id), fecha: iso(r.fecha), origen: r.origen, accion: r.accion, detalle: r.detalle, usuario: r.usuario || null, rol: r.rol || null }));
    },
    async guardarCierre(c) {
      const { rows } = await pool.query(
        "INSERT INTO cierres_caja (dia, usuario_id, efectivo_contado, nota) VALUES ($1, $2, $3, $4) RETURNING id",
        [c.dia, c.usuarioId, c.contado, c.nota || null]);
      return num(rows[0].id);
    },
    async cierres(limite = 60) {
      const { rows } = await pool.query("SELECT * FROM v_cierres_caja ORDER BY dia DESC, creado DESC LIMIT $1", [limite]);
      return rows.map((r) => ({ id: num(r.id), dia: String(r.dia instanceof Date ? r.dia.toISOString() : r.dia).slice(0, 10), usuario: r.usuario,
        contado: num(r.efectivo_contado), esperado: num(r.efectivo_esperado), nota: r.nota || "", creado: iso(r.creado) }));
    },

    /* ---------- usuarios del personal ---------- */
    async cargarUsuarios() {
      const { rows } = await pool.query("SELECT id, usuario, nombre, rol, clave_hash, activo FROM usuarios ORDER BY id");
      return rows.map((r) => ({ id: num(r.id), usuario: r.usuario, nombre: r.nombre, rol: r.rol, claveHash: r.clave_hash, activo: r.activo }));
    },
    async guardarUsuario(u) {
      if (u.id) {
        await pool.query(
          `UPDATE usuarios SET usuario = $2, nombre = $3, rol = $4, activo = $5, clave_hash = COALESCE($6, clave_hash) WHERE id = $1`,
          [u.id, u.usuario, u.nombre, u.rol, u.activo, u.claveHash || null]);
        return u.id;
      }
      const { rows } = await pool.query(
        "INSERT INTO usuarios (usuario, nombre, rol, clave_hash, activo) VALUES ($1, $2, $3, $4, $5) RETURNING id",
        [u.usuario, u.nombre, u.rol, u.claveHash, u.activo !== false]);
      return num(rows[0].id);
    },

    /* ---------- cuentas de clientes web ---------- */
    async cargarClientesWeb() {
      const { rows } = await pool.query(`
        SELECT cw.id, cw.telefono, cw.nombre, cw.pin_hash, cw.direccion, cw.referencia, cw.tipo_comprobante,
               d.nombre AS distrito, cl.numero_documento, cl.nombre AS cl_nombre, cl.direccion AS cl_direccion
        FROM clientes_web cw
        LEFT JOIN distritos_reparto d ON d.id = cw.distrito_id
        LEFT JOIN clientes cl ON cl.id = cw.cliente_id`);
      return rows.map((r) => ({
        id: num(r.id), telefono: r.telefono, nombre: r.nombre, pinHash: r.pin_hash,
        distrito: r.distrito || "", direccion: r.direccion || "", referencia: r.referencia || "",
        comp: r.tipo_comprobante ? { tipo: r.tipo_comprobante === "01" ? "factura" : "boleta", doc: r.numero_documento || "",
          nombre: r.cl_nombre && r.cl_nombre !== SIN_NOMBRE ? r.cl_nombre : "", direccion: r.cl_direccion || "" } : null,
      }));
    },
    async guardarClienteWeb(c) {
      return transaccion(async (q) => {
        const comp = c.comp || null;
        const clienteId = comp ? await guardarCliente(q, armarCliente({ tipo: "boleta", doc: "", nombre: "", direccion: "", ...comp })) : null;
        const { rows } = await q(
          `INSERT INTO clientes_web (telefono, nombre, pin_hash, distrito_id, direccion, referencia, tipo_comprobante, cliente_id)
           VALUES ($1, $2, $3, (SELECT id FROM distritos_reparto WHERE nombre = $4), $5, $6, $7, $8)
           ON CONFLICT (telefono) DO UPDATE SET nombre = EXCLUDED.nombre, distrito_id = EXCLUDED.distrito_id,
             direccion = EXCLUDED.direccion, referencia = EXCLUDED.referencia,
             tipo_comprobante = EXCLUDED.tipo_comprobante, cliente_id = EXCLUDED.cliente_id
           RETURNING id`,
          [c.telefono, c.nombre, c.pinHash, c.distrito || null, c.direccion || null, c.referencia || null,
            comp ? (comp.tipo === "factura" ? "01" : "03") : null, clienteId]);
        return num(rows[0].id);
      });
    },

    async fotoGuardar(id, base64, mime) {
      const { rows } = await pool.query(
        `INSERT INTO producto_fotos (producto_id, imagen, tipo_mime, version) VALUES ($1, decode($2, 'base64'), $3, ${fotoVersion})
         ON CONFLICT (producto_id) DO UPDATE SET imagen = EXCLUDED.imagen, tipo_mime = EXCLUDED.tipo_mime, version = ${fotoVersion}
         RETURNING version`, [id, base64, mime]);
      return urlFoto(id, num(rows[0].version));
    },
    async fotoLeer(id) {
      const { rows } = await pool.query(
        "SELECT encode(imagen, 'base64') AS b64, tipo_mime FROM producto_fotos WHERE producto_id = $1", [id]);
      return rows.length ? { buffer: Buffer.from(rows[0].b64, "base64"), mime: rows[0].tipo_mime } : null;
    },
    async fotoBorrar(id) {
      await pool.query("DELETE FROM producto_fotos WHERE producto_id = $1", [id]);
    },
  };
}

/* =====================================================================
   Archivo JSON (sin base de datos) — solo para practicar en tu PC
   ===================================================================== */
function abrirArchivo() {
  const archivo = path.join(DIR, "datos.json");
  const carpetaFotos = path.join(DIR, "fotos");
  let ultimo;
  try { ultimo = { ...ESTADO_INICIAL, ...JSON.parse(fs.readFileSync(archivo, "utf8")) }; } catch (e) { ultimo = { ...ESTADO_INICIAL }; }
  if (!ultimo.productos.length) ultimo.productos = PRODUCTOS_INICIALES;
  const escribir = (s) => fs.writeFileSync(archivo, JSON.stringify(s, null, 1));
  const archivoCuentas = path.join(DIR, "cuentas.json");
  let cuentas;
  try { cuentas = { usuarios: [], clientesWeb: [], ...JSON.parse(fs.readFileSync(archivoCuentas, "utf8")) }; } catch (e) { cuentas = { usuarios: [], clientesWeb: [] }; }
  const escribirCuentas = () => fs.writeFileSync(archivoCuentas, JSON.stringify(cuentas, null, 1));
  const archivoControl = path.join(DIR, "control.json");
  let control;
  try { control = { bitacora: [], cierres: [], ...JSON.parse(fs.readFileSync(archivoControl, "utf8")) }; } catch (e) { control = { bitacora: [], cierres: [] }; }
  const escribirControl = () => fs.writeFileSync(archivoControl, JSON.stringify(control));
  const ruta = (id) => path.join(carpetaFotos, id.replace(/[^\w-]/g, "_"));
  return {
    tipo: "archivo server/datos.json (sin base de datos)",
    async cargar() { return ultimo; },
    async guardar(_accion, despues) { ultimo = despues; escribir(despues); },
    async fotoGuardar(id, base64, mime) {
      fs.mkdirSync(carpetaFotos, { recursive: true });
      fs.writeFileSync(ruta(id), Buffer.from(base64, "base64"));
      fs.writeFileSync(ruta(id) + ".tipo", mime);
      return `/api/fotos/${encodeURIComponent(id)}?v=${Date.now()}`;
    },
    async fotoLeer(id) {
      try { return { buffer: fs.readFileSync(ruta(id)), mime: fs.readFileSync(ruta(id) + ".tipo", "utf8") }; } catch (e) { return null; }
    },
    async fotoBorrar(id) { fs.rmSync(ruta(id), { force: true }); fs.rmSync(ruta(id) + ".tipo", { force: true }); },
    // el estado completo (con las URLs de fotos) se guarda tras cada cambio
    async guardarTodo(s) { ultimo = s; escribir(s); },

    // usuarios y cuentas de clientes (archivo aparte: no se envía a las pantallas)
    async cargarUsuarios() {
      if (!cuentas.usuarios.length) {
        cuentas.usuarios = USUARIOS_INICIALES.map((x, i) => ({ id: i + 1, ...x, claveHash: cifrarClave(claveInicial()), activo: true }));
        escribirCuentas();
        console.log("  Usuarios creados: admin, caja, cocina, mozo, delivery (clave inicial = CLAVE_PERSONAL o 1234).");
      }
      return cuentas.usuarios;
    },
    async guardarUsuario(u) {
      if (u.id) cuentas.usuarios = cuentas.usuarios.map((x) => (x.id === u.id ? { ...x, ...u, claveHash: u.claveHash || x.claveHash } : x));
      else { u = { ...u, id: Math.max(0, ...cuentas.usuarios.map((x) => x.id)) + 1 }; cuentas.usuarios.push(u); }
      escribirCuentas();
      return u.id;
    },
    async cargarClientesWeb() { return cuentas.clientesWeb; },
    // control de administración (archivo server/control.json)
    async ventas(inicio, fin) { return (ultimo.comprobantes || []).filter((c) => c.fecha >= inicio && c.fecha < fin).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)); },
    async registrar(b) {
      control.bitacora.unshift({ id: String(Date.now()) + Math.random().toString(36).slice(2, 6), fecha: b.fecha || new Date().toISOString(),
        usuarioId: b.usuarioId || null, origen: b.origen, accion: b.accion, detalle: String(b.detalle).slice(0, 300) });
      control.bitacora = control.bitacora.slice(0, 3000);
      escribirControl();
    },
    async bitacora(inicio, fin, limite = 500) {
      const nombre = (id) => cuentas.usuarios.find((u) => u.id === id) || {};
      return control.bitacora.filter((b) => b.fecha >= inicio && b.fecha < fin).slice(0, limite)
        .map((b) => ({ ...b, usuario: b.usuarioId ? nombre(b.usuarioId).nombre : null, rol: b.usuarioId ? nombre(b.usuarioId).rol : null }));
    },
    async guardarCierre(c) {
      const id = Math.max(0, ...control.cierres.map((x) => x.id)) + 1;
      control.cierres.unshift({ id, ...c, creado: new Date().toISOString() });
      escribirControl();
      return id;
    },
    async cierres(limite = 60) {
      const efectivo = (dia) => (ultimo.comprobantes || []).filter((c) => c.pago && c.pago.metodo === "Efectivo" &&
        new Date(c.fecha).toLocaleDateString("en-CA", { timeZone: "America/Lima" }) === dia).reduce((s, c) => s + c.total, 0);
      const nombre = (id) => (cuentas.usuarios.find((u) => u.id === id) || {}).nombre || "";
      return control.cierres.slice(0, limite).map((c) => ({ id: c.id, dia: c.dia, usuario: nombre(c.usuarioId), contado: c.contado,
        esperado: Math.round(efectivo(c.dia) * 100) / 100, nota: c.nota || "", creado: c.creado }));
    },
    async guardarClienteWeb(c) {
      const ex = cuentas.clientesWeb.find((x) => x.telefono === c.telefono);
      if (ex) Object.assign(ex, c, { id: ex.id, pinHash: ex.pinHash });
      else cuentas.clientesWeb.push({ ...c, id: Math.max(0, ...cuentas.clientesWeb.map((x) => x.id)) + 1 });
      escribirCuentas();
      return (ex || cuentas.clientesWeb[cuentas.clientesWeb.length - 1]).id;
    },
  };
}
