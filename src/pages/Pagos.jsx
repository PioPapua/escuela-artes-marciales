import React, { useState } from 'react';
import { call } from '../api.js';
import { Badge, BadgeButton, Empty, Loading, PageHeader, rowClick, useData } from '../components/ui.jsx';
import PaymentForm from '../components/PaymentForm.jsx';
import SeminarPaymentForm from '../components/SeminarPaymentForm.jsx';
import { StudentMerchPayment } from './Merch.jsx';
import { usePaged } from '../components/Paged.jsx';
import Ellipsis from '../components/Ellipsis.jsx';
import { DEBT_START, currentPeriod, fmtDate, fmtPeriod, fmtStudentNumber, fullName, periodOptions } from '../util.js';
import { matchesPerson, searchWords } from '../search.js';

// Solapa Pagos: estado de los pagos de cada alumno, SIN montos (los montos y totales están en Reportes, con contraseña).
const FEE_STATUS = {
  al_dia: ['ok', 'Pagado'], // mismos estados que en toda la app (PayStatus en ui.jsx)
  exento: ['exempt', 'Exento'], // alumno exento de cuota (becado), sin pago ese mes
  parcial: ['warn', 'Pago parcial'],
  pendiente: ['danger', 'Pendiente'],
  sin_cuota: ['muted', '—'],
};

// Pendientes de exámenes / seminarios / torneos: uno por renglón; cada uno en un solo renglón (si no entra, «…» y el
// texto completo al pasar el mouse), para que la fila no crezca. La etiqueta roja ya indica que está pendiente: el
// texto «Pendiente:» va solo en el cartel.
// Cada pendiente es un botón que abre el registro de ese pago (items: [{ text, pay }]).
function PendingList({ items }) {
  if (items.length === 0) return <span className="muted">—</span>;
  return (
    <div className="pending-list">
      {items.map((x, i) => <Ellipsis key={i} className="badge badge-danger" text={x.text} tip={`Pendiente: ${x.tip || x.text} · tocá para registrar el pago`}
        onClick={x.pay} label={`Registrar pago: ${x.text}`} />)}
    </div>
  );
}

// Textos de las columnas de pendientes (se muestran y se usan para ordenar).
const examTexts = (r) => r.exams_pending.map((x) => `${x.discipline} – ${x.rank}`);
const otherTexts = (r) => [...r.seminars_pending.map((x) => `Seminario ${x.topic}`), ...r.tournaments_pending.map((x) => `Torneo ${x.kind} ${fmtDate(x.date)}`), ...(r.merch_pending.length ? ['Compras'] : [])];
// Columnas ordenables (la lista está paginada: se ordena sobre todos los alumnos, no solo la página visible).
const COLUMNS = [
  { value: (r) => r.student_number },
  { value: (r) => fullName(r) },
  { value: (r) => r.disciplines.join(', ') || 'Sin clases' },
  { value: (r) => FEE_STATUS[r.fee_status][1] },
  { value: (r) => examTexts(r).join(' ') },
  { value: (r) => otherTexts(r).join(' ') },
  { value: (r) => fmtDate(r.last_payment) },
];

