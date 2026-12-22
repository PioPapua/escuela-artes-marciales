import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Badge, BadgeButton, Empty, Field, Loading, markClean, Modal, PageHeader, PayStatus, rowClick, useAction, useData, useForm, useUi, useUndoableDelete } from '../components/ui.jsx';
import StudentTypeahead from '../components/StudentTypeahead.jsx';
import SeminarPaymentForm from '../components/SeminarPaymentForm.jsx';
import { WEEKDAYS, fmtDate, fmtMoney, fmtStudentNumber, fullName, today } from '../util.js';
import { useSpellReview } from '../components/Spelling.jsx';

const weekday = (iso) => WEEKDAYS[((new Date(iso + 'T00:00:00').getDay() + 6) % 7) + 1];
const hoursText = (h) => `${String(h).replace('.', ',')} h`;
const datesLabel = (s) => (s.start_date === s.end_date ? `${weekday(s.start_date)} ${fmtDate(s.start_date)}` : `${fmtDate(s.start_date)} al ${fmtDate(s.end_date)}`);

export default function Seminarios() {
  const [list, reload, error] = useData(() => call('listSeminars'));
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(null);
  const now = today();
  return (
    <>
      <PageHeader title="Seminarios" subtitle="Seminarios de una forma o arma, abiertos a cualquier alumno y a externos. Lista de inscriptos y certificados de asistencia.">
        <button className="btn btn-primary" onClick={() => setEditing({})}>+ Nuevo seminario</button>
      </PageHeader>
      {!list ? <Loading error={error} /> : list.length === 0 ? (
        <Empty>Todavía no hay seminarios. Creá el primero con «Nuevo seminario».</Empty>
      ) : (
        <div className="card card-flush">
          <table className="table table-hover">
            <thead><tr><th>Fecha</th><th>Disciplina</th><th>Forma / arma</th><th className="right">Carga horaria</th><th>Estado</th><th className="right">Inscriptos</th><th className="right">Asistencia completa</th></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} onClick={() => setOpen(s.id)} className={s.end_date < now ? 'row-past' : ''}>
                  <td className="nowrap" data-sort={`${s.start_date}${s.start_time ? ' ' + s.start_time : ''}#${s.id}`}><strong>{datesLabel(s)}</strong>{s.start_time && <span className="muted small"> · {s.start_time}</span>}</td>
                  <td>{s.discipline}</td>
                  <td>{s.topic}</td>
                  <td className="right">{hoursText(s.hours)}</td>
                  <td>{s.start_date > now ? <Badge tone="info">Próximo</Badge> : s.end_date >= now ? <Badge tone="warn">En curso</Badge> : <Badge tone="muted">Realizado</Badge>}</td>
                  <td className="right">{s.registered}{s.externals > 0 && <span className="muted small"> ({s.externals} ext.)</span>}</td>
                  <td className="right">{s.complete === null ? <span className="muted">—</span> : s.complete}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <SeminarForm seminar={editing} onClose={() => setEditing(null)}
        onSaved={(id) => { setEditing(null); reload(); if (!editing.id) setOpen(id); }} />}
      {open && !editing && <SeminarDetail id={open} onClose={() => { setOpen(null); reload(); }}
        onEdit={(s) => setEditing(s)} onDeleted={() => { setOpen(null); reload(); }} />}
    </>
  );
}

const OTHER = '__otra__';
// Disciplina del seminario: las de la escuela, u «Otras» para escribir una que no se dicta en la escuela.
function SeminarDiscipline({ value, onChange }) {
  const [list] = useData(() => call('listDisciplines'));
  const known = (list || []).find((d) => d.toLowerCase() === String(value || '').trim().toLowerCase());
  const [other, setOther] = useState(false);
  const isOther = !!list && (other || (!!value && !known));
  const pick = (e) => {
    if (e.target.value === OTHER) { setOther(true); onChange(known ? '' : value); }
    else { setOther(false); onChange(e.target.value); }
  };
  return (
    <>
      <Field label="Disciplina *">
        <select value={isOther ? OTHER : known || ''} onChange={pick} required autoFocus disabled={!list}>
          <option value="">{list ? 'Elegí…' : 'Cargando…'}</option>
          {(list || []).map((d) => <option key={d} value={d}>{d}</option>)}
          <option value={OTHER}>Otras…</option>
        </select>
      </Field>
      {isOther && (
        <Field label="¿Qué disciplina? *" hint="Una disciplina que no es parte de la escuela.">
          <input value={value || ''} onChange={(e) => onChange(e.target.value)} required autoFocus={other} placeholder="Ej.: Hung Gar" />
        </Field>
      )}
    </>
  );
}

