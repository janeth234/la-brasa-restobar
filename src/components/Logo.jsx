import React from "react";
import { EMISOR } from "../data.js";

/* Logo de La Brasa: una llama sobre la parrilla.
   - Si pones tu propio logo (PNG, JPG o SVG) en la carpeta public/ y escribes su nombre en EMISOR.logo
     (src/data.js), se usa ese en lugar de este dibujo.
   - mono = versión en blanco y negro para el ticket impreso. */
export default function Logo({ tam = 44, mono = false, className = "" }) {
  const estilo = { width: tam, height: tam };
  if (EMISOR.logo)
    return <img className={"logo-img " + className} style={estilo} src={EMISOR.logo} alt={EMISOR.nombreComercial} />;

  const fondo = mono ? "#fff" : "#1f1c18";
  const aro = mono ? "#111" : "#f2b705";
  const llama = mono ? "#111" : "#f2b705";
  const centro = mono ? "#fff" : "#c8341f";
  const parrilla = mono ? "#111" : "#f3efe6";
  return (
    <svg className={"logo-img " + className} style={estilo} viewBox="0 0 64 64" role="img" aria-label={EMISOR.nombreComercial}>
      <circle cx="32" cy="32" r="30" fill={fondo} stroke={aro} strokeWidth="3" />
      {/* llama */}
      <path fill={llama} d="M32 9c1 7-5 11-8 17-3 5-2 12 3 15 3 2 7 2 10 0 5-3 6-9 3-15-1 3-3 4-4 4 3-8-1-15-4-21z" />
      <path fill={centro} d="M32.5 26c.5 5-3.5 7-3.5 11 0 3 2 5 4 5s4-2 4-5c0-3-2-4-2-7-1 1-2 1-2.5-4z" />
      {/* parrilla */}
      <g stroke={parrilla} strokeWidth="2.6" strokeLinecap="round">
        <path d="M17 48h30M20 53h24" />
        <path d="M24 46v9M32 46v10M40 46v9" strokeWidth="1.8" />
      </g>
    </svg>
  );
}
