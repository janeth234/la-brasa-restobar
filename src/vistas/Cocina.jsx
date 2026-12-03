import React, { useState, useEffect } from "react";
import { categoriasDe } from "../utils.js";
import { conStock } from "../logica.js";

const reloj = (iso) => {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
};

/* Pantalla de cocina (KDS): solo llegan las comandas YA PAGADAS (mozo o QR).
   El cronómetro cuenta desde el pago. */
export default function VistaCocina({ pos }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const columnas = [
    ["nuevo", "Nuevas", "Empezar", "preparando"],
    ["preparando", "En preparación", "Listo", "listo"],
    ["listo", "Listas para servir", "Entregado", "entregado"],
  ];
  return (
    <>
    <div className="kds">
      {columnas.map(([estado, titulo, accion, siguiente]) => {
        const lista = pos.comandas.filter((c) => c.comprobanteId && c.estado === estado);
        return (
          <section key={estado} className={"col col-" + estado}>
            <h2>{titulo} <span className="badge">{lista.length}</span></h2>
            {!lista.length && <p className="vacio">Sin comandas</p>}
            {lista.map((c) => {
              const desde = c.pagadoEn || c.creado;
              const tarde = (Date.now() - new Date(desde).getTime()) / 60000 >= 15 && estado !== "listo";
              return (
                <article key={c.id} className={"ticket-cocina" + (tarde ? " tarde" : "")}>
                  <header>
                    <b>{c.web ? `${c.web.tipo === "delivery" ? "Delivery" : "Recojo"} #${c.web.codigo}` : `Mesa ${c.mesa}`}</b>
                    <span className="reloj">{reloj(desde)}</span>
                  </header>
                  <p className="origen">Pagado · {c.web ? "pedido por internet" : c.origen === "qr" ? "pedido por QR" : "tomado por el mozo"}</p>
                  <ul>
                    {c.items.map((i) => (
                      <li key={i.id}><b>{i.cant}×</b> {i.nombre}</li>
                    ))}
                  </ul>
                  {c.nota && <p className="nota">Nota: {c.nota}</p>}
                  {estado === "listo" && c.web && c.web.tipo === "delivery"
                    ? <button className="btn" onClick={() => pos.cambiarEstado(c.id, "en_camino")}>Despachar (en camino)</button>
                    : <button className="btn" onClick={() => pos.cambiarEstado(c.id, siguiente)}>{accion}</button>}
                </article>
              );
            })}
          </section>
        );
      })}
    </div>
    <PanelDisponibilidad pos={pos} />
    </>
  );
}

/* Disponibilidad de platos: cocina marca lo que se acabó y desaparece al instante
   de la carta del QR, del mozo, del pedido por internet y del bot */
function PanelDisponibilidad({ pos }) {
  const [abierto, setAbierto] = useState(false);
  const [error, setError] = useState("");
  const agotados = pos.productos.filter((p) => !p.disponible || p.stock === 0);
  const cambiar = async (p) => {
    setError("");
    try { await pos.disponibilidad(p.id, !p.disponible); } catch (e) { setError(e.message); }
  };
  return (
    <section className="panel disponibilidad">
      <div className="fila-titulo">
        <h2>Disponibilidad de platos {agotados.length > 0 && <span className="badge">{agotados.length} agotados</span>}</h2>
        <button className="btn chico" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>{abierto ? "Ocultar" : "Marcar agotados"}</button>
      </div>
      {!abierto && (agotados.length
        ? <p className="vacio">Agotados ahora: {agotados.map((p) => p.nombre).join(", ")}</p>
        : <p className="vacio">Todos los platos están disponibles. Si algo se acaba, márcalo aquí y desaparece de la carta al instante.</p>)}
      {error && <p className="err">{error}</p>}
      {abierto && categoriasDe(pos.productos).map((c) => (
        <div key={c} className="disp-grupo">
          <h3>{c}</h3>
          <div className="disp-lista">
            {pos.productos.filter((p) => p.cat === c).map((p) => {
              const sinStock = conStock(p) && p.stock === 0;
              return (
                <button key={p.id} className={"disp-item" + (p.disponible && !sinStock ? " on" : "")} onClick={() => cambiar(p)}
                  aria-pressed={p.disponible} title={sinStock ? "Sin stock: Administración debe reponerlo" : ""}>
                  <span>{p.nombre}</span>
                  <b>{sinStock ? "Sin stock" : p.disponible ? "Disponible" : "Agotado"}</b>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
