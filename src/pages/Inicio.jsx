import React, { useEffect, useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Badge, Empty, Loading, Modal, useData, useUi } from '../components/ui.jsx';
import { StudentForm } from './Alumnos.jsx';
import { RegistrationForm } from './Examenes.jsx';
import { DocPreview } from '../carnet.jsx';
import logo from '../assets/logo.png';
import { MONTHS, WEEKDAYS, fmtStudentNumber, fullName } from '../util.js';
import AttendanceChecklist from '../components/AttendanceChecklist.jsx';
import PaymentForm from '../components/PaymentForm.jsx';

export default function Inicio() {
  const { settings, go } = useApp();
  const { notify } = useUi();
  const takeAttendance = (c, date) => go('asistencia', { class_id: c.id, date });
  const [d, reload, error] = useData(() => call('dashboard'));
  const [dialog, setDialog] = useState(null); // 'student' | 'exam' | 'fees' | 'birthdays'
  const [fichaFor, setFichaFor] = useState(null);
  const [payFirst, setPayFirst] = useState(null); // alumno recién dado de alta al que se le cobra la primera cuota
  // La clase en curso cambia con la hora: se recalcula cada minuto.
  useEffect(() => { const t = setInterval(reload, 60000); return () => clearInterval(t); }, [reload]);
  if (!d) return <Loading error={error} />;
  const cc = d.currentClass;
  const weekday = WEEKDAYS[((new Date().getDay() + 6) % 7) + 1];

  return (
    <>
      <div className="hero">
        <img src={logo} alt={`Logo de ${settings.schoolName}`} />
        <div>
          <h1>{settings.schoolName}</h1>
          <p className="muted">{weekday}, {new Date().toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
      </div>
      <div className="stats">
        {cc ? (
          <button className="stat" onClick={() => takeAttendance(cc, cc.date)}
            title="Abrir la asistencia de esta clase">
            <span className="stat-label">Alumnos activos · {cc.status === 'en_curso' ? 'Clase en curso' : 'Próxima clase'}</span>
            <span className="stat-value">{cc.students}</span>
            <span className="small"><strong>{cc.name}</strong></span>
            <span className="muted small">{whenLabel(cc)}</span>
          </button>
        ) : (
          <button className="stat" onClick={() => go('alumnos')}>
            <span className="stat-label">Alumnos activos</span>
            <span className="stat-value">{d.activeStudents}</span>
          </button>
        )}
        <button className="stat stat-action" onClick={() => setDialog('student')}>
          <span className="stat-icon" aria-hidden>＋</span>
          <span className="stat-value stat-action-title">Inscribir alumno</span>
          <span className="muted small">Datos, clases y ficha con carnet</span>
        </button>
        <button className="stat stat-action" onClick={() => setDialog('exam')}>
          <span className="stat-icon" aria-hidden>＋</span>
          <span className="stat-value stat-action-title">Inscribir a examen</span>
          <span className="muted small">Examen, disciplina y faja</span>
        </button>
        <button className="stat stat-action" onClick={() => setDialog('fees')}>
          <span className="stat-icon" aria-hidden>＄</span>
          <span className="stat-value stat-action-title">Registrar pago</span>
          <span className="muted small">Cuota mensual del alumno</span>
        </button>
        <BirthdayCard list={d.birthdays} onOpen={() => setDialog('birthdays')} />
      </div>
      {dialog === 'birthdays' && <BirthdaysDialog month={d.date.slice(0, 7)} today={d.date} onClose={() => setDialog(null)} />}
      {dialog === 'student' && <StudentForm student={{}} onClose={() => setDialog(null)} onSaved={(id) => { setDialog(null); setFichaFor(id); reload(); }} />}
      {dialog === 'fees' && <PaymentForm onlyFee onClose={() => setDialog(null)} onSaved={() => { setDialog(null); reload(); }} />}
      {dialog === 'exam' && <RegistrationForm onClose={() => setDialog(null)} onSaved={() => { setDialog(null); notify('Alumno inscripto al examen'); }} />}
      {fichaFor && <DocPreview studentId={fichaFor} kind="ficha" title="Alumno dado de alta · Ficha de inscripción" onClose={() => setFichaFor(null)}
        extraAction={<button className="btn" onClick={() => setPayFirst(fichaFor)}>Registrar primer pago</button>} />}
      {payFirst && <PaymentForm studentId={payFirst} onlyFee onClose={() => setPayFirst(null)} onSaved={() => { setPayFirst(null); setFichaFor(null); reload(); }} />}

      {d.attendanceClass && <QuickAttendance key={`${d.attendanceClass.id}-${d.attendanceClass.start_time}`} cls={d.attendanceClass} />}

      <section className="card">
        <h2>Próximas clases{d.upcoming.daysAhead > 0 && <span className="muted"> · {dayLabel(d.upcoming)}</span>}</h2>
        {d.holidayToday && (
          <div className="holiday-banner">
            <span className="holiday-icon" aria-hidden>🎌</span>
            <div><strong>Hoy no hay clases: {d.holidayToday}</strong>
              <p className="muted small">Si igual hay clase, podés eliminar el día desde Asistencia › Feriados y suspensiones.</p></div>
          </div>
        )}
        {d.upcoming.classes.length === 0 ? (
          <Empty>No hay clases programadas.</Empty>
        ) : (
          <table className="table">
            <thead><tr><th>Horario</th><th>Clase</th><th>Instructor</th><th /></tr></thead>
            <tbody>
              {d.upcoming.classes.map((c, i) => (
                <tr key={i} className={c.closed ? 'today-closed' : ''}>
                  <td className="nowrap">{c.start_time} – {c.end_time}</td>
                  <td><strong>{c.name}</strong>
                    {c.in_progress && !c.closed && <> <Badge tone="ok">En curso</Badge></>}
                    {c.closed && <> <Badge tone="warn">Suspendida: {c.closed}</Badge></>}</td>
                  <td>{c.instructor || '—'}</td>
                  <td className="right">
                    {!c.closed && d.upcoming.daysAhead === 0 && <button className="btn btn-sm" onClick={() => takeAttendance(c, d.upcoming.date)}>
                      Tomar asistencia
                    </button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

// «Hoy 19:00 – 20:30», «Mañana 18:00 – 19:30» o «Jueves 13/11 18:00 – 19:30».
function whenLabel(cc) {
  const hours = `${cc.start_time} – ${cc.end_time}`;
  if (cc.daysAhead === 0) return `Hoy ${hours}`;
  if (cc.daysAhead === 1) return `Mañana ${hours}`;
  const d = new Date(cc.date + 'T00:00:00');
  return `${WEEKDAYS[((d.getDay() + 6) % 7) + 1]} ${d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })} ${hours}`;
}

// «mañana» o «jueves 13/11».
function dayLabel({ date, daysAhead }) {
  if (daysAhead === 1) return 'mañana';
  const d = new Date(date + 'T00:00:00');
  return `${WEEKDAYS[((d.getDay() + 6) % 7) + 1].toLowerCase()} ${d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })}`;
}

// Carga rápida de asistencia de la clase en curso (en curso o por empezar).
function QuickAttendance({ cls }) {
  const { go } = useApp();
  return (
    <section className="card quick-att">
      <AttendanceChecklist classId={cls.id} date={cls.date}
        title={<div>
          <h2>Asistencia · {cls.name}</h2>
          <span className="muted small">{cls.in_progress ? 'En curso' : 'Empieza'} · {cls.start_time} – {cls.end_time} · Tocá a cada alumno cuando llega (otro toque lo marca ausente). Se guarda solo.</span>
        </div>}
        extra={<button className="btn btn-sm" onClick={() => go('asistencia', { class_id: cls.id, date: cls.date })}>Ver en Asistencia</button>} />
    </section>
  );
}

// Tarjeta de cumpleaños: los de hoy por nombre y cuántos cumplen en los próximos 7 días; un clic abre los del mes.
function BirthdayCard({ list, onOpen }) {
  const today = list.filter((b) => b.daysAhead === 0);
  const next = list.filter((b) => b.daysAhead > 0);
  const names = (bs, max) => bs.slice(0, max).map((b) => `${b.first_name} ${b.last_name}`).join(', ') + (bs.length > max ? ` y ${bs.length - max} más` : '');
  return (
    <button className={`stat stat-bday${today.length ? ' has-today' : ''}`} onClick={onOpen} title="Ver los cumpleaños del mes">
      <span className="stat-label">Cumpleaños</span>
      {today.length > 0 ? (
        <>
          <span className="stat-value stat-action-title">🎂 Hoy {today.length === 1 ? 'cumple' : 'cumplen'}</span>
          <span className="small"><strong>{names(today, 2)}</strong></span>
        </>
      ) : (
        <span className="stat-value stat-action-title">🎂 Nadie hoy</span>
      )}
      <span className="muted small">
        {next.length === 0 ? 'Nadie en los próximos 7 días' : `+${next.length} en los próximos 7 días`}
      </span>
    </button>
  );
}

// Cumpleaños de los alumnos activos de un mes, con flechas para pasar de mes.
function BirthdaysDialog({ month: initial, today, onClose }) {
  const [month, setMonth] = useState(initial);
  const [rows, , error] = useData(() => call('birthdaysInMonth', { month }), [month]);
  const move = (n) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const [y, m] = month.split('-').map(Number);
  return (
    <Modal title="Cumpleaños de los alumnos activos" onClose={onClose} width={560}>
      <div className="toolbar" style={{ justifyContent: 'space-between' }}>
        <button className="btn btn-sm" onClick={() => move(-1)} aria-label="Mes anterior">‹ Anterior</button>
        <strong>{MONTHS[m - 1]} {y}</strong>
        <button className="btn btn-sm" onClick={() => move(1)} aria-label="Mes siguiente">Siguiente ›</button>
      </div>
      {!rows ? <Loading error={error} /> : rows.length === 0 ? <Empty>Ningún alumno activo cumple años en {MONTHS[m - 1].toLowerCase()}.</Empty> : (
        <table className="table">
          <thead><tr><th>Día</th><th>Alumno</th><th>N.º</th><th className="right">Cumple</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const isToday = r.date === today;
              return (
                <tr key={r.id} className={isToday ? 'bday-today' : r.date < today ? 'muted' : ''}>
                  <td className="nowrap" data-sort={r.date}>{r.date.slice(8, 10)}/{r.date.slice(5, 7)}{isToday && <> <Badge tone="ok">Hoy 🎂</Badge></>}</td>
                  <td>{fullName(r)}</td>
                  <td>{fmtStudentNumber(r.student_number)}</td>
                  <td className="right" data-sort={r.turns}>{r.turns} años</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted small">Solo alumnos activos con fecha de nacimiento cargada en la ficha.</p>
      <div className="modal-actions"><button className="btn" onClick={onClose}>Cerrar</button></div>
    </Modal>
  );
}
