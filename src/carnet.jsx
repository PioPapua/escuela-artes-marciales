import React, { useEffect, useState } from 'react';
import { Loading, Modal, useUi } from './components/ui.jsx';

// Vista previa de un documento del alumno, con botones para imprimir o guardar en PDF.
// kind: 'ficha' (ficha de inscripción con el carnet en la misma hoja), 'carnet' (solo el carnet) o 'libreta'
// (libreta A6 con los datos y los exámenes; se imprime armada en hojas A4 para cortar, doblar y abrochar).
// extraAction: un botón más al pie (p. ej. «Registrar primer pago» después del alta).
// onPrinted: se llama cuando la impresión terminó bien (la ficha y el carnet quedan marcados como impresos).
export function DocPreview({ studentId, kind, onClose, title, extraAction, onPrinted }) {
  const { notify } = useUi();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [withCard, setWithCard] = useState(true); // ficha: con o sin el carnet en la mitad de abajo
  const [html, setHtml] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setHtml(null);
    window.backend.docHtml({ kind, student_id: studentId, year, withCard, preview: true })
      .then((r) => (r.error ? setError(r.error) : setHtml(r.data)));
  }, [studentId, kind, year, withCard]);

  const run = async (fn, okMsg, extra = {}) => {
    setBusy(true);
    const r = await fn({ kind, student_id: studentId, year, withCard, ...extra });
    setBusy(false);
    if (r.error) notify(r.error, 'error');
    else if (!r.canceled) {
      notify(okMsg);
      if (fn === window.backend.docPrint) onPrinted?.();
    }
  };
  const isFicha = kind === 'ficha';
  const isBooklet = kind === 'libreta';
  // Libreta: una doble página por vez, como un libro electrónico (flechas, botones o tocando cada mitad).
  const [spread, setSpread] = useState(0);
  const spreads = isBooklet && html ? (html.match(/class="spread"/g) || []).length : 0;
  const go = (d) => setSpread((s) => Math.max(0, Math.min(spreads - 1, s + d)));
  useEffect(() => {
    if (!isBooklet) return undefined;
    const onKey = (e) => {
      if (e.target.closest && e.target.closest('input, select, textarea')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(-1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const pagesLabel = (() => {
    if (!spreads) return '';
    const n = 2 * (spreads - 3); // páginas interiores: tapa sola, [interior de tapa | 1], dobles páginas, [n | interior], contratapa
    if (spread === 0) return 'Tapa';
    if (spread === spreads - 1) return 'Contratapa';
    if (spread === 1) return `Página 1 de ${n}`;
    if (spread === spreads - 2) return `Página ${n} de ${n}`;
    return `Páginas ${2 * spread - 2}–${2 * spread - 1} de ${n}`;
  })();
  const frameHtml = isBooklet && html
    ? html.replace('</head>', `<style>.spread{display:none!important}.spread:nth-of-type(${spread + 1}){display:flex!important}</style></head>`)
    : html;

  return (
    <Modal title={title || (isFicha ? 'Ficha de inscripción' : isBooklet ? 'Libreta del alumno' : 'Carnet de alumno')} onClose={onClose} width={isFicha ? 720 : isBooklet ? 900 : 860}>
      {isBooklet ? (
        <p className="muted small booklet-help">
          Libreta de bolsillo (A6, 10,5 × 14,8 cm), 8 páginas. <b>Hojas:</b> una sola hoja A4 en papel común, doble faz girando por
          el borde largo; cortala por la línea punteada del medio y poné la media hoja de abajo dentro de la de arriba.
          <b> Tapa:</b> en papel grueso, de un solo lado; recortá la mitad de arriba. Doblá la tapa al medio, poné las hojas
          adentro y abrochá todo junto.
        </p>
      ) : (
      <div className="toolbar">
        {isFicha && (
          <div className="segmented" role="radiogroup" aria-label="Carnet en la ficha">
            <button type="button" role="radio" aria-checked={withCard} className={withCard ? 'active' : ''} onClick={() => setWithCard(true)}>Con carnet</button>
            <button type="button" role="radio" aria-checked={!withCard} className={!withCard ? 'active' : ''} onClick={() => setWithCard(false)}>Sin carnet</button>
          </div>
        )}
        {(!isFicha || withCard) && <label className="inline">Año del carnet
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[thisYear - 1, thisYear, thisYear + 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>}
        <span className="muted small">
          {isFicha ? (withCard ? 'Se imprime en una sola hoja A4: la ficha completa y, abajo, el carnet para recortar.'
            : 'Se imprime en una hoja A4: la ficha completa en la mitad de arriba, sin el carnet.')
            : 'Se imprime en una hoja A4 a tamaño real (171,2 × 54 mm), para recortar y doblar al medio.'}
        </span>
      </div>
      )}
      {!html ? <Loading error={error} /> : (
        <div className={`doc-stage ${isFicha ? 'doc-a4' : isBooklet ? 'doc-booklet' : 'doc-card'}`}>
          <iframe className="doc-frame" title="Vista previa" srcDoc={frameHtml} sandbox="" />
          {isBooklet && <>
            <button type="button" className="book-turn book-prev" onClick={() => go(-1)} disabled={spread === 0} aria-label="Página anterior" />
            <button type="button" className="book-turn book-next" onClick={() => go(1)} disabled={spread >= spreads - 1} aria-label="Página siguiente" />
          </>}
        </div>
      )}
      {isBooklet && html && (
        <div className="book-nav">
          <button className="btn btn-sm" onClick={() => go(-1)} disabled={spread === 0}>‹ Anterior</button>
          <span className="muted small">{pagesLabel}</span>
          <button className="btn btn-sm" onClick={() => go(1)} disabled={spread >= spreads - 1}>Siguiente ›</button>
        </div>
      )}
      {isBooklet ? (
        <div className="modal-actions booklet-actions">
          <button className="btn" onClick={onClose}>Cerrar</button>
          <span className="booklet-part"><span className="muted small">Tapa (papel grueso):</span>
            <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF de la tapa guardado', { part: 'tapa' })} disabled={!html || busy}>PDF</button>
            <button className="btn" onClick={() => run(window.backend.docPrint, 'Tapa enviada a imprimir', { part: 'tapa' })} disabled={!html || busy}>Imprimir tapa</button></span>
          <span className="booklet-part"><span className="muted small">Hojas:</span>
            <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF de las hojas guardado', { part: 'interior' })} disabled={!html || busy}>PDF</button>
            <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Hojas enviadas a imprimir', { part: 'interior' })} disabled={!html || busy}>Imprimir hojas</button></span>
        </div>
      ) : (
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        {extraAction}
        <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF guardado')} disabled={!html || busy}>Guardar PDF</button>
        <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Enviado a imprimir')} disabled={!html || busy}>Imprimir</button>
      </div>
      )}
    </Modal>
  );
}

// Compatibilidad: vista previa del carnet solo.
export function CarnetPreview({ studentId, onClose }) {
  return <DocPreview studentId={studentId} kind="carnet" onClose={onClose} />;
}
