import React, { useState } from 'react';
import { call } from '../api.js';
import { usePaged } from '../components/Paged.jsx';
import { useApp } from '../App.jsx';
import { Badge, BadgeButton, Empty, Loading, Modal, PageHeader, PAY_TONES, PayStatus, payStatusLabel, useData } from '../components/ui.jsx';
import PaymentForm from '../components/PaymentForm.jsx';
import SeminarPaymentForm, { seminarLabel, tournamentLabel } from '../components/SeminarPaymentForm.jsx';
import PagosRegistrados from './PagosRegistrados.jsx';
import { DEBT_START, MONTHS, currentPeriod, firstOfMonth, fmtDate, fmtMoney, fmtPeriod, fullName, periodOptions, today } from '../util.js';

export default function Reportes() {
  const { params } = useApp();
  const [tab, setTab] = useState(params?.tab || 'ingresos');
  return (
    <>
      <PageHeader title="Reportes" />
      <div className="tabs tabs-page">
        {[['ingresos', 'Ingresos por mes'], ['morosos', 'Cuotas y deudas'], ['pagos', 'Pagos registrados'], ['asistencia', 'Asistencia por clase']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'ingresos' && <Income />}
      {tab === 'asistencia' && <AttendanceReport />}
      {tab === 'morosos' && <Unpaid />}
      {tab === 'pagos' && <PagosRegistrados />}
    </>
  );
}

function Income() {
  const { settings } = useApp();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [rows, , error] = useData(() => call('incomeByMonth', { year }), [year]);
  if (!rows) return <Loading error={error} />;
  const max = Math.max(...rows.map((r) => r.total), 1);
  const total = rows.reduce((a, r) => a + r.total, 0);
  const totalUsd = rows.reduce((a, r) => a + (r.total_usd || 0), 0); // seminarios en dólares, aparte
  return (
    <div className="card">
      <div className="toolbar">
        <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Año">
          {[0, 1, 2, 3, 4].map((i) => <option key={i} value={thisYear - i}>{thisYear - i}</option>)}
        </select>
        <span>Total del año: <strong>{fmtMoney(total)}</strong>{totalUsd > 0 && <> + <strong>{fmtMoney(totalUsd, 'USD')}</strong> <span className="muted small">(seminarios en dólares)</span></>}</span>
      </div>
      <table className="table">
        <thead><tr><th>Mes</th><th className="right">Pagos</th><th className="right">Total</th>{totalUsd > 0 && <th className="right">Dólares</th>}<th style={{ width: '45%' }} /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.month}>
              <td>{MONTHS[Number(r.month) - 1]}</td>
              <td className="right">{r.count}</td>
              <td className="right nowrap">{fmtMoney(r.total)}</td>
              {totalUsd > 0 && <td className="right nowrap">{r.total_usd ? fmtMoney(r.total_usd, 'USD') : <span className="muted">—</span>}</td>}
              <td><div className="bar"><div className="bar-fill" style={{ width: `${(r.total / max) * 100}%` }} /></div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AttendanceReport() {
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(today());
  const [rows, , error] = useData(() => call('attendanceByClass', { from, to }), [from, to]);
  return (
    <div className="card">
      <div className="toolbar">
        <label className="inline">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <p className="muted small">Se cuentan como dadas todas las clases según su horario hasta hoy, salvo feriados, días no laborables y clases suspendidas, aunque no se haya tomado asistencia.</p>
      {!rows ? <Loading error={error} /> : rows.length === 0 ? <Empty>No hay clases en esas fechas.</Empty> : (
        <table className="table">
          <thead><tr><th>Clase</th><th className="right">Clases dadas</th><th className="right">Suspendidas</th><th className="right">Con asistencia tomada</th><th className="right">Presentes</th><th className="right">Ausentes</th><th className="right">Promedio por clase</th><th className="right">% asistencia</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const total = r.presents + r.absents;
              return (
                <tr key={r.id}>
                  <td><strong>{r.name}</strong></td>
                  <td className="right">{r.sessions}</td>
                  <td className="right">{r.suspended || <span className="muted">—</span>}</td>
                  <td className="right">{r.recorded}</td>
                  <td className="right">{r.presents}</td>
                  <td className="right">{r.absents}</td>
                  <td className="right">{r.sessions ? (r.presents / r.sessions).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—'}</td>
                  <td className="right">{total ? Math.round((r.presents / total) * 100) : 0}&nbsp;%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

// Opción «Incluir seminarios y torneos» (la misma para Mes y Año; se recuerda en esta computadora).
const EXTRAS_KEY = 'deudas.extras';
const savedExtras = () => { try { return localStorage.getItem(EXTRAS_KEY) === '1'; } catch { return false; } };

function Unpaid() {
  const [mode, setMode] = useState('mes');
  const [period, setPeriod] = useState(currentPeriod());
  const [extras, setExtrasState] = useState(savedExtras);
  const setExtras = (v) => { setExtrasState(v); try { localStorage.setItem(EXTRAS_KEY, v ? '1' : '0'); } catch { /* sin almacenamiento */ } };
  const toggle = (
    <div className="segmented">
      <button className={mode === 'mes' ? 'active' : ''} onClick={() => setMode('mes')}>Mes</button>
      <button className={mode === 'anio' ? 'active' : ''} onClick={() => setMode('anio')}>Año</button>
    </div>
  );
  const extrasBox = <label className="check"><input type="checkbox" checked={extras} onChange={(e) => setExtras(e.target.checked)} /> Incluir seminarios y torneos</label>;
  return mode === 'mes'
    ? <MonthDebts toggle={toggle} extrasBox={extrasBox} extras={extras} period={period} setPeriod={setPeriod} />
    : <YearDebts toggle={toggle} extrasBox={extrasBox} extras={extras} initialYear={Number(period.slice(0, 4))} onOpenMonth={(p) => { setPeriod(p); setMode('mes'); }} />;
}

// Sin clases: sin cuota ni exámenes (ni seminarios o torneos, si se incluyen). Lo cobrado en USD también cuenta como pago.
const noCharges = (r) => r.count === 0 && r.exam_fee === 0 && !(r.seminars?.length || r.tournaments?.length);
// mismos estados que en toda la app (PayStatus en ui.jsx), más «Sin clases»
const debtStatusLabel = (r) => (noCharges(r) ? 'Sin clases' : payStatusLabel({ due: r.total_due, paid: r.total_paid + (r.total_usd_paid || 0), exempt: r.total_exempt }));
const DEBT_TONES = { ...PAY_TONES, 'Sin clases': 'muted' };
const debtStatus = (r) => <Badge tone={DEBT_TONES[debtStatusLabel(r)]}>{debtStatusLabel(r)}</Badge>;
// Lo que se debe en un mes, concepto por concepto (fila de la vista mensual), para pagarlo desde el chip.
const dueItems = (r) => [
  ...(r.due > 0 ? [{ kind: 'cuota' }] : []),
  ...(r.exams || []).filter((x) => x.due > 0).map((x) => ({ kind: 'exam', id: x.id })),
  ...(r.seminars || []).filter((x) => x.due > 0).map((x) => ({ kind: 'other', props: { registrationId: x.id } })),
  ...(r.tournaments || []).filter((x) => x.due > 0).map((x) => ({ kind: 'other', props: { tournament: { id: x.id, student_id: r.id } } })),
];
// Abre el registro del pago de lo que se debe: la cuota (se reparte desde el mes impago más viejo, como en todos lados),
// un examen, un seminario o un torneo. Si en el mes se debe más de una cosa, abre el detalle del mes, que tiene un
// «Debe …» por concepto.
function PayDue({ student, period, item, onClose, onSaved }) {
  const saved = () => { onClose(); onSaved(); };
  if (item.kind === 'other') return <SeminarPaymentForm {...item.props} onClose={onClose} onSaved={saved} />;
  return <PaymentForm studentId={student.id} onClose={onClose} onSaved={saved}
    defaults={item.kind === 'cuota' ? { period } : { exam_registration_id: item.id }} />;
}
// Columnas ordenables de las tablas de deudas (paginadas: se ordena sobre todos los alumnos). Montos por su valor;
// «—» (sin monto) va al final.
const extrasFee = (r) => r.sem_fee + r.tour_fee; // seminarios y torneos, en pesos
const monthColumns = (extras) => [
  { value: (r) => fullName(r) },
  { value: (r) => r.disciplines.join(', ') },
  { value: (r) => (r.count ? r.amount : null) },
  { value: (r) => (r.exam_fee ? r.exam_fee : null) },
  ...(extras ? [{ value: (r) => extrasFee(r) || (r.sem_usd_fee ? 0 : null) }] : []),
  { value: (r) => r.total_paid },
  { value: (r) => (r.total_due ? r.total_due : null) },
  { value: (r) => debtStatusLabel(r) },
];
const MONTH_COLUMNS = monthColumns(false);
const MONTH_COLUMNS_EXTRAS = monthColumns(true);
const usd = (n) => fmtMoney(n, 'USD');
const YEAR_COLUMNS = [{ value: (r) => fullName(r) }, ...Array(12).fill(null), { value: (r) => (r.total.due ? r.total.due : null) }];

function MonthDebts({ toggle, extrasBox, extras, period, setPeriod }) {
  const { settings } = useApp();
  const [onlyDue, setOnlyDue] = useState(true);
  const [data, reload, error] = useData(() => call('debts', { period, extras }), [period, extras]);
  const [detail, setDetail] = useState(null);
  const [paying, setPaying] = useState(null); // { student, item }
  const money = (n) => fmtMoney(n);
  // el chip de una fila que debe: si debe una sola cosa, abre su pago; si debe varias, el detalle del mes
  const payRow = (r) => { const items = dueItems(r); if (items.length === 1) setPaying({ student: r, item: items[0] }); else setDetail(r); };
  // (la respuesta puede ser de antes de cambiar la opción: se muestra lo que trae)
  const ex = !!data?.totals.usd;
  const rows = data ? data.rows.filter((r) => !onlyDue || r.total_due > 0 || noCharges(r)) : [];
  const { visible, sortProps, pager } = usePaged(rows, { columns: ex ? MONTH_COLUMNS_EXTRAS : MONTH_COLUMNS, storageKey: 'deudasMes.pageSize', resetOn: [period, onlyDue, extras] });
  if (!data) return <div className="card"><Loading error={error} /></div>;
  if (data.before_start) {
    return (
      <>
        <div className="toolbar">
          {toggle}
          <label className="inline">Mes
            <select value={period} onChange={(e) => setPeriod(e.target.value)}>
              {periodOptions().map((p) => <option key={p} value={p}>{fmtPeriod(p)}</option>)}
            </select>
          </label>
          <div className="actions-right toolbar-checks">{extrasBox}</div>
        </div>
        <Empty>No se registran deudas antes de {fmtPeriod(DEBT_START).toLowerCase()}.</Empty>
      </>
    );
  }
  const t = data.totals;

  return (
    <>
      <div className="toolbar">
        {toggle}
        <label className="inline">Mes
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            {periodOptions().map((p) => <option key={p} value={p}>{fmtPeriod(p)}</option>)}
          </select>
        </label>
        <span className="muted small toolbar-note">Precio por disciplina: {money(data.price)}<br />{settings.multiDisciplineDiscount}&nbsp;% de descuento desde 2 disciplinas</span>
        <div className="actions-right toolbar-checks">
          {extrasBox}
          <label className="check"><input type="checkbox" checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} /> Solo quienes deben</label>
        </div>
      </div>
      <div className="stats">
        <div className="stat"><span className="stat-label">A cobrar del mes</span><span className="stat-value">{money(t.expected)}</span>
          <span className="muted small">Cuotas {money(t.fees.expected)} · Exámenes {money(t.exams.expected)}{ex && ` · Seminarios ${money(t.seminars.expected)} · Torneos ${money(t.tournaments.expected)}`}</span></div>
        <div className="stat"><span className="stat-label">Cobrado</span><span className="stat-value">{money(t.paid)}</span>
          <span className="muted small">Cuotas {money(t.fees.paid)} · Exámenes {money(t.exams.paid)}{ex && ` · Seminarios ${money(t.seminars.paid)} · Torneos ${money(t.tournaments.paid)}`}{t.exempt > 0 && ` · Exento ${money(t.exempt)}`}</span></div>
        <div className="stat"><span className="stat-label">Falta cobrar</span><span className={`stat-value ${t.due ? 'text-warn' : ''}`}>{money(t.due)}</span>
          <span className="muted small">Cuotas {money(t.fees.due)} · Exámenes {money(t.exams.due)}{ex && ` · Seminarios ${money(t.seminars.due)} · Torneos ${money(t.tournaments.due)}`}</span></div>
        {ex && t.usd.expected > 0 && (
          <div className="stat"><span className="stat-label">En dólares (seminarios)</span><span className="stat-value stat-value-usd">{usd(t.usd.paid)}</span>
            <span className="muted small">Cobrado en USD{t.usd.exempt > 0 && ` · Exento ${usd(t.usd.exempt)}`} · no se suma a los pesos</span></div>
        )}
      </div>
      <div className="card card-flush">
        {rows.length === 0 ? <Empty>{onlyDue ? '¡Nadie debe nada de ese mes! 🎉' : 'No hay alumnos con cuota en ese mes.'}</Empty> : (
          <><table className="table table-hover" data-nosort>
            <thead><tr><th {...sortProps(0)}>Alumno</th><th {...sortProps(1)}>Disciplinas</th><th {...sortProps(2, 'right')}>Cuota</th><th {...sortProps(3, 'right')}>Exámenes</th>
              {ex && <th {...sortProps(4, 'right')}>Seminarios y torneos</th>}
              <th {...sortProps(ex ? 5 : 4, 'right')}>Pagado</th><th {...sortProps(ex ? 6 : 5, 'right')}>Debe</th><th {...sortProps(ex ? 7 : 6)}>Estado</th></tr></thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} onClick={() => setDetail(r)} title="Ver el detalle">
                  <td><strong className="student-name">{fullName(r)}</strong>{!r.active && <span className="muted small"> (inactivo)</span>}{r.phone && <div className="muted small">{r.phone}</div>}</td>
                  <td className="small">{r.disciplines.length ? <span className="clamp-2">{r.disciplines.join(', ')}</span> : '—'}</td>
                  <td className="right nowrap">{r.count ? money(r.amount) : '—'}{r.discount_pct > 0 && <div className="muted small">−{r.discount_pct}&nbsp;%</div>}</td>
                  <td className="right nowrap">{r.exam_fee ? money(r.exam_fee) : '—'}{r.exams.length > 0 && <div className="muted small">{r.exams.length === 1 ? `${r.exams[0].discipline} – ${r.exams[0].rank}` : `${r.exams.length} exámenes`}</div>}</td>
                  {ex && <td className="right">{extrasFee(r) ? money(extrasFee(r)) : (r.sem_usd_fee ? '' : '—')}
                    {r.sem_usd_fee > 0 && <div className="nowrap">{extrasFee(r) ? '+ ' : ''}{usd(r.sem_usd_fee)}</div>}
                    {r.seminars.map((x) => <div key={`s${x.id}`} className="muted small">Seminario {x.topic}{x.due > 0 && x.due_usd > 0 && ` · falta ${money(x.due)} o ${usd(x.due_usd)}`}</div>)}
                    {r.tournaments.map((x) => <div key={`t${x.id}`} className="muted small">Torneo {x.kind} {fmtDate(x.date)}</div>)}</td>}
                  <td className="right nowrap">{money(r.total_paid)}{r.total_usd_paid > 0 && <div>+ {usd(r.total_usd_paid)}</div>}{r.total_exempt > 0 && <div className="muted small">+ {money(r.total_exempt)} exento</div>}{r.total_usd_exempt > 0 && <div className="muted small">+ {usd(r.total_usd_exempt)} exento</div>}</td>
                  <td className="right nowrap"><strong>{r.total_due ? money(r.total_due) : '—'}</strong></td>
                  <td onClick={(e) => r.total_due > 0 && e.stopPropagation()}>{r.total_due > 0
                    ? <BadgeButton tone={DEBT_TONES[debtStatusLabel(r)]} onClick={() => payRow(r)} label={`${fullName(r)}: registrar pago`}>{debtStatusLabel(r)}</BadgeButton>
                    : debtStatus(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {pager}</>
        )}
      </div>
      <p className="muted small">Tocá un alumno para ver el detalle, o su estado («Pendiente» o «Pago parcial») para registrar el pago. La cuota se calcula con las clases en las que cada alumno está inscripto hoy; cada inscripción a un examen genera deuda en el mes del examen. No se registran deudas antes de {fmtPeriod(DEBT_START).toLowerCase()}.
        {ex && ' Con seminarios y torneos: cada seminario cuenta en el mes en que empieza y cada torneo en su mes; lo que falta pagar de un seminario se cuenta en pesos (se puede pagar en pesos o en su equivalente en dólares) y lo cobrado en dólares se muestra aparte, sin sumarlo a los pesos. Los externos no figuran (se ven en cada seminario).'}</p>
      {detail && <MonthDetail student={detail} period={period} extras={ex} onClose={() => setDetail(null)} onChanged={reload} />}
      {paying && <PayDue student={paying.student} period={period} item={paying.item} onClose={() => setPaying(null)} onSaved={reload} />}
    </>
  );
}

// Vista anual: una fila por alumno y una columna por mes. Tocar una celda abre el detalle de ese mes;
// tocar el nombre del mes abre la vista mensual.
function YearDebts({ toggle, extrasBox, extras, initialYear, onOpenMonth }) {
  const { settings } = useApp();
  const [year, setYear] = useState(initialYear);
  const [onlyDue, setOnlyDue] = useState(false);
  const [data, reload, error] = useData(() => call('debtsYear', { year, extras }), [year, extras]);
  const [detail, setDetail] = useState(null); // { student, period }
  const [paying, setPaying] = useState(null); // { student, period }
  const money = (n) => fmtMoney(n);
  const short = (n) => (n >= 1000 ? `${Math.round(n / 100) / 10}k`.replace('.', ',') : String(Math.round(n)));

  const head = (
    <div className="toolbar">
      {toggle}
      <button className="btn btn-sm" onClick={() => setYear(year - 1)} aria-label="Año anterior">‹</button>
      <strong>{year}</strong>
      <button className="btn btn-sm" onClick={() => setYear(year + 1)} aria-label="Año siguiente">›</button>
      <div className="actions-right toolbar-checks">
        {extrasBox}
        <label className="check"><input type="checkbox" checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} /> Solo quienes deben</label>
      </div>
    </div>
  );
  const rows = data ? data.rows.filter((r) => !onlyDue || r.total.due > 0) : [];
  const { visible, sortProps, pager } = usePaged(rows, { columns: YEAR_COLUMNS, storageKey: 'deudasAnio.pageSize', resetOn: [year, onlyDue, extras] });
  const ex = !!data?.yearTotals.usd;
  if (!data) return <>{head}<div className="card"><Loading error={error} /></div></>;

  const cell = (r, i) => {
    const p = data.months[i];
    const m = r.months[p];
    if (data.totals[i].future || data.totals[i].before_start) return <td key={p} className="ycell ycell-future" />;
    if (!m) return <td key={p} className="ycell"><span className="muted">·</span></td>;
    // con deuda: si lo único que se debe es la cuota, se abre su pago; si hay más (examen, seminario, torneo), el detalle
    const onlyFee = m.total_due > 0 && m.due === m.total_due;
    const open = () => (onlyFee ? setPaying({ student: r, period: p }) : setDetail({ student: r, period: p }));
    const action = onlyFee ? 'registrar pago' : 'ver detalle';
    let content;
    if (m.total_amount === 0 && !(m.usd_paid > 0)) content = <span className="muted">—</span>; // (pagado solo en USD: al día)
    else if (m.total_due === 0) content = <span className="ychip ychip-ok">✓</span>;
    else content = <span className={`ychip ${m.total_paid > 0 || m.usd_paid > 0 ? 'ychip-partial' : 'ychip-due'}`}>{short(m.total_due)}</span>;
    return (
      <td key={p} className="ycell">
        <button className="ycell-btn" onClick={open} aria-label={`${fullName(r)}, ${fmtPeriod(p)}: ${action}`} title={onlyFee ? 'Registrar pago' : 'Ver el detalle'}>
          {content}{m.exam_fee > 0 && <span className="yexam" title="Incluye examen">E</span>}
          {m.sem_fee > 0 && <span className="yexam" title="Incluye seminario">S</span>}{m.tour_fee > 0 && <span className="yexam" title="Incluye torneo">T</span>}
        </button>
      </td>
    );
  };

  return (
    <>
      {head}
      <div className="stats">
        <div className="stat"><span className="stat-label">A cobrar en el año (hasta hoy)</span><span className="stat-value">{money(data.yearTotals.expected)}</span></div>
        <div className="stat"><span className="stat-label">Cobrado</span><span className="stat-value">{money(data.yearTotals.paid)}</span>
          {ex && data.yearTotals.usd.paid > 0 && <span className="stat-value stat-value-usd">+ {usd(data.yearTotals.usd.paid)}</span>}
          {ex && data.yearTotals.usd.paid > 0 && <span className="muted small">Lo cobrado en dólares (seminarios) no se suma a los pesos</span>}</div>
        <div className="stat"><span className="stat-label">Falta cobrar</span><span className={`stat-value ${data.yearTotals.due ? 'text-warn' : ''}`}>{money(data.yearTotals.due)}</span></div>
      </div>
      <div className="card card-flush sheet-wrap">
        {rows.length === 0 ? <Empty>{onlyDue ? 'Nadie debe nada de este año. 🎉' : 'No hay alumnos con cuotas ni exámenes en este año.'}</Empty> : (
          <table className="table sheet ytable" data-nosort>
            <thead>
              <tr>
                <th {...sortProps(0, 'sheet-name')}>Alumno</th>
                {data.months.map((p, i) => (
                  <th key={p} className={`ycell ${data.totals[i].future || data.totals[i].before_start ? 'ycell-future' : ''}`}>
                    <button className="ymonth-btn" onClick={() => onOpenMonth(p)} title={`Ver ${fmtPeriod(p).toLowerCase()}`}>{MONTHS[i].slice(0, 3)}</button>
                  </th>
                ))}
                <th {...sortProps(13, 'right ytotal')}>Debe en el año</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id}>
                  <td className="sheet-name"><strong className="student-name">{fullName(r)}</strong>{!r.active && <span className="muted small"> (inactivo)</span>}</td>
                  {data.months.map((_, i) => cell(r, i))}
                  <td className="right nowrap"><strong className={r.total.due ? 'text-warn' : ''}>{r.total.due ? money(r.total.due) : '—'}</strong></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="sheet-name"><strong>Cobrado</strong></td>
                {data.totals.map((t) => <td key={t.period} className="ycell small">{t.future || (!t.expected && !t.paid) ? '' : short(t.paid)}</td>)}
                <td className="right nowrap">{money(data.yearTotals.paid)}</td>
              </tr>
              <tr>
                <td className="sheet-name"><strong>Falta cobrar</strong></td>
                {data.totals.map((t) => <td key={t.period} className="ycell small">{t.future || (!t.expected && !t.paid) ? '' : t.due ? <span className="text-warn">{short(t.due)}</span> : '✓'}</td>)}
                <td className="right nowrap"><strong className={data.yearTotals.due ? 'text-warn' : ''}>{money(data.yearTotals.due)}</strong></td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
      {rows.length > 0 && <div className="card card-flush">{pager}</div>}
      <p className="muted small legend">
        <span className="ychip ychip-ok">✓</span> Pagado
        <span className="ychip ychip-partial">12k</span> Pago parcial (lo que falta)
        <span className="ychip ychip-due">37k</span> Pendiente (lo que falta)
        <span className="yexam">E</span> Incluye examen
        {ex && <><span className="yexam">S</span> Incluye seminario <span className="yexam">T</span> Incluye torneo</>}
        <span className="muted">·</span> Todavía no había ingresado · Los meses en gris no tienen deuda (futuros o anteriores a {fmtPeriod(DEBT_START).toLowerCase()}). Tocá una celda con deuda para registrar el pago (si ese mes debe algo más que la cuota, se abre el detalle con cada concepto) o una celda al día para ver el detalle; el nombre de un mes abre la vista mensual.
      </p>
      {detail && <MonthDetail student={detail.student} period={detail.period} extras={ex} onClose={() => setDetail(null)} onChanged={reload} />}
      {paying && <PayDue student={paying.student} period={paying.period} item={{ kind: 'cuota' }} onClose={() => setPaying(null)} onSaved={reload} />}
    </>
  );
}

// Lo que falta pagar y el estado (PayStatus), que con deuda es el botón para registrar el pago.
const Due = ({ due, paid, exempt, dueText, onPay }) => <>{due > 0 && <>falta {dueText} · </>}<PayStatus due={due} paid={paid} exempt={exempt} onPay={onPay} /></>;

// Detalle de un alumno en un mes: la cuota (con su cálculo), los exámenes y los pagos registrados.
function MonthDetail({ student, period, extras = false, onClose, onChanged }) {
  const { settings } = useApp();
  const money = (n) => fmtMoney(n);
  const [tick, setTick] = useState(0);
  const [fee] = useData(() => call('feeFor', { student_id: student.id, period }), [tick]);
  const [exams] = useData(() => call('examDebts', { student_id: student.id, period }), [tick]);
  const [payments] = useData(() => call('listPayments', { student_id: student.id }), [tick]);
  // con la opción «Incluir seminarios y torneos»: los seminarios que empiezan este mes y los torneos de este mes
  const inMonth = (rows, k) => rows.filter((x) => x[k].slice(0, 7) === period);
  const [seminars] = useData(() => (extras ? call('seminarDebts', { student_id: student.id }).then((r) => inMonth(r, 'start_date')) : Promise.resolve([])), [tick, extras]);
  const [tournaments] = useData(() => (extras ? call('tournamentDebts', { student_id: student.id }).then((r) => inMonth(r, 'date')) : Promise.resolve([])), [tick, extras]);
  const [paying, setPaying] = useState(null); // 'cuota' | registration
  const [payingOther, setPayingOther] = useState(null); // { registrationId } | { tournament }
  if (!fee || !exams || !payments || !seminars || !tournaments) return <Modal title={`${student.first_name} ${student.last_name} · ${fmtPeriod(period)}`} onClose={onClose}><Loading /></Modal>;
  const examIds = exams.map((x) => x.id);
  const semIds = seminars.map((x) => x.id);
  const tourIds = tournaments.map((x) => x.id);
  const monthPayments = payments.filter((p) => (p.period === period && !p.seminar_registration_id && !p.tournament_id) || examIds.includes(p.exam_registration_id)
    || semIds.includes(p.seminar_registration_id) || tourIds.includes(p.tournament_id));
  const totalDue = fee.due + exams.reduce((a, x) => a + x.due, 0) + seminars.reduce((a, x) => a + x.due, 0) + tournaments.reduce((a, x) => a + x.due, 0);
  const saved = () => { setPaying(null); setPayingOther(null); setTick((t) => t + 1); onChanged(); };
  const paidText = (x) => [x.paid > 0 && money(x.paid), x.paid_usd > 0 && usd(x.paid_usd)].filter(Boolean).join(' + ') || money(0);

  return (
    <Modal title={`${student.first_name} ${student.last_name} · ${fmtPeriod(period)}`} onClose={onClose} width={620}>
      <div className="detail-sections">
        <section>
          <h3>Cuota</h3>
          {fee.count === 0 ? <p className="muted">No tenía clases asignadas: no se le calcula cuota.</p> : (
            <div className="detail-line">
              <div>
                <strong>{money(fee.amount)}</strong>
                <span className="muted"> · {fee.count} {fee.count === 1 ? 'disciplina' : 'disciplinas'} ({fee.disciplines.join(', ')}) × {money(fee.price)}{fee.discount_pct > 0 && ` − ${fee.discount_pct}&nbsp;%`}</span>
                <div className="small">Pagó {money(fee.paid)}{fee.exempt > 0 && ` · exento ${money(fee.exempt)}`} · <Due due={fee.due} paid={fee.paid} exempt={fee.exempt} dueText={money(fee.due)} onPay={() => setPaying('cuota')} /></div>
              </div>
            </div>
          )}
        </section>
        <section>
          <h3>Exámenes</h3>
          {exams.length === 0 ? <p className="muted">No rindió exámenes este mes.</p> : exams.map((x) => (
            <div className="detail-line" key={x.id}>
              <div>
                <strong>{x.discipline} – {x.rank}</strong><span className="muted"> · {fmtDate(x.date)} · costo {money(x.fee)}</span>
                <div className="small">Pagó {money(x.paid)}{x.exempt > 0 && ` · exento ${money(x.exempt)}`} · <Due due={x.due} paid={x.paid} exempt={x.exempt} dueText={money(x.due)} onPay={() => setPaying(x)} /></div>
              </div>
            </div>
          ))}
        </section>
        {extras && (
          <section>
            <h3>Seminarios y torneos</h3>
            {seminars.length + tournaments.length === 0 ? <p className="muted">No tiene seminarios ni torneos este mes.</p> : <>
              {seminars.map((x) => (
                <div className="detail-line" key={`s${x.id}`}>
                  <div>
                    <strong>Seminario {seminarLabel(x)}</strong><span className="muted"> · costo {money(x.fee)}{x.fee_usd > 0 && ` o ${usd(x.fee_usd)}`}</span>
                    <div className="small">Pagó {paidText(x)}{x.exempt > 0 && ` · exento ${money(x.exempt)}`}{x.exempt_usd > 0 && ` · exento ${usd(x.exempt_usd)}`} · <Due due={x.due} paid={x.any_paid ? 1 : 0} exempt={x.exempt + (x.exempt_usd || 0)} dueText={`${money(x.due)}${x.due_usd > 0 ? ` o ${usd(x.due_usd)}` : ''}`} onPay={() => setPayingOther({ registrationId: x.id })} /></div>
                  </div>
                </div>
              ))}
              {tournaments.map((x) => (
                <div className="detail-line" key={`t${x.id}`}>
                  <div>
                    <strong>{tournamentLabel(x)}</strong><span className="muted"> · costo {money(x.fee)}</span>
                    <div className="small">Pagó {money(x.paid)}{x.exempt > 0 && ` · exento ${money(x.exempt)}`} · <Due due={x.due} paid={x.paid} exempt={x.exempt} dueText={money(x.due)} onPay={() => setPayingOther({ tournament: { id: x.id, student_id: student.id } })} /></div>
                  </div>
                </div>
              ))}
            </>}
          </section>
        )}
        <section>
          <h3>Pagos de este mes</h3>
          {monthPayments.length === 0 ? <p className="muted">Sin pagos registrados.</p> : (
            <table className="table">
              <tbody>
                {monthPayments.map((p) => (
                  <tr key={p.id}><td data-sort={`${p.date}#${p.id}`}>{fmtDate(p.date)}</td><td>{p.concept || '—'}</td><td>{p.cancel_reason === 'abandono' ? <Badge tone="muted">Abandono</Badge> : p.exempt ? <Badge tone="exempt">Exento</Badge> : (p.method || '—')}</td><td className="right">{fmtMoney(p.amount, p.currency)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <p className="detail-total">Total que debe de este mes: <strong className={totalDue ? 'text-warn' : 'text-ok'}>{totalDue ? money(totalDue) : 'nada'}</strong></p>
      </div>
      {payingOther && <SeminarPaymentForm {...payingOther} onClose={() => setPayingOther(null)} onSaved={saved} />}
      {paying && (
        <PaymentForm studentId={student.id} onClose={() => setPaying(null)} onSaved={saved}
          defaults={paying === 'cuota' ? { period } : { exam_registration_id: paying.id }} />
      )}
    </Modal>
  );
}
