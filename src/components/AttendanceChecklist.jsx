import React, { useState } from 'react';
import { call } from '../api.js';
import { Empty, Loading, useAction, useData, useUi } from './ui.jsx';
import { fmtDate, fullName, isBirthday } from '../util.js';
import { matchesPerson, searchWords } from '../search.js';

// Lista para tomar asistencia de una clase en una fecha. Cada cambio se guarda al instante (no hay botón Guardar).
// Cada toque cambia el estado, igual que en la planilla semanal/mensual: sin dato → presente → ausente → sin dato. Buscar + Enter marca al primero que coincide.
export default function AttendanceChecklist({ classId, date, title, extra }) {
  const act = useAction();
  const { notify } = useUi();
  const [rows] = useData(() => call('getAttendance', { class_id: classId, date }), [classId, date]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const words = searchWords(search);
  const list = (rows || []).filter((r) => matchesPerson(r, words));
  const run = async (fn) => { setBusy(true); await act(fn); setBusy(false); };
  const mark = (r, present) => run(() => call('setAttendance', { class_id: classId, student_id: r.student_id, date, present }));
  const saveMany = (rs, present) => run(() => call('saveAttendance', { class_id: classId, date,
    records: rs.map((r) => ({ student_id: r.student_id, present })) }));
  // «Todos presentes» con «Deshacer»: vuelve cada alumno al estado que tenía (ausente o sin dato).
  const allPresent = async () => {
    const before = notPresent.map((r) => ({ student_id: r.student_id, present: r.present === 0 ? false : null }));
    setBusy(true);
    const ok = await act(() => call('saveAttendance', { class_id: classId, date, records: before.map((r) => ({ student_id: r.student_id, present: true })) }));
    setBusy(false);
    if (!ok) return;
    notify(`${before.length === 1 ? 'Se marcó presente a 1 alumno' : `Se marcaron presentes ${before.length} alumnos`}`, 'ok', {
      action: { label: 'Deshacer', onClick: () => act(() => call('saveAttendance', { class_id: classId, date, records: before }), 'Se deshizo «Todos presentes»') },
    });
  };
  const onKey = (e) => {
    if (e.key !== 'Enter') return;
    const first = list.find((r) => r.present !== 1);
    if (first) { mark(first, true); setSearch(''); }
  };
  const presents = (rows || []).filter((r) => r.present === 1).length;
  const missing = (rows || []).filter((r) => r.present === null);
  const notPresent = (rows || []).filter((r) => r.present !== 1);

  return (
    <>
      <div className="attendance-head">
        {title}
        <div className="page-actions">
          {rows && rows.length > 0 && <strong>{presents} de {rows.length} presentes</strong>}
          {rows && rows.length > 0 && <button className="btn btn-sm" disabled={busy || notPresent.length === 0} onClick={allPresent}>Todos presentes</button>}
          {extra}
        </div>
      </div>
      {!rows ? <Loading /> : rows.length === 0 ? (
        <Empty>No hay alumnos inscriptos en esta clase. Asignale clases a cada alumno desde su ficha.</Empty>
      ) : (
        <>
          <input data-nodirty className="search quick-search" placeholder="Nombre, DNI o N.º y Enter para marcarlo presente…" value={search}
            onChange={(e) => setSearch(e.target.value)} onKeyDown={onKey} aria-label="Buscar alumno" />
          <div className="attendance-list">
            {list.map((r) => (
              <button key={r.student_id} className={`att-item ${r.present === 1 ? 'present' : r.present === 0 ? 'absent' : ''}`}
                onClick={() => mark(r, r.present === 1 ? false : r.present === 0 ? null : true)} disabled={busy} aria-pressed={r.present === 1}
                title={r.present === 1 ? 'Presente (clic: ausente)' : r.present === 0 ? 'Ausente (clic: sin dato)' : 'Sin dato (clic: presente)'}
                aria-label={`${fullName(r)}: ${r.present === 1 ? 'presente' : r.present === 0 ? 'ausente' : 'sin dato'}`}>
                <span className="att-check">{r.present === 1 ? '✓' : r.present === 0 ? '✕' : ''}</span>
                <span className="att-name">{fullName(r)}
                  {isBirthday(r.birth_date, date) && <span className="att-bday" title="¡Hoy cumple años!" aria-label="cumple años"> 🎂</span>}
                  {r.until && <span className="muted small"> · ya no cursa desde el {fmtDate(r.until)}</span>}</span>
              </button>
            ))}
            {list.length === 0 && <span className="muted small">Ningún alumno de esta clase coincide con «{search}».</span>}
          </div>
          <div className="modal-actions">
            <span className="muted small">Tocá un alumno: presente → ausente → sin dato. Se guarda automáticamente.{missing.length > 0 && ` ${missing.length} sin marcar.`}</span>
            {missing.length > 0 && <button className="btn btn-sm" disabled={busy} onClick={() => saveMany(missing, false)}>Marcar ausentes a los que faltan</button>}
          </div>
        </>
      )}
    </>
  );
}
