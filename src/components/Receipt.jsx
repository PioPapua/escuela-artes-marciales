import React, { useEffect, useState } from 'react';
import { Loading, Modal, useUi } from './ui.jsx';

const EXT_BY_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'application/pdf': 'pdf' };

// Carga el comprobante guardado ({ type, url }); url es null en los PDF (se abren con otro programa).
function useReceipt(name) {
  const [r, setR] = useState(null);
  useEffect(() => {
    setR(null);
    if (!name) return undefined;
    let alive = true;
    window.backend.getReceipt(name).then((x) => alive && setR(x.error ? { error: x.error } : x.data));
    return () => { alive = false; };
  }, [name]);
  return r;
}

// Campo del formulario de pago: elegir archivo (abre en el Escritorio), arrastrar y soltar, o pegar (Ctrl+V).
export function ReceiptField({ value, onChange }) {
  const { notify } = useUi();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState(false);
  const receipt = useReceipt(value);

  const done = (r) => {
    setBusy(false);
    if (r.error) notify(r.error, 'error');
    else if (!r.canceled) onChange(r.data);
  };
  const pick = async () => { setBusy(true); done(await window.backend.pickReceipt()); };
  const addFile = async (file) => {
    if (!file) return;
    setBusy(true);
    // Los archivos del disco van por su ruta; las imágenes pegadas desde el portapapeles, por su contenido.
    let r;
    try { r = await window.backend.addReceiptFile(file); } catch { r = null; }
    if (!r || (r.error && /No se encuentra/.test(r.error))) {
      const ext = EXT_BY_TYPE[file.type] || (file.name.split('.').pop() || '');
      r = await window.backend.addReceiptBytes({ ext, bytes: new Uint8Array(await file.arrayBuffer()) });
    }
    done(r);
  };
  const onDrop = (e) => { e.preventDefault(); e.stopPropagation(); setOver(false); addFile(e.dataTransfer.files[0]); };
  const onPaste = (e) => {
    const file = [...e.clipboardData.files][0];
    if (file) { e.preventDefault(); addFile(file); }
  };

  return (
    <div className={`receipt-drop ${over ? 'over' : ''} ${value ? 'has-file' : ''}`} tabIndex={0} onPaste={onPaste}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}
      aria-label="Comprobante de pago">
      {busy ? <span className="muted">Cargando…</span> : !value ? (
        <>
          <span className="receipt-icon" aria-hidden>📎</span>
          <span><strong>Arrastrá acá la imagen o el PDF del comprobante</strong>
            <span className="muted small"> · o pegala con Ctrl+V</span></span>
          <button type="button" className="btn btn-sm" onClick={pick}>Elegir archivo…</button>
        </>
      ) : (
        <>
          <button type="button" className="receipt-thumb" onClick={() => setViewing(true)} title="Ver comprobante">
            {!receipt ? '…' : receipt.error ? '⚠' : receipt.url ? <img src={receipt.url} alt="Comprobante" /> : <span className="receipt-pdf">PDF</span>}
          </button>
          <span className="small">{receipt?.error || <><strong>Comprobante adjunto.</strong> <span className="muted">Arrastrá otro para reemplazarlo.</span></>}</span>
          <span className="page-actions">
            <button type="button" className="btn btn-sm" onClick={() => setViewing(true)}>Ver</button>
            <button type="button" className="btn btn-sm" onClick={pick}>Cambiar…</button>
            <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>Quitar</button>
          </span>
        </>
      )}
      {viewing && <ReceiptViewer name={value} onClose={() => setViewing(false)} />}
    </div>
  );
}

// Ver el comprobante en grande, abrirlo con otro programa (para imprimirlo) o guardar una copia.
export function ReceiptViewer({ name, title = 'Comprobante de pago', onClose }) {
  const { notify } = useUi();
  const receipt = useReceipt(name);
  const run = async (fn, ok) => { const r = await fn(name); if (r.error) notify(r.error, 'error'); else if (!r.canceled && ok) notify(ok); };
  return (
    <Modal title={title} onClose={onClose} width={820}>
      {!receipt ? <Loading /> : receipt.error ? <p className="text-warn">{receipt.error}</p> : receipt.url ? (
        <div className="receipt-view"><img src={receipt.url} alt="Comprobante de pago" /></div>
      ) : (
        <p className="muted">Es un PDF: abrilo con «Abrir con otro programa».</p>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        {!receipt?.error && <button className="btn" onClick={() => run(window.backend.saveReceiptAs, 'Comprobante guardado')}>Guardar una copia…</button>}
        {!receipt?.error && <button className="btn btn-primary" onClick={() => run(window.backend.openReceipt)}>Abrir con otro programa</button>}
      </div>
    </Modal>
  );
}