export default function Pagos() {
  const [period, setPeriod] = useState(currentPeriod());
  const [search, setSearch] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const [rows, reloadRows, error] = useData(() => call('paymentStatus', { period }), [period]);
  const [paying, setPaying] = useState(null); // { student, defaults }: cuota o examen
  const [payingOther, setPayingOther] = useState(null); // { registrationId } (seminario) | { tournament } (torneo)
  const [payingMerch, setPayingMerch] = useState(null); // id del alumno cuyas compras se cobran

  const words = searchWords(search);
  const pending = (r) => r.fee_status === 'pendiente' || r.fee_status === 'parcial' || r.exams_pending.length > 0 || r.seminars_pending.length > 0 || r.tournaments_pending.length > 0 || r.merch_pending.length > 0;
  const list = (rows || []).filter((r) => matchesPerson(r, words) && (!onlyPending || pending(r)));
  const counts = (rows || []).reduce((acc, r) => ({ ...acc, [r.fee_status]: (acc[r.fee_status] || 0) + 1 }), {});
  const { visible, sortProps, pager } = usePaged(list, { columns: COLUMNS, storageKey: 'pagos.pageSize', resetOn: [period, search, onlyPending] });

  return (
    <>
      <PageHeader title="Pagos" subtitle="Estado de los pagos de cada alumno. Los montos se ven al registrar un pago.">
        <button className="btn btn-primary" onClick={() => setPaying({ student: null, defaults: { period } })}>+ Registrar pago</button>
      </PageHeader>
      <div className="toolbar">
        <label className="inline">Mes
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            {periodOptions().map((p) => <option key={p} value={p}>{fmtPeriod(p)}</option>)}
          </select>
        </label>
        <input className="search" placeholder="Buscar por nombre, DNI o N.º…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="actions-right toolbar-checks">
          <label className="check"><input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} /> Solo con pagos pendientes</label>
          {rows && period >= DEBT_START && (
            <span className="muted small">{counts.al_dia || 0} con la cuota pagada · {(counts.pendiente || 0) + (counts.parcial || 0)} con la cuota pendiente</span>
          )}
        </div>
      </div>
      {!rows ? <Loading error={error} /> : list.length === 0 ? (
        <Empty>{words.length ? 'No hay alumnos que coincidan con la búsqueda.' : onlyPending ? 'No hay pagos pendientes.' : 'No hay alumnos con cuota en ese mes.'}</Empty>
      ) : (
        <div className="card card-flush table-scroll">
          <table className="table" data-nosort>
            <thead><tr><th {...sortProps(0, 'right')}>N.º</th><th {...sortProps(1)}>Alumno</th><th {...sortProps(2)}>Disciplinas</th><th {...sortProps(3)}>Cuota</th>
              <th {...sortProps(4)}>Exámenes</th><th {...sortProps(5)}>Otros pagos</th><th {...sortProps(6)}>Último pago</th></tr></thead>
            <tbody>
              {visible.map((r) => {
                const [tone, label] = FEE_STATUS[r.fee_status];
                return (
                  <tr key={r.id} className="row-click" onClick={rowClick(() => setPaying({ student: r, defaults: { period } }))} title="Registrar un pago">
                    <td className="right muted">{fmtStudentNumber(r.student_number)}</td>
                    <td><strong className="student-name">{fullName(r)}</strong>{!r.active && <span className="muted small"> (inactivo)</span>}</td>
                    <td className="small">{r.disciplines.length ? <span className="clamp-2">{r.disciplines.join(', ')}</span> : <span className="muted">Sin clases</span>}</td>
                    <td>{r.fee_status === 'pendiente' || r.fee_status === 'parcial'
                      ? <BadgeButton tone={tone} onClick={() => setPaying({ student: r, defaults: { period } })} label={`Registrar pago de la cuota de ${fullName(r)}`}>{label}</BadgeButton>
                      : <Badge tone={tone}>{label}</Badge>}</td>
                    <td className="pending-cell"><PendingList items={r.exams_pending.map((x, i) => ({ text: examTexts(r)[i],
                      pay: () => setPaying({ student: r, defaults: { exam_registration_id: x.id } }) }))} /></td>
                    <td className="pending-cell"><PendingList items={[
                      ...r.seminars_pending.map((x) => ({ text: `Seminario ${x.topic}`, pay: () => setPayingOther({ registrationId: x.id }) })),
                      ...r.tournaments_pending.map((x) => ({ text: `Torneo ${x.kind} ${fmtDate(x.date)}`, pay: () => setPayingOther({ tournament: { id: x.id, student_id: r.id } }) })),
                      // una sola etiqueta «Compras» por alumno (el cobro desglosa los pedidos)
                      ...(r.merch_pending.length ? [{ text: 'Compras', tip: `Compras: ${r.merch_pending.map((x) => x.summary).join(', ')}`, pay: () => setPayingMerch(r.id) }] : []),
                    ]} /></td>
                    <td className="nowrap">{fmtDate(r.last_payment)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {pager}
        </div>
      )}
      {period < DEBT_START && <p className="muted small">No se registran deudas antes de {fmtPeriod(DEBT_START).toLowerCase()}.</p>}
      {payingMerch && <StudentMerchPayment studentId={payingMerch} onClose={() => setPayingMerch(null)} onSaved={() => { setPayingMerch(null); reloadRows(); }} />}
      {payingOther && <SeminarPaymentForm {...payingOther} onClose={() => setPayingOther(null)} onSaved={() => setPayingOther(null)} />}
      {paying && (
        <PaymentForm studentId={paying.student?.id} lockStudent={false} defaults={paying.defaults}
          onClose={() => setPaying(null)} onSaved={() => setPaying(null)} />
      )}
    </>
  );
}
