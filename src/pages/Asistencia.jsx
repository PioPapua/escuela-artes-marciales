import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Badge, Empty, Field, Loading, Modal, PageAction, PageHeader, useAction, useData, useForm, useUi } from '../components/ui.jsx';
import AttendanceChecklist from '../components/AttendanceChecklist.jsx';
import { MONTHS, WEEKDAYS, fmtDate, fullName, today } from '../util.js';

const OFF_LABEL = { feriado: 'Feriado', suspendida: 'Suspendida', sin_horario: 'Sin clase' };

// Editar la asistencia de un día en que la clase no se dicta pide confirmar dos veces.
async function confirmUnscheduled(confirm, cls, date) {
  const day = `${WEEKDAYS[weekdayOf(date)].toLowerCase()} ${fmtDate(date)}`;
  if (!await confirm(`${cls.name} no se dicta los ${WEEKDAYS[weekdayOf(date)].toLowerCase()}${WEEKDAYS[weekdayOf(date)].endsWith('s') ? '' : 's'}.\n¿Querés editar igual la asistencia del ${day}?`, { okLabel: 'Sí, editar' })) return false;
  return confirm(`Segunda confirmación: vas a cargar o cambiar asistencia de ${cls.name} el ${day}, un día en que la clase no se dicta.\n\n¿Confirmás?`, { okLabel: 'Confirmo', danger: true });
}

// ---------- Fechas ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s) => new Date(s + 'T00:00:00');
const weekdayOf = (s) => ((parse(s).getDay() + 6) % 7) + 1; // 1 = lunes

function rangeFor(mode, ref) {
  const d = parse(ref);
  if (mode === 'semana') {
    const monday = new Date(d);
    monday.setDate(d.getDate() - (weekdayOf(ref) - 1));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { from: iso(monday), to: iso(sunday) };
  }
  return { from: iso(new Date(d.getFullYear(), d.getMonth(), 1)), to: iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)) };
}
function shift(mode, ref, dir) {
  const d = parse(ref);
  if (mode === 'semana') d.setDate(d.getDate() + 7 * dir);
  else { d.setDate(1); d.setMonth(d.getMonth() + dir); }
  return iso(d);
}
function rangeLabel(mode, { from, to }) {
  const f = parse(from);
  const t = parse(to);
  if (mode === 'mes') return `${MONTHS[f.getMonth()]} ${f.getFullYear()}`;
  const sameMonth = f.getMonth() === t.getMonth();
  return `Semana del ${f.getDate()}${sameMonth ? '' : ' de ' + MONTHS[f.getMonth()].toLowerCase()} al ${t.getDate()} de ${MONTHS[t.getMonth()].toLowerCase()} ${t.getFullYear()}`;
}

