import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Badge, BadgeButton, Empty, Field, Loading, markClean, Modal, PageAction, PageHeader, PayStatus, rowClick, useAction, useData, useForm, useUi, useUndoableDelete } from '../components/ui.jsx';
import StudentTypeahead from '../components/StudentTypeahead.jsx';
import { RankDot } from '../components/RankBadge.jsx';
import { DisciplineSelect, RankSelect, useNextRank, useStudentDisciplines } from '../components/GradeForm.jsx';
import Graduaciones from './Graduaciones.jsx';
import PaymentForm from '../components/PaymentForm.jsx';
import { DEBT_START, WEEKDAYS, fmtDate, fmtMoney, fmtPeriod, fullName, today } from '../util.js';
import { useSpellReview } from '../components/Spelling.jsx';

// Notas de examen: de 1 a 10 con hasta 2 decimales; aprueba con 4 o más (la cuenta la hace el sistema al guardar).
export const PASSING_SCORE = 4;
export const fmtScore = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 }));
const RESULT_LABEL = { pendiente: 'Pendiente', aprobado: 'Aprobado', desaprobado: 'Desaprobado', ausente: 'Ausente' };
const RESULT_TONE = { pendiente: 'neutral', aprobado: 'ok', desaprobado: 'danger', ausente: 'muted' };
const weekday = (iso) => WEEKDAYS[((new Date(iso + 'T00:00:00').getDay() + 6) % 7) + 1];

export default function Examenes() {
  const [tab, setTab] = useState('examenes');
  return (
    <>
      <PageHeader title="Exámenes" subtitle="Programá exámenes, inscribí alumnos y cargá las notas (de 1 a 10; aprueba con 4 o más). Al aprobar, el alumno recibe la graduación." />
      <div className="tabs tabs-page">
        <button className={tab === 'examenes' ? 'active' : ''} onClick={() => setTab('examenes')}>Exámenes</button>
        <button className={tab === 'inscripciones' ? 'active' : ''} onClick={() => setTab('inscripciones')}>Inscripciones</button>
        <button className={tab === 'historial' ? 'active' : ''} onClick={() => setTab('historial')}>Historial de graduaciones</button>
      </div>
      {tab === 'examenes' ? <ExamList /> : tab === 'inscripciones' ? <Inscripciones /> : <Graduaciones />}
    </>
  );
}

