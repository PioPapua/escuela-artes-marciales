import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';
import { Modal, useUi } from './ui.jsx';
import { StudentForm } from '../pages/Alumnos.jsx';
import { fmtStudentNumber, fullName, today } from '../util.js';

const ANGLES = [0, 90, 270, 180];

// Prepara la foto para el OCR: la achica (máx. 2000 px) y genera sus cuatro rotaciones en PNG.
export async function prepare(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvases = ANGLES.map((a) => {
    const c = document.createElement('canvas');
    const side = a === 90 || a === 270;
    c.width = side ? h : w;
    c.height = side ? w : h;
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((a * Math.PI) / 180);
    ctx.drawImage(bmp, -w / 2, -h / 2, w, h);
    return c;
  });
  const images = await Promise.all(canvases.map((c) => new Promise((ok) => c.toBlob(async (b) => ok(new Uint8Array(await b.arrayBuffer())), 'image/png'))));
  return { canvases, images };
}

// Copia digital del legajo para la ficha: la rotación que se leyó, recortada al papel (el papel es lo más claro
// de la foto: se buscan las filas y columnas con mayoría de píxeles claros) y achicada a 2000 px como máximo.
export function legajoImage(canvas) {
  const S = 400; // se analiza una versión chica
  const k = S / Math.max(canvas.width, canvas.height);
  const sw = Math.max(1, Math.round(canvas.width * k));
  const sh = Math.max(1, Math.round(canvas.height * k));
  const small = document.createElement('canvas');
  small.width = sw; small.height = sh;
  const sctx = small.getContext('2d');
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const px = sctx.getImageData(0, 0, sw, sh).data;
  const light = (x, y) => { const i = (y * sw + x) * 4; return (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) > 150; };
  const rowOk = (y) => { let n = 0; for (let x = 0; x < sw; x++) n += light(x, y); return n > sw * 0.5; };
  const colOk = (x, y0, y1) => { let n = 0; for (let y = y0; y <= y1; y++) n += light(x, y); return n > (y1 - y0 + 1) * 0.5; };
  let y0 = 0; let y1 = sh - 1;
  while (y0 < y1 && !rowOk(y0)) y0++;
  while (y1 > y0 && !rowOk(y1)) y1--;
  let x0 = 0; let x1 = sw - 1;
  while (x0 < x1 && !colOk(x0, y0, y1)) x0++;
  while (x1 > x0 && !colOk(x1, y0, y1)) x1--;
  // si el recorte deja muy poco (foto rara), se guarda la foto entera
  if ((x1 - x0) < sw * 0.4 || (y1 - y0) < sh * 0.4) { x0 = 0; y0 = 0; x1 = sw - 1; y1 = sh - 1; }
  const cx = x0 / k; const cy = y0 / k; const cw = (x1 - x0 + 1) / k; const ch = (y1 - y0 + 1) / k;
  const scale = Math.min(1, 2000 / Math.max(cw, ch));
  const out = document.createElement('canvas');
  out.width = Math.round(cw * scale); out.height = Math.round(ch * scale);
  out.getContext('2d').drawImage(canvas, cx, cy, cw, ch, 0, 0, out.width, out.height);
  return out.toDataURL('image/jpeg', 0.85);
}