export default function Asistencia() {
  const { params } = useApp();
  const [classes] = useData(() => call('listClasses'));
  const [mode, setMode] = useState('dia');
  const [classId, setClassId] = useState(params?.class_id || '');
  const [date, setDate] = useState(params?.date || today());
  const [allDays, setAllDays] = useState(false); // planillas: mostrar también los días en que la clase no se dicta

  // Si no viene una clase elegida, se propone la que está en curso o, si no hay ninguna, la próxima.
  useEffect(() => {
    if (classId || !classes?.length) return;
    let alive = true;
    call('currentClass').then((cc) => {
      if (!alive) return;
      setClassId((cc && classes.some((c) => c.id === cc.id) ? cc.id : classes[0].id));
    }).catch(() => alive && setClassId(classes[0].id));
    return () => { alive = false; };
  }, [classes, classId]);

  if (!classes) return <Loading />;
  if (classes.length === 0) return (<><PageHeader title="Asistencia" /><Empty>Primero creá una clase en «Clases y horarios».</Empty></>);
  const cls = classes.find((c) => c.id === Number(classId));

  return (
    <>
      <PageHeader title="Asistencia" subtitle={mode === 'dia'
        ? 'Elegí la clase y la fecha y tocá a cada alumno (presente → ausente → sin dato): cada cambio se guarda solo.'
        : mode === 'feriados' ? 'Feriados y días no laborables (la escuela no abre) y clases suspendidas. Esos días no se toma asistencia.'
        : 'Tocá una celda para cambiarla: sin dato → presente → ausente → sin dato.'} />
      <div className="toolbar">
        <div className="segmented">
          {[['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['feriados', 'Feriados y suspensiones']].map(([k, l]) => (
            <button key={k} className={mode === k ? 'active' : ''} onClick={() => setMode(k)}>{l}</button>
          ))}
        </div>
        {mode !== 'feriados' && (
          <select value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Clase">
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </div>
      {mode === 'feriados' ? <HolidaysView classes={classes} year={Number(date.slice(0, 4))} /> : cls && (mode === 'dia'
        ? <DayView cls={cls} classes={classes} date={date} setDate={setDate}
            onOpenRange={(m) => { setAllDays(true); setMode(m); }} />
        : <RangeView cls={cls} mode={mode} refDate={date} setRefDate={setDate} allDays={allDays} setAllDays={setAllDays}
            onOpenDay={(d) => { setDate(d); setMode('dia'); }} />)}
    </>
  );
}

// ---------- Vista de un día: tomar asistencia ----------
function DayView({ cls, classes, date, setDate, onOpenRange }) {
  const act = useAction();
  const { confirm } = useUi();
  const [holiday, setHoliday] = useState(undefined); // undefined = cargando, null = hay clase
  const [closing, setClosing] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setHoliday(undefined);
    call('holidaysFor', { class_id: cls.id, from: date, to: date })
      .then((hs) => setHoliday(hs.find((h) => h.class_id) || hs[0] || null));
  }, [cls.id, date, tick]);

  const reopen = async () => {
    const msg = holiday.class_id
      ? `¿Eliminar «${holiday.name}» y volver a tomar asistencia de ${cls.name} ese día?`
      : `«${holiday.name}» está marcado como feriado / día no laborable para toda la escuela.\n¿Eliminarlo? Se vuelve a tomar asistencia ese día en todas las clases.`;
    if (await confirm(msg, { okLabel: 'Eliminar', danger: true }) && await act(() => call('deleteHoliday', holiday.id), 'Listo, ese día vuelve a tener clase')) setTick((t) => t + 1);
  };

  const [rawRows] = useData(() => call('getAttendance', { class_id: cls.id, date }), [cls.id, date]);
  const rows = rawRows && rawRows.map((x) => ({ ...x, taken: x.present !== null }));

  const wd = weekdayOf(date);
  const scheduledToday = cls.schedules.some((s) => s.weekday === wd);
  // Días en que se dicta la clase y el último día de clase hasta hoy (para ir directo).
  const classDays = [...new Set(cls.schedules.map((s) => s.weekday))].sort();
  const lastClassDay = (() => {
    const d = parse(today() < date ? today() : date);
    for (let i = 0; i < 7; i++) {
      if (classDays.includes(((d.getDay() + 6) % 7) + 1)) return iso(d);
      d.setDate(d.getDate() - 1);
    }
    return null;
  })();
  const daysText = classDays.map((x) => WEEKDAYS[x].toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' y $1');


  return (
    <>
      <div className="toolbar">
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Fecha" />
        <span className="muted">{WEEKDAYS[wd]} {fmtDate(date)}</span>
        {holiday === null && scheduledToday && <button className="btn btn-sm actions-right" onClick={() => setClosing(true)}>Marcar como día sin clase…</button>}
      </div>
      {closing && <HolidayForm classes={classes} defaults={{ date }} cls={cls}
        onClose={() => setClosing(false)} onSaved={() => { setClosing(false); setTick((t) => t + 1); }} />}
      {holiday === undefined || !rows ? <Loading /> : !scheduledToday ? (<>
        <div className="card holiday-banner">
          <span className="holiday-icon" aria-hidden>📅</span>
          <div>
            <strong>{cls.name} no se dicta los {WEEKDAYS[wd].toLowerCase()}{WEEKDAYS[wd].endsWith('s') ? '' : 's'}.</strong>
            <p className="muted small">
              {classDays.length ? `Se dicta los ${daysText}.` : 'Esta clase todavía no tiene horarios cargados.'}
              {' '}La asistencia de un día sin clase se consulta y se edita desde la planilla semanal o mensual.
              {rows.some((r) => r.taken) && ' Ese día tiene asistencia cargada.'}
            </p>
          </div>
          <div className="page-actions">
            <button className="btn btn-sm" onClick={() => onOpenRange('semana')}>Ver semana</button>
            <button className="btn btn-sm" onClick={() => onOpenRange('mes')}>Ver mes</button>
            {lastClassDay && lastClassDay !== date && (
              <button className="btn btn-sm" onClick={() => setDate(lastClassDay)}>Ir al {WEEKDAYS[weekdayOf(lastClassDay)].toLowerCase()} {fmtDate(lastClassDay)}</button>
            )}
          </div>
        </div>
      </>) : holiday ? (
        <div className="card holiday-banner">
          <span className="holiday-icon" aria-hidden>{holiday.kind === 'feriado' ? '🎌' : '🚫'}</span>
          <div>
            <strong>{holiday.kind === 'feriado' ? 'Feriado / día no laborable' : 'Clase suspendida'}: {holiday.name}</strong>
            <p className="muted small">
              {holiday.class_id ? `Solo se suspendió ${cls.name}.` : 'La escuela no abre: se suspenden todas las clases.'} Ese día no se toma asistencia.
              {rows.some((r) => r.taken) && ' Hay asistencia cargada de antes; queda guardada pero no cuenta en los totales.'}
            </p>
          </div>
          <button className="btn btn-sm" onClick={reopen}>Hubo clase: eliminar</button>
        </div>
      ) : date > today() ? (
        <Empty>Es una fecha futura: la asistencia se toma ese día. Si ese día no va a haber clase, podés marcarlo desde ya con «Marcar como día sin clase».</Empty>
      ) : rows.length === 0 ? (
        <Empty>No hay alumnos inscriptos en esta clase. Asignale clases a cada alumno desde su ficha.</Empty>
      ) : (
        <div className="card">
          <AttendanceChecklist classId={cls.id} date={date} />
        </div>
      )}
    </>
  );
}

