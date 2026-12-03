import React, { useState, useEffect, useCallback } from "react";
import { MESAS, METODOS, EMISOR } from "../data.js";
import { soles, calcularTotales, consolidar, minutosDesde, fechaHora } from "../utils.js";
import { estadoMesa, ESTADOS_MESA, conStock, enVenta, STOCK_BAJO } from "../logica.js";
import { diaPeru, sumarDias } from "../reportes.js";

/* PANEL DE ADMINISTRACIÓN: control de todo el negocio
   - En vivo: mesas, pedidos por cobrar, cocina, deliveries, avisos y stock
   - Ventas: totales por rango de fechas, por método de pago, productos más vendidos, por día y por hora
   - Cierre de caja: arqueo del día (efectivo esperado vs contado) e historial de cierres
   - Bitácora: quién hizo qué y a qué hora */
const SECCIONES = [["vivo", "En vivo"], ["ventas", "Ventas"], ["cierre", "Cierre de caja"], ["bitacora", "Bitácora"]];

export default function VistaPanel({ pos }) {
  const [sec, setSec] = useState("vivo");
  return (
    <div className="panel-admin">
      <nav className="sub-tabs" aria-label="Secciones del panel">
        {SECCIONES.map(([k, t]) => (
          <button key={k} className={"sub-tab" + (sec === k ? " on" : "")} onClick={() => setSec(k)} aria-pressed={sec === k}>{t}</button>
        ))}
      </nav>
      {sec === "vivo" && <EnVivo pos={pos} />}
      {sec === "ventas" && <Ventas pos={pos} />}
      {sec === "cierre" && <Cierre pos={pos} />}
      {sec === "bitacora" && <Bitacora pos={pos} />}
    </div>
  );
}

function Tarjeta({ titulo, valor, detalle, tono }) {
  return (
    <div className={"kpi" + (tono ? " " + tono : "")}>
      <span>{titulo}</span>
      <b>{valor}</b>
      {detalle && <small>{detalle}</small>}
    </div>
  );
}

