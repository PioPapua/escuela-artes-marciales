import React, { useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Badge, Empty, Loading, PageAction, PageHeader, useAction, useData, useDebounced, useUi } from '../components/ui.jsx';
import PaymentForm from '../components/PaymentForm.jsx';
import { usePaged } from '../components/Paged.jsx';
import { ReceiptViewer } from '../components/Receipt.jsx';
import { PaymentChangesModal, VoidPaymentDialog } from '../components/PaymentHistory.jsx';
import { firstOfMonth, fmtDate, fmtMoney, fmtPeriod, fullName, today } from '../util.js';

// Listado de pagos con montos (solo en Reportes, que pide contraseña): ver, editar y borrar pagos.
// Columnas ordenables (la lista está paginada: se ordena sobre todos los pagos del período). Montos por su valor en pesos.
const methodLabel = (p) => (p.cancel_reason === 'abandono' ? 'Abandono' : p.exempt ? 'Exento' : (p.method || '—')) + (!p.exempt && p.for_host ? ' Para la anfitriona' : '');
const COLUMNS = [
  { value: (p) => `${p.date}#${p.id}` }, // misma fecha: en el orden en que se registraron
  { value: (p) => fullName(p) },
  { value: (p) => p.concept || '—' },
  { value: (p) => fmtPeriod(p.period) },
  { value: (p) => methodLabel(p) },
  { value: (p) => p.amount_ars }, // los pagos en USD se ordenan por su equivalente en pesos (se muestran en USD)
  { value: (p) => (p.receipt ? 'Ver' : '—') },
  null,
];