// ---------- Vista semanal o mensual: planilla ----------
function RangeView({ cls, mode, refDate, setRefDate, onOpenDay, allDays, setAllDays }) {
  const act = useAction();
  const range = rangeFor(mode, refDate);
  const { confirm } = useUi();
  const [data, setData] = useState(null);
  const [unlocked, setUnlocked] = useState(() => new Set()); // días sin clase habilitados (doble confirmación)
  useEffect(() => setUnlocked(new Set()), [cls.id]);

  useEffect(() => {
    setData(null);
    call('getAttendanceRange', { class_id: cls.id, ...range, all_days: allDays }).then((r) => {
      const marks = {};
      for (const x of r.records) marks[`${x.student_id}|${x.date}`] = !!x.present;
      setData({ ...r, marks });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cls.id, range.from, range.to, allDays]);

  const now = today();
  // Se lee el estado más reciente desde una ref y se ignoran clics sobre una celda que todavía se está guardando,
  // para que dos toques rápidos no partan del mismo estado viejo.
  const marksRef = useRef({});
  const pending = useRef(new Set());
  if (data) marksRef.current = data.marks;
  const cycle = async (studentId, date) => {
    const key = `${studentId}|${date}`;
    if (date > now || data.holidays[date] || pending.current.has(key)) return;
    const unsched = (data.unscheduled || []).includes(date);
    if (unsched && !unlocked.has(date)) {
      if (!await confirmUnscheduled(confirm, cls, date)) return;
      setUnlocked((u) => new Set(u).add(date));
    }
    pending.current.add(key);
    const cur = key in marksRef.current ? marksRef.current[key] : null;
    const next = cur === null ? true : cur === true ? false : null;
    const ok = await act(() => call('setAttendance', { class_id: cls.id, student_id: studentId, date, present: next, unscheduled: unsched }));
    if (ok) {
      const marks = { ...marksRef.current };
      if (next === null) delete marks[key]; else marks[key] = next;
      marksRef.current = marks;
      setData((d) => ({ ...d, marks }));
    }
    pending.current.delete(key);
  };

  const nav = (
    <div className="toolbar">
      <button className="btn btn-sm" onClick={() => setRefDate(shift(mode, refDate, -1))} aria-label="Anterior">‹</button>
      <strong className="range-label">{rangeLabel(mode, range)}</strong>
      <button className="btn btn-sm" onClick={() => setRefDate(shift(mode, refDate, 1))} aria-label="Siguiente">›</button>
      <button className="btn btn-sm" onClick={() => setRefDate(now)}>{mode === 'semana' ? 'Esta semana' : 'Este mes'}</button>
      <div className="actions-right toolbar-checks">
        <label className="check"><input type="checkbox" checked={allDays} onChange={(e) => setAllDays(e.target.checked)} /> Mostrar días sin clase</label>
      </div>
    </div>
  );
  if (!data) return <>{nav}<Loading /></>;
  if (data.dates.length === 0) return <>{nav}<Empty>Esta clase no tiene días de clase en este período.</Empty></>;

  const mark = (s, d) => { const k = `${s}|${d}`; return k in data.marks ? data.marks[k] : null; };
  const presentsOnDate = (d) => data.students.filter((s) => mark(s.student_id, d) === true).length;
  // Los días sin clase no cuentan para los totales.
  const unscheduled = new Set(data.unscheduled || []);
  const pastDates = data.dates.filter((d) => d <= now && !data.holidays[d] && !unscheduled.has(d));
  // Días bloqueados: feriados / suspensiones, y días sin horario que tienen asistencia cargada de antes.
  const off = (d) => data.holidays[d] || (unscheduled.has(d) ? { kind: 'sin_horario', name: 'La clase no se dicta ese día' } : null);
  // Quien dejó la clase aparece solo si en el período tuvo algún día de clase antes de irse (o asistencia cargada).
  const students = data.students.filter((s) => !s.until
    || data.dates.some((d) => (d < s.until && !off(d)) || mark(s.student_id, d) !== null));

  return (
    <>
      {nav}
      <div className="card card-flush sheet-wrap">
        <table className={`table sheet ${data.dates.length > 20 ? 'sheet-xdense' : data.dates.length > 10 ? 'sheet-dense' : ''}`}>
          <thead>
            <tr>
              <th className="sheet-name">Alumno</th>
              {data.dates.map((d) => (
                <th key={d} className={`sheet-day ${d === now ? 'is-today' : ''} ${off(d) ? 'is-off' : ''}`}>
                  <button className="sheet-day-btn" onClick={() => !(unscheduled.has(d) && !data.holidays[d]) && onOpenDay(d)}
                    title={unscheduled.has(d) && !data.holidays[d] ? 'La clase no se dicta ese día: se edita desde esta planilla (con doble confirmación)'
                      : off(d) ? `${OFF_LABEL[off(d).kind]}: ${off(d).name}` : d <= now ? 'Abrir este día' : 'Abrir este día (fecha futura)'}>
                    <span>{WEEKDAYS[weekdayOf(d)].slice(0, 3)}</span>
                    <span className="sheet-day-num">{parse(d).getDate()}</span>
                    {off(d) && <span className="off-tag">{OFF_LABEL[off(d).kind]}</span>}
                  </button>
                </th>
              ))}
              <th className="right">Asistencia</th>
            </tr>
          </thead>
          <tbody>
            {students.length === 0 && (
              <tr><td className="sheet-name muted" colSpan={data.dates.length + 2}>No hay alumnos inscriptos en esta clase. Asignale clases a cada alumno desde su ficha.</td></tr>
            )}
            {students.map((s) => {
              const myDates = s.until ? pastDates.filter((d) => d < s.until) : pastDates;
              const p = myDates.filter((d) => mark(s.student_id, d) === true).length;
              const recorded = myDates.filter((d) => mark(s.student_id, d) !== null).length;
              return (
                <tr key={s.student_id}>
                  <td className="sheet-name">{fullName(s)}{!s.active ? <span className="muted small"> (inactivo)</span>
                    : s.until && <span className="muted small"> (ya no cursa desde el {fmtDate(s.until)})</span>}</td>
                  {data.dates.map((d) => {
                    const m = mark(s.student_id, d);
                    const future = d > now;
                    // días en que el alumno ya no estaba en la clase
                    if (s.until && d >= s.until) return (
                      <td key={d} className={`sheet-cell is-off ${d === now ? 'is-today' : ''}`} title={`Ya no cursa esta clase desde el ${fmtDate(s.until)}`}>
                        <span className="off-dash">—</span>
                      </td>
                    );
                    // día sin clase: se ve lo cargado; se puede editar tras la doble confirmación
                    if (!data.holidays[d] && unscheduled.has(d) && !future) return (
                      <td key={d} className={`sheet-cell ${unlocked.has(d) ? '' : 'is-off'} ${d === now ? 'is-today' : ''}`}>
                        <button className={`cell ${m === true ? 'cell-present' : m === false ? 'cell-absent' : ''} ${unlocked.has(d) ? '' : 'cell-guarded'}`}
                          onClick={() => cycle(s.student_id, d)}
                          title={unlocked.has(d) ? 'Día sin clase (edición habilitada)' : 'Día sin clase: para editar hay que confirmar dos veces'}
                          aria-label={`${fullName(s)}, ${fmtDate(d)} (sin clase): ${m === true ? 'presente' : m === false ? 'ausente' : 'sin dato'}`}>
                          {m === true ? '✓' : m === false ? '✗' : ''}
                        </button>
                      </td>
                    );
                    if (off(d)) return (
                      <td key={d} className={`sheet-cell is-off ${d === now ? 'is-today' : ''}`} title={off(d).name}>
                        {m === null ? <span className="off-dash">—</span> : <span className={`cell cell-locked ${m ? 'cell-present' : 'cell-absent'}`}>{m ? '✓' : '✗'}</span>}
                      </td>
                    );
                    return (
                      <td key={d} className={`sheet-cell ${d === now ? 'is-today' : ''}`}>
                        <button
                          className={`cell ${m === true ? 'cell-present' : m === false ? 'cell-absent' : ''} ${future ? 'cell-future' : ''}`}
                          onClick={() => cycle(s.student_id, d)} disabled={future}
                          aria-label={`${fullName(s)}, ${fmtDate(d)}: ${m === true ? 'presente' : m === false ? 'ausente' : 'sin dato'}`}>
                          {m === true ? '✓' : m === false ? '✗' : ''}
                        </button>
                      </td>
                    );
                  })}
                  <td className="right nowrap">{p} / {myDates.length}{recorded > 0 && myDates.length > 0 && <span className="muted small"> · {Math.round((p / myDates.length) * 100)}&nbsp;%</span>}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td className="sheet-name"><strong>Presentes</strong></td>
              {data.dates.map((d) => <td key={d} className={`sheet-cell ${d === now ? 'is-today' : ''} ${off(d) ? 'is-off' : ''}`}><strong>{d > now || data.holidays[d] ? '' : unscheduled.has(d) ? (presentsOnDate(d) || '') : presentsOnDate(d)}</strong></td>)}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="muted small legend">
        <span className="cell cell-present legend-cell">✓</span> Presente
        <span className="cell cell-absent legend-cell">✗</span> Ausente
        <span className="cell legend-cell" /> Sin dato
        <span className="legend-off">—</span> Feriado o clase suspendida · Los días sin clase (rayados) se pueden editar confirmando dos veces y no cuentan en los totales · Tocá el encabezado de un día de clase para abrirlo en la vista de día.
      </p>
    </>
  );
}

// ---------- Feriados y clases suspendidas ----------
function HolidaysView({ classes, year: initialYear }) {
  const { confirm } = useUi();
  const act = useAction();
  const [year, setYear] = useState(initialYear);
  const [list, reload, error] = useData(() => call('listHolidays', { year }), [year]);
  const [editing, setEditing] = useState(null);
  const now = today();

  const remove = async (h) => {
    const extra = h.source === 'oficial' ? '\n\nEs un feriado nacional cargado automáticamente: si lo eliminás, no vuelve a aparecer.'
      : h.source === 'examen' ? '\n\nEs una suspensión automática por el examen de ese día: si la eliminás, esa clase se dicta igual.' : '';
    if (await confirm(`¿Eliminar «${h.name}» del ${fmtDate(h.date)}?${extra}`, { okLabel: 'Eliminar', danger: true })
      && await act(() => call('deleteHoliday', h.id), 'Día eliminado')) reload();
  };

  return (
    <>
      <div className="toolbar">
        <button className="btn btn-sm" onClick={() => setYear(year - 1)} aria-label="Año anterior">‹</button>
        <strong>{year}</strong>
        <button className="btn btn-sm" onClick={() => setYear(year + 1)} aria-label="Año siguiente">›</button>
        <PageAction><button className="btn btn-primary" onClick={() => setEditing({ date: `${year}${now.slice(4)}` })}>+ Marcar día sin clase</button></PageAction>
      </div>
      {!list ? <Loading error={error} /> : list.length === 0 ? (
        <Empty>No hay feriados ni clases suspendidas cargados para {year}.{year > 2027 && ' Los feriados nacionales de este año se van a agregar en una próxima actualización; mientras tanto podés cargarlos a mano.'}</Empty>
      ) : (
        <div className="card card-flush">
          <table className="table table-hover">
            <thead><tr><th>Fecha</th><th>Motivo</th><th>Tipo</th><th>Clases afectadas</th><th /></tr></thead>
            <tbody>
              {list.map((h) => (
                <tr key={h.id} onClick={() => setEditing(h)} className={h.date < now ? 'row-past' : ''}>
                  <td className="nowrap">{WEEKDAYS[weekdayOf(h.date)].slice(0, 3)} {fmtDate(h.date)}</td>
                  <td>{h.name}</td>
                  <td>{h.kind === 'feriado' ? <Badge tone="info">{h.source === 'oficial' ? 'Feriado nacional' : 'Feriado / no laborable'}</Badge> : <Badge tone="warn">{h.source === 'examen' ? 'Suspendida por examen' : 'Clase suspendida'}</Badge>}</td>
                  <td>{h.class_id ? h.class_name : 'Todas'}</td>
                  <td className="right"><button className="icon-btn" title="Eliminar" aria-label="Eliminar" onClick={(e) => { e.stopPropagation(); remove(h); }}>🗑</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <HolidayForm classes={classes} defaults={editing} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

// Alta o edición de un día sin clase. Primero se elige qué pasó, y eso define a qué clases afecta:
//  - Feriado / día no laborable: la escuela no abre, se suspenden todas las clases de ese día.
//  - Clase suspendida: solo una clase. Si viene `cls` (desde la vista de día), es esa clase.
function HolidayForm({ classes, defaults, cls, onClose, onSaved }) {
  const act = useAction();
  const [values, , bind] = useForm({ name: '', kind: '', ...defaults, class_id: defaults.class_id ?? cls?.id ?? '' });
  const set = (k, v) => bind(k).onChange({ target: { value: v } });
  const editingOfficial = defaults.source === 'oficial';
  const wd = values.date ? weekdayOf(values.date) : null;
  const classesThatDay = (classes || []).filter((c) => c.schedules.some((s) => s.weekday === wd));

  const submit = async (e) => {
    e.preventDefault();
    const ok = await act(() => call('saveHoliday', {
      ...values, class_id: values.kind === 'suspendida' ? Number(values.class_id) || null : null,
    }), values.kind === 'feriado' ? 'Día marcado como feriado: se suspenden todas las clases' : 'Clase suspendida');
    if (ok) onSaved();
  };

  const option = (kind, title, desc) => (
    <label className={`choice ${values.kind === kind ? 'selected' : ''} ${editingOfficial && kind !== 'feriado' ? 'disabled' : ''}`}>
      <input type="radio" name="kind" value={kind} checked={values.kind === kind} required
        disabled={editingOfficial && kind !== 'feriado'} onChange={() => set('kind', kind)} />
      <span><strong>{title}</strong><span className="muted small">{desc}</span></span>
    </label>
  );

  return (
    <Modal title={defaults.id ? 'Editar día sin clase' : 'Marcar día sin clase'} onClose={onClose} width={560}>
      <form onSubmit={submit} className="form-grid">
        <Field label="Fecha *"><input type="date" {...bind('date')} required disabled={!!cls} /></Field>
        <span className="muted small date-hint">{wd ? WEEKDAYS[wd] : ''}</span>
        <div className="field field-full">
          <span className="field-label">¿Qué pasó ese día? *</span>
          <div className="choices">
            {option('feriado', 'Feriado / día no laborable', 'La escuela no abre: se suspenden todas las clases de ese día.')}
            {option('suspendida', 'Clase suspendida', cls ? `Solo se suspende ${cls.name}; las demás clases siguen normalmente.` : 'Solo se suspende una clase; las demás siguen normalmente.')}
          </div>
          {editingOfficial && <span className="field-hint">Feriado nacional cargado automáticamente.</span>}
        </div>
        {values.kind === 'feriado' && (
          <p className="field-full muted small notice">
            {classesThatDay.length
              ? <>Ese {WEEKDAYS[wd].toLowerCase()} se suspenden: {classesThatDay.map((c) => c.name).join(', ')}.</>
              : 'Ese día no hay clases programadas.'}
          </p>
        )}
        {values.kind === 'suspendida' && !cls && (
          <Field label="Clase que se suspende *" full>
            <select {...bind('class_id')} required>
              <option value="">Elegí una clase…</option>
              {(classesThatDay.length ? classesThatDay : classes || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Motivo *" full>
          <input {...bind('name')} required autoFocus
            placeholder={values.kind === 'suspendida' ? 'Ej.: instructor enfermo, torneo, sala ocupada…' : 'Ej.: feriado provincial, cierre por mudanza…'} />
        </Field>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={!values.kind}>Guardar</button>
        </div>
      </form>
    </Modal>
  );
}
