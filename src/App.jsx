import React, { useState, useEffect } from "react";
import { EMISOR, MESAS, ROLES } from "./data.js";
import { usePOS } from "./usePOS.js";
import { useAlertasMozo, SONIDOS } from "./useAlertasMozo.js";
import Logo from "./components/Logo.jsx";
import VistaMozo from "./vistas/Mozo.jsx";
import VistaCocina from "./vistas/Cocina.jsx";
import VistaCaja from "./vistas/Caja.jsx";
import VistaHistorial from "./vistas/Historial.jsx";
import VistaMesasQR from "./vistas/MesasQR.jsx";
import VistaProductos from "./vistas/Productos.jsx";
import VistaCliente, { ElegirMesa } from "./vistas/Cliente.jsx";
import VistaDelivery from "./vistas/Delivery.jsx";
import { PaginaPedido, SeguirPedido } from "./vistas/PedidoWeb.jsx";
import VistaUsuarios from "./vistas/Usuarios.jsx";
import VistaPanel from "./vistas/Panel.jsx";
import ModalTicket from "./components/Ticket.jsx";

/* Rutas por hash:
   #mesa-7  -> carta del cliente de la mesa 7 (lo que abre el QR de la mesa)
   #carta   -> QR general: el cliente elige su mesa y luego ve la carta
   #pedir   -> pedidos por internet (delivery o recojo), se paga al pedir
   #seguir-ABC123 -> seguimiento de un pedido por internet
   #mozo, #cocina, #caja, #delivery, #comprobantes, #productos, #qr, #usuarios -> personal
   Cada usuario entra con su usuario y clave y solo ve las pantallas de su área (ROLES en data.js). */
const VISTAS = [["panel", "Panel"], ["mozo", "Mozo"], ["cocina", "Cocina"], ["caja", "Caja"], ["delivery", "Delivery"], ["comprobantes", "Comprobantes"],
  ["productos", "Carta"], ["qr", "Mesas y QR"], ["usuarios", "Usuarios"]];
// Pestaña donde cada área ve sus alertas
const TAB_ALERTAS = { admin: "mozo", mozo: "mozo", caja: "caja", cocina: "cocina", delivery: "delivery" };
const leerHash = () => window.location.hash.replace("#", "");

