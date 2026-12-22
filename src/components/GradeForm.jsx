import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Field, Modal, useAction, useData, useForm } from './ui.jsx';
import { WEEKDAYS, fmtDate, today } from '../util.js';
import StudentTypeahead from './StudentTypeahead.jsx';

// Escala de grados/fajas de Configuración, en orden (del primer nivel al último).
export function rankList(settings) {
  return (settings.ranks || '').split('\n').map((r) => r.trim()).filter(Boolean);
}

export const GRADE_RESULTS = [['aprobado', 'Aprobado'], ['desaprobado', 'Desaprobado'], ['ausente', 'Ausente']];

// Lista desplegable con la escala de grados/fajas de la disciplina (Configuración › Grados por disciplina).
// Si el valor actual no está en la escala (cargas viejas), se agrega al final.
export function RankSelect({ value, onChange, required, discipline, ...rest }) {
  const [scale] = useData(() => (discipline ? call('scaleFor', discipline) : Promise.resolve([])), [discipline]);
  if (!discipline) return <select disabled><option>Elegí primero la disciplina</option></select>;
  const list = scale || [];
  const extra = value && !list.some((r) => r.rank.toLowerCase() === value.toLowerCase()) ? [value] : [];
  return (
    <select value={value || ''} onChange={onChange} required={required} {...rest}>
      <option value="">Elegí…</option>
      {list.map((r) => <option key={r.rank} value={r.rank}>{r.rank}</option>)}
      {extra.map((r) => <option key={r} value={r}>{r} (no está en la escala)</option>)}
    </select>
  );
}

// Lista desplegable de disciplinas. Con options, solo esas (por ejemplo, las que cursa un alumno); si no, todas las que se dictan.
// Si el valor actual no está (clase borrada, etc.), se agrega.
export function DisciplineSelect({ value, onChange, required, options, ...rest }) {
  const [disciplines] = useData(() => (options ? Promise.resolve(null) : call('listDisciplines')));
  const list = options || disciplines || [];
  const extra = value && !list.some((d) => d.toLowerCase() === value.toLowerCase()) ? [value] : [];
  return (
    <select value={value || ''} onChange={onChange} required={required} {...rest}>
      {list.length !== 1 && <option value="">Elegí…</option>}
      {[...list, ...extra].map((d) => <option key={d} value={d}>{d}</option>)}
    </select>
  );
}

// Disciplinas que cursa un alumno; si es una sola, la elige sola. Devuelve la lista (null mientras carga).
export function useStudentDisciplines(studentId, setDiscipline) {
  const [list, setList] = useState(null);
  useEffect(() => {
    setList(null);
    if (!studentId) return undefined;
    let alive = true;
    call('studentDisciplines', Number(studentId)).then((l) => {
      if (!alive) return;
      setList(l);
      setDiscipline(l.length === 1 ? l[0] : '');
    });
    return () => { alive = false; };
  }, [studentId]);
  return list;
}

// Propone la graduación siguiente según la escala, al elegir alumno y disciplina, mientras no se la haya elegido a mano.
// Devuelve [hint, marcarComoElegidaAMano].
export function useNextRank(values, setValues, enabled = true) {
  const [next, setNext] = useState(null);
  const touched = useRef(!enabled);
  useEffect(() => {
    setNext(null);
    if (!values.student_id || !values.discipline) return;
    call('nextRank', { student_id: Number(values.student_id), discipline: values.discipline }).then((n) => {
      setNext(n);
      if (!touched.current) setValues((v) => ({ ...v, rank: n.suggested }));
    });
  }, [values.student_id, values.discipline]);
  const hint = !next ? undefined
    : next.reason === 'first' ? `Todavía no tiene graduación aprobada en ${values.discipline}: corresponde el primer nivel.`
    : next.reason === 'next' ? `Hoy tiene ${next.current} en ${values.discipline}.`
    : next.reason === 'max' ? `Ya tiene ${next.current}, el último nivel de la escala.`
    : `Su graduación actual (${next.current}) no está en la escala de Configuración.`;
  // tercero: volver a proponer la graduación (p. ej. al inscribir a otro alumno con «Inscribir y seguir»)
  return [hint, () => { touched.current = true; }, () => { touched.current = !enabled; }];
}

