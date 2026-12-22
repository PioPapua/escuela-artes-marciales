import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';
import { Modal, useAction, useUi } from './ui.jsx';

const OUT = 480;   // lado de la foto guardada (px): cuadrada, como una foto carnet 4 × 4
const FRAME = 320; // lado del marco de encuadre en pantalla (px)

// Lee un archivo de imagen como data URL (la política de seguridad de la app no permite imágenes blob:).
function readImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) { reject(new Error('Elegí un archivo de imagen (JPG o PNG)')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('No se pudo leer la imagen'));
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Encuadre: la imagen se arrastra dentro del marco 4 × 4 y se acerca o aleja con el control (o la rueda del mouse).
// Lo que queda dentro del marco es la foto que se guarda.
function PhotoCropper({ img, onCancel, onDone, busy }) {
  const w = img.naturalWidth; const h = img.naturalHeight;
  const base = Math.max(FRAME / w, FRAME / h); // con zoom 1 la imagen cubre justo el marco
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState(() => ({ x: (FRAME - w * base) / 2, y: (FRAME - h * base) / 2 }));
  const drag = useRef(null);
  const scale = base * zoom;
  const clamp = (p, s) => ({ x: Math.min(0, Math.max(FRAME - w * s, p.x)), y: Math.min(0, Math.max(FRAME - h * s, p.y)) });
  const zoomTo = (z) => {
    const nz = Math.min(4, Math.max(1, z));
    const ns = base * nz;
    // se mantiene fijo el punto del centro del marco
    const cx = (FRAME / 2 - pos.x) / scale; const cy = (FRAME / 2 - pos.y) / scale;
    setZoom(nz);
    setPos(clamp({ x: FRAME / 2 - cx * ns, y: FRAME / 2 - cy * ns }, ns));
  };
  const onDown = (e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y }; };
  const onMove = (e) => {
    if (!drag.current) return;
    const d = drag.current;
    setPos(clamp({ x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }, scale));
  };
  const onUp = () => { drag.current = null; };
  const nudge = (e) => {
    const step = e.shiftKey ? 20 : 5;
    const k = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (k) { e.preventDefault(); setPos((p) => clamp({ x: p.x + k[0], y: p.y + k[1] }, scale)); }
  };
  const done = () => {
    const canvas = document.createElement('canvas');
    canvas.width = OUT; canvas.height = OUT;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, OUT, OUT);
    ctx.drawImage(img, -pos.x / scale, -pos.y / scale, FRAME / scale, FRAME / scale, 0, 0, OUT, OUT);
    onDone(canvas.toDataURL('image/jpeg', 0.88));
  };
  return (
    <Modal title="Encuadrar la foto carnet" onClose={onCancel} width={420}>
      <p className="muted small">Arrastrá la imagen para elegir qué parte queda en el marco (4 × 4). Con el control o la rueda del mouse la acercás o alejás.</p>
      <div className="crop-frame" style={{ width: FRAME, height: FRAME }} tabIndex={0} role="application" aria-label="Encuadre de la foto: arrastrá o usá las flechas"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={nudge}
        onWheel={(e) => zoomTo(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}>
        <img src={img.src} alt="" draggable={false} style={{ left: pos.x, top: pos.y, width: w * scale, height: h * scale }} />
      </div>
      <label className="crop-zoom">
        <span className="muted small">Alejar</span>
        <input type="range" min="1" max="4" step="0.01" value={zoom} onChange={(e) => zoomTo(Number(e.target.value))} aria-label="Zoom" />
        <span className="muted small">Acercar</span>
      </label>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="button" className="btn btn-primary" onClick={done} disabled={busy}>{busy ? 'Guardando…' : 'Guardar foto'}</button>
      </div>
    </Modal>
  );
}

// Foto de perfil del alumno: se elige un archivo o se arrastra sobre el recuadro, se encuadra y se guarda.
// Sale en la ficha de inscripción y en el carnet.
export default function StudentPhoto({ student, onChanged }) {
  const act = useAction();
  const { confirm, notify } = useUi();
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cropping, setCropping] = useState(null); // imagen cargada, esperando el encuadre
  const choose = () => input.current.click();
  const pick = async (file) => {
    try { setCropping(await readImage(file)); } catch (e) { notify(e.message, 'error'); }
  };
  const save = async (photo) => {
    setBusy(true);
    const ok = await act(() => call('setStudentPhoto', { student_id: student.id, photo }), 'Foto guardada');
    setBusy(false);
    if (ok) { setCropping(null); onChanged(); }
  };
  const remove = async () => {
    if (await confirm('¿Eliminar la foto de perfil?\n\nEs definitivo: no se puede deshacer.', { okLabel: 'Eliminar', danger: true })
      && await act(() => call('setStudentPhoto', { student_id: student.id, photo: null }), 'Foto eliminada')) onChanged();
  };
  return (
    <div className="student-photo">
      <button type="button" className={`photo-box ${over ? 'drop-over' : ''}`} disabled={busy}
        onClick={choose} title={student.photo ? 'Cambiar la foto' : 'Cargar una foto'}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) pick(f); }}>
        {student.photo ? <img src={student.photo} alt={`Foto de ${student.first_name} ${student.last_name}`} />
          : <span className="photo-empty">Sin foto<br /><small>Clic o arrastrá una imagen</small></span>}
      </button>
      <input ref={input} type="file" accept="image/*" hidden aria-label="Elegir foto"
        onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) pick(f); }} />
      <div className="photo-actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={choose}>{student.photo ? 'Cambiar foto' : 'Cargar foto'}</button>
        {student.photo && <button type="button" className="btn btn-sm btn-ghost-danger" disabled={busy} onClick={remove}>Eliminar</button>}
      </div>
      <span className="muted small">{student.photo ? 'Sale en la ficha y el carnet.' : 'Foto carnet 4 × 4: al cargarla elegís el encuadre. Sale en la ficha y el carnet.'}</span>
      {cropping && <PhotoCropper img={cropping} busy={busy} onCancel={() => setCropping(null)} onDone={save} />}
    </div>
  );
}
