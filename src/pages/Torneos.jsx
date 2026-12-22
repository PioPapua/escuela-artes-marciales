import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';
import { Badge, BadgeButton, Empty, Field, Loading, markClean, Modal, PageHeader, PayStatus, useAction, useData, useForm, useUi, useUndoableDelete } from '../components/ui.jsx';
import { useApp } from '../App.jsx';
import StudentTypeahead from '../components/StudentTypeahead.jsx';
import SeminarPaymentForm from '../components/SeminarPaymentForm.jsx';
import { WEEKDAYS, fmtDate, fmtMoney, fmtStudentNumber, fullName, today } from '../util.js';
import { useSpellReview } from '../components/Spelling.jsx';

const weekday = (iso) => WEEKDAYS[((new Date(iso + 'T00:00:00').getDay() + 6) % 7) + 1];
const KINDS = [['interno', 'Interno'], ['externo', 'Externo']];
const STYLES = [['internas', 'Internas'], ['externas', 'Externas'], ['taiji', 'Taiji']];
// Competencias que se marcan junto a las demostraciones: tui shou (taiji o internas) y combate (externas). Solo ellas piden el peso.
const COMPETE = [['compete_tui_shou', 'Tui shou', ['taiji', 'internas']], ['compete_combat', 'Combate', ['externas']]];
const competeFor = (style) => COMPETE.filter(([, , styles]) => styles.includes(style));
const needsWeight = (r) => !!(r.compete_tui_shou || r.compete_combat);
// Categoría = tiempo de práctica (etiqueta larga para elegir, corta para listados).
const PRACTICE = [
  ['inicial', '0 a 6 meses (inicial / promocional)', 'Inicial / promocional'],
  ['basico', '6 meses a 1,5 años (básico)', 'Básico'],
  ['intermedio', '1,5 a 4 años (intermedio)', 'Intermedio'],
  ['avanzado', 'Más de 4 años (avanzado)', 'Avanzado'],
  ['superior', 'Superior', 'Superior'],
  ['profesores', 'Profesores', 'Profesores'],
];
export const CATEGORIES = PRACTICE.map(([k, , short]) => [k, short]);
const DEMOS = [['demo_short', 'Arma corta'], ['demo_long', 'Arma larga'], ['demo_empty', 'Mano vacía'], ['demo_special_weapons', 'Armas especiales'], ['demo_special_forms', 'Formas especiales']];
const label = (list, k) => (list.find(([v]) => v === k) || [k, k])[1];
const kg = (n) => (n === null || n === undefined || n === '' ? '—' : `${String(n).replace('.', ',')} kg`);

