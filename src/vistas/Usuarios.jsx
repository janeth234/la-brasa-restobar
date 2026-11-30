import React, { useState, useEffect } from "react";
import { ROLES } from "../data.js";

/* Pestaña "Usuarios" (solo Administración): cuentas del personal por área */
const VACIO = { id: null, usuario: "", nombre: "", rol: "mozo", clave: "", activo: true };

export default function VistaUsuarios({ pos }) {
  const [lista, setLista] = useState([]);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => { pos.listarUsuarios().then(setLista).catch((e) => setError(e.message)); }, [pos.modo]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const guardar = async () => {
    setError(""); setGuardando(true);
    try {
      setLista(await pos.guardarUsuario(form));
      setAviso(form.id ? `Usuario “${form.usuario}” actualizado` : `Usuario “${form.usuario}” creado`);
      setForm(null);
      setTimeout(() => setAviso(""), 3000);
    } catch (e) { setError(e.message); }
    setGuardando(false);
  };

  return (
    <div className="grid-caja">
      <section className="panel">
        <div className="fila-titulo">
          <h2>Usuarios del personal · {lista.filter((u) => u.activo).length} activos</h2>
          <button className="btn primario corto" onClick={() => { setForm({ ...VACIO }); setError(""); }}>Nuevo usuario</button>
        </div>
        {aviso && <p className="ok">{aviso}</p>}
        {pos.modo === "local" && <p className="alerta">Modo demo: aquí se ven los usuarios de ejemplo. Crear y cambiar claves funciona con el servidor (npm start o Render).</p>}
        <table className="detalle">
          <thead><tr><th>Nombre</th><th>Usuario</th><th>Área</th><th>Estado</th><th></th></tr></thead>
          <tbody>
            {lista.map((u) => (
              <tr key={u.id} className={u.activo ? "" : "inactivo"}>
                <td><b>{u.nombre}</b></td>
                <td>{u.usuario}</td>
                <td><span className={"etiqueta-rol rol-" + u.rol}>{ROLES[u.rol] ? ROLES[u.rol].nombre : u.rol}</span></td>
                <td>{u.activo ? "Activo" : "Desactivado"}</td>
                <td><button className="btn chico" onClick={() => { setForm({ ...u, clave: "" }); setError(""); }}>Editar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <aside className="panel cobro">
        {!form ? (
          <>
            <h2>Accesos por área</h2>
            <ul className="lista-roles">
              {Object.entries(ROLES).map(([k, r]) => (
                <li key={k}><span className={"etiqueta-rol rol-" + k}>{r.nombre}</span>
                  <small>{r.vistas.map((v) => ({ mozo: "Mozo", cocina: "Cocina", caja: "Caja", delivery: "Delivery", comprobantes: "Comprobantes",
                    productos: "Carta", qr: "Mesas y QR", usuarios: "Usuarios" }[v])).join(", ")}</small></li>
              ))}
            </ul>
            <p className="vacio">Crea un usuario por persona (por ejemplo mozo1, mozo2) para saber quién entra. Desactivar un usuario cierra su sesión al instante.</p>
          </>
        ) : (
          <>
            <h2>{form.id ? "Editar usuario" : "Nuevo usuario"}</h2>
            <label className="campo"><span>Nombre *</span>
              <input value={form.nombre} onChange={(e) => set("nombre", e.target.value)} placeholder="Ej.: Rosa Pérez" />
            </label>
            <label className="campo"><span>Usuario * (para ingresar)</span>
              <input value={form.usuario} autoCapitalize="none" onChange={(e) => set("usuario", e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""))} placeholder="Ej.: mozo2" />
            </label>
            <label className="campo"><span>Área *</span>
              <select value={form.rol} onChange={(e) => set("rol", e.target.value)}>
                {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{r.nombre}</option>)}
              </select>
            </label>
            <label className="campo"><span>{form.id ? "Nueva clave (déjala vacía para no cambiarla)" : "Clave * (mínimo 4 caracteres)"}</span>
              <input type="password" value={form.clave} onChange={(e) => set("clave", e.target.value)} autoComplete="new-password" />
            </label>
            <label className="check-linea">
              <input type="checkbox" checked={form.activo} onChange={(e) => set("activo", e.target.checked)} /> Activo (puede ingresar)
            </label>
            {error && <p className="err">{error}</p>}
            <button className="btn primario" disabled={guardando} onClick={guardar}>{guardando ? "Guardando…" : "Guardar"}</button>
            <button className="btn ancho" onClick={() => setForm(null)}>Cancelar</button>
          </>
        )}
        {!form && error && <p className="err">{error}</p>}
      </aside>
    </div>
  );
}