export default function PagosRegistrados() {
  const { settings } = useApp();
  const { confirm } = useUi();
  const act = useAction();
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(today());
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 200); // se busca cuando se deja de escribir, no con cada letra
  const [payments, reload, error] = useData(() => call('listPayments', { from, to, search: q }), [from, to, q]);
  const [editing, setEditing] = useState(null);
  const [showChanges, setShowChanges] = useState(false);
  const [viewing, setViewing] = useState(null);

  // Los pagos exentos no son ingresos: no suman en los totales.
  const income = (payments || []).filter((p) => !p.exempt && !p.for_host);
  // Los pagos en dólares (seminarios en USD) se muestran aparte: nunca se suman con los pesos.
  const ars = (p) => p.currency !== 'USD';
  const exemptTotal = (payments || []).filter((p) => p.exempt && ars(p)).reduce((a, p) => a + p.amount, 0);
  const hostTotal = (payments || []).filter((p) => !p.exempt && p.for_host).reduce((a, p) => a + p.amount, 0);
  const total = income.filter(ars).reduce((a, p) => a + p.amount, 0);
  const totalUsd = income.filter((p) => !ars(p)).reduce((a, p) => a + p.amount, 0);
  const methodKey = (p) => `${p.method || 'Sin dato'}|${ars(p) ? 'ARS' : 'USD'}`;
  const byMethod = Object.entries(income.reduce((acc, p) => ({ ...acc, [methodKey(p)]: (acc[methodKey(p)] || 0) + p.amount }), {}))
    .sort(([a], [b]) => (a.endsWith('USD') - b.endsWith('USD')) || a.localeCompare(b, 'es'));

  const { visible, sortProps, pager } = usePaged(payments, { columns: COLUMNS, storageKey: 'pagosRegistrados.pageSize', resetOn: [from, to, search] });

  const [voiding, setVoiding] = useState(null); // pago que se está anulando
  const remove = (p) => setVoiding(p);

  return (
    <>
      <div className="toolbar">
        <label className="inline">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <input className="search search-narrow" placeholder="Buscar por nombre, DNI, N.º o concepto…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="actions-right toolbar-buttons">
          <button className="btn" onClick={() => setShowChanges(true)} title="Pagos que se corrigieron o se borraron, con cómo estaban antes">Anulados y cambios</button>
          <PageAction><button className="btn btn-primary" onClick={() => setEditing({})}>+ Registrar pago</button></PageAction>
        </div>
      </div>
      {showChanges && <PaymentChangesModal onClose={() => setShowChanges(false)} />}
      {voiding && <VoidPaymentDialog payment={voiding} onClose={() => setVoiding(null)} onDone={() => { setVoiding(null); reload(); }} />}

      {!payments ? <Loading error={error} /> : (
        <>
          <div className="stats">
            <div className="stat"><span className="stat-label">Cobrado en el período</span><span className="stat-value">{fmtMoney(total)}</span>
              {totalUsd > 0 && <span className="stat-value stat-value-usd">+ {fmtMoney(totalUsd, 'USD')}</span>}
              {exemptTotal > 0 && <span className="muted small">Además, {fmtMoney(exemptTotal)} exentos o cancelados por abandono (no suman)</span>}
              {hostTotal > 0 && <span className="muted small">{exemptTotal > 0 ? ' · ' : 'Además, '}{fmtMoney(hostTotal)} de torneos externos, para pagarle a la escuela anfitriona (no suman)</span>}</div>
            <div className="stat"><span className="stat-label">Cantidad de pagos</span><span className="stat-value">{income.length}</span></div>
            <div className="stat">
              <span className="stat-label">Por medio de pago</span>
              <span className="small">{byMethod.length ? byMethod.map(([k, v]) => { const [m, cur] = k.split('|'); return <div key={k}>{m}: <strong>{fmtMoney(v, cur)}</strong></div>; }) : '—'}</span>
            </div>
          </div>
          {payments.length === 0 ? <Empty>{search.trim() ? 'No hay pagos que coincidan con la búsqueda.' : 'No hay pagos en el período elegido.'}</Empty> : (
            <div className="card card-flush">
              <table className="table table-hover" data-nosort>
                <thead><tr><th {...sortProps(0)}>Fecha</th><th {...sortProps(1)}>Alumno</th><th {...sortProps(2)}>Concepto</th><th {...sortProps(3)}>Mes</th>
                  <th {...sortProps(4)}>Medio</th><th {...sortProps(5, 'right')}>Monto</th><th {...sortProps(6)}>Comprobante</th><th /></tr></thead>
                <tbody>
                  {visible.map((p) => (
                    <tr key={p.id} onClick={() => setEditing(p)}>
                      <td>{fmtDate(p.date)}</td>
                      <td><strong className="student-name">{fullName(p)}</strong>{!!p.external && <span className="muted small"> (externo)</span>}</td>
                      <td>{p.concept || '—'}{p.notes && <div className="muted small">{p.notes}</div>}</td>
                      <td>{fmtPeriod(p.period)}</td>
                      <td>{p.cancel_reason === 'abandono' ? <Badge tone="muted">Abandono</Badge> : p.exempt ? <Badge tone="exempt">Exento</Badge> : (p.method || '—')}
                        {!p.exempt && p.for_host && <> <Badge tone="info" title={`Se le paga a ${p.for_host}`}>Para la anfitriona</Badge></>}</td>
                      <td className={`right nowrap ${p.exempt || p.for_host ? 'exempt-amount' : ''}`}>{fmtMoney(p.amount, p.currency)}</td>
                      <td>{p.receipt ? <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setViewing(p); }}>📎 Ver</button> : <span className="muted">—</span>}</td>
                      <td className="right"><button className="btn btn-sm" title="Anular el pago (no se borra: se puede restaurar)" onClick={(e) => { e.stopPropagation(); remove(p); }}>Anular</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pager}
            </div>
          )}
        </>
      )}
      {viewing && <ReceiptViewer name={viewing.receipt} title={`Comprobante · ${fullName(viewing)} · ${fmtDate(viewing.date)}`} onClose={() => setViewing(null)} />}
      {editing && (
        <PaymentForm payment={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </>
  );
}