// Carga de alumnos anteriores desde fotos de sus legajos en papel: se leen las fotos (en esta computadora)
// y se abre el formulario de alta con los datos completados, uno por uno, para revisarlos antes de guardar.
export default function LegajoImport({ onClose, onDone }) {
  const { notify } = useUi();
  const [items, setItems] = useState([]); // { id, name, status: 'leyendo'|'listo'|'error'|'guardado'|'salteado', result, photo, error }
  const [reviewing, setReviewing] = useState(null); // id del legajo en revisión
  const [over, setOver] = useState(false);
  const [students, setStudents] = useState([]);
  const queue = useRef(Promise.resolve());
  const inputRef = useRef(null);
  useEffect(() => { call('listStudents', { status: 'all' }).then(setStudents); }, []);

  const update = (id, patch) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const addFiles = (files) => {
    const imgs = [...files].filter((f) => f.type.startsWith('image/'));
    if (imgs.length < files.length) notify('Algunos archivos no son imágenes y se ignoraron', 'error');
    for (const f of imgs) {
      const id = `${Date.now()}-${Math.random()}`;
      setItems((xs) => [...xs, { id, name: f.name, status: 'en espera' }]);
      // de a una por vez, en orden
      queue.current = queue.current.then(async () => {
        update(id, { status: 'leyendo' });
        try {
          const { canvases, images } = await prepare(f);
          const r = await window.backend.readLegajo(images);
          if (r.error) throw new Error(r.error);
          update(id, { status: 'listo', result: r.data, photo: legajoImage(canvases[r.data.index]) });
        } catch (e) {
          update(id, { status: 'error', error: e.message || 'No se pudo leer la foto' });
        }
      });
    }
  };

  const ready = items.filter((x) => x.status === 'listo');
  const reading = items.some((x) => x.status === 'leyendo' || x.status === 'en espera');
  const current = items.find((x) => x.id === reviewing);
  const nextReady = (afterId) => {
    const i = items.findIndex((x) => x.id === afterId);
    return [...items.slice(i + 1), ...items.slice(0, i)].find((x) => x.status === 'listo' && x.id !== afterId);
  };
  const finish = (id, status) => {
    update(id, { status });
    const n = nextReady(id);
    setReviewing(n ? n.id : null);
    if (status === 'guardado') call('listStudents', { status: 'all' }).then(setStudents);
  };
  const saved = items.filter((x) => x.status === 'guardado').length;

  return (
    <>
      <Modal title="Cargar alumnos desde legajos en papel" onClose={() => { if (saved) onDone(); onClose(); }} width={760}>
        <p className="muted small">Sacale una foto a cada legajo (de frente, con buena luz) y cargalas acá. La app lee los datos en esta computadora, sin internet, y abre el alta de cada alumno con los datos completados para que los revises antes de guardar.</p>
        <div className={`receipt-drop legajo-drop ${over ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); addFiles(e.dataTransfer.files); }}>
          <span className="receipt-icon" aria-hidden>🗂</span>
          <span><strong>Arrastrá acá las fotos de los legajos</strong><span className="muted small"> · podés elegir varias a la vez</span></span>
          <button type="button" className="btn btn-sm" onClick={() => inputRef.current.click()}>Elegir fotos…</button>
          <input ref={inputRef} type="file" accept="image/*" multiple hidden aria-label="Fotos de legajos"
            onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        </div>
        {items.length > 0 && (
          <table className="table legajo-list">
            <thead><tr><th>Foto</th><th>Alumno</th><th>Estado</th><th /></tr></thead>
            <tbody>
              {items.map((x) => {
                const f = x.result?.fields || {};
                return (
                  <tr key={x.id}>
                    <td className="small">{x.name}</td>
                    <td>{x.result ? <><strong>{[f.last_name, f.first_name].filter(Boolean).join(', ') || '—'}</strong>{f.student_number && <span className="muted small"> · N.º {fmtStudentNumber(f.student_number)}</span>}</> : '—'}</td>
                    <td className="small">{x.status === 'leyendo' ? 'Leyendo…' : x.status === 'en espera' ? 'En espera' : x.status === 'listo' ? 'Listo para revisar'
                      : x.status === 'guardado' ? '✓ Dado de alta' : x.status === 'salteado' ? 'Salteado' : <span className="text-warn">{x.error}</span>}</td>
                    <td className="right">{(x.status === 'listo' || x.status === 'salteado') && <button className="btn btn-sm" onClick={() => setReviewing(x.id)}>Revisar</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="modal-actions">
          {reading && <span className="muted small">Leyendo las fotos… (unos segundos cada una)</span>}
          {saved > 0 && <span className="muted small">{saved} {saved === 1 ? 'alumno dado de alta' : 'alumnos dados de alta'}</span>}
          <button className="btn" onClick={() => { if (saved) onDone(); onClose(); }}>Cerrar</button>
          <button className="btn btn-primary" disabled={!ready.length} onClick={() => setReviewing(ready[0].id)}>
            Revisar y dar de alta{ready.length ? ` (${ready.length})` : ''}
          </button>
        </div>
      </Modal>
      {current && <LegajoReview key={current.id} item={current} students={students}
        position={`${items.filter((x) => x.status === 'guardado' || x.status === 'salteado').length + 1} de ${items.filter((x) => x.result).length}`}
        onSaved={async (sid) => {
          // la copia digital del legajo (con la firma del alumno) queda asociada a su ficha
          const r = await window.backend.setLegajo({ student_id: sid, data: current.photo });
          if (r.error) notify(`El alumno se guardó, pero no la imagen del legajo: ${r.error}`, 'error');
          else {
            // el legajo ya tiene la firma del alumno: queda como ficha firmada (con la fecha de alta del legajo)
            try { const st = await call('getStudent', sid); await call('setFormSigned', { id: sid, date: st.join_date || today() }); } catch (e) { notify(e.message, 'error'); }
          }
          finish(current.id, 'guardado');
        }} onSkip={() => finish(current.id, 'salteado')} onClose={() => setReviewing(null)} />}
    </>
  );
}

function LegajoReview({ item, students, position, onSaved, onSkip, onClose }) {
  const r = item.result;
  const f = r.fields;
  const dupNumber = f.student_number && students.find((s) => fmtStudentNumber(s.student_number) === fmtStudentNumber(f.student_number));
  const dupDni = f.dni && students.find((s) => s.dni && s.dni.replace(/\D/g, '') === f.dni);
  const multi = r.disciplines.filter((d) => d.classes.length > 1);
  const aside = (
    <div className="legajo-aside">
      <img src={item.photo} alt={`Legajo ${item.name}`} />
      <div className="small">
        {r.system && <div><strong>Sistema en el legajo:</strong> {r.system}
          {r.disciplines.length ? ` → ${r.disciplines.map((d) => d.discipline).join(', ')}` : ' (no se reconoce la disciplina)'}</div>}
        {multi.map((d) => <div key={d.discipline} className="text-warn">{d.discipline} tiene varias clases ({d.classes.map((c) => c.name).join(', ')}): marcá a cuál asiste.</div>)}
        <div className="muted">Si ya no asiste, dejá las clases sin marcar: queda como alumno inactivo.</div>
      </div>
    </div>
  );
  const banner = (
    <div className="legajo-banner">
      <strong>Legajo {position}</strong> · Revisá los datos: fueron leídos de la foto y puede haber errores.
      {dupNumber && <div className="text-warn">Ya existe el alumno N.º {fmtStudentNumber(f.student_number)}: {fullName(dupNumber)}.</div>}
      {dupDni && dupDni !== dupNumber && <div className="text-warn">Ya hay un alumno con DNI {f.dni}: {fullName(dupDni)}.</div>}
    </div>
  );
  return (
    <StudentForm student={{ ...f, class_ids: r.class_ids }} aside={aside} banner={banner}
      title="Alta desde legajo" onClose={onClose} onSaved={onSaved} onSkip={onSkip} />
  );
}
