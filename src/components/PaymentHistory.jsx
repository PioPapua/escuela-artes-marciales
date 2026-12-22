import React, { useState } from 'react';
import { call } from '../api.js';
import { Modal, useAction, useData, useUi, Loading } from './ui.jsx';
import { fmtDate, fmtMoney, fmtPeriod, fullName } from '../util.js';

// ---------- Avisos de monto ----------
// Devuelve un aviso si el monto parece un error (o null si está bien):
// - lo que se debe ya está pago (pago repetido);
// - el monto supera lo que falta;
// - el monto es mucho menor que el costo (¿faltó un cero?).
// allowed: lo máximo que tendría sentido cobrar con este pago (lo que falta, sumando el propio pago si se está editando).
// reference: el costo completo (cuota del mes, costo del examen…). what: «la cuota de noviembre», «el examen»…
export function amountWarning({ amount, allowed, reference, what, currency = 'ARS' }) {
  const n = Number(amount);
  if (!(n > 0)) return null;
  const m = (x) => fmtMoney(x, currency);
  if (allowed !== null && allowed !== undefined) {
    if (allowed <= 0.009) return `${capitalize(what)} ya no tiene saldo pendiente. Si guardás, queda registrado otro pago de ${m(n)}.`;
    if (n > allowed + 0.009) return `El monto (${m(n)}) es mayor que lo que falta pagar de ${what} (${m(allowed)}).`;
  }
  if (reference > 0 && n < reference * 0.1) return `El monto (${m(n)}) es mucho menor que ${what} (${m(reference)}). ¿Faltó un cero?`;
  return null;
}
const capitalize = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Pregunta antes de guardar si hay aviso. Devuelve true si se puede seguir.
export async function confirmAmount(confirm, warning) {
  if (!warning) return true;
  return confirm(`${warning}\n\n¿Querés guardarlo igual?`, { okLabel: 'Guardar igual' });
}

// ---------- Historial de cambios ----------
const LABELS = {
  amount: 'monto', date: 'fecha', period: 'mes', method: 'medio de pago', concept: 'concepto', notes: 'notas',
  exempt: 'exento', receipt: 'comprobante', student_id: 'alumno', currency: 'moneda',
};
function show(k, v, p) {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'amount') return fmtMoney(v, p.currency || 'ARS');
  if (k === 'date') return fmtDate(v);
  if (k === 'period') return fmtPeriod(v);
  if (k === 'exempt') return v ? 'sí' : 'no';
  if (k === 'receipt') return 'con archivo';
  return String(v);
}
// Texto de un cambio: «monto $ 37.000 → $ 3.700 · fecha 01/11/2026 → 02/11/2026».
export function describeChange(r) {
  if (r.action === 'void') {
    const b = r.before;
    return `Pago anulado (${r.reason}): ${show('amount', b.amount, b)} del ${fmtDate(b.date)}${b.concept ? ` · ${b.concept}` : ''}`;
  }
  if (r.action === 'undelete') return `Se deshizo la eliminación: vuelve el pago de ${show('amount', r.before.amount, r.before)} del ${fmtDate(r.before.date)}`;
  if (r.action === 'restore') return `Pago anulado restaurado: ${show('amount', r.before.amount, r.before)} del ${fmtDate(r.before.date)}`;
  if (r.action === 'delete') {
    const b = r.before;
    return `Pago eliminado${r.reason ? ` (${r.reason})` : ''}: ${show('amount', b.amount, b)} del ${fmtDate(b.date)}${b.concept ? ` · ${b.concept}` : ''}${b.period ? ` · ${fmtPeriod(b.period)}` : ''}`;
  }
  const parts = Object.keys(LABELS).filter((k) => JSON.stringify(r.before[k] ?? null) !== JSON.stringify(r.after[k] ?? null))
    .map((k) => `${LABELS[k]} ${show(k, r.before[k], r.before)} → ${show(k, r.after[k], r.after)}`);
  return `Modificado: ${parts.join(' · ') || 'otros datos'}`;
}
const when = (r) => `${fmtDate(r.at.slice(0, 10))} ${r.at.slice(11)}${r.access === 'limitado' ? ' · acceso limitado' : ''}`;

// Lista de cambios de un pago (en el formulario de edición). No muestra nada si nunca se modificó.
export function PaymentHistory({ id }) {
  const [rows] = useData(() => (id ? call('paymentHistory', id) : Promise.resolve([])), [id]);
  if (!rows || !rows.length) return null;
  return (
    <div className="field-full payment-history">
      <span className="field-label">Cambios anteriores de este pago</span>
      <ul>{rows.map((r) => <li key={r.id}><span className="muted">{when(r)}</span> — {describeChange(r)}</li>)}</ul>
    </div>
  );
}

