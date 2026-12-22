import React, { useEffect, useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Badge, BadgeButton, Empty, Field, Loading, Modal, PageHeader, PayStatus, rowClick, Switch, useAction, useData, useDebounced, useForm, useUi } from '../components/ui.jsx';
import RankBadge, { RankDot } from '../components/RankBadge.jsx';
import PaymentForm from '../components/PaymentForm.jsx';
import GradeForm from '../components/GradeForm.jsx';
import { DocPreview } from '../carnet.jsx';
import LegajoImport from '../components/LegajoImport.jsx';
import StudentPhoto from '../components/StudentPhoto.jsx';
import LegajoPaper from '../components/LegajoPaper.jsx';
import { ResultBadge } from './Graduaciones.jsx';
import { WEEKDAYS, age, currentPeriod, fmtDate, fmtMoney, fmtPeriod, fmtStudentNumber, fullName, periodOptions, today } from '../util.js';
import { usePaged } from '../components/Paged.jsx';
import { fmtScore } from './Examenes.jsx';
import { useSpellReview } from '../components/Spelling.jsx';

// Insignia de instructor; el de master_title (solo Diego Martín González, fijado en la base) dice «Maestro» con borde plateado.
// En la tabla va en el renglón del nombre; solo con nombres muy largos el chip pasa abajo (las clases no se aplastan).
export const InstructorBadge = ({ s }) => (!s.is_instructor ? null
  : s.master_title ? <Badge tone="master">Maestro</Badge> : <Badge tone="instructor">Instructor</Badge>);
const rankText = (r) => (typeof r === 'string' ? r : r?.rank || '');
// Columnas de la lista de alumnos y el valor por el que se ordena cada una (como se ve en pantalla).
// La lista está paginada (components/Paged.jsx): se ordena sobre todas las filas, no solo la página visible.
const COLUMNS = [
  { label: 'N.º', value: (s) => s.student_number, className: 'right' },
  { label: 'Alumno', value: (s) => fullName(s) },
  { label: 'Edad', value: (s) => age(s.birth_date) },
  { label: 'Ingreso', value: (s) => fmtDate(s.join_date) },
  { label: 'Clases', value: (s) => s.class_names || '' },
  { label: 'Último pago', value: (s) => fmtDate(s.last_payment) },
  { label: 'Impresos', value: (s) => (s.ficha_printed_date ? 2 : 0) + (s.carnet_printed_date ? 1 : 0), className: 'nowrap' },
  { label: 'Estado', value: (s) => (s.active ? 'Activo' : 'Inactivo') },
];
const CARNET_YEAR = () => new Date().getFullYear(); // año del carnet que muestra la lista