export default function App() {
  const [ruta, setRuta] = useState(leerHash());
  const [verTicket, setVerTicket] = useState(null);
  const encontrada = (ruta.match(/^mesa-(\w+)$/) || [])[1];
  const mesaCliente = encontrada && MESAS.includes(encontrada) ? encontrada : null;
  const codigoSeguir = (ruta.match(/^seguir-([A-Za-z0-9]{6})$/) || [])[1];
  const esWeb = ruta === "pedir" || !!codigoSeguir;
  const rol = mesaCliente ? "cliente" : esWeb ? "web" : ruta === "carta" ? "ninguno" : "personal";
  const pos = usePOS({ rol, mesa: mesaCliente });
  const rolUsuario = pos.usuario ? pos.usuario.rol : "mozo";
  const personalListo = rol === "personal" && pos.modo !== "cargando" && !pos.necesitaIngreso;
  const alertas = useAlertasMozo(pos, personalListo, rolUsuario);

  useEffect(() => {
    const f = () => setRuta(leerHash());
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const ir = (r) => { window.location.hash = r; setRuta(r); };

  if (mesaCliente) return <VistaCliente mesa={mesaCliente} pos={pos} onSalir={() => ir("qr")} />;
  if (ruta === "carta") return <ElegirMesa onElegir={(m) => ir("mesa-" + m)} />;
  if (ruta === "pedir") return <PaginaPedido pos={pos} ir={ir} />;
  if (codigoSeguir) return <SeguirPedido pos={pos} codigo={codigoSeguir.toUpperCase()} ir={ir} />;
  if (pos.modo === "cargando") return <div className="ingreso"><p className="vacio">Cargando…</p></div>;
  if (pos.necesitaIngreso) return <Ingreso pos={pos} />;

  const permitidas = ROLES[rolUsuario].vistas;
  const misVistas = VISTAS.filter(([k]) => permitidas.includes(k));
  const vista = permitidas.includes(ruta) ? ruta : permitidas[0];
  const tabAlertas = TAB_ALERTAS[rolUsuario];
  const badges = {
    mozo: tabAlertas === "mozo" ? alertas.alertas.length : 0,
    cocina: pos.comandas.filter((c) => c.comprobanteId && (c.estado === "nuevo" || c.estado === "preparando")).length,
    caja: new Set(pos.comandas.filter((c) => !c.comprobanteId).map((c) => c.mesa)).size,
    delivery: pos.comandas.filter((c) => c.web && (c.estado === "listo" || c.estado === "en_camino")).length,
    comprobantes: pos.comprobantes.length,
  };

  return (
    <div className="app">
      <header className="top no-print">
        <div className="marca">
          <Logo tam={46} />
          <div>
            <strong>{EMISOR.nombreComercial}</strong>
            <small>RUC {EMISOR.ruc}</small>
          </div>
          <span className={"conexion " + pos.modo} title="Estado de la conexión">
            {pos.modo === "servidor" ? "En línea" : pos.modo === "local" ? "Modo demo" : "Conectando…"}
          </span>
        </div>
        <nav className="tabs">
          {misVistas.length > 1 && misVistas.map(([k, label]) => (
            <button key={k} className={vista === k ? "tab on" : "tab"} onClick={() => ir(k)}>
              {label}
              {badges[k] ? <span className="badge">{badges[k]}</span> : null}
            </button>
          ))}
          <span className="sesion-usuario">
            <b>{pos.usuario.nombre}</b><small>{ROLES[rolUsuario].nombre}{pos.usuario.demo ? " · demo" : ""}</small>
          </span>
          <button className={"tab sonido" + (alertas.sonido ? " on-sonido" : "")} onClick={alertas.sonido ? alertas.desactivarSonido : alertas.activarSonido}
            title="Sonido de alertas">{alertas.sonido ? "Sonido: sí" : "Activar sonido"}</button>
          {alertas.sonido && (
            <select className="tono" value={alertas.tono} onChange={(e) => alertas.cambiarTono(e.target.value)} aria-label="Tipo de sonido" title="Elige el sonido (se escucha al elegirlo)">
              {Object.entries(SONIDOS).map(([k, s]) => <option key={k} value={k}>{s.nombre}</option>)}
            </select>
          )}
          <button className="tab" onClick={pos.salir}>Salir</button>
        </nav>
      </header>

      <main className={"no-print" + (vista === "cocina" ? " oscuro" : "")}>
        {vista === "panel" && <VistaPanel pos={pos} />}
        {vista === "mozo" && <VistaMozo pos={pos} alertas={alertas} />}
        {vista === "cocina" && <VistaCocina pos={pos} />}
        {vista === "caja" && <VistaCaja pos={pos} onEmitido={setVerTicket} />}
        {vista === "delivery" && <VistaDelivery pos={pos} />}
        {vista === "comprobantes" && <VistaHistorial pos={pos} onVer={setVerTicket} />}
        {vista === "productos" && <VistaProductos pos={pos} />}
        {vista === "qr" && <VistaMesasQR modo={pos.modo} />}
        {vista === "usuarios" && <VistaUsuarios pos={pos} />}
      </main>

      {vista !== tabAlertas && alertas.alertas.length > 0 && (
        <button className="alerta-flotante no-print" onClick={() => ir(tabAlertas)}>
          <span className="alerta-num">{alertas.alertas.length}</span>
          <span><b>{alertas.alertas[alertas.alertas.length - 1].texto}</b>
            <small>{alertas.alertas.length > 1 ? `y ${alertas.alertas.length - 1} alerta(s) más · ` : ""}Ver alertas</small></span>
        </button>
      )}
      {verTicket && <ModalTicket comp={verTicket} onCerrar={() => setVerTicket(null)} />}
    </div>
  );
}

/* Pantalla de ingreso del personal: cada área entra con su usuario y clave
   (en modo demo se elige el área sin clave) */
function Ingreso({ pos }) {
  const [usuario, setUsuario] = useState("");
  const [clave, setClave] = useState("");
  const [enviando, setEnviando] = useState(false);
  const demo = pos.modo === "local";
  const entrar = async (e) => {
    e.preventDefault();
    setEnviando(true);
    await pos.entrar(usuario.trim().toLowerCase(), clave);
    setEnviando(false);
  };
  return (
    <div className="ingreso">
      <form className="ingreso-caja" onSubmit={entrar}>
        <Logo tam={84} className="logo-ingreso" />
        <h1>{EMISOR.nombreComercial}</h1>
        <p className="vacio">{demo ? "Modo demo: elige un área para ver su pantalla." : "Acceso del personal. Elige tu área y escribe tu clave."}</p>
        <div className="areas">
          {Object.entries(ROLES).map(([k, r]) => (
            <button key={k} type="button" className={"area" + (usuario === k ? " on" : "")}
              onClick={() => (demo ? pos.entrarDemo(k) : setUsuario(k))}>{r.nombre}</button>
          ))}
        </div>
        {!demo && (
          <>
            <label className="campo">
              <span>Usuario</span>
              <input value={usuario} onChange={(e) => setUsuario(e.target.value)} autoComplete="username" autoCapitalize="none" placeholder="ej. caja, mozo1" />
            </label>
            <label className="campo">
              <span>Clave</span>
              <input type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="current-password" />
            </label>
            {pos.errorIngreso && <p className="err">{pos.errorIngreso}</p>}
            <button className="btn primario" type="submit" disabled={enviando || !usuario || !clave}>{enviando ? "Entrando…" : "Entrar"}</button>
          </>
        )}
        <p className="vacio peq">¿Eres cliente? Escanea el QR de tu mesa o pide en <a href="#pedir">Pide por internet</a>.</p>
      </form>
    </div>
  );
}
