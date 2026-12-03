import React from "react";

/* Ícono del asistente (bot): una burbuja de chat con carita sonriente y un tenedor.
   Dibujado con código para que se vea nítido en cualquier tamaño y use los colores de la página. */
export default function IconoAsistente({ tam = 40 }) {
  return (
    <span className="bot-avatar" style={{ width: tam, height: tam }} aria-hidden="true">
      <svg viewBox="0 0 48 48" width={tam * 0.72} height={tam * 0.72}>
        {/* burbuja */}
        <rect x="5" y="7" width="32" height="28" rx="9" fill="none" stroke="currentColor" strokeWidth="3.4" />
        {/* carita */}
        <circle cx="16" cy="19" r="2" fill="currentColor" />
        <circle cx="26" cy="19" r="2" fill="currentColor" />
        <path d="M16.5 25.5q4.5 4 9 0" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        {/* tenedor */}
        <g stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" fill="none">
          <path d="M33 30v6a5 5 0 0 0 10 0v-6" />
          <path d="M38 30v7" />
          <path d="M38 41v5" />
        </g>
      </svg>
    </span>
  );
}
