import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Texto de un solo renglón: si no entra, termina en «…» y, al pasar el mouse (o con el foco del teclado), muestra el
// texto completo en un cartelito. El cartel es propio (los avisos «title» del sistema no se ven en la app) y se dibuja
// sobre toda la pantalla, así no lo recortan las tablas. Si el texto entra completo, no aparece.
// tip: texto del cartel, si tiene que ser distinto del que se ve (p. ej. con más contexto).
// onClick: además es un botón (p. ej. una etiqueta de pago pendiente que abre el registro del pago); label: para lectores.
export default function Ellipsis({ text, tip: tipText = text, className = '', onClick, label }) {
  const ref = useRef(null);
  const [tip, setTip] = useState(null); // { left, top, above }
  const show = () => {
    const el = ref.current;
    if (!el || el.scrollWidth <= el.clientWidth) return; // entra completo: no hace falta
    const r = el.getBoundingClientRect();
    const above = r.bottom + 70 > window.innerHeight; // cerca del borde de abajo: arriba del texto
    setTip({ left: Math.max(8, Math.min(r.left, window.innerWidth - 328)), top: above ? r.top - 6 : r.bottom + 6, above });
  };
  const hide = () => setTip(null);
  return (
    <>
      {onClick
        // botón: el texto se recorta y la flechita «›» (como en las demás etiquetas que son botones) queda siempre visible
        ? <button type="button" className={`ellipsis-btn badge-btn ${className}`} onClick={onClick} aria-label={label} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
            <span ref={ref} className="ellipsis">{text}</span><span aria-hidden>›</span>
          </button>
        : <span ref={ref} className={`ellipsis ${className}`} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>{text}</span>}
      {tip && createPortal(
        <div className={`tooltip ${tip.above ? 'tooltip-above' : ''}`} style={{ left: tip.left, top: tip.top }} role="tooltip">{tipText}</div>,
        document.body,
      )}
    </>
  );
}
