import React, { useEffect, useRef, useState } from 'react';
import { useUi } from './ui.jsx';
import { call } from '../api.js';
import { fmtDate, today } from '../util.js';
import { legajoImage, prepare } from './LegajoImport.jsx';

// Copia digital del legajo en papel (con la firma del alumno), en la ficha. Se guarda sola al dar de alta desde
// legajos; también se puede cargar o cambiar a mano. Clic en la imagen: se abre en el visor del sistema (para ampliar).
const loadCanvas = async (src) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  return c;
};

export default function LegajoPaper({ student, onChanged }) {
  const { confirm, notify } = useUi();
  const input = useRef(null);
  const [img, setImg] = useState(undefined); // undefined = cargando, null = sin legajo
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => {
    let alive = true;
    window.backend.getLegajo(student.id).then((r) => { if (alive) setImg(r.error ? null : r.data); });
    return () => { alive = false; };
  }, [student.id]);
  const save = async (data, okMsg) => {
    setBusy(true);
    const r = await window.backend.setLegajo({ student_id: student.id, data });
    setBusy(false);
    if (r.error) { notify(r.error, 'error'); return; }
    setImg(data);
    notify(okMsg);
  };
  // Marca «ficha firmada» (con la fecha de hoy) o la quita.
  const setSigned = async (signed) => {
    try { await call('setFormSigned', { id: student.id, date: signed ? today() : '' }); notify(signed ? 'Ficha marcada como firmada' : 'Se quitó la marca de ficha firmada'); onChanged?.(); }
    catch (e) { notify(e.message, 'error'); }
  };
  const pick = async (file) => {
    if (!file.type.startsWith('image/')) { notify('El legajo tiene que ser una imagen (foto o escaneo)', 'error'); return; }
    setBusy(true);
    try {
      // la orientación se elige como en la carga desde legajos (la rotación en la que se leen los rótulos);
      // si no se reconoce el legajo, se guarda como vino (se puede girar después)
      const { canvases, images } = await prepare(file);
      const r = await window.backend.readLegajo(images);
      await save(legajoImage(canvases[r.error ? 0 : r.data.index]), 'Legajo guardado');
      // al adjuntar la ficha firmada, se ofrece marcarla como firmada
      if (!student.form_signed_date && await confirm('¿Es la ficha de inscripción firmada? Se marca como firmada con la fecha de hoy.', { okLabel: 'Sí, marcar como firmada' })) await setSigned(true);
    } catch (e) { notify(e.message || 'No se pudo leer la imagen', 'error'); }
    setBusy(false);
  };
  // gira 90° a la derecha (si la foto quedó acostada o de cabeza)
  const rotate = async () => {
    const c = await loadCanvas(img);
    const out = document.createElement('canvas');
    out.width = c.height; out.height = c.width;
    const ctx = out.getContext('2d');
    ctx.translate(out.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(c, 0, 0);
    await save(out.toDataURL('image/jpeg', 0.9), 'Legajo girado');
  };
  const remove = async () => {
    if (await confirm('¿Eliminar la copia digital del legajo? El legajo en papel no se modifica.\n\nEs definitivo: no se puede deshacer.', { okLabel: 'Eliminar', danger: true })) await save(null, 'Legajo eliminado');
  };
  const open = async () => { const r = await window.backend.openLegajo(student.id); if (r.error) notify(r.error, 'error'); };
  if (img === undefined) return null;
  return (
    <div className={`legajo-paper ${over ? 'drop-over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) pick(f); }}>
      <div className="legajo-paper-head"><strong>Legajo / ficha firmada</strong>
        <span className="muted small">{img ? 'Copia digital con la firma del alumno. Clic en la imagen para ampliarla.' : 'Sin copia digital. Cargá una foto o un escaneo de la ficha firmada o del legajo (o arrastralo acá).'}</span>
      </div>
      {img && <button type="button" className="legajo-thumb" onClick={open} title="Abrir para ampliar"><img src={img} alt={`Legajo de ${student.first_name} ${student.last_name}`} /></button>}
      <label className="check legajo-signed">
        <input type="checkbox" checked={!!student.form_signed_date} onChange={(e) => setSigned(e.target.checked)} />
        <span>Ficha firmada{student.form_signed_date && <span className="muted small"> el {fmtDate(student.form_signed_date)}</span>}</span>
      </label>
      <div className="photo-actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => input.current.click()}>{busy ? 'Procesando…' : img ? 'Cambiar' : 'Cargar ficha o legajo'}</button>
        {img && <button type="button" className="btn btn-sm" disabled={busy} onClick={rotate} title="Girar 90° a la derecha">Girar</button>}
        {img && <button type="button" className="btn btn-sm btn-ghost-danger" disabled={busy} onClick={remove}>Eliminar</button>}
      </div>
      <input ref={input} type="file" accept="image/*" hidden aria-label="Elegir imagen del legajo"
        onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) pick(f); }} />
    </div>
  );
}