// Anular un pago: pide el motivo. El pago deja de contar pero queda en la lista de anulados (se puede restaurar).
export function VoidPaymentDialog({ payment, onClose, onDone }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    if (await act(() => call('voidPayment', { id: payment.id, reason }), 'Pago anulado')) onDone();
  };
  const who = payment.first_name || payment.last_name ? fullName(payment) : (payment.buyer || '');
  return (
    <Modal title="Anular pago" onClose={onClose} width={480}>
      <form onSubmit={submit}>
        <p>Pago de <strong>{fmtMoney(payment.amount, payment.currency || 'ARS')}</strong>{who ? <> de <strong>{who}</strong></> : null} del {fmtDate(payment.date)}{payment.concept ? ` · ${payment.concept}` : ''}.</p>
        <p className="muted small">Deja de contar en ingresos y deudas, pero no se borra: queda en «Anulados y cambios» con el motivo y se puede restaurar.</p>
        <label className="field">
          <span className="field-label">Motivo *</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Por ejemplo: se cargó en el alumno equivocado" required autoFocus aria-label="Motivo de la anulación" />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-danger" disabled={!reason.trim()}>Anular pago</button>
        </div>
      </form>
    </Modal>
  );
}

// Ventana con los pagos anulados (se pueden restaurar) y el historial de cambios (Reportes › Pagos registrados, Compras › Pagos).
export function PaymentChangesModal({ onClose }) {
  const [tab, setTab] = useState('voided');
  const act = useAction();
  const { confirm } = useUi();
  const [voided, , errV] = useData(() => call('listVoidedPayments'));
  const [rows, , error] = useData(() => call('paymentChanges', { limit: 300 }));
  const restore = async (v) => {
    if (await confirm(`¿Restaurar el pago de ${fmtMoney(v.data.amount, v.data.currency || 'ARS')}${v.who ? ` de ${v.who}` : ''} del ${fmtDate(v.data.date)}?\n\nVuelve a contar en ingresos y deudas, como antes de anularlo.`, { okLabel: 'Restaurar' })) {
      await act(() => call('restorePayment', v.id), 'Pago restaurado');
    }
  };
  return (
    <Modal title="Pagos anulados y cambios" onClose={onClose} width={860}>
      <div className="tabs">
        <button className={tab === 'voided' ? 'active' : ''} onClick={() => setTab('voided')}>Anulados{voided ? ` (${voided.length})` : ''}</button>
        <button className={tab === 'log' ? 'active' : ''} onClick={() => setTab('log')}>Historial de cambios</button>
      </div>
      {tab === 'voided' ? (
        !voided ? <Loading error={errV} /> : !voided.length ? <p className="muted">No hay pagos anulados.</p> : (
          <div className="card card-flush modal-scroll">
            <table className="table">
              <thead><tr><th>Anulado</th><th>Quién pagó</th><th>Pago</th><th>Motivo</th><th /></tr></thead>
              <tbody>{voided.map((v) => (
                <tr key={v.id}>
                  <td className="nowrap">{fmtDate(v.voided_at.slice(0, 10))} {v.voided_at.slice(11)}{v.access === 'limitado' ? <div className="muted small">acceso limitado</div> : null}</td>
                  <td>{v.who || '—'}</td>
                  <td>{fmtMoney(v.data.amount, v.data.currency || 'ARS')} del {fmtDate(v.data.date)}<div className="muted small">{v.data.concept || ''}{v.data.period ? ` · ${fmtPeriod(v.data.period)}` : ''}</div></td>
                  <td>{v.reason}</td>
                  <td className="right"><button className="btn btn-sm" onClick={() => restore(v)}>Restaurar</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )
      ) : (
        <>
          <p className="muted small">Cada vez que se corrige, se anula o se restaura un pago queda registrado acá cómo estaba antes. Se muestran los últimos 300.</p>
          {!rows ? <Loading error={error} /> : !rows.length ? <p className="muted">Todavía no se modificó ningún pago.</p> : (
            <div className="card card-flush modal-scroll">
              <table className="table">
                <thead><tr><th>Cuándo</th><th>Quién pagó</th><th>Qué cambió</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.id}><td className="nowrap">{when(r)}</td><td>{r.who || '—'}</td><td>{describeChange(r)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div className="modal-actions"><button className="btn" onClick={onClose}>Cerrar</button></div>
    </Modal>
  );
}
