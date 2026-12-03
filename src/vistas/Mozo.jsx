import React, { useState, useEffect } from "react";
import { MESAS } from "../data.js";
import { soles, calcularTotales, consolidar, minutosDesde, categoriasDe } from "../utils.js";
import { ESTADOS_MESA, estadoMesa, enVenta } from "../logica.js";
import { SONIDOS } from "../useAlertasMozo.js";

/* Vista del mozo: alertas (pedidos listos, pedidos por QR, llamados) y toma de pedidos en mesa */
export default function VistaMozo({ pos, alertas }) {
  const [mesa, setMesa] = useState("1");
  const productos = pos.productos.filter(enVenta);
  const categorias = categoriasDe(productos);
  const [catElegida, setCat] = useState(null);
  const cat = categorias.includes(catElegida) ? catElegida : categorias[0];
  const [carrito, setCarrito] = useState([]);
  const [nota, setNota] = useState("");
  const [aviso, setAviso] = useState("");

  const llamando = new Set(alertas.alertas.map((a) => a.mesa));
  const [errorMesa, setErrorMesa] = useState("");

  // Estado de la mesa elegida: lo que falta cobrar y lo que sigue en cocina
  const est = estadoMesa(pos, mesa);
  const desde = pos.mesas && pos.mesas[mesa] && pos.mesas[mesa].desde;
  const porCobrar = calcularTotales(consolidar(pos.porPagarDe(mesa))).total;
  const enCocina = pos.comandas.filter((c) => c.mesa === mesa && c.comprobanteId).length;
  useEffect(() => setErrorMesa(""), [est, mesa]);   // el aviso de error se borra si la mesa cambia
  const cambiarMesa = async (nuevo) => {
    setErrorMesa("");
    try {
      await pos.estadoMesa(mesa, nuevo);
      setAviso(nuevo === "libre" ? `Mesa ${mesa} liberada: lista para nuevos clientes` : `Mesa ${mesa}: ${ESTADOS_MESA[nuevo].toLowerCase()}`);
      setTimeout(() => setAviso(""), 2500);
    } catch (e) {
      setErrorMesa(e.message);
    }
  };

  const agregar = (p) =>
    setCarrito((c) => {
      const ex = c.find((i) => i.id === p.id);
      if (ex) return c.map((i) => (i.id === p.id ? { ...i, cant: i.cant + 1 } : i));
      return [...c, { id: p.id, nombre: p.nombre, precio: p.precio, cant: 1 }];
    });
  const cambiarCant = (id, d) =>
    setCarrito((c) => c.map((i) => (i.id === id ? { ...i, cant: i.cant + d } : i)).filter((i) => i.cant > 0));

  const enviar = async () => {
    if (!carrito.length) return;
    try { await pos.enviarACocina(mesa, carrito, nota.trim(), "mozo"); }
    catch (e) { setAviso(e.message); setTimeout(() => setAviso(""), 4000); return; }
    setAviso(`Pedido de mesa ${mesa} registrado: pasa a cocina cuando se cobre en caja`);
    setCarrito([]); setNota("");
    setTimeout(() => setAviso(""), 2500);
  };
  const { total } = calcularTotales(carrito);

  return (
    <>
      <section className={"panel-alertas" + (alertas.alertas.length ? " con-alertas" : "")} aria-live="polite">
        <div className="pa-cab">
          <h2>Alertas del mozo {alertas.alertas.length > 0 && <span className="badge">{alertas.alertas.length}</span>}</h2>
          {alertas.sonido
            ? <span className="pa-sonido"><span className="ok">Sonido activado</span>
                <select className="tono-mozo" value={alertas.tono} onChange={(e) => alertas.cambiarTono(e.target.value)} aria-label="Tipo de sonido">
                  {Object.entries(SONIDOS).map(([k, s]) => <option key={k} value={k}>{s.nombre}</option>)}
                </select>
                <button className="btn chico" onClick={alertas.probar}>Probar</button>
                <button className="btn chico" onClick={alertas.desactivarSonido}>Silenciar</button></span>
            : <button className="btn primario corto" onClick={alertas.activarSonido}>Activar alertas con sonido</button>}
        </div>
        {!alertas.alertas.length && <p className="vacio">Sin alertas. Aquí aparecen los pedidos listos para servir, los pedidos nuevos por QR y las mesas que te llaman.</p>}
        {alertas.alertas.map((a) => (
          <article key={a.id} className={"alerta-item tipo-" + a.tipo}>
            <span className="ai-mesa">{a.mesa}</span>
            <span className="ai-txt">
              <b>{a.texto}</b>
              {a.detalle && <small>{a.detalle}</small>}
              <small>hace {minutosDesde(a.desde)} min</small>
            </span>
            <button className={a.tipo === "listo" ? "btn primario corto" : "btn"} onClick={a.hacer}>{a.accion}</button>
          </article>
        ))}
      </section>
      <div className="grid-mozo">
        <section className="panel">
          <h2>Mesas</h2>
          <div className="mesas">
            {MESAS.map((m) => {
              const e = estadoMesa(pos, m);
              return (
                <button key={m} onClick={() => { setMesa(m); setErrorMesa(""); }}
                  className={"mesa est-" + e + (m === mesa ? " sel" : "") + (llamando.has(m) ? " llama" : "")}
                  aria-label={`Mesa ${m}: ${ESTADOS_MESA[e]}`}>
                  {m}<small>{ESTADOS_MESA[e]}</small>
                </button>
              );
            })}
          </div>
          <p className="leyenda">
            <span className="pto libre" /> libre <span className="pto ocupada" /> ocupada
            <span className="pto cancelada" /> cuenta cancelada <span className="pto reservada" /> reservada
            <span className="pto amarillo" /> tiene alerta
          </p>

          <div className={"estado-mesa est-" + est}>
            <div className="em-cab">
              <b>Mesa {mesa} · {ESTADOS_MESA[est]}</b>
              {desde && <small>desde hace {minutosDesde(desde)} min</small>}
            </div>
            {(porCobrar > 0 || enCocina > 0) && (
              <p className="em-info">
                {porCobrar > 0 && <span>Por cobrar: <b>{soles(porCobrar)}</b></span>}
                {enCocina > 0 && <span>{enCocina} pedido{enCocina > 1 ? "s" : ""} en cocina o por servir</span>}
              </p>
            )}
            {est === "cancelada" && <p className="em-info">Ya pagaron toda la cuenta. Cuando se retiren, libera la mesa.</p>}
            <div className="em-botones">
              {est !== "libre" && <button className="btn primario corto" onClick={() => cambiarMesa("libre")}>Liberar mesa</button>}
              {est !== "ocupada" && <button className="btn corto" onClick={() => cambiarMesa("ocupada")}>Ocupar</button>}
              {est !== "reservada" && <button className="btn corto" onClick={() => cambiarMesa("reservada")}>Reservar</button>}
            </div>
            {errorMesa && <p className="err">{errorMesa}</p>}
          </div>

          <h2>Carta</h2>
          <div className="chips">
            {categorias.map((c) => (
              <button key={c} className={c === cat ? "chip on" : "chip"} onClick={() => setCat(c)}>{c}</button>
            ))}
          </div>
          <div className="productos">
            {productos.filter((p) => p.cat === cat).map((p) => (
              <button key={p.id} className="producto" onClick={() => agregar(p)}>
                <span>{p.nombre}</span>
                <b>{soles(p.precio)}</b>
              </button>
            ))}
          </div>
        </section>

        <aside className="panel comanda">
          <h2>Comanda · Mesa {mesa}</h2>
          {!carrito.length && <p className="vacio">Toca un plato de la carta para agregarlo.</p>}
          <ul className="lineas">
            {carrito.map((i) => (
              <li key={i.id}>
                <div className="cant">
                  <button onClick={() => cambiarCant(i.id, -1)} aria-label="Quitar uno">−</button>
                  <span>{i.cant}</span>
                  <button onClick={() => cambiarCant(i.id, 1)} aria-label="Agregar uno">+</button>
                </div>
                <span className="nom">{i.nombre}</span>
                <span className="num">{soles(i.precio * i.cant)}</span>
              </li>
            ))}
          </ul>
          <label className="campo">
            <span>Nota para cocina</span>
            <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej.: término medio, sin cremas" />
          </label>
          <div className="total-linea"><span>Total</span><b>{soles(total)}</b></div>
          <button className="btn primario" disabled={!carrito.length} onClick={enviar}>Registrar pedido</button>
          <p className="vacio peq">Cocina lo prepara cuando el cliente pague en caja.</p>
          {aviso && <p className="ok">{aviso}</p>}
        </aside>
      </div>
    </>
  );
}