function ExamList() {
  const { settings } = useApp();
  const [exams, reload, error] = useData(() => call('listExams'));
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(null);
  const now = today();

  return (
    <>
      <PageAction><button className="btn btn-primary" onClick={() => setEditing({})}>+ Programar examen</button></PageAction>
      {!exams ? <Loading error={error} /> : exams.length === 0 ? (
        <Empty>Todavía no hay exámenes. Programá el primero con «Programar examen».</Empty>
      ) : (
        <div className="card card-flush">
          <table className="table table-hover">
            <thead><tr><th>Fecha</th><th>Estado</th><th className="right">Inscriptos</th><th className="right">Aprobados</th><th>Notas</th></tr></thead>
            <tbody>
              {exams.map((e) => (
                <tr key={e.id} onClick={() => setOpen(e.id)}>
                  <td className="nowrap" data-sort={`${e.date}#${e.id}`}><strong>{weekday(e.date)} {fmtDate(e.date)}</strong></td>
                  <td>{e.date >= now ? <Badge tone="info">{e.date === now ? 'Hoy' : 'Próximo'}</Badge>
                    : e.pending ? <Badge tone="warn">Faltan resultados</Badge> : <Badge tone="muted">Realizado</Badge>}</td>
                  <td className="right">{e.registered}</td>
                  <td className="right">{e.approved}</td>
                  <td className="muted small">{e.notes || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ExamForm exam={editing} onClose={() => setEditing(null)}
        onSaved={(id) => { setEditing(null); reload(); if (!editing.id) setOpen(id); }} />}
      {open && !editing && <ExamDetail id={open} onClose={() => { setOpen(null); reload(); }}
        onEdit={(e) => setEditing(e)} onDeleted={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function ExamForm({ exam, onClose, onSaved }) {
  const { settings } = useApp();
  const act = useAction();
  const { notify } = useUi();
  // Un examen nuevo viene con «Núcleo central» en Notas (se puede cambiar o borrar); al editar, queda lo que tenía.
  const [values, , bind] = useForm({ date: today(), notes: exam.id ? '' : 'Núcleo central', ...exam });
  // Mesa de examen: de 2 a 3 evaluadores, elegidos entre los instructores y el maestro (en el orden en que se tildan).
  const [evaluatorIds, setEvaluatorIds] = useState(() => (exam.evaluators || []).map((x) => x.id));
  const [candidates] = useData(() => call('examEvaluatorCandidates', { include: (exam.evaluators || []).map((x) => x.id) }));
  const toggleEvaluator = (id) => setEvaluatorIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : l.length >= 3 ? l : [...l, id]));
  const submit = async (e) => {
    e.preventDefault();
    if (evaluatorIds.length < 2) { notify('Elegí entre 2 y 3 evaluadores para la mesa del examen', 'error'); return; }
    const { registrations, fee, evaluators, ...data } = values;
    const id = await act(() => call('saveExam', { ...data, evaluator_ids: evaluatorIds }), exam.id ? 'Examen actualizado' : 'Examen programado');
    if (id) onSaved(exam.id || id);
  };
  return (
    <Modal title={exam.id ? 'Editar examen' : 'Programar examen'} onClose={onClose} width={520}>
      <form onSubmit={submit} className="form-grid">
        <Field label="Fecha *"><input type="date" {...bind('date')} required autoFocus /></Field>
        <div />
        <Field label="Notas" full><input {...bind('notes')} placeholder="Ej.: lugar, horario…" /></Field>
        <div className="field field-full">
          <span className="field-label">Evaluadores * <span className="muted small">(de 2 a 3 · {evaluatorIds.length} elegidos)</span></span>
          {!candidates ? <span className="muted small">Cargando…</span> : candidates.length < 2 ? (
            <span className="field-hint text-warn">Hacen falta al menos 2 instructores: marcalos como instructores en la ficha de cada alumno.</span>
          ) : (
            <div className="check-grid">
              {candidates.map((c) => {
                const pos = evaluatorIds.indexOf(c.id);
                return (
                  <label key={c.id} className={`check ${pos === -1 && evaluatorIds.length >= 3 ? 'muted' : ''}`}>
                    <input type="checkbox" checked={pos !== -1} disabled={pos === -1 && evaluatorIds.length >= 3} onChange={() => toggleEvaluator(c.id)} />
                    <span>{c.first_name} {c.last_name}{(c.master_title || c.is_teacher) ? <span className="muted small"> · Maestro</span> : null}</span>
                  </label>
                );
              })}
            </div>
          )}
          {evaluatorIds.length >= 3 && <span className="field-hint">Ya hay 3 evaluadores: para cambiar uno, destildá otro primero.</span>}
        </div>
        <p className="muted small" style={{ gridColumn: '1 / -1', margin: 0 }}>Ese día se suspenden automáticamente las clases de la tarde (las que empiezan desde las 12:00). Las de la mañana se dictan igual.</p>
        {exam.id && <p className="field-full muted small">Si cambiás la fecha, también cambia la fecha de las graduaciones ya aprobadas en este examen.</p>}
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function ExamDetail({ id, onClose, onEdit, onDeleted }) {
  const { settings } = useApp();
  const { confirm } = useUi();
  const act = useAction();
  const [exam, reload, error] = useData(() => call('getExam', id), [id]);
  const [registering, setRegistering] = useState(false);
  const [certs, setCerts] = useState(null);
  const [sheet, setSheet] = useState(null); // 'exam-list' | 'exam-eval'
  const money = (n) => fmtMoney(n);

  if (!exam) return <Modal title="Examen" onClose={onClose}><Loading error={error} /></Modal>;

  const removeExam = async () => {
    if (await confirm(`¿Eliminar el examen del ${fmtDate(exam.date)}${exam.registrations.length ? ' y sus inscripciones' : ''}?\n\nEs definitivo: no se puede deshacer.`, { okLabel: 'Eliminar', danger: true })
      && await act(() => call('deleteExam', exam.id), 'Examen eliminado')) onDeleted();
  };
  const approved = exam.registrations.filter((r) => r.result === 'aprobado').length;
  const certRows = exam.registrations.filter((r) => r.result === 'pendiente' || r.result === 'aprobado');

  return (
    <Modal title={`Examen del ${weekday(exam.date).toLowerCase()} ${fmtDate(exam.date)}`} onClose={onClose} width={1000}>
      <div className="detail-head">
        <div className="detail-badges">
          <span className="muted">{exam.registrations.length} inscriptos · {approved} aprobados</span>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => onEdit(exam)}>Editar</button>
          <button className="btn btn-ghost-danger" onClick={removeExam}>Eliminar</button>
          <button className="btn" disabled={!certRows.length} title={certRows.length ? '' : 'Se generan para inscripciones pendientes o aprobadas'}
            onClick={() => setCerts(certRows)}>Certificados{certRows.length ? ` (${certRows.length})` : ''}</button>
          <button className="btn btn-primary" onClick={() => setRegistering(true)}>+ Inscribir alumno</button>
        </div>
      </div>
      {exam.notes && <p className="muted">{exam.notes}</p>}
      <div className="exam-sheets-bar">
        <span>{exam.evaluators.length >= 2
          ? <><span className="muted">Evaluadores:</span> {exam.evaluators.map((x) => `${x.first_name} ${x.last_name}`).join(' · ')}</>
          : <span className="text-warn">Faltan los evaluadores (de 2 a 3): cargalos con «Editar».</span>}</span>
        <span className="actions-right">
          <button className="btn btn-sm" onClick={() => setSheet('exam-list')}>Lista de inscriptos</button>
          <button className="btn btn-sm" disabled={exam.evaluators.length < 2}
            title={exam.evaluators.length < 2 ? 'Primero cargá los evaluadores del examen' : ''} onClick={() => setSheet('exam-eval')}>Planillas de evaluación</button>
        </span>
      </div>
      {exam.registrations.length === 0 ? <Empty>Todavía no hay alumnos inscriptos.</Empty>
        : <RegistrationsTable rows={exam.registrations} onChanged={reload} onCertificate={(r) => setCerts([r])} />}
      {certs && <ExamCertDialog exam={exam} rows={certs} onClose={() => setCerts(null)} />}
      {sheet && <ExamSheetDialog exam={exam} kind={sheet} onClose={() => setSheet(null)} />}
      {registering && <RegistrationForm exam={exam} onClose={() => setRegistering(false)} onSaved={() => { setRegistering(false); reload(); }} />}
    </Modal>
  );
}

// Pestaña Inscripciones: todas las inscripciones (o solo las que esperan resultado), con su pago y resultado.
// Marcar «Aprobado» carga la graduación en el historial del alumno.
function Inscripciones() {
  const [exams] = useData(() => call('listExams'));
  const [examId, setExamId] = useState('');
  const [pending, setPending] = useState(true);
  const [rows, reload, error] = useData(() => call('listRegistrations', { exam_id: examId ? Number(examId) : undefined, pending }), [examId, pending]);
  const [registering, setRegistering] = useState(false);
  return (
    <>
      <div className="toolbar">
        <label className="inline">Examen
          <select value={examId} onChange={(e) => setExamId(e.target.value)}>
            <option value="">Todos</option>
            {(exams || []).map((e) => <option key={e.id} value={e.id}>{weekday(e.date)} {fmtDate(e.date)}</option>)}
          </select>
        </label>
        <div className="actions-right toolbar-checks">
          <label className="check"><input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Solo pendientes de resultado</label>
        </div>
        <PageAction><button className="btn btn-primary" onClick={() => setRegistering(true)}>+ Inscribir alumno</button></PageAction>
      </div>
      {!rows ? <Loading error={error} /> : rows.length === 0 ? (
        <Empty>{pending ? 'No hay inscripciones esperando resultado.' : 'No hay inscripciones.'} Inscribí alumnos con «Inscribir alumno».</Empty>
      ) : (
        <div className="card card-flush"><RegistrationsTable rows={rows} showExam onChanged={reload} /></div>
      )}
      <p className="muted small">Cargá la nota de 1 a 10 (hasta 2 decimales) y Enter para pasar al siguiente: con 4 o más aprueba y la faja se agrega al historial del alumno; si después la nota baja de 4 o se marca ausente, se quita.</p>
      {registering && <RegistrationForm exam={examId ? (exams || []).find((e) => e.id === Number(examId)) : null}
        onClose={() => setRegistering(false)} onSaved={() => { setRegistering(false); reload(); }} />}
    </>
  );
}

// Tabla de inscripciones (se usa en el detalle de un examen y en la pestaña Inscripciones).
function RegistrationsTable({ rows, showExam, onChanged, onCertificate }) {
  const { settings } = useApp();
  const undoableDelete = useUndoableDelete();
  const act = useAction();
  const { notify } = useUi();
  const [paying, setPaying] = useState(null);
  const money = (n) => fmtMoney(n);

  // Guarda la nota (o el resultado sin nota: ausente / pendiente). Devuelve true si se guardó.
  const save = async (r, change) => {
    const out = await act(() => call('setExamResult', { id: r.id, ...change }));
    if (!out) return false;
    notify(out.result === 'aprobado' && r.result !== 'aprobado' ? `${fullName(r)} aprobó con ${fmtScore(out.score)}: se cargó la graduación «${r.rank}» en ${r.discipline}`
      : out.result !== 'aprobado' && r.result === 'aprobado' ? `${fullName(r)}: ${RESULT_LABEL[out.result].toLowerCase()}${out.score != null ? ` con ${fmtScore(out.score)}` : ''}; se quitó la graduación del historial`
      : `${fullName(r)}: ${out.score != null ? `nota ${fmtScore(out.score)} · ` : ''}${RESULT_LABEL[out.result].toLowerCase()}`);
    onChanged();
    return true;
  };
  const removeReg = (r) => undoableDelete({
    question: `¿Eliminar la inscripción de ${fullName(r)} al examen del ${fmtDate(r.exam_date)} (${r.discipline} – ${r.rank})?`,
    consequences: [
      r.result === 'aprobado' && `la graduación «${r.rank}» en ${r.discipline} del historial`,
      r.paid + r.exempt > 0 && `los pagos registrados de este examen (${fmtMoney(r.paid + r.exempt)})`,
    ],
    run: () => call('deleteRegistration', r.id), done: 'Inscripción eliminada', onChanged,
  });
  const payment = (r) => {
    if (r.exam_date.slice(0, 7) < DEBT_START && r.paid + r.exempt === 0) return <Badge tone="muted">Sin deuda (antes de {fmtPeriod(DEBT_START).toLowerCase()})</Badge>;
    // la etiqueta del estado es el botón para registrar el pago (sin un botón aparte: la tabla entra y la fila no crece)
    return <PayStatus due={r.due} paid={r.paid} exempt={r.exempt} onPay={() => setPaying(r)} label={`Registrar pago del examen de ${fullName(r)}`} />;
  };

  return (
    <>
      <table className="table">
        <thead><tr>{showExam && <th>Examen</th>}<th>Alumno</th><th>Disciplina</th><th>Rinde</th><th className="right">Costo</th><th>Pago</th><th>Nota y resultado</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => (
            // con deuda, la fila registra el pago (como la etiqueta del estado)
            <tr key={r.id} {...(r.due > 0 && !(r.exam_date.slice(0, 7) < DEBT_START && r.paid + r.exempt === 0)
              ? { className: 'row-click', onClick: rowClick(() => setPaying(r)), title: 'Registrar pago del examen' } : {})}>
              {showExam && <td className="nowrap" data-sort={`${r.exam_date}#${r.id}`}>{fmtDate(r.exam_date)}</td>}
              <td><strong className="student-name">{fullName(r)}</strong>{!r.active && <span className="muted small"> (inactivo)</span>}</td>
              <td>{r.discipline}</td>
              <td data-sort={r.rank}><RankDot rank={r.rank} /></td>{/* faja que rinde: solo el color (ordena por el nombre) */}
              <td className="right nowrap">{money(r.fee)}</td>
              <td className="nowrap">{payment(r)}</td>
              <td>
                {r.exam_date > today() && r.result === 'pendiente' ? (
                  <span className="muted small" title="El resultado se carga a partir del día del examen">Pendiente · se carga el {fmtDate(r.exam_date)}</span>
                ) : <ScoreCell r={r} onSave={(change) => save(r, change)} />}
              </td>
              <td className="right nowrap">
                {onCertificate && (r.result === 'pendiente' || r.result === 'aprobado') && (
                  <button className="btn btn-sm" onClick={() => onCertificate(r)}>Certificado</button>
                )}{' '}
                <button className="icon-btn" title="Eliminar inscripción" aria-label={`Eliminar inscripción de ${fullName(r)}`} onClick={() => removeReg(r)}>🗑</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {paying && <PaymentForm studentId={paying.student_id} defaults={{ exam_registration_id: paying.id }}
        onClose={() => setPaying(null)} onSaved={() => { setPaying(null); onChanged(); }} />}
    </>
  );
}

// Nota de una inscripción: se escribe (1 a 10, coma o punto decimal) y se guarda con Enter o al salir del campo; Enter
// pasa a la nota del alumno siguiente. Vacío = pendiente. «Ausente» no lleva nota.
function ScoreCell({ r, onSave }) {
  const [text, setText] = useState(fmtScore(r.score));
  const saved = useRef(fmtScore(r.score)); // lo último guardado (Enter guarda y el blur que sigue no repite)
  useEffect(() => { saved.current = fmtScore(r.score); setText(fmtScore(r.score)); }, [r.score, r.result]);
  const ref = useRef(null);
  const textRef = useRef(text); // el texto actual (el blur que sigue a Enter puede correr antes de que se redibuje)
  textRef.current = text;
  const inflight = useRef(false);
  const commit = async () => {
    const t = textRef.current.trim();
    if (inflight.current || t === saved.current) return true;
    inflight.current = true;
    const prev = saved.current;
    saved.current = t;
    // vacío = vuelve a pendiente; si no, el backend valida la escala (1 a 10, hasta 2 decimales)
    const ok = t === '' ? (r.result === 'pendiente' ? true : await onSave({ result: 'pendiente' })) : await onSave({ score: t.replace(',', '.') });
    inflight.current = false;
    if (!ok) { saved.current = prev; textRef.current = prev; setText(prev); }
    return ok;
  };
  const onKeyDown = async (e) => {
    if (e.key === 'Escape') { setText(fmtScore(r.score)); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const all = [...document.querySelectorAll('input[data-score]')];
    const next = all[all.indexOf(ref.current) + 1];
    if (!(await commit())) { ref.current?.select(); return; } // nota inválida: se queda en el campo para corregirla
    if (next) { next.focus(); next.select(); } else ref.current?.blur();
  };
  const ausente = r.result === 'ausente';
  return (
    <span className="score-cell">
      <input ref={ref} data-score data-nodirty className={`score-input result-${r.result}`} inputMode="decimal" value={ausente ? '' : text}
        placeholder={ausente ? '—' : '1 a 10'} disabled={ausente} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={onKeyDown}
        onFocus={(e) => e.target.select()} aria-label={`Nota de ${fullName(r)}`} title="Nota de 1 a 10 (hasta 2 decimales). Aprueba con 4 o más." />
      <Badge tone={RESULT_TONE[r.result]}>{RESULT_LABEL[r.result]}</Badge>
      <button type="button" className="btn btn-xs" onClick={() => onSave(ausente ? { result: 'pendiente' } : { result: 'ausente' })}
        title={ausente ? 'Vuelve a pendiente para cargarle la nota' : 'No se presentó: queda sin nota'}>{ausente ? 'Quitar ausente' : 'Ausente'}</button>
    </span>
  );
}

// Inscripción de un alumno a un examen. Si no viene el examen, se elige entre los próximos.
export function RegistrationForm({ exam, onClose, onSaved }) {
  const { settings } = useApp();
  const act = useAction();
  const [students] = useData(() => call('listStudents', { status: 'active' }));
  const [exams] = useData(() => (exam ? Promise.resolve([exam]) : call('listExams').then((l) => l.filter((e) => e.date >= today()).sort((a, b) => a.date.localeCompare(b.date)))));
  const [values, setValues, bind] = useForm({ exam_id: exam ? exam.id : '', student_id: '', discipline: '', rank: '' });
  const [hint, markTouched, resetRank] = useNextRank(values, setValues);
  const { notify } = useUi();
  const formRef = useRef(null);
  const [added, setAdded] = useState([]); // inscriptos con «Inscribir y seguir» en esta ventana
  useEffect(() => { if (!values.exam_id && exams?.length) setValues((v) => ({ ...v, exam_id: exams[0].id })); }, [exams]);
  const chosen = (exams || []).find((e) => e.id === Number(values.exam_id));

  // Solo las disciplinas que cursa el alumno; si es una sola, queda elegida.
  const studentDiscs = useStudentDisciplines(values.student_id, (d) => setValues((v) => ({ ...v, discipline: d })));
  // Costo: % de la cuota según la faja que rinde.
  const [quote, setQuote] = useState(null);
  useEffect(() => {
    setQuote(null);
    if (!values.discipline || !values.rank || !chosen) return;
    call('examFeeFor', { discipline: values.discipline, rank: values.rank, date: chosen.date, student_id: Number(values.student_id) }).then(setQuote);
  }, [values.student_id, values.discipline, values.rank, chosen?.id]);

  // «Inscribir y seguir»: inscribe y deja la ventana abierta con el mismo examen, lista para el próximo alumno.
  const submit = async (e) => {
    e.preventDefault();
    const more = e.nativeEvent?.submitter?.name === 'seguir';
    if (!values.student_id) { notify('Elegí un alumno', 'error'); return; }
    const ok = await act(() => call('registerToExam', { ...values, exam_id: Number(values.exam_id), student_id: Number(values.student_id) }), more ? null : 'Alumno inscripto');
    if (!ok) return;
    if (!more) { onSaved(); return; }
    const s = (students || []).find((x) => String(x.id) === String(values.student_id));
    const name = s ? fullName(s) : 'Alumno';
    notify(`${name} inscripto (${values.discipline} – ${values.rank})`);
    setAdded((a) => [...a, `${name} · ${values.discipline} – ${values.rank}`]);
    resetRank();
    setValues((v) => ({ ...v, student_id: '', discipline: '', rank: '' }));
    markClean(formRef.current);
  };
  if (exams && exams.length === 0) {
    return (
      <Modal title="Inscribir alumno a un examen" onClose={onClose} width={480}>
        <Empty>No hay exámenes programados. Programá uno en la pestaña «Exámenes».</Empty>
        <div className="modal-actions"><button className="btn" onClick={onClose}>Cerrar</button></div>
      </Modal>
    );
  }
  return (
    <Modal title="Inscribir alumno a un examen" onClose={onClose} width={520}>
      <form ref={formRef} onSubmit={submit} className="form-grid">
        {!exam && (
          <Field label="Examen *" full>
            <select {...bind('exam_id')} required>
              {(exams || []).map((e) => <option key={e.id} value={e.id}>{weekday(e.date)} {fmtDate(e.date)}{e.notes ? ` · ${e.notes}` : ''}</option>)}
            </select>
          </Field>
        )}
        <div className="field field-full">
          <span className="field-label">Alumno *</span>
          <StudentTypeahead key={added.length} students={students} value={values.student_id} autoFocus required
            onChange={(id) => setValues((v) => ({ ...v, student_id: id, discipline: '', rank: '' }))} />
        </div>
        <Field label="Disciplina *" hint={values.student_id && studentDiscs?.length === 0 ? 'Este alumno no cursa ninguna disciplina: asignale clases desde su ficha.' : undefined}>
          {!values.student_id ? <select disabled><option>Elegí primero un alumno</option></select>
            : <DisciplineSelect {...bind('discipline')} options={studentDiscs || []} required />}
        </Field>
        <Field label="Grado / faja que rinde *" hint={hint}>
          <RankSelect {...bind('rank')} discipline={values.discipline} onInput={markTouched} required />
        </Field>
        {quote && <p className="field-full fee-box">Costo del examen: <strong>{fmtMoney(quote.fee)}</strong></p>}
        {added.length > 0 && (
          <div className="field-full fee-box">
            <strong>Inscriptos en esta ventana ({added.length}):</strong>
            {added.map((t, i) => <span key={i} className="muted small">{t}</span>)}
          </div>
        )}
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>{added.length ? 'Terminar' : 'Cancelar'}</button>
          <button className="btn" name="seguir">Inscribir y seguir</button>
          <button className="btn btn-primary">Inscribir</button>
        </div>
      </form>
    </Modal>
  );
}

// Planillas del examen para imprimir: la lista de inscriptos o las planillas de evaluación (una por evaluador: se
// imprime la de uno o todas juntas). «Espacios para completar a mano»: renglones vacíos al final para quienes rinden
// sin estar inscriptos en el sistema (con 0 inscriptos, la planilla es solo de espacios).
const MAX_BLANKS = 200;
function ExamSheetDialog({ exam, kind, onClose }) {
  const { notify } = useUi();
  const isEval = kind === 'exam-eval';
  const [who, setWho] = useState('all'); // 'all' o el índice del evaluador
  const [blankText, setBlankText] = useState('0');
  const blanks = Math.min(MAX_BLANKS, Math.max(0, Math.floor(Number(blankText) || 0)));
  const empty = !exam.registrations.length && !blanks;
  const [html, setHtml] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const args = { kind, exam_id: exam.id, blanks, ...(isEval && who !== 'all' ? { evaluator: Number(who) } : {}) };
  useEffect(() => {
    setHtml(null); setError(null);
    if (empty) return undefined;
    const h = setTimeout(() => window.backend.docHtml(args).then((r) => (r.error ? setError(r.error) : setHtml(r.data))), 250);
    return () => clearTimeout(h);
  }, [kind, who, blanks]);
  const run = async (fn, okMsg) => {
    setBusy(true);
    const r = await fn(args);
    setBusy(false);
    if (r.error) notify(r.error, 'error'); else if (!r.canceled) notify(okMsg);
  };
  const n = exam.evaluators.length;
  return (
    <Modal title={isEval ? 'Planillas de evaluación' : 'Lista de inscriptos'} onClose={onClose} width={isEval ? 1000 : 760}>
      <div className="toolbar">
        <label className="exam-blanks">
          <span className="muted small">Espacios para completar a mano:</span>
          <input type="number" min="0" max={MAX_BLANKS} step="1" inputMode="numeric" value={blankText}
            onChange={(e) => setBlankText(e.target.value.replace(/\D/g, '').slice(0, 3))} onFocus={(e) => e.target.select()} />
        </label>
        <span className="muted small">{exam.registrations.length} {exam.registrations.length === 1 ? 'inscripto' : 'inscriptos'}
          {blanks ? ` + ${blanks} ${blanks === 1 ? 'espacio' : 'espacios'} = ${exam.registrations.length + blanks} renglones` : ''}</span>
      </div>
      {isEval && (
        <div className="toolbar">
          <span className="muted small">Imprimir:</span>
          <div className="segmented" role="radiogroup" aria-label="Qué planillas imprimir">
            <button type="button" role="radio" aria-checked={who === 'all'} className={who === 'all' ? 'active' : ''} onClick={() => setWho('all')}>Todas ({n} hojas)</button>
            {exam.evaluators.map((x, i) => (
              <button key={x.id} type="button" role="radio" aria-checked={who === String(i)} className={who === String(i) ? 'active' : ''}
                onClick={() => setWho(String(i))}>{x.first_name} {x.last_name}</button>
            ))}
          </div>
        </div>
      )}
      {empty ? <Empty>El examen no tiene inscriptos: indicá cuántos espacios agregar para completarlos a mano.</Empty>
        : !html ? <Loading error={error} /> : (
        <div className={`doc-stage ${isEval ? 'doc-a4-landscape' : 'doc-a4'}`}>
          <iframe className="doc-frame" title="Vista previa" srcDoc={html} sandbox="" />
        </div>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF guardado')} disabled={!html || busy}>Guardar PDF</button>
        <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Enviado a imprimir')} disabled={!html || busy}>
          {isEval ? (who === 'all' ? `Imprimir las ${n}` : 'Imprimir esta') : 'Imprimir'}</button>
      </div>
    </Modal>
  );
}

// Certificados de examen sobre los modelos de la escuela (faja de color o faja negra). Se pueden imprimir antes del
// examen. El de faja negra pide la ciudad y la provincia de nacimiento (no se guardan en la ficha).
// Faja negra: el nombre empieza con «Negro/Negra» (o «Faja negra…»). «Rojo línea negra» es una faja de color.
const isBlack = (rank) => /^(faja\s+)?negr[oa]\b/i.test(String(rank || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim());
function ExamCertDialog({ exam, rows, onClose }) {
  const { notify } = useUi();
  const blacks = rows.filter((r) => isBlack(r.rank));
  // Faja negra: DNI y edad (a la fecha del examen) salen de la ficha, no se cargan a mano; ciudad y provincia de
  // nacimiento se escriben acá (no se guardan en la ficha).
  const [extra, setExtra] = useState(null);
  const [info, setInfo] = useState({}); // id → { student_id, dni, age } desde la ficha
  const [fix, setFix] = useState({}); // id → { dni, birth_date } escritos acá para completar la ficha
  const [tick, setTick] = useState(0); // vuelve a leer la ficha (y la vista previa) después de completarla
  const act = useAction();
  useEffect(() => {
    if (!blacks.length) { setExtra({}); return; }
    call('examCertificates', { exam_id: exam.id, registration_ids: blacks.map((r) => r.id) }).then((list) => {
      setInfo(Object.fromEntries(list.map((c) => [c.id, { student_id: c.student_id, dni: c.dni, age: c.age }])));
      setExtra((x) => x || Object.fromEntries(list.map((c) => [c.id, { birth_city: '', birth_province: '' }])));
    }).catch((e) => notify(e.message, 'error'));
  }, [tick]);
  // Guarda en la ficha el DNI y/o la fecha de nacimiento que faltaban.
  const saveIdentity = async (r) => {
    const f = fix[r.id] || {};
    const ok = await act(() => call('updateStudentIdentity', { student_id: info[r.id].student_id, dni: f.dni, birth_date: f.birth_date }), 'Ficha actualizada');
    if (ok !== undefined && ok !== false) { setFix((x) => ({ ...x, [r.id]: {} })); setTick((t) => t + 1); }
  };
  const [html, setHtml] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const args = { kind: 'exam-cert', exam_id: exam.id, registration_ids: rows.map((r) => r.id), extra: extra || {} };
  useEffect(() => {
    if (!extra) return undefined;
    const h = setTimeout(() => {
      window.backend.docHtml({ ...args, preview: true }).then((r) => (r.error ? setError(r.error) : setHtml(r.data)));
    }, 300);
    return () => clearTimeout(h);
  }, [JSON.stringify(extra), tick]);
  // ids: solo esos certificados (cuando hay de faja color y de faja negra se imprimen por separado: A4 y A3).
  const run = async (fn, okMsg, ids) => {
    setBusy(true);
    const r = await fn(ids ? { ...args, registration_ids: ids } : args);
    setBusy(false);
    if (r.error) notify(r.error, 'error');
    else if (!r.canceled) notify(okMsg);
  };
  const set = (id, k, v) => setExtra((x) => ({ ...x, [id]: { ...x[id], [k]: v } }));
  // Al salir del campo: si la ciudad o provincia parece mal escrita, pregunta si se corrige.
  const review = useSpellReview();
  const checkPlace = async (id, k, v) => {
    if (!String(v || '').trim()) return;
    const r = await review({ [k]: v });
    if (r && r[k] !== v) set(id, k, r[k]);
  };
  const FIELDS = [['birth_city', 'Ciudad de nacimiento'], ['birth_province', 'Provincia de nacimiento']];
  const noData = blacks.filter((r) => info[r.id] && (!info[r.id].dni || info[r.id].age === null));
  const incomplete = !extra || noData.length > 0 || blacks.some((r) => FIELDS.some(([k]) => !String(extra[r.id]?.[k] || '').trim()));
  const colors = rows.length - blacks.length;
  const title = rows.length === 1 ? `Certificado de ${fullName(rows[0])} · ${rows[0].discipline} – ${rows[0].rank}` : `Certificados del examen del ${fmtDate(exam.date)} (${rows.length})`;
  return (
    <Modal title={title} onClose={onClose} width={1000}>
      <p className="muted small">
        {blacks.length === 0 ? 'Modelo de la escuela, en hoja A4 apaisada.' : colors === 0 ? 'Modelo de la escuela, en hoja A3 apaisada.' : 'Modelos de la escuela: faja de color en A4 y faja negra en A3, apaisadas (se imprimen por separado; en la vista previa se ven todos en el mismo tamaño).'}{' Todos llevan número de certificado: se asigna al imprimir o guardar en PDF (en la vista previa es el que le tocaría) y se conserva si se vuelve a imprimir.'}
      </p>
      {blacks.length > 0 && extra && (
        <div className="cert-extra">
          <strong>Faja negra · lugar de nacimiento</strong> <span className="muted small">(ciudad y provincia son obligatorias y no se guardan en la ficha. DNI y edad salen de la ficha; si faltan, cargalos acá y se guardan en la ficha.)</span>
          <div className="cert-extra-row cert-extra-head muted small"><span>Alumno</span>{FIELDS.map(([, l]) => <span key={l}>{l}</span>)}<span>DNI</span><span>Edad (fecha de nacimiento)</span></div>
          {blacks.map((r) => (
            <div key={r.id} className="cert-extra-row">
              <span>{fullName(r)}</span>
              {FIELDS.map(([k, l]) => (
                <input key={k} aria-label={`${l} de ${fullName(r)}`} value={extra[r.id][k]} className={String(extra[r.id][k] || '').trim() ? '' : 'missing'} onChange={(e) => set(r.id, k, e.target.value)} onBlur={(e) => checkPlace(r.id, k, e.target.value)} />
              ))}
              {info[r.id]?.dni ? <span>{info[r.id].dni}</span> : (
                <input className="missing" placeholder="DNI" aria-label={`DNI de ${fullName(r)}`} inputMode="numeric"
                  value={fix[r.id]?.dni || ''} onChange={(e) => setFix((x) => ({ ...x, [r.id]: { ...x[r.id], dni: e.target.value } }))} />
              )}
              {info[r.id] && info[r.id].age !== null ? <span>{info[r.id].age} años</span> : (
                <input type="date" className="missing" aria-label={`Fecha de nacimiento de ${fullName(r)}`} max={today()} title="Fecha de nacimiento"
                  value={fix[r.id]?.birth_date || ''} onChange={(e) => setFix((x) => ({ ...x, [r.id]: { ...x[r.id], birth_date: e.target.value } }))} />
              )}
              {info[r.id] && (!info[r.id].dni || info[r.id].age === null) && (
                <button className="btn btn-sm cert-fix-btn" disabled={!fix[r.id]?.dni && !fix[r.id]?.birth_date} onClick={() => saveIdentity(r)}>Guardar en la ficha</button>
              )}
            </div>
          ))}
        </div>
      )}
      {!html ? <Loading error={error} /> : (
        <div className="doc-stage doc-a4-landscape"><iframe className="doc-frame" title="Vista previa" srcDoc={html} sandbox="" /></div>
      )}
      <div className="modal-actions">
        {incomplete && blacks.length > 0 && <span className="text-warn small" style={{ marginRight: 'auto' }}>
          {noData.length ? `Falta el DNI o la fecha de nacimiento de ${noData.map(fullName).join(', ')}: cargalos arriba y tocá «Guardar en la ficha».` : 'Completá ciudad y provincia de nacimiento para imprimir o guardar.'}
        </span>}
        <button className="btn" onClick={onClose}>Cerrar</button>
        {blacks.length > 0 && colors > 0 ? (() => {
          const colorIds = rows.filter((r) => !isBlack(r.rank)).map((r) => r.id);
          const blackIds = blacks.map((r) => r.id);
          return <>
            <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF guardado', colorIds)} disabled={!html || busy}>PDF faja color (A4)</button>
            <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF guardado', blackIds)} disabled={!html || busy || incomplete}>PDF faja negra (A3)</button>
            <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Enviado a imprimir', colorIds)} disabled={!html || busy}>Imprimir faja color (A4)</button>
            <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Enviado a imprimir', blackIds)} disabled={!html || busy || incomplete}>Imprimir faja negra (A3)</button>
          </>;
        })() : <>
          <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF guardado')} disabled={!html || busy || incomplete}>Guardar PDF</button>
          <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Enviado a imprimir')} disabled={!html || busy || incomplete}>Imprimir</button>
        </>}
      </div>
    </Modal>
  );
}