// Marcas chicas de ficha y carnet (del año) impresos, para ver de un vistazo a quién le falta.
function PrintMarks({ s, year }) {
  return (
    <span className="print-marks">
      <span className={s.ficha_printed_date ? 'print-mark is-done' : 'print-mark'}
        title={s.ficha_printed_date ? `Ficha impresa el ${fmtDate(s.ficha_printed_date)}` : 'Ficha sin imprimir'}>{s.ficha_printed_date ? '✓' : '·'} Ficha</span>
      <span className={s.carnet_printed_date ? 'print-mark is-done' : 'print-mark'}
        title={s.carnet_printed_date ? `Carnet ${year} impreso el ${fmtDate(s.carnet_printed_date)}` : `Carnet ${year} sin imprimir`}>{s.carnet_printed_date ? '✓' : '·'} Carnet</span>
    </span>
  );
}
export default function Alumnos() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [instructorsOnly, setInstructorsOnly] = useState(false);
  const [unsignedOnly, setUnsignedOnly] = useState(false);
  const [fichaUnprintedOnly, setFichaUnprintedOnly] = useState(false);
  const [carnetUnprintedOnly, setCarnetUnprintedOnly] = useState(false);
  const carnetYear = CARNET_YEAR();
  const q = useDebounced(search, 200); // se busca cuando se deja de escribir, no con cada letra
  const filters = [q, status, instructorsOnly, unsignedOnly, fichaUnprintedOnly, carnetUnprintedOnly];
  const [students, reload, error] = useData(() => call('listStudents', { search: q, status, instructorsOnly, unsignedOnly, fichaUnprintedOnly, carnetUnprintedOnly, carnetYear }), filters);
  // Alumnos elegidos con las casillas (para marcar en masa la ficha o el carnet como impresos). Al cambiar la búsqueda
  // o los filtros se vacía: así nunca queda elegido alguien que ya no se ve.
  const [selected, setSelected] = useState(() => new Set());
  const [marking, setMarking] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setSelected(new Set()); }, filters);
  const toggle = (id) => setSelected((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allChosen = !!students?.length && students.every((s) => selected.has(s.id));
  const toggleAll = () => setSelected(allChosen ? new Set() : new Set(students.map((s) => s.id)));
  const [editing, setEditing] = useState(null); // {} = nuevo
  const [importing, setImporting] = useState(false);
  const [viewing, setViewing] = useState(null); // id
  const [fichaFor, setFichaFor] = useState(null); // al dar de alta, se ofrece imprimir la ficha
  const [payFirst, setPayFirst] = useState(null); // y registrar el primer pago
  // sin orden elegido: por apellido (como viene de la base); al cambiar la búsqueda o los filtros, a la primera página
  const { visible, sortProps, pager } = usePaged(students, { columns: COLUMNS, storageKey: 'alumnos.pageSize', resetOn: [search, status, instructorsOnly, unsignedOnly, fichaUnprintedOnly, carnetUnprintedOnly] });

  return (
    <>
      <PageHeader title="Alumnos" subtitle={students ? `${students.length} ${students.length === 1 ? 'alumno' : 'alumnos'}` : ''}>
        <button className="btn" onClick={() => setImporting(true)}>Cargar desde legajos (fotos)…</button>
        <button className="btn btn-primary" onClick={() => setEditing({})}>+ Nuevo alumno</button>
      </PageHeader>

      <div className="toolbar">
        <input className="search" placeholder="Buscar por nombre, DNI o N.º…" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
        <div className="segmented">
          {[['active', 'Activos'], ['inactive', 'Inactivos'], ['all', 'Todos']].map(([k, l]) => (
            <button key={k} className={status === k ? 'active' : ''} onClick={() => setStatus(k)}>{l}</button>
          ))}
        </div>
        <div className="actions-right toolbar-checks">
          <label className="check"><input type="checkbox" checked={instructorsOnly} onChange={(e) => setInstructorsOnly(e.target.checked)} /> Solo instructores</label>
          <label className="check"><input type="checkbox" checked={unsignedOnly} onChange={(e) => setUnsignedOnly(e.target.checked)} /> Sin ficha firmada</label>
          <label className="check"><input type="checkbox" checked={fichaUnprintedOnly} onChange={(e) => setFichaUnprintedOnly(e.target.checked)} /> Sin ficha impresa</label>
          <label className="check"><input type="checkbox" checked={carnetUnprintedOnly} onChange={(e) => setCarnetUnprintedOnly(e.target.checked)} /> Sin carnet {carnetYear}</label>
        </div>
      </div>

      {selected.size > 0 && (
        <div className="selection-bar">
          <strong>{selected.size} {selected.size === 1 ? 'alumno elegido' : 'alumnos elegidos'}</strong>
          <button className="btn btn-primary btn-sm" onClick={() => setMarking(true)}>Marcar como impresos…</button>
          <button className="btn btn-sm" onClick={() => setSelected(new Set())}>Quitar la selección</button>
        </div>
      )}

      {!students ? <Loading error={error} /> : students.length === 0 ? (
        <Empty>{search || unsignedOnly || fichaUnprintedOnly || carnetUnprintedOnly ? 'No hay alumnos que coincidan con la búsqueda.' : 'Todavía no hay alumnos. Cargá el primero con «Nuevo alumno».'}</Empty>
      ) : (
        <div className="card card-flush">
          <table className="table table-hover" data-nosort>
            <thead>
              <tr>
                <th className="check-col"><input type="checkbox" checked={allChosen} onChange={toggleAll}
                  aria-label="Elegir todos los de la lista" title="Elegir todos los de la lista (todas las páginas)" /></th>
                {COLUMNS.map((c, i) => <th key={c.label} {...sortProps(i, c.className)}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {visible.map((s) => (
                <tr key={s.id} className={selected.has(s.id) ? 'is-selected' : ''} onClick={() => setViewing(s.id)}>
                  <td className="check-col"><input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)}
                    onClick={(e) => e.stopPropagation()} aria-label={`Elegir a ${fullName(s)}`} /></td>
                  <td className="right muted">{fmtStudentNumber(s.student_number)}</td>
                  <td className="name-cell"><span className="name-line"><strong className="student-name">{fullName(s)}</strong> <span className="name-chips"><RankDot rank={rankText(s.current_rank)} /> <InstructorBadge s={s} /></span></span>{s.dni ? <div className="muted small">DNI {s.dni}</div> : <div className="small text-warn">Sin DNI</div>}</td>
                  <td>{age(s.birth_date) ?? '—'}</td>
                  <td className="nowrap">{fmtDate(s.join_date)}</td>
                  <td className="small classes-cell">{s.class_names ? <span className="clamp-2">{s.class_names}</span> : (!s.teaches && <span className="muted">Sin clases</span>)}{s.teaches && <div className="muted clamp-2">Dicta: {s.teaches}</div>}</td>
                  <td>{fmtDate(s.last_payment)}</td>
                  <td className="nowrap"><PrintMarks s={s} year={carnetYear} /></td>
                  <td>{s.active ? <Badge tone="ok">Activo</Badge> : <Badge tone="muted">Inactivo</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {pager}
        </div>
      )}

      {importing && <LegajoImport onClose={() => setImporting(false)} onDone={reload} />}
      {marking && <PrintedForm studentIds={[...selected]} onClose={() => setMarking(false)}
        onSaved={() => { setMarking(false); setSelected(new Set()); reload(); }} />}
      {editing && (
        <StudentForm student={editing} onClose={() => setEditing(null)}
          onSaved={(id) => { if (!editing.id) setFichaFor(id); setEditing(null); reload(); setViewing(id); }} />
      )}
      {viewing && !editing && (
        <StudentDetail id={viewing} onClose={() => setViewing(null)} onChanged={reload}
          onEdit={(s) => setEditing(s)} />
      )}
      {/* va al final para quedar por encima de la ficha del alumno */}
      {fichaFor && <DocPreview studentId={fichaFor} kind="ficha" title="Alumno dado de alta · Ficha de inscripción" onClose={() => setFichaFor(null)} onPrinted={reload}
        extraAction={<button className="btn" onClick={() => setPayFirst(fichaFor)}>Registrar primer pago</button>} />}
      {payFirst && <PaymentForm studentId={payFirst} onlyFee onClose={() => setPayFirst(null)} onSaved={() => { setPayFirst(null); setFichaFor(null); reload(); }} />}
    </>
  );
}

export function StudentForm({ student, onClose, onSaved, title, aside, banner, onSkip }) {
  const act = useAction();
  const { confirm } = useUi();
  const review = useSpellReview();
  const [classes] = useData(() => call('listClasses'));
  const [values, setValues, bind] = useForm({ join_date: today(), class_ids: [], ...student,
    ...(student.student_number != null && student.student_number !== '' ? { student_number: fmtStudentNumber(student.student_number) } : {}) });
  // DNI obligatorio en las altas y para quien ya lo tiene; los alumnos cargados antes sin DNI pueden guardarse igual (marca «Sin DNI»).
  const dniRequired = !student.id || !!student.dni;
  // Número de alumno: en un alta viene el siguiente; se puede cambiar por uno del 1 al 893 para cargar alumnos anteriores.
  const [nextNumber, setNextNumber] = useState(null);
  useEffect(() => {
    call('nextStudentNumber').then((n) => {
      setNextNumber(n);
      if (!student.id) setValues((v) => ({ ...v, student_number: v.student_number ?? fmtStudentNumber(n) }));
    });
  }, []);
  const toggleClass = (id) => setValues((v) => ({
    ...v, class_ids: v.class_ids.includes(id) ? v.class_ids.filter((x) => x !== id) : [...v.class_ids, id],
  }));

  const submit = async (e) => {
    e.preventDefault();
    const { grades, payments, attendance, teaches, fee, exam_debts, current_rank, ...raw } = values;
    // Primero lo que impide guardar (DNI repetido o faltante, número de alumno, fechas): si no se puede cargar, no tiene
    // sentido sugerir correcciones de tipeo. Después, la revisión de tipeo; por último, el aviso de alumno parecido.
    // Mismo DNI: no se permite (el DNI es la clave única del alumno).
    const sameDni = (await call('findSimilarStudents', { id: student.id, dni: raw.dni })).find((x) => x.reason === 'dni');
    if (sameDni) {
      await confirm(`El DNI ${raw.dni} ya es de N.º ${fmtStudentNumber(sameDni.student_number) || '—'} ${sameDni.last_name}, ${sameDni.first_name}${sameDni.active ? '' : ' (inactivo)'}.\n\nNo puede haber dos alumnos con el mismo DNI. Si es la misma persona, editá esa ficha${sameDni.active ? '' : ' y reactivala'}; si no, revisá el número.`, { okLabel: 'Entendido' });
      return;
    }
    const blocked = await act(() => call('validateStudent', { ...raw, student_number: /^\s*\d+\s*$/.test(String(raw.student_number ?? '')) ? Number(raw.student_number) : raw.student_number, is_instructor: !!raw.is_instructor }));
    if (blocked === false) return;
    const data = await review(raw, student);
    if (!data) return; // cerró el aviso de tipeo: sigue editando
    setValues((v) => ({ ...v, first_name: data.first_name, last_name: data.last_name, nationality: data.nationality, address: data.address }));
    data.student_number = /^\s*\d+\s*$/.test(String(data.student_number ?? '')) ? Number(data.student_number) : String(data.student_number ?? '').trim();
    data.is_instructor = !!data.is_instructor;
    // ¿Ya está cargado? Mismo DNI, o mismo nombre y apellido: dos fichas reparten pagos y asistencia.
    const found = await call('findSimilarStudents', { id: student.id, dni: data.dni, first_name: data.first_name, last_name: data.last_name });
    const similar = found.filter((x) => x.reason !== 'dni');
    if (similar.length) {
      const list = similar.slice(0, 5).map((x) => `• N.º ${fmtStudentNumber(x.student_number) || '—'} ${x.last_name}, ${x.first_name}${x.dni ? ` (DNI ${x.dni})` : ''}${x.active ? '' : ' — inactivo'}: ${x.reason === 'dni' ? 'mismo DNI' : 'mismo nombre y apellido'}`).join('\n');
      const go = await confirm(`Puede que este alumno ya esté cargado:\n\n${list}\n\nSi es la misma persona, cancelá y editá esa ficha (si está inactivo, reactivalo) en lugar de crear otra.`, { okLabel: student.id ? 'Guardar igual' : 'Es otra persona: dar de alta' });
      if (!go) return;
    }
    if (data.join_date && data.join_date > today()) {
      const go = await confirm(`La fecha de ingreso (${fmtDate(data.join_date)}) es posterior a hoy. Las cuotas se calculan desde esa fecha.\n\n¿Es correcta?`, { okLabel: 'Sí, es correcta' });
      if (!go) return;
    }
    const noClasses = !data.class_ids?.length;
    const msg = student.id
      ? (noClasses && student.active ? 'Alumno actualizado: sin clases, quedó inactivo' : !noClasses && student.active === 0 ? 'Alumno reactivado' : 'Alumno actualizado')
      : noClasses ? 'Alumno dado de alta como inactivo (no tiene clases)' : 'Alumno dado de alta';
    const id = await act(() => call('saveStudent', data), msg);
    if (id) onSaved(student.id || id);
  };

  return (
    <Modal title={title || (student.id ? 'Editar alumno' : 'Nuevo alumno')} onClose={onClose} width={aside ? 1180 : 720}>
      {banner}
      <div className={aside ? 'legajo-layout' : undefined}>
      {aside}
      <form onSubmit={submit} className="form-grid">
        <Field label="N.º de alumno *" hint={nextNumber && `Siguiente: ${fmtStudentNumber(nextNumber)}. Para cargar un alumno anterior, usá su número (del 0001 al 0893; si estaba repetido, con «bis»: 0253 bis).`}>
          <input inputMode="numeric" pattern="\s*\d+(\s*[bB][iI][sS])?\s*" title="Un número (p. ej. 0253) o un número con «bis» (0253 bis)" {...bind('student_number')} required />
        </Field>
        <div />
        <Field label="Nombre *"><input {...bind('first_name')} required autoFocus /></Field>
        <Field label="Apellido *"><input {...bind('last_name')} required /></Field>
        <Field label={dniRequired ? 'DNI *' : 'DNI'} hint={dniRequired ? 'Sin puntos (se quitan solos)' : <span className="text-warn">Falta el DNI: cargalo cuando lo tengas (sin puntos)</span>}><input {...bind('dni')} required={dniRequired} onBlur={(e) => setValues((v) => ({ ...v, dni: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '') }))} /></Field>
        <Field label="Fecha de nacimiento"><input type="date" {...bind('birth_date')} min="1900-01-01" max={today()} /></Field>
        <Field label="Nacionalidad"><input {...bind('nationality')} placeholder={student.id ? undefined : 'Si queda vacía: Argentino'}
          onBlur={() => setValues((v) => (/^\s*arg\.?\s*$/i.test(v.nationality || '') ? { ...v, nationality: 'Argentino' } : v))} /></Field>
        <Field label="Profesión"><input {...bind('profession')} /></Field>
        <Field label="Teléfono"><input {...bind('phone')} /></Field>
        <Field label="Email"><input type="email" {...bind('email')} /></Field>
        <Field label="Dirección" full><input {...bind('address')} /></Field>
        <Field label="Contacto de emergencia"><input {...bind('emergency_contact')} placeholder="Nombre y vínculo" /></Field>
        <Field label="Teléfono de emergencia"><input {...bind('emergency_phone')} /></Field>
        <Field label="Fecha de ingreso"><input type="date" {...bind('join_date')} min="1900-01-01" /></Field>
        <div className="field">
          <span className="field-label">Instructor</span>
          <label className="check instructor-check">
            <input type="checkbox" checked={!!values.is_instructor} onChange={(e) => setValues((v) => ({ ...v, is_instructor: e.target.checked }))} />
            <span>Es instructor <span className="muted small">(después se lo asocia a las clases que dicta)</span></span>
          </label>
          {!!values.is_instructor && age(values.birth_date) !== null && age(values.birth_date) < 18 && (
            <span className="field-hint text-warn">Según la fecha de nacimiento tiene {age(values.birth_date)} años; los instructores son adultos. Revisá la fecha.</span>
          )}
          {!!student.is_instructor && !values.is_instructor && student.teaches?.length > 0 && (
            <span className="field-hint text-warn">Al guardar deja de figurar como instructor de: {student.teaches.map((c) => c.name).join(', ')}.</span>
          )}
        </div>
        <div className="field field-full">
          <span className="field-label">Clases a las que asiste</span>
          {classes && classes.length > 0 && (values.class_ids.length === 0
            ? <span className="field-hint text-warn">Sin clases, el alumno queda inactivo: solo son activos los alumnos inscriptos en alguna clase.</span>
            : student.id && student.active === 0 && <span className="field-hint text-ok">Al guardar vuelve a estar activo.</span>)}
          {!classes ? 'Cargando…' : classes.length === 0 ? (
            <span className="muted small">Todavía no hay clases cargadas. Podés crearlas en «Clases y horarios».</span>
          ) : (
            <div className="check-grid">
              {classes.map((c) => (
                <label key={c.id} className="check">
                  <input type="checkbox" checked={values.class_ids.includes(c.id)} onChange={() => toggleClass(c.id)} />
                  <span>{c.name}<span className="muted small"> · {c.schedules.map((s) => `${WEEKDAYS[s.weekday].slice(0, 3)} ${s.start_time}`).join(', ') || 'sin horario'}</span></span>
                </label>
              ))}
            </div>
          )}
        </div>
        <Field label="Currículum marcial" hint="Experiencia previa: disciplinas, escuelas, años, graduaciones. Dejalo vacío si no tiene." full><textarea rows={2} {...bind('martial_background')} /></Field>
        <Field label="Aptitud física (enfermedades o afecciones preexistentes, operaciones, tratamientos médicos, otros):" full><textarea rows={3} {...bind('notes')} /></Field>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          {onSkip && <button type="button" className="btn" onClick={onSkip}>Saltear este legajo</button>}
          <button className="btn btn-primary">{student.id ? 'Guardar cambios' : 'Dar de alta'}</button>
        </div>
      </form>
      </div>
    </Modal>
  );
}

function StudentDetail({ id, onClose, onChanged, onEdit }) {
  const { settings } = useApp();
  const { confirm } = useUi();
  const act = useAction();
  const [s, reload, error] = useData(() => call('getStudent', id), [id]);
  const [tab, setTab] = useState('datos');
  const [doc, setDoc] = useState(null); // 'ficha' | 'carnet' | 'libreta'
  const [dialog, setDialog] = useState(null); // 'payment' | 'grade' | 'leave'
  const [gradeEdit, setGradeEdit] = useState(null); // graduación que se edita (tocando su fila)
  const [markPrint, setMarkPrint] = useState(null); // { ficha, carnet }: marcar a mano como impreso
  const changed = () => { reload(); onChanged(); };
  const thisYear = new Date().getFullYear();

  if (!s) return <Modal title="Alumno" onClose={onClose}><Loading error={error} /></Modal>;

  // Activo = inscripto en alguna clase: para reactivarlo se le eligen sus clases.
  const reactivate = () => onEdit(s);
  const remove = async () => {
    // Se puede eliminar aunque tenga historial, pero se avisa qué se pierde y se pide escribir el nombre.
    const h = await call('studentHistory', s.id);
    const name = `${s.first_name} ${s.last_name}`;
    const detail = h.deletable
      ? 'No tiene pagos, asistencias ni otros registros: se elimina la ficha.'
      : `También se eliminarán sus registros: ${h.items.join(', ')}. Los ingresos y reportes de meses pasados cambian.${s.active ? '\n\nSi solo dejó de venir, conviene marcarlo como inactivo: deja de figurar en las listas y se conserva todo.' : ''}`;
    const ok = await confirm(`¿Eliminar definitivamente a ${name}?\n\n${detail}\n\nEs definitivo: no se puede deshacer.`,
      { okLabel: 'Eliminar definitivamente', danger: true, typeToConfirm: name });
    if (ok && await act(() => call('deleteStudent', s.id), 'Alumno eliminado')) { onChanged(); onClose(); }
  };
  const delGrade = async (g) => {
    if (await confirm(`¿Eliminar la graduación «${g.rank}» del ${fmtDate(g.date)}?\n\nEs definitivo: no se puede deshacer.`, { okLabel: 'Eliminar', danger: true })
      && await act(() => call('deleteGrade', g.id), 'Graduación eliminada')) changed();
  };
  const presents = s.attendance.filter((a) => a.present).length;
  const unmark = async (kind, year) => {
    const what = kind === 'ficha' ? 'la ficha' : `el carnet ${year}`;
    if (await confirm(`¿Quitar la marca de ${what} impreso${kind === 'ficha' ? 'a' : ''}?`, { okLabel: 'Quitar la marca' })
      && await act(() => call('unmarkPrinted', { student_id: s.id, kind, year }), 'Marca quitada')) changed();
  };
  const printedText = (p) => <>el {fmtDate(p.date)}<span className="muted small">{p.manual ? ' · marcado a mano' : ' · al imprimir'}</span></>;

  return (
    <Modal title={`${s.first_name} ${s.last_name}`} onClose={onClose} width={820}>
      <div className="detail-head">
        <div className="detail-badges">
          <span className="muted">N.º {fmtStudentNumber(s.student_number)}</span>
          {/* Apagar = marcar como inactivo (pide fecha y motivo); prender = reactivar eligiendo sus clases. */}
          <Switch checked={!!s.active} label={s.active ? 'Activo' : 'Inactivo'}
            hint={!s.active && s.leave_date ? `desde ${fmtDate(s.leave_date)}` : null}
            onChange={(on) => (on ? reactivate() : setDialog('leave'))} />
          <InstructorBadge s={s} />
          {openExemption(s) && <Badge tone="exempt">Exento de cuota</Badge>}
          {s.form_signed_date ? <Badge tone="ok">Ficha firmada</Badge> : <Badge tone="warn">Ficha sin firmar</Badge>}
          {s.prints.ficha ? <Badge tone="ok">Ficha impresa</Badge> : <Badge tone="warn">Ficha sin imprimir</Badge>}
          {s.prints.carnets.some((c) => c.year === thisYear) ? <Badge tone="ok">Carnet {thisYear}</Badge> : <Badge tone="warn">Sin carnet {thisYear}</Badge>}
          {!s.dni && <Badge tone="warn">Sin DNI</Badge>}
          {s.current_rank && <RankBadge rank={s.current_rank} />}
          {age(s.birth_date) !== null && <span className="muted">{age(s.birth_date)} años</span>}
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => setDoc('ficha')}>Ficha</button>
          <button className="btn" onClick={() => setDoc('carnet')}>Carnet</button>
          <button className="btn" onClick={() => setDoc('libreta')}>Libreta</button>
          <button className="btn" onClick={() => onEdit(s)}>Editar</button>
          {s.debt_total > 0 && <button className="btn" onClick={() => setDialog('abandon')}>Cancelar deudas</button>}
          <button className="btn btn-ghost-danger" onClick={remove}>Eliminar</button>
        </div>
      </div>

      <div className="tabs">
        {[['datos', 'Datos'], ['pagos', 'Pagos'], ['grados', `Graduaciones (${s.grades.length})`], ['asistencia', 'Asistencia']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === 'datos' && (<>
        <div className="datos-wrap">
        <StudentPhoto student={s} onChanged={changed} />
        <dl className="dl">
          <dt>DNI</dt><dd>{s.dni || '—'}</dd>
          <dt>Nacimiento</dt><dd>{fmtDate(s.birth_date)}</dd>
          <dt>Nacionalidad</dt><dd>{s.nationality || '—'}</dd>
          <dt>Profesión</dt><dd>{s.profession || '—'}</dd>
          <dt>Teléfono</dt><dd>{s.phone || '—'}</dd>
          <dt>Email</dt><dd>{s.email || '—'}</dd>
          <dt>Dirección</dt><dd>{s.address || '—'}</dd>
          <dt>Emergencia</dt><dd>{[s.emergency_contact, s.emergency_phone].filter(Boolean).join(' · ') || '—'}</dd>
          <dt>Ingreso</dt><dd>{fmtDate(s.join_date)}</dd>
          <dt>Ficha firmada</dt><dd>{s.form_signed_date ? fmtDate(s.form_signed_date) : <span className="muted">No</span>}</dd>
          <dt>Ficha impresa</dt><dd>{s.prints.ficha
            ? <>{printedText(s.prints.ficha)} <button className="btn-link small" onClick={() => unmark('ficha')}>Quitar la marca</button></>
            : <><span className="muted">No</span> <button className="btn btn-xs" onClick={() => setMarkPrint({ ficha: true, carnet: false })}>Marcar como impresa</button></>}</dd>
          <dt>Carnet impreso</dt><dd>
            {s.prints.carnets.map((c) => (
              <div key={c.year}><strong>{c.year}</strong> {printedText(c)} <button className="btn-link small" onClick={() => unmark('carnet', c.year)}>Quitar la marca</button></div>
            ))}
            {!s.prints.carnets.some((c) => c.year === thisYear) && <div>{!s.prints.carnets.length && <span className="muted">No </span>}
              <button className="btn btn-xs" onClick={() => setMarkPrint({ ficha: false, carnet: true })}>Marcar carnet como impreso</button></div>}
          </dd>
          {s.active ? <><dt>Cuota mensual</dt><dd>{s.fee.count === 0 ? <span className="muted">Sin clases asignadas</span> : <>
            <strong>{fmtMoney(s.fee.amount)}</strong>
            <span className="muted"> · {s.fee.count} {s.fee.count === 1 ? 'disciplina' : 'disciplinas'} ({s.fee.disciplines.join(', ')}){s.fee.discount_pct > 0 && ` con ${s.fee.discount_pct}&nbsp;% de descuento`}</span></>}</dd></> : null}
          {!s.is_teacher && s.fee_exemptions?.length > 0 && <><dt>Exento de cuota</dt><dd>{exemptionText(s.fee_exemptions)}</dd></>}
          {!!s.is_instructor && <><dt>Dicta</dt><dd>{s.teaches.length ? s.teaches.map((c) => c.name).join(', ') : <span className="muted">Todavía no tiene clases asignadas. Se asignan desde Clases y horarios.</span>}</dd></>}
          {!s.active && <><dt>Motivo</dt><dd>{s.leave_reason || '—'}</dd></>}
          <dt>Currículum marcial</dt><dd style={{ whiteSpace: 'pre-line' }}>{s.martial_background || '—'}</dd>
          <dt>Aptitud física</dt><dd style={{ whiteSpace: 'pre-line' }}>{s.notes || '—'}</dd>
        </dl>
        </div>
        <LegajoPaper student={s} onChanged={changed} />
      </>)}

      {tab === 'pagos' && (
        <>
          <div className="tab-actions">
            {!!s.active && s.fee.count > 0 && (
              <span className="muted small actions-left-text">
                Cuota de {fmtPeriod(s.fee.period).toLowerCase()}: {s.fee.before_start ? '—'
                  : <PayStatus due={s.fee.due} paid={s.fee.paid} exempt={s.fee.exempt} onPay={() => setDialog('payment')} label="Registrar pago de la cuota" />}
              </span>
            )}
            {!s.is_teacher && (openExemption(s)
              ? <button className="btn btn-sm" onClick={() => setDialog('exemption-end')}>Quitar exención de cuota</button>
              : <button className="btn btn-sm" onClick={() => setDialog('exemption')}>Marcar exento de cuota</button>)}
            <button className="btn btn-primary btn-sm" onClick={() => setDialog('payment')}>+ Registrar pago</button>
          </div>
          {s.fee_exemptions?.length > 0 && (
            <p className="muted small">Exento de cuota: {exemptionText(s.fee_exemptions)}. En esos meses la cuota figura como «Exento» sin registrar nada; si igual paga, el pago se registra como siempre.</p>
          )}
          {s.exam_debts?.length > 0 && (
            <div className="exam-debts">
              <strong>Exámenes pendientes de pago:</strong>
              {s.exam_debts.map((x) => (
                <span key={x.id}>{x.discipline} – {x.rank} (examen del {fmtDate(x.date)})</span>
              ))}
            </div>
          )}
          {/* Sin montos ni exentos: el detalle con importes está en Reportes › Pagos registrados. */}
          {s.payments.filter((p) => !p.exempt).length === 0 ? <Empty>Sin pagos registrados.</Empty> : (
            <table className="table">
              <thead><tr><th>Fecha</th><th>Concepto</th><th>Mes</th><th>Medio</th></tr></thead>
              <tbody>
                {s.payments.filter((p) => !p.exempt).map((p) => (
                  <tr key={p.id}>
                    <td data-sort={`${p.date}#${p.id}`}>{fmtDate(p.date)}</td><td>{p.concept || '—'}</td><td>{fmtPeriod(p.period)}</td><td>{p.method || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {tab === 'grados' && (
        <>
          <div className="tab-actions"><button className="btn btn-primary btn-sm" onClick={() => setDialog('grade')}>+ Registrar graduación</button></div>
          {s.grades.length === 0 ? <Empty>Sin graduaciones registradas.</Empty> : (
            <table className="table table-hover">
              <thead><tr><th>Fecha</th><th>Grado / faja</th><th>Disciplina</th><th>Resultado</th><th /></tr></thead>
              <tbody>
                {s.grades.map((g) => (
                  <tr key={g.id} onClick={rowClick(() => setGradeEdit(g))} title="Editar graduación">
                    <td data-sort={`${g.date}#${g.id}`}>{fmtDate(g.date)}</td><td><RankBadge rank={g.rank} /></td><td>{g.discipline || '—'}</td><td><ResultBadge result={g.result} />{!!g.from_exam && <span className="muted small"> · examen{g.exam_score != null && ` (nota ${fmtScore(g.exam_score)})`}</span>}</td>
                    <td className="right nowrap">
                      <button className="icon-btn" title="Eliminar graduación" aria-label="Eliminar graduación" onClick={() => delGrade(g)}>🗑</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {tab === 'asistencia' && (
        s.attendance.length === 0 ? <Empty>Sin asistencias registradas.</Empty> : (
          <>
            <p className="muted">Últimas {s.attendance.length} clases: {presents} presentes ({Math.round((presents / s.attendance.length) * 100)}%).</p>
            <table className="table">
              <thead><tr><th>Fecha</th><th>Clase</th><th>Estado</th></tr></thead>
              <tbody>
                {s.attendance.map((a, i) => (
                  <tr key={i}><td data-sort={`${a.date}${a.start_time ? ' ' + a.start_time : ''}`}>{fmtDate(a.date)}</td><td>{a.class_name}</td>
                    <td>{a.present ? <Badge tone="ok">Presente</Badge> : <Badge tone="warn">Ausente</Badge>}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        )
      )}

      {doc && <DocPreview studentId={s.id} kind={doc} onClose={() => setDoc(null)} onPrinted={changed} />}
      {markPrint && <PrintedForm studentIds={[s.id]} defaults={markPrint} onClose={() => setMarkPrint(null)} onSaved={() => { setMarkPrint(null); changed(); }} />}
      {dialog === 'payment' && <PaymentForm studentId={s.id} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); changed(); }} />}
      {dialog === 'grade' && <GradeForm studentId={s.id} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); changed(); }} />}
      {gradeEdit && <GradeForm grade={gradeEdit} studentId={s.id} onClose={() => setGradeEdit(null)} onSaved={() => { setGradeEdit(null); changed(); }} />}
      {dialog === 'abandon' && <AbandonForm student={s} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); changed(); }} />}
      {(dialog === 'exemption' || dialog === 'exemption-end') && <FeeExemptionForm student={s} ending={dialog === 'exemption-end'} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); changed(); }} />}
      {dialog === 'leave' && <LeaveForm student={s} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); changed(); }} />}
    </Modal>
  );
}

// Exención de cuota (alumnos becados): rangos de meses en los que no paga cuota (sin fin = sigue exento).
const openExemption = (s) => (s.fee_exemptions || []).find((x) => !x.to_period);
const exemptionText = (list) => list.map((x) => (x.to_period
  ? `de ${fmtPeriod(x.from_period).toLowerCase()} a ${fmtPeriod(x.to_period).toLowerCase()}`
  : `desde ${fmtPeriod(x.from_period).toLowerCase()}`) + (x.notes ? ` (${x.notes})` : '')).join(' · ');
const prevPeriod = (p) => { const [y, m] = p.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

// Marcar exento (desde qué mes) o quitar la exención (último mes exento; los meses siguientes se cobran).
function FeeExemptionForm({ student, ending, onClose, onSaved }) {
  const act = useAction();
  const open = openExemption(student);
  const [values, , bind] = useForm(ending ? { last_period: prevPeriod(currentPeriod()) } : { from_period: currentPeriod(), notes: '' });
  const months = periodOptions();
  if (ending && open && !months.includes(open.from_period) && open.from_period < months[months.length - 1]) months.push(prevPeriod(open.from_period));
  const submit = async (e) => {
    e.preventDefault();
    const ok = ending
      ? await act(() => call('changeFeeExemptionEnd', { student_id: student.id, last_period: values.last_period }), 'Exención de cuota quitada')
      : await act(() => call('setFeeExemption', { student_id: student.id, ...values }), 'Marcado como exento de cuota');
    if (ok) onSaved();
  };
  const name = `${student.first_name} ${student.last_name}`;
  return (
    <Modal title={ending ? `Quitar la exención de cuota de ${name}` : `Marcar exento de cuota a ${name}`} onClose={onClose} width={480}>
      <form onSubmit={submit} className="form-grid">
        {ending ? (<>
          <p className="field-full muted">Exento desde {fmtPeriod(open.from_period).toLowerCase()}. Elegí el último mes en que no paga: desde el mes siguiente se le cobra la cuota como a todos. Si elegís un mes anterior al inicio, la exención se borra.</p>
          <Field label="Último mes exento" full>
            <select {...bind('last_period')} required>
              {months.map((p) => <option key={p} value={p}>{fmtPeriod(p)}{p < open.from_period ? ' (borra la exención)' : ''}</option>)}
            </select>
          </Field>
        </>) : (<>
          <p className="field-full muted">No paga la cuota mensual desde el mes elegido y en adelante: cada mes figura como «Exento», sin registrar nada mes a mes. Si alguna vez paga, el pago se registra como siempre. Los exámenes, seminarios y torneos se siguen cobrando.</p>
          <Field label="Desde"><select {...bind('from_period')} required>{months.map((p) => <option key={p} value={p}>{fmtPeriod(p)}</option>)}</select></Field>
          <Field label="Motivo"><input {...bind('notes')} placeholder="Opcional (p. ej. beca)" autoFocus /></Field>
        </>)}
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">{ending ? 'Quitar exención' : 'Marcar exento'}</button>
        </div>
      </form>
    </Modal>
  );
}

// Marcar a mano la ficha y/o el carnet como impresos (uno o varios alumnos): para lo que se imprimió antes de que
// el programa lo registrara solo. Si ya estaba marcado, se actualiza la fecha.
function PrintedForm({ studentIds, defaults = { ficha: true, carnet: true }, onClose, onSaved }) {
  const act = useAction();
  const thisYear = new Date().getFullYear();
  const [ficha, setFicha] = useState(!!defaults.ficha);
  const [carnet, setCarnet] = useState(!!defaults.carnet);
  const [year, setYear] = useState(thisYear);
  const [date, setDate] = useState(today());
  const n = studentIds.length;
  const submit = async (e) => {
    e.preventDefault();
    const what = [ficha && 'ficha', carnet && `carnet ${year}`].filter(Boolean).join(' y ');
    if (await act(() => call('markPrinted', { student_ids: studentIds, ficha, carnetYear: carnet ? year : null, date, manual: true }),
      n === 1 ? `Marcado como impreso: ${what}` : `${n} alumnos marcados: ${what}`)) onSaved();
  };
  return (
    <Modal title={n === 1 ? 'Marcar como impreso' : `Marcar como impresos (${n} alumnos)`} onClose={onClose} width={480}>
      <form onSubmit={submit} className="form-grid">
        <p className="field-full muted">Para lo que ya se imprimió y no quedó registrado. Desde ahora, al imprimir la ficha o el carnet se marcan solos (guardar en PDF no cuenta).</p>
        <div className="field-full print-kinds">
          <label className="check"><input type="checkbox" checked={ficha} onChange={(e) => setFicha(e.target.checked)} /> Ficha de inscripción</label>
          <label className="check"><input type="checkbox" checked={carnet} onChange={(e) => setCarnet(e.target.checked)} /> Carnet del año{' '}
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} disabled={!carnet} aria-label="Año del carnet">
              {[thisYear - 1, thisYear, thisYear + 1].map((y) => <option key={y} value={y}>{y}</option>)}
            </select></label>
        </div>
        <Field label="Fecha en que se imprimió"><input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></Field>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={!ficha && !carnet}>Marcar como impreso{n === 1 ? '' : 's'}</button>
        </div>
      </form>
    </Modal>
  );
}

function LeaveForm({ student, onClose, onSaved }) {
  const act = useAction();
  const [values, , bind] = useForm({ leave_date: today(), leave_reason: '' });
  const submit = async (e) => {
    e.preventDefault();
    if (await act(() => call('deactivateStudent', { id: student.id, ...values }), 'Alumno marcado como inactivo')) onSaved();
  };
  return (
    <Modal title={`Marcar como inactivo a ${student.first_name} ${student.last_name}`} onClose={onClose} width={480}>
      <form onSubmit={submit} className="form-grid">
        <p className="field-full muted">Deja de tomar clases: sale de sus clases y de la lista de activos, pero se conservan sus datos y todo su historial (pagos, asistencia, graduaciones). Lo podés reactivar cuando quieras.</p>
        <Field label="Desde"><input type="date" {...bind('leave_date')} required /></Field>
        <Field label="Motivo"><input {...bind('leave_reason')} placeholder="Opcional" autoFocus /></Field>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-danger">Marcar como inactivo</button>
        </div>
      </form>
    </Modal>
  );
}

// Cancelar deudas por abandono: cada deuda elegida queda saldada como exenta (no es ingreso) con motivo «Abandono».
// Se puede dar de baja al alumno en el mismo paso (si se va antes del día 10, ese mes ya no se le cobra).
function AbandonForm({ student, onClose, onSaved }) {
  const { settings } = useApp();
  const act = useAction();
  const { notify } = useUi();
  const [debts] = useData(() => call('studentDebts', student.id), [student.id]);
  const [picked, setPicked] = useState(null);
  const [date, setDate] = useState(today());
  const [deactivate, setDeactivate] = useState(!!student.active);
  const [notes, setNotes] = useState('');
  useEffect(() => { if (debts && picked === null) setPicked(debts.items.map((x) => x.key)); }, [debts]);
  const money = (n) => fmtMoney(n);
  const label = (x) => (x.kind === 'cuota' ? `Cuota de ${fmtPeriod(x.period).toLowerCase()}`
    : x.kind === 'seminario' ? `Seminario del ${fmtDate(x.date)} · ${x.discipline} – ${x.topic}`
    : x.kind === 'torneo' ? `Torneo ${x.tournament_kind} del ${fmtDate(x.date)}${x.host ? ` (${x.host})` : ''}`
    : `Examen del ${fmtDate(x.date)} · ${x.discipline} – ${x.rank}`);
  const sumBy = (cur) => chosen.filter((x) => x.currency === cur).reduce((a, x) => a + x.due, 0);
  const chosen = (debts?.items || []).filter((x) => picked?.includes(x.key));
  const toggle = (k) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const submit = async (e) => {
    e.preventDefault();
    const r = await act(() => call('cancelDebtsForAbandonment', { student_id: student.id, keys: picked, date, deactivate, notes }));
    if (r) {
      notify(`${r.count === 1 ? 'Se canceló 1 deuda' : `Se cancelaron ${r.count} deudas`} por abandono${deactivate && student.active ? ' y quedó dado de baja' : ''}`);
      onSaved();
    }
  };
  return (
    <Modal title={`Cancelar deudas por abandono · ${student.first_name} ${student.last_name}`} onClose={onClose} width={560}>
      {!debts || picked === null ? <Loading /> : (
        <form onSubmit={submit}>
          <p className="muted small">Las deudas elegidas quedan saldadas sin cobrar: no suman como ingreso y figuran en Pagos registrados como «Abandono».</p>
          <div className="abandon-list">
            {debts.items.map((x) => (
              <label key={x.key} className="check abandon-item">
                <input type="checkbox" checked={picked.includes(x.key)} onChange={() => toggle(x.key)} />
                <span className="abandon-label">{label(x)}</span>
                <strong>{fmtMoney(x.due, x.currency)}</strong>
              </label>
            ))}
          </div>
          <div className="form-grid">
            <Field label="Fecha"><input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></Field>
            <Field label="Notas"><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opcional" /></Field>
            {!!student.active && (
              <label className="check field-full">
                <input type="checkbox" checked={deactivate} onChange={(e) => setDeactivate(e.target.checked)} />
                <span>Darlo de baja también (inactivo desde esa fecha, motivo «Abandono»)
                  {deactivate && Number(date.slice(8, 10)) < 10 && <span className="muted small"> · como se va antes del día 10, la cuota de ese mes ya no se le cobra</span>}</span>
              </label>
            )}
          </div>
          <div className="modal-actions">
            <span className="muted small">{chosen.length} {chosen.length === 1 ? 'deuda' : 'deudas'} · {money(sumBy('ARS'))}{sumBy('USD') > 0 && ` + ${fmtMoney(sumBy('USD'), 'USD')}`}</span>
            <button type="button" className="btn" onClick={onClose}>Cerrar</button>
            <button className="btn btn-danger" disabled={!chosen.length}>Cancelar deudas</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