function SeminarForm({ seminar, onClose, onSaved }) {
  const act = useAction();
  const [topics] = useData(() => call('seminarTopics'));
  const [values, setValues, bind] = useForm({ discipline: '', topic: '', hours: '', start_date: today(), end_date: '', start_time: '', end_time: '', fee: '', fee_usd: '', notes: '', ...seminar,
    end_date: seminar.end_date || seminar.start_date || today() });
  const [multi, setMulti] = useState(!!seminar.id && seminar.end_date !== seminar.start_date);
  const submit = async (e) => {
    e.preventDefault();
    const { dates, registrations, registered, externals, complete, days, created_at, ...data } = values;
    if (!multi) data.end_date = data.start_date;
    const id = await act(() => call('saveSeminar', data), seminar.id ? 'Seminario actualizado' : 'Seminario creado');
    if (id) onSaved(id);
  };
  return (
    <Modal title={seminar.id ? 'Editar seminario' : 'Nuevo seminario'} onClose={onClose} width={600}>
      <form onSubmit={submit} className="form-grid">
        <SeminarDiscipline value={values.discipline} onChange={(d) => setValues((v) => ({ ...v, discipline: d }))} />
        <Field label="Forma o arma *">
          <input {...bind('topic')} list="seminar-topics" required placeholder="Ej.: Espada recta, Abanico, Forma de 24…" />
          <datalist id="seminar-topics">{(topics || []).map((t) => <option key={t} value={t} />)}</datalist>
        </Field>
        <Field label="Carga horaria (horas) *"><input type="number" min="0.5" step="0.5" {...bind('hours')} required /></Field>
        <Field label="Costo ($)" hint="Lo que paga cada inscripto (alumno o externo), en pesos. Vacío = sin costo.">
          <input type="number" min="0" step="any" {...bind('fee')} />
        </Field>
        <div className="field usd-field">
          <label className="check">
            <input type="checkbox" checked={values.fee_usd !== '' && values.fee_usd !== null && values.fee_usd !== undefined}
              disabled={!(Number(values.fee) > 0)}
              onChange={(e) => setValues((v) => ({ ...v, fee_usd: e.target.checked ? (v.fee_usd || '') || 0 : '' }))} />
            <span>También se puede pagar en dólares</span>
          </label>
          {values.fee_usd !== '' && values.fee_usd !== null && values.fee_usd !== undefined && (
            <input type="number" min="0.01" step="any" value={values.fee_usd || ''} required aria-label="Equivalente en USD" placeholder="Equivalente en USD"
              onChange={(e) => setValues((v) => ({ ...v, fee_usd: e.target.value === '' ? 0 : e.target.value }))} />
          )}
          <span className="field-hint">{values.fee_usd !== '' && values.fee_usd !== null && values.fee_usd !== undefined
            ? 'Equivalente en USD: cada inscripto paga en la moneda que prefiera.' : 'Opcional: el costo es en pesos.'}</span>
        </div>
        <Field label={multi ? 'Fecha de inicio *' : 'Fecha *'}>
          <input type="date" value={values.start_date} required onChange={(e) => {
            const d = e.target.value;
            setValues((v) => ({ ...v, start_date: d, end_date: !v.end_date || v.end_date < d ? d : v.end_date }));
          }} />
        </Field>
        {multi ? <Field label="Fecha de fin *"><input type="date" {...bind('end_date')} min={values.start_date} required /></Field> : <div />}
        <label className="check field-full">
          <input type="checkbox" checked={multi} onChange={(e) => { setMulti(e.target.checked); if (!e.target.checked) setValues((v) => ({ ...v, end_date: v.start_date })); }} />
          Dura más de un día
        </label>
        <Field label="Hora de inicio"><input type="time" {...bind('start_time')} /></Field>
        <Field label="Hora de fin"><input type="time" {...bind('end_time')} /></Field>
        <Field label="Notas" full><input {...bind('notes')} placeholder="Ej.: lugar, instructor invitado, qué traer…" /></Field>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function SeminarDetail({ id, onClose, onEdit, onDeleted }) {
  const { settings } = useApp();
  const { confirm } = useUi();
  const act = useAction();
  const [sem, reload, error] = useData(() => call('getSeminar', id), [id]);
  const [students] = useData(() => call('listStudents', { status: 'all' }));
  const [enrolling, setEnrolling] = useState(false);
  const [external, setExternal] = useState(false);
  const [paying, setPaying] = useState(null);
  const [doc, setDoc] = useState(null); // { kind, registration_id?, title }
  const money = (n) => fmtMoney(n);
  const both = (ars, usd) => (usd !== null && usd !== undefined ? `${money(ars)} o ${fmtMoney(usd, 'USD')}` : money(ars));
  const now = today();
  const undoableDelete = useUndoableDelete(); // (los hooks, antes del «return» mientras carga)
  if (!sem) return <Modal title="Seminario" onClose={onClose}><Loading error={error} /></Modal>;

  const registered = new Set(sem.registrations.map((r) => r.student_id).filter(Boolean));
  const candidates = (students || []).filter((s) => !registered.has(s.id));
  const complete = sem.registrations.filter((r) => r.complete).length;
  const ended = sem.dates[sem.dates.length - 1] <= now;

  const remove = (r) => undoableDelete({
    question: `¿Eliminar la inscripción de ${fullName(r)} al seminario?`,
    consequences: [r.paid + r.exempt > 0 && 'los pagos que registró para este seminario', 'su asistencia a este seminario'],
    run: () => call('deleteSeminarRegistration', r.id), done: 'Inscripción eliminada', onChanged: reload,
  });
  const removeSeminar = async () => {
    if (await confirm(`¿Eliminar el seminario de ${sem.discipline} – ${sem.topic}${sem.registrations.length ? ' y sus inscripciones' : ''}?\n\nEs definitivo: no se puede deshacer.`, { okLabel: 'Eliminar', danger: true })
      && await act(() => call('deleteSeminar', sem.id), 'Seminario eliminado')) onDeleted();
  };
  // Asistencia: sin marcar → presente → ausente → sin marcar.
  const toggle = async (r, date) => {
    const cur = r.attendance[date];
    const next = cur === undefined ? true : cur === 1 ? false : null;
    if (await act(() => call('setSeminarAttendance', { registration_id: r.id, date, present: next }))) reload();
  };

  return (
    <Modal title={`Seminario de ${sem.discipline} — ${sem.topic}`} onClose={onClose} width={1100}>
      <div className="detail-head">
        <div className="detail-badges">
          <span><strong>{datesLabel(sem)}</strong>{sem.start_time && ` · ${sem.start_time}${sem.end_time ? '–' + sem.end_time : ''}`}</span>
          <span className="muted">· {hoursText(sem.hours)} · {sem.fee > 0 ? both(sem.fee, sem.fee_usd) : 'sin costo'} · {sem.registrations.length} inscriptos{ended ? ` · ${complete} con asistencia completa` : ''}</span>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => onEdit(sem)}>Editar</button>
          <button className="btn btn-ghost-danger" onClick={removeSeminar}>Eliminar</button>
          <button className="btn" disabled={!sem.registrations.length} onClick={() => setDoc({ kind: 'seminar-list', title: 'Lista de inscriptos' })}>Lista de inscriptos</button>
          <button className="btn" disabled={!complete} title={complete ? '' : 'Se generan para quienes estuvieron presentes todos los días'}
            onClick={() => setDoc({ kind: 'seminar-cert', title: `Certificados de asistencia (${complete})` })}>Certificados{complete ? ` (${complete})` : ''}</button>
          <button className="btn" onClick={() => setExternal(true)}>+ Inscribir externo</button>
          <button className="btn btn-primary" onClick={() => setEnrolling(true)}>+ Inscribir alumno</button>
        </div>
      </div>
      {sem.notes && <p className="muted">{sem.notes}</p>}
      {sem.registrations.length === 0 ? <Empty>Todavía no hay inscriptos. Usá «+ Inscribir alumno» o «+ Inscribir externo».</Empty> : (
        <div className="card card-flush">
          <table className="table">
            <thead><tr>
              <th>Nombre</th><th>DNI</th><th>Pago</th>
              {sem.dates.map((d) => <th key={d} className="center nowrap">{sem.dates.length > 1 ? `${weekday(d).slice(0, 3)} ${fmtDate(d).slice(0, 5)}` : 'Asistencia'}</th>)}
              <th />
            </tr></thead>
            <tbody>
              {sem.registrations.map((r) => (
                // con deuda, la fila registra el pago (como la etiqueta del estado)
                <tr key={r.id} {...(sem.fee > 0 && r.due > 0 ? { className: 'row-click', onClick: rowClick(() => setPaying(r.id)), title: 'Registrar pago del seminario' } : {})}>
                  <td>
                    <strong className="student-name">{fullName(r)}</strong>
                    {r.external ? <> <Badge tone="info">Externo</Badge>{r.origin && <span className="muted small"> {r.origin}</span>}</>
                      : <span className="muted small"> N.º {fmtStudentNumber(r.student_number)}{r.active === 0 ? ' · inactivo' : ''}</span>}
                    {(r.phone || r.email) && r.external ? <div className="muted small">{[r.phone, r.email].filter(Boolean).join(' · ')}</div> : null}
                  </td>
                  <td className="nowrap">{r.dni || <span className="muted">—</span>}</td>
                  <td className="nowrap">
                    {sem.fee === 0 ? <span className="muted">Sin costo</span>
                      : <PayStatus due={r.due} paid={r.paid + r.paid_usd} exempt={r.any_paid ? 1 : r.exempt} onPay={() => setPaying(r.id)} label={`Registrar pago del seminario de ${fullName(r)}`} />}
                  </td>
                  {sem.dates.map((d) => {
                    const v = r.attendance[d];
                    const future = d > now;
                    return (
                      <td key={d} className="center">
                        <button className={`att-cell ${v === 1 ? 'present' : v === 0 ? 'absent' : ''}`} disabled={future}
                          title={future ? 'La asistencia se toma ese día' : v === 1 ? 'Presente (clic: ausente)' : v === 0 ? 'Ausente (clic: sin marcar)' : 'Sin marcar (clic: presente)'}
                          aria-label={`Asistencia de ${fullName(r)} el ${fmtDate(d)}`} onClick={() => toggle(r, d)}>
                          {v === 1 ? '✓' : v === 0 ? '✗' : '·'}
                        </button>
                      </td>
                    );
                  })}
                  <td className="right nowrap">
                    {r.complete && <button className="btn btn-sm" onClick={() => setDoc({ kind: 'seminar-cert', registration_id: r.id, title: `Certificado de ${fullName(r)}` })}>Certificado</button>}{' '}
                    <button className="icon-btn" title="Eliminar inscripción" aria-label={`Eliminar inscripción de ${fullName(r)}`} onClick={() => remove(r)}>🗑</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">La asistencia se marca el día del seminario (clic: presente ✓, otra vez: ausente ✗, otra vez: sin marcar). El certificado es para quienes estuvieron presentes todos los días.</p>
      {enrolling && <EnrollForm seminar={sem} candidates={candidates} onClose={() => setEnrolling(false)} onSaved={() => { setEnrolling(false); reload(); }} onAdded={reload} />}
      {external && <ExternalForm seminar={sem} onClose={() => setExternal(false)} onSaved={() => { setExternal(false); reload(); }} />}
      {paying && <SeminarPaymentForm registrationId={paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); reload(); }} />}
      {doc && <SeminarDocPreview seminarId={sem.id} {...doc} onClose={() => setDoc(null)} />}
    </Modal>
  );
}

// Inscribir a un alumno de la escuela (curse o no la disciplina del seminario), como en los torneos.
// «Inscribir y seguir» (como en los exámenes): inscribe y deja la ventana abierta para el próximo alumno.
function EnrollForm({ seminar, candidates, onClose, onSaved, onAdded }) {
  const act = useAction();
  const { notify } = useUi();
  const formRef = useRef(null);
  const [sid, setSid] = useState('');
  const [added, setAdded] = useState([]); // inscriptos con «Inscribir y seguir» en esta ventana
  const submit = async (e) => {
    e.preventDefault();
    if (!sid) return;
    const more = e.nativeEvent?.submitter?.name === 'seguir';
    if (!(await act(() => call('registerToSeminar', { seminar_id: seminar.id, student_id: Number(sid) }), more ? null : 'Alumno inscripto'))) return;
    if (!more) { onSaved(); return; }
    const s = (candidates || []).find((x) => String(x.id) === String(sid));
    const name = s ? fullName(s) : 'Alumno';
    notify(`${name} inscripto`);
    setAdded((a) => [...a, name]);
    setSid('');
    onAdded();
    markClean(formRef.current);
  };
  return (
    <Modal title="Inscribir alumno al seminario" onClose={onClose} width={520}>
      <form ref={formRef} onSubmit={submit} className="form-grid">
        <div className="field field-full">
          <span className="field-label">Alumno *</span>
          <StudentTypeahead key={added.length} students={candidates} value={sid} onChange={setSid} autoFocus required emptyText="No hay alumnos que coincidan (o ya están inscriptos)." />
          <span className="field-hint">Cualquier alumno, curse o no {seminar.discipline}.</span>
        </div>
        {added.length > 0 && (
          <div className="field-full fee-box">
            <strong>Inscriptos en esta ventana ({added.length}):</strong>
            {added.map((t, i) => <span key={i} className="muted small">{t}</span>)}
          </div>
        )}
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>{added.length ? 'Terminar' : 'Cancelar'}</button>
          <button className="btn" name="seguir" disabled={!sid}>Inscribir y seguir</button>
          <button className="btn btn-primary" disabled={!sid}>Inscribir</button>
        </div>
      </form>
    </Modal>
  );
}

// Externo: nombre, apellido, DNI (obligatorios), teléfono, mail y escuela/instructor de origen.
// Si el DNI ya está cargado de otro seminario, se completan sus datos.
function ExternalForm({ seminar, onClose, onSaved }) {
  const act = useAction();
  const [known] = useData(() => call('listSeminarExternals'));
  const [values, setValues, bind] = useForm({ first_name: '', last_name: '', dni: '', phone: '', email: '', origin: '' });
  const review = useSpellReview();
  const [found, setFound] = useState(null);
  useEffect(() => {
    const dni = values.dni.replace(/\D/g, '');
    const x = dni.length >= 6 ? (known || []).find((k) => k.dni === dni) : null;
    setFound(x || null);
    if (x) setValues((v) => ({ ...v, first_name: v.first_name || x.first_name, last_name: v.last_name || x.last_name, phone: v.phone || x.phone || '', email: v.email || x.email || '', origin: v.origin || x.origin || '' }));
  }, [values.dni, known]);
  const submit = async (e) => {
    e.preventDefault();
    const external = await review(values, found || {});
    if (!external) return;
    setValues(external);
    if (await act(() => call('registerExternalToSeminar', { seminar_id: seminar.id, external }), 'Externo inscripto')) onSaved();
  };
  return (
    <Modal title="Inscribir alumno externo" onClose={onClose} width={560}>
      <form onSubmit={submit} className="form-grid">
        <Field label="DNI *" hint={found ? 'Ya estuvo en otro seminario: se completaron sus datos.' : undefined}><input {...bind('dni')} required autoFocus inputMode="numeric" /></Field>
        <div />
        <Field label="Nombre *"><input {...bind('first_name')} required /></Field>
        <Field label="Apellido *"><input {...bind('last_name')} required /></Field>
        <Field label="Teléfono"><input {...bind('phone')} /></Field>
        <Field label="Mail"><input type="email" {...bind('email')} /></Field>
        <Field label="Escuela o instructor de origen" full><input {...bind('origin')} /></Field>
        <p className="field-full muted small">Los datos quedan guardados para la asistencia, el certificado y para volver a inscribirlo en otros seminarios.</p>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Inscribir</button>
        </div>
      </form>
    </Modal>
  );
}

// Vista previa de la lista de inscriptos o de los certificados, con botones para imprimir o guardar en PDF.
function SeminarDocPreview({ seminarId, kind, registration_id, title, onClose }) {
  const { notify } = useUi();
  const [html, setHtml] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const args = { kind, seminar_id: seminarId, registration_id };
  useEffect(() => {
    window.backend.docHtml({ ...args, preview: true }).then((r) => (r.error ? setError(r.error) : setHtml(r.data)));
  }, [seminarId, kind, registration_id]);
  const run = async (fn, okMsg) => {
    setBusy(true);
    const r = await fn(args);
    setBusy(false);
    if (r.error) notify(r.error, 'error');
    else if (!r.canceled) notify(okMsg);
  };
  const cert = kind === 'seminar-cert';
  return (
    <Modal title={title} onClose={onClose} width={cert ? 980 : 760}>
      <p className="muted small">{cert ? 'Un certificado por hoja A4 apaisada, con la firma del maestro.' : 'Hoja A4 con un casillero de firma por día y filas en blanco para quienes se inscriban en el momento.'}</p>
      {!html ? <Loading error={error} /> : (
        <div className={`doc-stage ${cert ? 'doc-a4-landscape' : 'doc-a4'}`}>
          <iframe className="doc-frame" title="Vista previa" srcDoc={html} sandbox="" />
        </div>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF guardado')} disabled={!html || busy}>Guardar PDF</button>
        <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Enviado a imprimir')} disabled={!html || busy}>Imprimir</button>
      </div>
    </Modal>
  );
}
