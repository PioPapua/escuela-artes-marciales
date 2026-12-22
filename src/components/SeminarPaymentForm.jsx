import React, { useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Field, Loading, Modal, useAction, useData, useForm, useUi } from './ui.jsx';
import { PaymentHistory, amountWarning, confirmAmount } from './PaymentHistory.jsx';
import { ReceiptField } from './Receipt.jsx';
import { PAYMENT_METHODS, currencySymbol, fmtDate, fmtMoney, fullName, today } from '../util.js';

export const tournamentLabel = (t) => `Torneo ${t.kind}${t.host ? ` (${t.host})` : ''} del ${fmtDate(t.date)}`;
export const seminarLabel = (s) => `${s.discipline} – ${s.topic} (${fmtDate(s.start_date)}${s.end_date !== s.start_date ? ` al ${fmtDate(s.end_date)}` : ''})`;

// Pago de una inscripción a un seminario (de un alumno o de un externo) o de un torneo (tournament = { id, student_id }:
// el costo del torneo se paga una vez por alumno). Con payment, edita ese pago.
export default function SeminarPaymentForm({ registrationId, tournament: tArg, payment, onClose, onSaved }) {
  const tId = tArg?.id || payment?.tournament_id;
  const sId = tArg?.student_id || payment?.student_id;
  const xId = tArg?.external_id || payment?.external_id; // externo inscripto a un torneo interno
  const regId = registrationId || payment?.seminar_registration_id;
  const [reg] = useData(() => (tId ? call('tournamentStudentDebt', { tournament_id: tId, student_id: sId, external_id: sId ? null : xId }) : call('seminarRegistration', regId)), [regId, tId, sId, xId]);
  const title = payment ? 'Editar pago' : tId ? 'Registrar pago del torneo' : 'Registrar pago del seminario';
  if (!reg) return <Modal title={title} onClose={onClose}><Loading /></Modal>;
  return <Form reg={reg} tournament={!!tId} title={title} payment={payment} onClose={onClose} onSaved={onSaved} />;
}

function Form({ reg, tournament, title, payment, onClose, onSaved }) {
  const { settings } = useApp();
  const act = useAction();
  const { confirm } = useUi();
  const money = (n) => fmtMoney(n);
  // Seminarios con equivalente en dólares: se elige en qué moneda paga (el resto, siempre en pesos).
  const usdOk = !tournament && reg.seminar.fee_usd > 0;
  const [values, setValues, bind] = useForm(payment || {
    date: today(), amount: reg.due || '', method: 'Efectivo', exempt: false, notes: '', receipt: null, currency: 'ARS',
  });
  const currency = usdOk && values.currency === 'USD' ? 'USD' : 'ARS';
  const setCurrency = (cur) => setValues((v) => ({ ...v, currency: cur, amount: payment ? v.amount : (cur === 'USD' ? reg.due_usd : reg.due) || '' }));
  const submit = async (e) => {
    e.preventDefault();
    const { first_name, last_name, external, for_host, amount_ars, ...data } = values;
    const usd = currency === 'USD';
    const allowed = (usd ? reg.due_usd : reg.due) + (payment ? Number(payment.amount) || 0 : 0);
    const reference = tournament ? reg.fee : usd ? reg.seminar.fee_usd : reg.seminar.fee;
    if (!(await confirmAmount(confirm, amountWarning({ amount: data.amount, allowed, reference, what: tournament ? 'el torneo' : 'el seminario', currency })))) return;
    const link = tournament ? { tournament_id: reg.tournament.id, student_id: reg.student_id || null, external_id: reg.external_id || null } : { seminar_registration_id: reg.id };
    const ok = await act(() => call('savePayment', { ...data, ...link, currency }),
      data.exempt ? 'Registrado como exento (no suma ingresos)' : tournament ? 'Pago del torneo registrado' : 'Pago del seminario registrado');
    if (ok) onSaved();
  };
  return (
    <Modal title={title} onClose={onClose} width={560}>
      <form onSubmit={submit} className="form-grid">
        <div className="field-full fee-box">
          <div><strong>{fullName(reg)}</strong>{reg.external ? <span className="muted"> · externo</span> : null}</div>
          {tournament
            ? <div>{tournamentLabel(reg.tournament)} <span className="muted">· costo {money(reg.fee)}</span></div>
            : <div><span className="muted">Seminario de</span> {seminarLabel(reg.seminar)} <span className="muted">· costo {money(reg.seminar.fee)}{usdOk && ` o ${fmtMoney(reg.seminar.fee_usd, 'USD')}`}</span></div>}
          <div className="muted">
            {tournament ? (reg.paid + reg.exempt > 0 ? <>Ya registrado: {money(reg.paid + reg.exempt)}{payment ? ' (incluye este pago)' : ''}. </> : 'Todavía no pagó nada de este torneo. ')
              : reg.any_paid ? <>Ya registrado: {[reg.paid + reg.exempt > 0 && money(reg.paid + reg.exempt), reg.paid_usd + reg.exempt_usd > 0 && fmtMoney(reg.paid_usd + reg.exempt_usd, 'USD')].filter(Boolean).join(' + ')}{payment ? ' (incluye este pago)' : ''}. </>
              : 'Todavía no pagó nada de este seminario. '}
            {reg.due > 0 ? <strong className="text-warn">Falta {money(reg.due)}{usdOk && ` o ${fmtMoney(reg.due_usd, 'USD')}`}.</strong> : <strong className="text-ok">{tournament ? 'Torneo pago.' : 'Seminario pago.'}</strong>}
          </div>
        </div>
        {tournament && reg.tournament.kind === 'externo' && (
          <p className="field-full muted small">Torneo externo: este pago no es un ingreso de la escuela. Se registra para saber quién pagó y cuánto hay que pagarle a {reg.tournament.host}.</p>
        )}
        {usdOk && (
          <div className="field field-full">
            <span className="field-label">Paga en</span>
            <div className="segmented" role="radiogroup" aria-label="Moneda del pago">
              {[['ARS', 'Pesos ($)'], ['USD', 'Dólares (USD)']].map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={currency === k} className={currency === k ? 'active' : ''}
                  disabled={!!payment} onClick={() => setCurrency(k)}>{l}</button>
              ))}
            </div>
          </div>
        )}
        <Field label={`Monto (${currencySymbol(currency)}) *`}><input type="number" min="0.01" step="0.01" {...bind('amount')} required autoFocus /></Field>
        <Field label="Fecha de pago *"><input type="date" {...bind('date')} max={today()} required /></Field>
        {!values.exempt && (
          <Field label="Medio de pago">
            <select {...bind('method')}>{PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select>
          </Field>
        )}
        <Field label="Notas"><input {...bind('notes')} placeholder={values.exempt ? 'Motivo de la exención' : ''} /></Field>
        {!values.exempt && (
          <div className="field field-full">
            <span className="field-label">Comprobante</span>
            <ReceiptField value={values.receipt || null} onChange={(r) => setValues((v) => ({ ...v, receipt: r }))} />
          </div>
        )}
        <label className="check field-full exempt-check">
          <input type="checkbox" checked={!!values.exempt} onChange={(e) => setValues((v) => ({ ...v, exempt: e.target.checked }))} />
          <span><strong>Exento</strong> <span className="muted small">— cancela la deuda sin cobrar: no se registra como ingreso.</span></span>
        </label>
        {payment && <PaymentHistory id={payment.id} />}
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}