// Barras horizontales simples (método de pago, productos, origen)
function Barras({ filas, formato = soles }) {
  const max = Math.max(1, ...filas.map((f) => f.valor));
  return (
    <ul className="barras">
      {filas.map((f) => (
        <li key={f.nombre}>
          <span className="b-nombre">{f.nombre}</span>
          <span className="b-pista"><i style={{ width: `${(f.valor / max) * 100}%` }} /></span>
          <span className="b-valor num">{formato(f.valor)}{f.extra ? <small> · {f.extra}</small> : null}</span>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- EN VIVO ---------------- */
function EnVivo({ pos }) {
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 30000); return () => clearInterval(t); }, []);
  const hoy = diaPeru();
  const ventasHoy = pos.comprobantes.filter((c) => diaPeru(c.fecha) === hoy);
  const totalHoy = ventasHoy.reduce((s, c) => s + c.total, 0);
  const porEstado = MESAS.reduce((m, x) => { const e = estadoMesa(pos, x); m[e] = (m[e] || 0) + 1; return m; }, {});
  const porCobrar = pos.comandas.filter((c) => !c.comprobanteId);
  const cocina = pos.comandas.filter((c) => c.comprobanteId);
  const enCocina = (e) => cocina.filter((c) => c.estado === e).length;
  const webActivos = cocina.filter((c) => c.web);
  const espera = cocina.filter((c) => c.estado !== "listo" && c.pagadoEn).map((c) => minutosDesde(c.pagadoEn));
  const esperaMax = espera.length ? Math.max(...espera) : 0;
  const bajos = pos.productos.filter((p) => conStock(p) && p.stock <= STOCK_BAJO);
  const agotados = pos.productos.filter((p) => !enVenta(p));

  return (
    <>
      <div className="kpis">
        <Tarjeta titulo="Ventas de hoy" valor={soles(totalHoy)} detalle={`${ventasHoy.length} comprobante${ventasHoy.length === 1 ? "" : "s"}`} tono="fuerte" />
        <Tarjeta titulo="Mesas ocupadas" valor={`${(porEstado.ocupada || 0) + (porEstado.cancelada || 0)} / ${MESAS.length}`}
          detalle={`${porEstado.libre || 0} libres · ${porEstado.reservada || 0} reservadas`} />
        <Tarjeta titulo="Por cobrar" valor={soles(calcularTotales(consolidar(porCobrar)).total)} detalle={`${porCobrar.length} pedido(s) sin pagar`} tono={porCobrar.length ? "aviso" : ""} />
        <Tarjeta titulo="En cocina" valor={enCocina("nuevo") + enCocina("preparando")} detalle={`${enCocina("listo")} listos para servir`} />
        <Tarjeta titulo="Espera más larga" valor={`${esperaMax} min`} detalle="desde que pagaron" tono={esperaMax >= 25 ? "alerta" : ""} />
        <Tarjeta titulo="Pedidos por internet" valor={webActivos.length} detalle={`${webActivos.filter((c) => c.estado === "en_camino").length} en camino`} />
      </div>

      <div className="grid-panel">
        <section className="panel">
          <h2>Mesas ahora</h2>
          <div className="mesas-vivo">
            {MESAS.map((m) => {
              const e = estadoMesa(pos, m);
              const deuda = calcularTotales(consolidar(pos.porPagarDe(m))).total;
              const desde = pos.mesas && pos.mesas[m] && pos.mesas[m].desde;
              return (
                <div key={m} className={"mv est-" + e}>
                  <b>Mesa {m}</b>
                  <span>{ESTADOS_MESA[e]}</span>
                  {deuda > 0 && <small>Debe {soles(deuda)}</small>}
                  {desde && e !== "libre" && <small>hace {minutosDesde(desde)} min</small>}
                </div>
              );
            })}
          </div>
        </section>
        <section className="panel">
          <h2>Atención</h2>
          <ul className="lista-atencion">
            {pos.solicitudes.map((s) => <li key={s.id} className="aviso">Mesa {s.mesa} {s.tipo === "cuenta" ? "pide la cuenta" : "llama al mozo"} · hace {minutosDesde(s.creado)} min</li>)}
            {cocina.filter((c) => c.estado !== "listo" && minutosDesde(c.pagadoEn) >= 25).map((c) => (
              <li key={c.id} className="alerta">{c.web ? `Web #${c.web.codigo}` : `Mesa ${c.mesa}`} lleva {minutosDesde(c.pagadoEn)} min en cocina</li>
            ))}
            {bajos.map((p) => <li key={p.id} className="aviso">Poco stock: {p.nombre} ({p.stock})</li>)}
            {agotados.length > 0 && <li>Agotados: {agotados.map((p) => p.nombre).join(", ")}</li>}
            {!pos.solicitudes.length && !bajos.length && !agotados.length && espera.every((m) => m < 25) && <li className="ok">Todo en orden.</li>}
          </ul>
        </section>
      </div>
    </>
  );
}

/* ---------------- VENTAS ---------------- */
function rangoRapido(k) {
  const hoy = diaPeru();
  if (k === "hoy") return [hoy, hoy];
  if (k === "ayer") { const a = sumarDias(hoy, -1); return [a, a]; }
  if (k === "7") return [sumarDias(hoy, -6), hoy];
  if (k === "30") return [sumarDias(hoy, -29), hoy];
  if (k === "mes") return [hoy.slice(0, 8) + "01", hoy];
  return [hoy, hoy];
}

function Ventas({ pos }) {
  const [rango, setRango] = useState(rangoRapido("hoy"));
  const [rapido, setRapido] = useState("hoy");
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const cargar = useCallback(async () => {
    setError("");
    try { setDatos(await pos.reporte(rango[0], rango[1])); } catch (e) { setError(e.message); }
  }, [rango[0], rango[1]]);
  useEffect(() => { cargar(); }, [cargar, pos.comprobantes.length]);

  const r = datos && datos.resumen;
  const elegir = (k) => { setRapido(k); setRango(rangoRapido(k)); };
  return (
    <>
      <div className="filtros">
        {[["hoy", "Hoy"], ["ayer", "Ayer"], ["7", "Últimos 7 días"], ["mes", "Este mes"], ["30", "Últimos 30 días"]].map(([k, t]) => (
          <button key={k} className={"chip" + (rapido === k ? " on" : "")} onClick={() => elegir(k)}>{t}</button>
        ))}
        <label className="campo-fecha">Desde <input type="date" value={rango[0]} onChange={(e) => { setRapido(""); setRango([e.target.value, rango[1]]); }} /></label>
        <label className="campo-fecha">Hasta <input type="date" value={rango[1]} onChange={(e) => { setRapido(""); setRango([rango[0], e.target.value]); }} /></label>
      </div>
      {error && <p className="err">{error}</p>}
      {r && (
        <>
          <div className="kpis">
            <Tarjeta titulo="Total vendido" valor={soles(r.total)} detalle={`IGV incluido: ${soles(r.igv)}`} tono="fuerte" />
            <Tarjeta titulo="Comprobantes" valor={r.n} detalle={`${r.porTipo.boleta.n} boletas · ${r.porTipo.factura.n} facturas`} />
            <Tarjeta titulo="Ticket promedio" valor={soles(r.ticket)} detalle="por comprobante" />
            <Tarjeta titulo="Platos y bebidas" valor={r.productos.reduce((s, p) => s + p.cant, 0)} detalle="unidades vendidas" />
          </div>
          {!r.n ? <p className="vacio">No hay ventas en estas fechas.</p> : (
            <div className="grid-panel">
              <section className="panel">
                <h2>Por método de pago</h2>
                <Barras filas={Object.entries(r.porMetodo).map(([m, v]) => ({ nombre: m, valor: v.total, extra: `${v.n} op.` })).sort((a, b) => b.valor - a.valor)} />
                <h2>Por canal</h2>
                <Barras filas={Object.entries(r.porOrigen).map(([m, v]) => ({ nombre: m, valor: v.total, extra: `${v.n}` })).sort((a, b) => b.valor - a.valor)} />
                {r.porDia.length > 1 && (<>
                  <h2>Por día</h2>
                  <Barras filas={r.porDia.map((d) => ({ nombre: d.dia.slice(8) + "/" + d.dia.slice(5, 7), valor: d.total, extra: `${d.n}` }))} />
                </>)}
                <h2>Por hora</h2>
                <Barras filas={r.porHora.map((h) => ({ nombre: `${String(h.hora).padStart(2, "0")}:00`, valor: h.total }))} />
              </section>
              <section className="panel">
                <h2>Productos más vendidos</h2>
                <table className="tabla-admin">
                  <thead><tr><th>#</th><th>Producto</th><th className="num">Cant.</th><th className="num">Importe</th></tr></thead>
                  <tbody>
                    {r.productos.slice(0, 15).map((p, i) => (
                      <tr key={p.id}><td>{i + 1}</td><td>{p.nombre}</td><td className="num">{p.cant}</td><td className="num">{soles(p.total)}</td></tr>
                    ))}
                  </tbody>
                </table>
                <h2>Comprobantes</h2>
                <div className="tabla-scroll">
                  <table className="tabla-admin">
                    <thead><tr><th>Fecha</th><th>Número</th><th>Dónde</th><th>Pago</th><th className="num">Total</th></tr></thead>
                    <tbody>
                      {[...datos.comprobantes].reverse().map((c) => (
                        <tr key={c.id}><td>{fechaHora(c.fecha)}</td><td>{c.numero}</td><td>{c.donde}</td><td>{c.metodo}</td><td className="num">{soles(c.total)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </>
  );
}

/* ---------------- CIERRE DE CAJA ---------------- */
function Cierre({ pos }) {
  const [dia, setDia] = useState(diaPeru());
  const [datos, setDatos] = useState(null);
  const [lista, setLista] = useState([]);
  const [contado, setContado] = useState("");
  const [nota, setNota] = useState("");
  const [msg, setMsg] = useState({ ok: "", err: "" });
  const cargar = useCallback(async () => {
    try {
      setDatos(await pos.reporte(dia, dia));
      setLista((await pos.cierres()).cierres || []);
    } catch (e) { setMsg({ ok: "", err: e.message }); }
  }, [dia]);
  useEffect(() => { cargar(); }, [cargar, pos.comprobantes.length]);

  const r = datos && datos.resumen;
  const esperado = r && r.porMetodo.Efectivo ? r.porMetodo.Efectivo.total : 0;
  const cont = contado === "" ? null : Math.round(Number(contado) * 100) / 100;
  const dif = cont === null ? null : Math.round((cont - esperado) * 100) / 100;

  const guardar = async () => {
    setMsg({ ok: "", err: "" });
    try {
      const j = await pos.guardarCierre({ dia, contado: cont, nota });
      setLista(j.cierres || []); setContado(""); setNota("");
      setMsg({ ok: "Cierre guardado.", err: "" });
    } catch (e) { setMsg({ ok: "", err: e.message }); }
  };

  const imprimir = () => {
    if (!r) return;
    const filas = METODOS.map((m) => `<tr><td>${m}</td><td>${(r.porMetodo[m] || { n: 0 }).n}</td><td class="n">${soles((r.porMetodo[m] || { total: 0 }).total)}</td></tr>`).join("");
    const w = window.open("", "_blank");
    if (!w) return setMsg({ ok: "", err: "Permite las ventanas emergentes para imprimir." });
    w.document.write(`<html><head><title>Cierre de caja ${dia}</title><style>body{font:14px monospace;max-width:320px;margin:16px auto}
      h1{font-size:16px;text-align:center}td{padding:2px 4px}.n{text-align:right}table{width:100%;border-collapse:collapse}hr{border:0;border-top:1px dashed #000}</style></head><body>
      <h1>${EMISOR.nombreComercial}<br>CIERRE DE CAJA</h1><p>RUC ${EMISOR.ruc}<br>Día: ${dia}<br>Impreso: ${fechaHora(new Date().toISOString())}</p><hr>
      <table><tr><td><b>Método</b></td><td><b>Op.</b></td><td class="n"><b>Total</b></td></tr>${filas}</table><hr>
      <p>Boletas: ${r.porTipo.boleta.n} (${soles(r.porTipo.boleta.total)})<br>Facturas: ${r.porTipo.factura.n} (${soles(r.porTipo.factura.total)})</p>
      <p><b>TOTAL DEL DÍA: ${soles(r.total)}</b><br>IGV incluido: ${soles(r.igv)}</p><hr>
      <p>Efectivo esperado: ${soles(esperado)}${cont !== null ? `<br>Efectivo contado: ${soles(cont)}<br>Diferencia: ${dif === 0 ? "cuadra" : (dif > 0 ? "sobra " : "falta ") + soles(Math.abs(dif))}` : ""}</p>
      <br><p>Firma: ______________________</p></body></html>`);
    w.document.close(); w.focus(); w.print();
  };

  return (
    <div className="grid-panel">
      <section className="panel">
        <div className="fila-titulo">
          <h2>Cierre de caja</h2>
          <label className="campo-fecha">Día <input type="date" value={dia} max={diaPeru()} onChange={(e) => setDia(e.target.value)} /></label>
        </div>
        {r && (
          <>
            <table className="tabla-admin">
              <thead><tr><th>Método</th><th className="num">Operaciones</th><th className="num">Total</th></tr></thead>
              <tbody>
                {METODOS.map((m) => (
                  <tr key={m}><td>{m}</td><td className="num">{(r.porMetodo[m] || { n: 0 }).n}</td><td className="num">{soles((r.porMetodo[m] || { total: 0 }).total)}</td></tr>
                ))}
                <tr className="total"><td>Total del día</td><td className="num">{r.n}</td><td className="num">{soles(r.total)}</td></tr>
              </tbody>
            </table>
            <p className="vacio">{r.porTipo.boleta.n} boletas ({soles(r.porTipo.boleta.total)}) · {r.porTipo.factura.n} facturas ({soles(r.porTipo.factura.total)}) · IGV {soles(r.igv)}</p>

            <div className="arqueo">
              <div><span>Efectivo esperado en caja</span><b>{soles(esperado)}</b></div>
              <label className="campo"><span>Efectivo contado (S/)</span>
                <input inputMode="decimal" value={contado} onChange={(e) => setContado(e.target.value.replace(/[^\d.]/g, ""))} placeholder="0.00" />
              </label>
              {dif !== null && (
                <div className={"diferencia " + (dif === 0 ? "cuadra" : dif > 0 ? "sobra" : "falta")}>
                  {dif === 0 ? "La caja cuadra" : dif > 0 ? `Sobra ${soles(dif)}` : `Falta ${soles(-dif)}`}
                </div>
              )}
              <label className="campo"><span>Nota (opcional)</span>
                <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={200} placeholder="Ej.: se pagó al proveedor de gas" />
              </label>
              <div className="botones-stock">
                <button className="btn primario corto" disabled={cont === null} onClick={guardar}>Guardar cierre</button>
                <button className="btn corto" onClick={imprimir}>Imprimir</button>
              </div>
              {msg.ok && <p className="ok">{msg.ok}</p>}
              {msg.err && <p className="err">{msg.err}</p>}
            </div>
          </>
        )}
      </section>
      <section className="panel">
        <h2>Cierres anteriores</h2>
        {!lista.length ? <p className="vacio">Aún no hay cierres guardados.</p> : (
          <table className="tabla-admin">
            <thead><tr><th>Día</th><th>Quién</th><th className="num">Esperado</th><th className="num">Contado</th><th className="num">Dif.</th></tr></thead>
            <tbody>
              {lista.map((c) => {
                const d = Math.round((c.contado - c.esperado) * 100) / 100;
                return (
                  <tr key={c.id} title={c.nota}>
                    <td>{c.dia}</td><td>{c.usuario}</td><td className="num">{soles(c.esperado)}</td><td className="num">{soles(c.contado)}</td>
                    <td className={"num " + (d === 0 ? "" : d > 0 ? "entra" : "sale")}>{d === 0 ? "ok" : (d > 0 ? "+" : "") + d.toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

/* ---------------- BITÁCORA ---------------- */
const AREAS = { admin: "Administración", caja: "Caja", cocina: "Cocina", mozo: "Mozo", delivery: "Delivery" };

function Bitacora({ pos }) {
  const [dia, setDia] = useState(diaPeru());
  const [regs, setRegs] = useState([]);
  const [filtro, setFiltro] = useState("");
  const [area, setArea] = useState("");
  const [error, setError] = useState("");
  const cargar = useCallback(async () => {
    setError("");
    try { setRegs((await pos.bitacora(dia, dia)).registros || []); } catch (e) { setError(e.message); }
  }, [dia]);
  useEffect(() => { cargar(); const t = setInterval(cargar, 15000); return () => clearInterval(t); }, [cargar]);

  const q = filtro.trim().toLowerCase();
  const visibles = regs.filter((b) =>
    (!area || (area === "cliente" ? b.origen === "cliente" : b.rol === area)) &&
    (!q || `${b.detalle} ${b.usuario || ""} ${b.accion}`.toLowerCase().includes(q)));
  return (
    <section className="panel">
      <div className="filtros">
        <label className="campo-fecha">Día <input type="date" value={dia} max={diaPeru()} onChange={(e) => setDia(e.target.value)} /></label>
        <select value={area} onChange={(e) => setArea(e.target.value)} aria-label="Filtrar por área">
          <option value="">Todas las áreas</option>
          {Object.entries(AREAS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          <option value="cliente">Clientes (QR y web)</option>
        </select>
        <input className="buscar" type="search" value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar: mesa 3, B001, stock…" />
        <button className="btn chico" onClick={cargar}>Actualizar</button>
      </div>
      {error && <p className="err">{error}</p>}
      <p className="vacio">{visibles.length} registro(s). Se actualiza sola cada 15 segundos.</p>
      <div className="tabla-scroll alto">
        <table className="tabla-admin">
          <thead><tr><th>Hora</th><th>Quién</th><th>Tipo</th><th>Qué pasó</th></tr></thead>
          <tbody>
            {visibles.map((b) => (
              <tr key={b.id}>
                <td className="num">{new Date(b.fecha).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                <td>{b.usuario ? <>{b.usuario}<small> · {AREAS[b.rol] || b.rol}</small></> : b.origen === "cliente" ? "Cliente" : "Sistema"}</td>
                <td><span className={"etq-acc acc-" + String(b.accion).toLowerCase().replace(/\s+/g, "-")}>{b.accion}</span></td>
                <td>{b.detalle}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