// Carga manual de una graduación en el historial. Si viene studentId, el alumno queda fijo.
export default function GradeForm({ grade, studentId, onClose, onSaved }) {
  const act = useAction();
  // Sin alumno fijo (Historial de graduaciones): solo activos. A los inactivos se los gradúa desde su ficha.
  // con el alumno fijo (desde su ficha) se lo busca entre todos, porque puede estar inactivo
  const [students] = useData(() => call('listStudents', { status: studentId || grade ? 'all' : 'active' }));
  const [values, setValues, bind] = useForm(grade
    ? { ...grade, result: grade.result || 'aprobado' }
    : { student_id: studentId || '', date: today(), rank: '', discipline: '', result: 'aprobado' });
  const [hint, markTouched] = useNextRank(values, setValues, !grade);
  // Solo las disciplinas que cursa el alumno (al editar, también la que ya tenía la graduación); si está inactivo, cualquiera.
  const [gd, setGd] = useState(null);
  useEffect(() => {
    setGd(null);
    if (!values.student_id) return undefined;
    let alive = true;
    call('gradeDisciplines', Number(values.student_id)).then((r) => {
      if (!alive) return;
      setGd(r);
      if (!grade) setValues((v) => ({ ...v, discipline: !r.inactive && r.list.length === 1 ? r.list[0] : '' }));
    });
    return () => { alive = false; };
  }, [values.student_id]);
  const discs = gd && gd.list;
  const discHint = !values.student_id || !gd ? undefined
    : gd.inactive ? 'Alumno inactivo: se puede elegir cualquier disciplina, para dejar registro de graduaciones del pasado.'
    : gd.list.length === 0 ? 'Este alumno no cursa ninguna disciplina: asignale clases desde su ficha.' : undefined;

  const submit = async (e) => {
    e.preventDefault();
    const { first_name, last_name, from_exam, ...data } = values;
    const ok = await act(() => call('saveGrade', { ...data, student_id: Number(values.student_id) }), 'Graduación guardada');
    if (ok) onSaved();
  };

  return (
    <Modal title={grade ? 'Editar graduación' : 'Registrar graduación'} onClose={onClose} width={520}>
      <form onSubmit={submit} className="form-grid">
        <div className="field field-full">
          <span className="field-label">Alumno *</span>
          <StudentTypeahead students={students} value={values.student_id} autoFocus={!studentId && !grade} required locked={!!studentId || !!grade}
            onChange={(id) => setValues((v) => ({ ...v, student_id: id, discipline: '', rank: '' }))} />
          {!studentId && !grade && <span className="field-hint">Solo alumnos activos. Para cargar graduaciones de un alumno inactivo, hacelo desde su ficha (Alumnos › Graduaciones).</span>}
        </div>
        <Field label="Disciplina *" hint={discHint}>
          {!values.student_id ? <select disabled><option>Elegí primero un alumno</option></select>
            : <DisciplineSelect {...bind('discipline')} options={discs || []} required autoFocus={!!studentId} />}
        </Field>
        <Field label="Grado / faja *" hint={hint}>
          <RankSelect {...bind('rank')} discipline={values.discipline} onInput={markTouched} required />
        </Field>
        <ExamDateField value={values.date} onChange={(date) => setValues((v) => ({ ...v, date }))} isNew={!grade} />
        <Field label="Resultado *">
          <select {...bind('result')} required>
            {GRADE_RESULTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <p className="field-full muted small">Solo las graduaciones aprobadas cuentan como faja actual del alumno.</p>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

// Fecha de la graduación: una lista con las fechas de exámenes del último año y «Otra fecha…» para cargarla a mano.
// En una carga nueva arranca en el examen más reciente (o en «Otra fecha» con hoy, si no hubo exámenes).
function ExamDateField({ value, onChange, isNew }) {
  const [dates] = useData(() => call('recentExamDates'));
  const [other, setOther] = useState(null); // null = todavía no se decidió (esperando las fechas)
  useEffect(() => {
    if (!dates || other !== null) return;
    if (isNew && dates.length) { onChange(dates[0]); setOther(false); } else setOther(!dates.includes(value));
  }, [dates]);
  const label = (d) => `${WEEKDAYS[((new Date(d + 'T00:00:00').getDay() + 6) % 7) + 1]} ${fmtDate(d)}`;
  if (!dates || other === null) return <Field label="Fecha *"><select disabled><option>Cargando…</option></select></Field>;
  return (
    <Field label="Fecha *" hint={dates.length ? undefined : 'No hubo exámenes en el último año: cargá la fecha a mano.'}>
      <div className="date-pick">
        <select value={other ? '__otra' : value} aria-label="Fecha del examen" onChange={(e) => {
          if (e.target.value === '__otra') { setOther(true); onChange(today()); } else { setOther(false); onChange(e.target.value); }
        }}>
          {dates.map((d) => <option key={d} value={d}>Examen del {label(d)}</option>)}
          <option value="__otra">Otra fecha…</option>
        </select>
        {other && <input type="date" value={value || ''} max={today()} onChange={(e) => onChange(e.target.value)} required aria-label="Otra fecha"
          title="No se pueden cargar graduaciones con fecha futura" />}
      </div>
    </Field>
  );
}
