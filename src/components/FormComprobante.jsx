import React, { useEffect, useRef, useState } from "react";
import { LIMITE_DNI } from "../data.js";
import { validarRUC, validarDNI } from "../utils.js";

/* Selector Boleta / Factura + campos del cliente.
   datos = { tipo, doc, nombre, direccion }  — lo usan la Caja y el celular del cliente */
export default function FormComprobante({ datos, onChange, total }) {
  const set = (campo, valor) => onChange({ ...datos, [campo]: valor });
  const esFactura = datos.tipo === "factura";

  // Al completar el DNI (8) o el RUC (11) se buscan los datos y se llenan solos
  const [busqueda, setBusqueda] = useState({ estado: "", texto: "" });   // estado: buscando | ok | no | fallo
  const ultimo = useRef(datos); ultimo.current = datos;
  const cambio = useRef(onChange); cambio.current = onChange;
  useEffect(() => {
    const doc = datos.doc;
    const tipo = esFactura ? "ruc" : "dni";
    const listo = esFactura ? doc.length === 11 && validarRUC(doc) : validarDNI(doc);
    setBusqueda({ estado: "", texto: "" });
    if (!listo) return;
    let vigente = true;
    setBusqueda({ estado: "buscando", texto: "Buscando datos…" });
    fetch(`/api/documento?tipo=${tipo}&numero=${doc}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((r) => {
        if (!vigente) return;
        if (!r.disponible) return setBusqueda({ estado: "", texto: "" });          // sin servicio: se escribe a mano
        if (r.fallo) return setBusqueda({ estado: "fallo", texto: "No pudimos consultar ahora. Escribe tus datos." });
        if (!r.encontrado) return setBusqueda({ estado: "no", texto: `No encontramos ese ${esFactura ? "RUC" : "DNI"}. Revisa el número o escribe tus datos.` });
        cambio.current({ ...ultimo.current, nombre: r.nombre, ...(esFactura && r.direccion ? { direccion: r.direccion } : {}) });
        setBusqueda({ estado: r.aviso ? "no" : "ok", texto: r.aviso ? `Datos encontrados, pero ${r.aviso}.` : "Datos encontrados" });
      })
      .catch(() => vigente && setBusqueda({ estado: "", texto: "" }));       // modo demo o sin conexión
    return () => { vigente = false; };
  }, [datos.doc, esFactura]);
  return (
    <div className="form-comp">
      <div className="segmento" role="group" aria-label="Tipo de comprobante">
        <button type="button" className={!esFactura ? "on" : ""} onClick={() => onChange({ ...datos, tipo: "boleta", doc: "" })}>Boleta</button>
        <button type="button" className={esFactura ? "on" : ""} onClick={() => onChange({ ...datos, tipo: "factura", doc: "" })}>Factura (RUC)</button>
      </div>

      <label className="campo">
        <span>{esFactura ? "RUC *" : `DNI ${total > LIMITE_DNI ? "*" : "(opcional)"}`}</span>
        <input inputMode="numeric" maxLength={esFactura ? 11 : 8} value={datos.doc}
          onChange={(e) => set("doc", e.target.value.replace(/\D/g, ""))}
          placeholder={esFactura ? "20XXXXXXXXX" : "8 dígitos"} />
        {esFactura && datos.doc.length === 11 && !validarRUC(datos.doc) && <small className="err">Dígito verificador incorrecto</small>}
        {busqueda.texto && <small className={busqueda.estado === "ok" ? "ok" : busqueda.estado === "buscando" ? "buscando" : "err"} role="status">{busqueda.texto}</small>}
        {esFactura && validarRUC(datos.doc) && !busqueda.texto && <small className="ok">RUC válido</small>}
      </label>
      <label className="campo">
        <span>{esFactura ? "Razón social *" : "Nombre (opcional)"}</span>
        <input value={datos.nombre} onChange={(e) => set("nombre", e.target.value)} />
      </label>
      {esFactura && (
        <label className="campo">
          <span>Dirección fiscal *</span>
          <input value={datos.direccion} onChange={(e) => set("direccion", e.target.value)} />
        </label>
      )}
    </div>
  );
}

export const DATOS_VACIOS = { tipo: "boleta", doc: "", nombre: "", direccion: "" };