// Edad cumplida a una fecha (para proponerla según la fecha de nacimiento).
function ageOn(birth, date) {
  if (!birth || !date) return '';
  const [by, bm, bd] = birth.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

export default function Torneos() {
  const [list, reload, error] = useData(() => call('listTournaments'));
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(null);
  const now = today();
  return (
    <>
      <PageHeader title="Torneos" subtitle="Torneos internos y externos: inscripción de alumnos con edad, disciplina, tiempo de práctica, demostración, tui shou o combate (con peso).">
        <button className="btn btn-primary" onClick={() => setEditing({})}>+ Nuevo torneo</button>
      </PageHeader>
      {!list ? <Loading error={error} /> : list.length === 0 ? (
        <Empty>Todavía no hay torneos. Cargá el primero con «Nuevo torneo».</Empty>
      ) : (
        <div className="card card-flush">
          <table className="table table-hover">
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Escuela anfitriona</th><th>Estado</th><th className="right">Inscriptos</th></tr></thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id} onClick={() => setOpen(t.id)} className={t.date < now ? 'row-past' : ''}>
                  <td className="nowrap" data-sort={`${t.date}#${t.id}`}><strong>{weekday(t.date)} {fmtDate(t.date)}</strong></td>
                  <td>{label(KINDS, t.kind)}</td>
                  <td>{t.host_name}</td>
                  <td>{t.date > now ? <Badge tone="info">Próximo</Badge> : t.date === now ? <Badge tone="warn">Hoy</Badge> : <Badge tone="muted">Realizado</Badge>}</td>
                  <td className="right">{t.registered}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <TournamentForm tournament={editing} onClose={() => setEditing(null)}
        onSaved={(id) => { setEditing(null); reload(); if (!editing.id) setOpen(id); }} />}
      {open && !editing && <TournamentDetail id={open} onClose={() => { setOpen(null); reload(); }}
        onEdit={(t) => setEditing(t)} onDeleted={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function TournamentForm({ tournament, onClose, onSaved }) {
  const act = useAction();
  const [values, setValues, bind] = useForm({ kind: '', date: today(), host: '', fee: '', ...tournament, host: tournament.host || '' });
  const submit = async (e) => {
    e.preventDefault();
    const { id, kind, date, host, fee } = values;
    const saved = await act(() => call('saveTournament', { id, kind, date, host, fee }), tournament.id ? 'Torneo actualizado' : 'Torneo creado');
    if (saved) onSaved(saved);
  };
  return (
    <Modal title={tournament.id ? 'Editar torneo' : 'Nuevo torneo'} onClose={onClose} width={460}>
      <form onSubmit={submit} className="form-grid">
        <div className="field field-full">
          <span className="field-label">Tipo *</span>
          <div className="segmented" role="radiogroup" aria-label="Tipo de torneo">
            {KINDS.map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={values.kind === k} className={values.kind === k ? 'active' : ''}
                onClick={() => setValues((v) => ({ ...v, kind: k }))}>{l}</button>
            ))}
          </div>
        </div>
        {values.kind === 'externo' && (
          <Field label="Escuela anfitriona *" full><input {...bind('host')} required autoFocus placeholder="Qué escuela de artes marciales organiza el torneo" /></Field>
        )}
        <Field label="Fecha *"><input type="date" {...bind('date')} required /></Field>
        <Field label="Costo" hint="Lo paga cada alumno una sola vez, aunque se inscriba en internas y en externas.">
          <input type="number" min="0" step="any" {...bind('fee')} placeholder="0" />
        </Field>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={!values.kind}>Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function TournamentDetail({ id, onClose, onEdit, onDeleted }) {
  const { settings } = useApp();
  const money = (n) => fmtMoney(n);
  const [paying, setPaying] = useState(null);
  const [doc, setDoc] = useState(false);
  const { confirm } = useUi();
  const act = useAction();
  const [t, reload, error] = useData(() => call('getTournament', id), [id]);
  const [reg, setReg] = useState(null); // {} = nueva; registro = edición
  if (!t) return <Modal title="Torneo" onClose={onClose}><Loading error={error} /></Modal>;

  const remove = async () => {
    if (await confirm(`¿Eliminar el torneo ${t.kind} del ${fmtDate(t.date)}${t.registrations.length ? ` y sus ${t.registrations.length} inscripciones` : ''}?\n\nEs definitivo: no se puede deshacer.`, { okLabel: 'Eliminar', danger: true })
      && await act(() => call('deleteTournament', t.id), 'Torneo eliminado')) onDeleted();
  };
  const people = new Set(t.registrations.map((r) => r.student_id)).size;
  const once = t.registrations.filter((r) => r.first_of_student); // un pago por alumno
  const collected = once.reduce((a, r) => a + r.paid, 0);
  const byCat = CATEGORIES.map(([k, l]) => [l, t.registrations.filter((r) => r.category === k).length]).filter(([, n]) => n);

  return (
    <Modal title={`Torneo ${t.kind} en ${t.host_name} · ${weekday(t.date).toLowerCase()} ${fmtDate(t.date)}`} onClose={onClose} width={1100}>
      <div className="detail-head">
        <div className="detail-badges">
          <span className="muted">{t.fee > 0 ? `Costo ${money(t.fee)} · ` : 'Sin costo · '}{people} inscriptos{people !== t.registrations.length ? ` (${t.registrations.length} inscripciones)` : ''}{byCat.length ? ' · ' + byCat.map(([l, n]) => `${l}: ${n}`).join(' · ') : ''}</span>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => onEdit(t)}>Editar</button>
          <button className="btn btn-ghost-danger" onClick={remove}>Eliminar</button>
          <button className="btn" disabled={!t.registrations.length} onClick={() => setDoc(true)}>Listado de inscriptos</button>
          {t.kind === 'interno' && <button className="btn" onClick={() => setReg({ external: 1 })}>+ Inscribir externo</button>}
          <button className="btn btn-primary" onClick={() => setReg({})}>+ Inscribir alumno</button>
        </div>
      </div>
      {t.kind === 'externo' && t.fee > 0 && (
        <p className="host-note">Lo que pagan los alumnos no es un ingreso de la escuela: se cobra para pagarle a <strong>{t.host}</strong>.
          Cobrado hasta ahora: <strong>{money(collected)}</strong>{once.some((r) => r.due > 0) ? ` · falta cobrar ${money(once.reduce((a, r) => a + r.due, 0))}` : ''}.</p>
      )}
      {t.registrations.length === 0 ? <Empty>Todavía no hay alumnos inscriptos.</Empty> : (
        <div className="card card-flush">
          <table className="table table-hover">
            <thead><tr><th>Alumno</th><th className="right">Edad</th><th className="right">Peso</th><th>Disciplina</th><th>Tiempo de práctica</th><th>Demuestra</th><th>Pago</th></tr></thead>
            <tbody>
              {t.registrations.map((r) => {
                const demos = [...COMPETE, ...DEMOS].filter(([k]) => r[k]).map(([, l]) => l);
                return (
                  <tr key={r.id} onClick={() => setReg(r)}>
                    <td><strong className="student-name">{fullName(r)}</strong>{r.external
                      ? <> <Badge tone="info">Externo</Badge>{r.origin && <span className="muted small"> {r.origin}</span>}</>
                      : <span className="muted small"> N.º {fmtStudentNumber(r.student_number)}</span>}</td>
                    <td className="right">{r.age}</td>
                    <td className="right nowrap">{needsWeight(r) ? kg(r.weight) : '—'}</td>
                    <td>{label(STYLES, r.style)}</td>
                    <td>{label(CATEGORIES, r.category)}</td>
                    <td>{demos.length ? demos.join(', ') : <span className="muted">No demuestra</span>}</td>
                    <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                      {!r.first_of_student ? <span className="muted small">(un solo pago por torneo)</span>
                        : r.fee === 0 ? <span className="muted">Sin costo</span>
                        : <PayStatus due={r.due} paid={r.paid} exempt={r.exempt} onPay={() => setPaying(r.external ? { id: t.id, external_id: r.external_id } : { id: t.id, student_id: r.student_id })} label={`Registrar pago del torneo de ${fullName(r)}`} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {reg && <RegistrationForm tournament={t} reg={reg} onClose={() => setReg(null)} onSaved={() => { setReg(null); reload(); }} onAdded={reload} />}
      {doc && <DocPreview title={`Listado de inscriptos · torneo ${t.kind} del ${fmtDate(t.date)}`} args={{ kind: 'tournament-list', tournament_id: t.id }}
        note="Hoja A4 apaisada, agrupada por tiempo de práctica. Sirve para entregar a la escuela anfitriona." onClose={() => setDoc(false)} />}
      {paying && <SeminarPaymentForm tournament={paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); reload(); }} />}
    </Modal>
  );
}

// Alumno nuevo: «Inscribir y seguir» (como en los exámenes) inscribe y deja la ventana abierta para el próximo.
function RegistrationForm({ tournament, reg, onClose, onSaved, onAdded }) {
  const { notify } = useUi();
  const act = useAction();
  const formRef = useRef(null);
  const [added, setAdded] = useState([]); // inscriptos con «Inscribir y seguir» en esta ventana
  const editing = !!reg.id;
  const isExt = !!reg.external; // persona de otra escuela (solo torneos internos)
  const [students] = useData(() => call('listStudents', { status: 'all' })); // los inactivos aparecen aparte, al final del buscador
  // Cada alumno puede inscribirse una vez en cada disciplina (internas, externas, taiji, combate, tui shou), cada una con sus demostraciones.
  const others = tournament.registrations.filter((r) => r.id !== reg.id);
  const stylesOf = (sid) => (isExt
    ? others.filter((r) => reg.external_id && r.external_id === reg.external_id).map((r) => r.style)
    : others.filter((r) => String(r.student_id) === String(sid)).map((r) => r.style));
  const full = new Set(others.map((r) => r.student_id).filter((sid) => stylesOf(sid).length >= STYLES.length));
  const blank = { student_id: '', x_first_name: '', x_last_name: '', x_dni: '', x_phone: '', x_origin: '', age: '', weight: '', style: '', category: '', demo_short: 0, demo_long: 0, demo_empty: 0, demo_special_weapons: 0, demo_special_forms: 0, compete_tui_shou: 0, compete_combat: 0 };
  const [values, setValues, bind] = useForm({ ...blank, ...reg, weight: reg.weight ?? '' });
  const review = useSpellReview();

  const chooseStudent = (sid) => {
    const s = (students || []).find((x) => String(x.id) === String(sid));
    // Si ya está inscripto en otra disciplina: se propone la misma edad, el mismo peso y el mismo tiempo de práctica.
    const prev = others.find((r) => String(r.student_id) === String(sid));
    setValues((v) => ({ ...v, student_id: sid,
      age: prev ? prev.age : s ? ageOn(s.birth_date, tournament.date) : v.age,
      weight: prev && prev.weight !== null ? prev.weight : v.weight,
      category: prev ? prev.category : v.category,
      style: sid && !stylesOf(sid).includes(v.style) ? v.style : '',
    }));
  };
  const prevReg = !editing && values.student_id ? others.find((r) => String(r.student_id) === String(values.student_id)) : null;
  const submit = async (e) => {
    e.preventDefault();
    const { first_name, last_name, student_number, birth_date, active, paid, exempt, due, fee, first_of_student, dni, external: _external, origin, phone, email,
      x_first_name, x_last_name, x_dni, x_phone, x_origin, ...data } = values;
    let ext = isExt && !editing ? { first_name: x_first_name, last_name: x_last_name, dni: x_dni, phone: x_phone, origin: x_origin } : undefined;
    if (ext) {
      ext = await review(ext);
      if (!ext) return;
      setValues((v) => ({ ...v, x_first_name: ext.first_name, x_last_name: ext.last_name }));
    }
    const who = isExt
      ? { student_id: null, external_id: reg.external_id || null, external: ext }
      : { student_id: Number(values.student_id) };
    const more = !editing && !isExt && e.nativeEvent?.submitter?.name === 'seguir';
    if (!(await act(() => call('saveTournamentRegistration', { ...data, ...who, tournament_id: tournament.id }),
      more ? null : editing ? 'Inscripción actualizada' : isExt ? 'Externo inscripto' : 'Alumno inscripto'))) return;
    if (!more) { onSaved(); return; }
    const name = student ? fullName(student) : 'Alumno';
    notify(`${name} inscripto (${label(STYLES, values.style)})`);
    setAdded((a) => [...a, `${name} · ${label(STYLES, values.style)}`]);
    setValues({ ...blank });
    onAdded();
    markClean(formRef.current);
  };
  const undoableDelete = useUndoableDelete();
  const remove = () => undoableDelete({
    question: `¿Eliminar la inscripción de ${fullName(reg)} al torneo?`,
    consequences: [reg.paid + reg.exempt > 0 && 'los pagos que registró para este torneo (si no tiene otra inscripción en el mismo torneo)'],
    run: () => call('deleteTournamentRegistration', reg.id), done: 'Inscripción eliminada', onChanged: onSaved,
  });
  const student = (students || []).find((x) => String(x.id) === String(values.student_id));

  return (
    <Modal title={editing ? `Inscripción de ${fullName(reg)}` : isExt ? 'Inscribir externo al torneo' : 'Inscribir alumno al torneo'} onClose={onClose} width={560}>
      <form onSubmit={submit} className="form-grid">
        {isExt && !editing && (
          <>
            <p className="field-full muted small" style={{ margin: 0 }}>Alguien de otra escuela. Si ya vino a un seminario o a otro torneo, con el DNI se reconocen sus datos.</p>
            <Field label="Nombre *"><input {...bind('x_first_name')} required autoFocus /></Field>
            <Field label="Apellido *"><input {...bind('x_last_name')} required /></Field>
            <Field label="DNI *"><input {...bind('x_dni')} required inputMode="numeric" /></Field>
            <Field label="Teléfono"><input {...bind('x_phone')} /></Field>
            <Field label="Escuela o instructor de origen" full><input {...bind('x_origin')} /></Field>
          </>
        )}
        {!editing && !isExt && (
          <div className="field field-full">
            <span className="field-label">Alumno *</span>
            <StudentTypeahead key={added.length} students={(students || []).filter((s) => !full.has(s.id))} value={values.student_id} onChange={chooseStudent} autoFocus required
              emptyText="No hay alumnos que coincidan (o ya están inscriptos)." />
          </div>
        )}
        {prevReg && (
          <p className="field-full host-note">Ya está inscripto en <strong>{stylesOf(values.student_id).map((k) => label(STYLES, k).toLowerCase()).join(', ')}</strong>.
            Esta es una inscripción aparte, con sus propias demostraciones. El costo del torneo se paga una sola vez.</p>
        )}
        <Field label="Edad *" hint={student && !student.birth_date ? 'No tiene cargada la fecha de nacimiento.' : 'A la fecha del torneo.'}>
          <input type="number" min="3" max="100" step="1" {...bind('age')} required />
        </Field>
        <Field label="Disciplina *">
          <select value={values.style || ''} required onChange={(e) => {
            const style = e.target.value;
            // al cambiar la disciplina se desmarcan tui shou / combate si ya no corresponden
            setValues((v) => ({ ...v, style, ...Object.fromEntries(COMPETE.filter(([, , st]) => !st.includes(style)).map(([k]) => [k, 0])) }));
          }}>
            <option value="">Elegí…</option>
            {STYLES.map(([k, l]) => <option key={k} value={k} disabled={stylesOf(values.student_id).includes(k)}>{l}{stylesOf(values.student_id).includes(k) ? ' (ya inscripto)' : ''}</option>)}
          </select>
        </Field>
        <Field label="Tiempo de práctica *">
          <select {...bind('category')} required>
            <option value="">Elegí…</option>
            {PRACTICE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <div className="field field-full">
          <span className="field-label">Se presenta a demostrar</span>
          <div className="demo-checks">
            {[...DEMOS, ...competeFor(values.style)].map(([k, l]) => (
              <label key={k} className="check"><input type="checkbox" checked={!!values[k]} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.checked ? 1 : 0 }))} /> {l}</label>
            ))}
          </div>
          <span className="field-hint">Puede ser más de una, o ninguna.{!values.style ? ' Tui shou (taiji o internas) y combate (externas) aparecen al elegir la disciplina.' : ''}</span>
        </div>
        {needsWeight(values) && (
          <Field label="Peso (kg) *" hint={`Se pide para ${values.compete_combat ? 'combate' : 'tui shou'}.`}><input type="number" min="10" max="250" step="0.1" {...bind('weight')} required /></Field>
        )}
        {added.length > 0 && (
          <div className="field-full fee-box">
            <strong>Inscriptos en esta ventana ({added.length}):</strong>
            {added.map((t, i) => <span key={i} className="muted small">{t}</span>)}
          </div>
        )}
        <div className="modal-actions field-full">
          {editing && <button type="button" className="btn btn-ghost-danger" style={{ marginRight: 'auto' }} onClick={remove}>Eliminar inscripción</button>}
          <button type="button" className="btn" onClick={onClose}>{added.length ? 'Terminar' : 'Cancelar'}</button>
          {!editing && !isExt && <button className="btn" name="seguir">Inscribir y seguir</button>}
          <button className="btn btn-primary">{editing ? 'Guardar' : 'Inscribir'}</button>
        </div>
      </form>
    </Modal>
  );
}

// Vista previa del listado, con botones para imprimir o guardar en PDF.
function DocPreview({ title, args, note, onClose }) {
  const { notify } = useUi();
  const [html, setHtml] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { window.backend.docHtml({ ...args, preview: true }).then((r) => (r.error ? setError(r.error) : setHtml(r.data))); }, []);
  const run = async (fn, okMsg) => {
    setBusy(true);
    const r = await fn(args);
    setBusy(false);
    if (r.error) notify(r.error, 'error');
    else if (!r.canceled) notify(okMsg);
  };
  return (
    <Modal title={title} onClose={onClose} width={980}>
      <p className="muted small">{note}</p>
      {!html ? <Loading error={error} /> : (
        <div className="doc-stage doc-a4-landscape"><iframe className="doc-frame" title="Vista previa" srcDoc={html} sandbox="" /></div>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF guardado')} disabled={!html || busy}>Guardar PDF</button>
        <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Enviado a imprimir')} disabled={!html || busy}>Imprimir</button>
      </div>
    </Modal>
  );
}
