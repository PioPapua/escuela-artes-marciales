import React, { useEffect, useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Badge, Empty, Field, Loading, Modal, PageHeader, rowClick, useAction, useData, useForm, useUi } from '../components/ui.jsx';
import { WEEKDAYS, today } from '../util.js';
import { classColor, legendFor } from '../classColors.js';
import { useSpellReview } from '../components/Spelling.jsx';

export default function Clases() {
  const [view, setView] = useState('grilla');
  const [showInactive, setShowInactive] = useState(false);
  const [classes, reload, error] = useData(() => call('listClasses', { includeInactive: showInactive }), [showInactive]);
  const [editing, setEditing] = useState(null);
  const [professors, setProfessors] = useState(false);

  return (
    <>
      <PageHeader title="Clases y horarios">
        <button className="btn" onClick={() => setProfessors(true)}>Profesores…</button>
        <button className="btn btn-primary" onClick={() => setEditing({})}>+ Nueva clase</button>
      </PageHeader>
      <div className="toolbar">
        <div className="segmented">
          <button className={view === 'grilla' ? 'active' : ''} onClick={() => setView('grilla')}>Horario semanal</button>
          <button className={view === 'lista' ? 'active' : ''} onClick={() => setView('lista')}>Lista de clases</button>
        </div>
        {view === 'lista' && (
          <div className="actions-right toolbar-checks">
            <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Mostrar clases desactivadas</label>
          </div>
        )}
      </div>
      {!classes ? <Loading error={error} /> : classes.length === 0 ? (
        <Empty>Todavía no hay clases. Creá la primera con «Nueva clase».</Empty>
      ) : view === 'grilla' ? (
        <>
          <WeekGrid classes={classes.filter((c) => c.active)} onOpen={setEditing} />
          <div className="class-legend">
            {legendFor(classes.filter((c) => c.active)).map((l) => (
              <span key={l.key}><span className="class-dot" style={{ background: l.color.bg, borderColor: l.color.edge }} />{l.label}</span>
            ))}
          </div>
        </>
      ) : (
        <ClassList classes={classes} onOpen={setEditing} />
      )}
      {editing && <ClassForm cls={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {professors && <Professors onClose={() => { setProfessors(false); reload(); }} />}
    </>
  );
}

// Profesores que NO son alumnos (por ejemplo, el de Wing Chun): se los puede elegir como instructores de las clases,
// pero no pagan cuota, no tienen asistencia ni aparecen en Alumnos.
function Professors({ onClose }) {
  const { confirm } = useUi();
  const act = useAction();
  const [list, reload, error] = useData(() => call('listProfessors'));
  const [editing, setEditing] = useState(null);
  const remove = async (p) => {
    if (await confirm(`¿Eliminar a ${p.first_name} ${p.last_name} de los profesores?${p.teaches ? `\n\nDeja de figurar como instructor de: ${p.teaches}.` : ''}`, { okLabel: 'Eliminar', danger: true })
      && await act(() => call('deleteProfessor', p.id), 'Profesor eliminado')) reload();
  };
  return (
    <Modal title="Profesores" onClose={onClose} width={720}>
      <p className="muted small">Profesores de la escuela que no son alumnos. Después de cargarlos, se eligen como instructores al editar cada clase.
        Los alumnos que además dictan clases se marcan como instructores desde su ficha.</p>
      {!list ? <Loading error={error} /> : list.length === 0 ? <Empty>Todavía no hay profesores cargados.</Empty> : (
        <table className="table table-hover">
          <thead><tr><th>Nombre</th><th>Contacto</th><th>Dicta</th><th /></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} onClick={rowClick(() => setEditing(p))} title="Editar">
                <td><strong>{p.first_name} {p.last_name}</strong></td>
                <td className="small">{[p.phone, p.email].filter(Boolean).join(' · ') || '—'}</td>
                <td className="small">{p.teaches || <span className="muted">Sin clases asignadas</span>}</td>
                <td className="right nowrap">
                  <button className="icon-btn" title="Eliminar" aria-label={`Eliminar a ${p.first_name} ${p.last_name} de los profesores`} onClick={() => remove(p)}>🗑</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        <button className="btn btn-primary" onClick={() => setEditing({})}>+ Agregar profesor</button>
      </div>
      {editing && <ProfessorForm professor={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </Modal>
  );
}

function ProfessorForm({ professor, onClose, onSaved }) {
  const act = useAction();
  const [values, setValues, bind] = useForm({ first_name: '', last_name: '', phone: '', email: '', ...professor });
  const review = useSpellReview();
  const submit = async (e) => {
    e.preventDefault();
    const { teaches, ...raw } = values;
    const data = await review(raw, professor);
    if (!data) return;
    setValues((v) => ({ ...v, ...data }));
    if (await act(() => call('saveProfessor', data), professor.id ? 'Profesor actualizado' : 'Profesor agregado')) onSaved();
  };
  return (
    <Modal title={professor.id ? 'Editar profesor' : 'Agregar profesor'} onClose={onClose} width={520}>
      <form onSubmit={submit} className="form-grid">
        <Field label="Nombre *"><input {...bind('first_name')} required autoFocus /></Field>
        <Field label="Apellido *"><input {...bind('last_name')} required /></Field>
        <Field label="Teléfono"><input {...bind('phone')} /></Field>
        <Field label="Email"><input type="email" {...bind('email')} /></Field>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function WeekGrid({ classes, onOpen }) {
  const days = [1, 2, 3, 4, 5, 6, 7];
  const slots = days.map((d) => classes.flatMap((c) => c.schedules.filter((s) => s.weekday === d).map((s) => ({ ...s, cls: c })))
    .sort((a, b) => a.start_time.localeCompare(b.start_time)));
  // Sábado y domingo solo se muestran si tienen clases.
  const visible = days.filter((d, i) => d <= 5 || slots[i].length);
  return (
    <div className="week" style={{ gridTemplateColumns: `repeat(${visible.length}, minmax(0, 1fr))` }}>
      {visible.map((d) => (
        <div key={d} className="week-day">
          <div className="week-day-name">{WEEKDAYS[d]}</div>
          {slots[d - 1].length === 0 && <div className="muted small week-empty">Sin clases</div>}
          {slots[d - 1].map((s) => (
            <button key={s.id} className="week-slot" onClick={() => onOpen(s.cls)}
              style={{ background: classColor(s.cls).bg, borderLeftColor: classColor(s.cls).edge }}>
              <span className="week-time" style={{ color: classColor(s.cls).text }}>{s.start_time} – {s.end_time}</span>
              <strong>{s.cls.name}</strong>
              <span className="muted small">{[s.cls.instructors, `${s.cls.enrolled} alumnos`].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function ClassList({ classes, onOpen }) {
  const { go } = useApp();
  return (
    <div className="card card-flush">
      <table className="table table-hover">
        <thead><tr><th>Clase</th><th>Disciplina</th><th>Instructores</th><th>Nivel</th><th>Horarios</th><th>Alumnos</th><th /></tr></thead>
        <tbody>
          {classes.map((c) => (
            <tr key={c.id} onClick={() => onOpen(c)}>
              <td><span className="class-dot" style={{ background: classColor(c).bg, borderColor: classColor(c).edge }} /><strong>{c.name}</strong> {!c.active && <Badge tone="muted">Desactivada</Badge>}</td>
              <td>{c.discipline || '—'}</td>
              <td>{c.instructors || '—'}</td>
              <td>{c.level || '—'}</td>
              <td className="small">{c.schedules.map((s) => `${WEEKDAYS[s.weekday].slice(0, 3)} ${s.start_time}–${s.end_time}`).join(' · ') || '—'}</td>
              <td>{c.enrolled}{c.capacity ? ` / ${c.capacity}` : ''}</td>
              <td className="right">
                {!!c.active && (
                  <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); go('asistencia', { class_id: c.id, date: today() }); }}>Asistencia</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ClassForm({ cls, onClose, onSaved }) {
  const act = useAction();
  const { confirm } = useUi();
  const { settings } = useApp();
  // Una clase nueva arranca con el instructor por defecto (Configuración), si sigue siendo instructor activo.
  const defaultIds = !cls.id && settings.defaultInstructorId ? [Number(settings.defaultInstructorId)] : [];
  const [values, setValues, bind] = useForm({ schedules: [], ...cls, schedules: (cls.schedules || []).map((s) => ({ ...s })), instructor_ids: cls.instructor_ids || defaultIds });
  const [instructors] = useData(() => call('listInstructors'));
  useEffect(() => {
    if (instructors) setValues((v) => ({ ...v, instructor_ids: v.instructor_ids.filter((id) => !defaultIds.includes(id) || instructors.some((i) => i.id === id)) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instructors]);
  const toggleInstructor = (id) => setValues((v) => ({
    ...v, instructor_ids: v.instructor_ids.includes(id) ? v.instructor_ids.filter((x) => x !== id) : [...v.instructor_ids, id],
  }));
  const setSchedule = (i, k, v) => setValues((x) => ({ ...x, schedules: x.schedules.map((s, j) => (j === i ? { ...s, [k]: v } : s)) }));
  const addSchedule = () => setValues((x) => ({ ...x, schedules: [...x.schedules, { weekday: 1, start_time: '18:00', end_time: '19:00' }] }));
  const removeSchedule = (i) => setValues((x) => ({ ...x, schedules: x.schedules.filter((_, j) => j !== i) }));

  const submit = async (e) => {
    e.preventDefault();
    const { instructors: _display, instructor, ...rest } = values;
    const data = { ...rest, capacity: values.capacity ? Number(values.capacity) : null };
    if (await act(() => call('saveClass', data), cls.id ? 'Clase actualizada' : 'Clase creada')) onSaved();
  };
  const toggleActive = async () => {
    if (cls.active && cls.enrolled > 0 && !(await confirm(`¿Desactivar «${cls.name}»?\n\nLos alumnos que solo están en esta clase quedan inactivos (vuelven a estar activos si la reactivás).`, { okLabel: 'Desactivar' }))) return;
    if (await act(() => call('setClassActive', { id: cls.id, active: !cls.active }), cls.active ? 'Clase desactivada' : 'Clase reactivada')) onSaved();
  };
  const remove = async () => {
    const ok = await confirm(`¿Eliminar la clase «${cls.name}»?\n\nSe borra también su historial de asistencia, y los alumnos que solo estaban en esta clase quedan inactivos. Si la clase ya no se dicta, es mejor desactivarla.`, { okLabel: 'Eliminar', danger: true });
    if (ok && await act(() => call('deleteClass', cls.id), 'Clase eliminada')) onSaved();
  };

  return (
    <Modal title={cls.id ? `Clase: ${cls.name}` : 'Nueva clase'} onClose={onClose} width={680}>
      <form onSubmit={submit} className="form-grid">
        <Field label="Nombre *"><input {...bind('name')} required autoFocus placeholder="Ej.: Karate infantil" /></Field>
        <Field label="Disciplina"><input {...bind('discipline')} placeholder="Ej.: Karate" /></Field>
        <Field label="Nivel"><input {...bind('level')} placeholder="Ej.: Principiantes, Avanzados, Niños" /></Field>
        <Field label="Cupo máximo"><input type="number" min="1" {...bind('capacity')} /></Field>
        <div className="field field-full">
          <span className="field-label">Instructores</span>
          {!instructors ? 'Cargando…' : instructors.length === 0 ? (
            <span className="muted small">Todavía no hay instructores. Cargá profesores con «Profesores…» o marcá a un alumno como instructor desde su ficha.</span>
          ) : (
            <div className="check-grid">
              {instructors.map((i) => (
                <label key={i.id} className="check">
                  <input type="checkbox" checked={values.instructor_ids.includes(i.id)} onChange={() => toggleInstructor(i.id)} />
                  <span>{i.first_name} {i.last_name}{i.is_teacher === 1 && <span className="muted small"> (maestro)</span>}{i.is_teacher === 2 && <span className="muted small"> (profesor)</span>}</span>
                </label>
              ))}
            </div>
          )}
          {cls.instructor && !cls.instructor_ids?.length && <span className="field-hint">Antes figuraba «{cls.instructor}» (texto libre). Al guardar se reemplaza por los instructores elegidos.</span>}
        </div>
        <div className="field field-full">
          <span className="field-label">Horarios</span>
          {values.schedules.length === 0 && <span className="muted small">Sin horarios. Agregá uno o más días.</span>}
          {values.schedules.map((s, i) => (
            <div key={i} className="schedule-row">
              <select value={s.weekday} onChange={(e) => setSchedule(i, 'weekday', Number(e.target.value))} aria-label="Día">
                {WEEKDAYS.slice(1).map((d, j) => <option key={d} value={j + 1}>{d}</option>)}
              </select>
              <input type="time" value={s.start_time} onChange={(e) => setSchedule(i, 'start_time', e.target.value)} aria-label="Desde" required />
              <span className="muted">a</span>
              <input type="time" value={s.end_time} onChange={(e) => setSchedule(i, 'end_time', e.target.value)} aria-label="Hasta" required />
              <button type="button" className="icon-btn" onClick={() => removeSchedule(i)} title="Quitar horario">×</button>
            </div>
          ))}
          <div><button type="button" className="btn btn-sm" onClick={addSchedule}>+ Agregar horario</button></div>
        </div>
        <Field label="Notas" full><textarea rows={2} {...bind('notes')} /></Field>
        <div className="modal-actions field-full">
          {cls.id && (
            <div className="actions-left">
              <button type="button" className="btn" onClick={toggleActive}>{cls.active ? 'Desactivar' : 'Reactivar'}</button>
              <button type="button" className="btn btn-ghost-danger" onClick={remove}>Eliminar</button>
            </div>
          )}
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}
