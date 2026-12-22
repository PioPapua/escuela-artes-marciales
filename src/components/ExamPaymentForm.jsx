import React from 'react';
import { call } from '../api.js';
import { Field, Loading, Modal, useAction, useData, useForm, useUi } from './ui.jsx';
import { PaymentHistory, amountWarning, confirmAmount } from './PaymentHistory.jsx';
import { ReceiptField } from './Receipt.jsx';
import { PAYMENT_METHODS, fmtDate, fmtMoney, fullName, today } from '../util.js';

export const examLabel = (x) => `Examen ${fmtDate(x.date)} · ${x.discipline} – ${x.rank}`;

// Pago de una inscripción a un examen ya hecha (como el de seminarios: el examen queda fijo y se muestran
// su costo, lo pagado y lo que falta). Con payment, edita ese pago.
export default function ExamPaymentForm({ registrationId, studentId, payment, onClose, onSaved }) {
  const regId = Number(registrationId || payment?.exam_registration_id);
  const sId = Number(studentId || payment?.student_id);
  const [data] = useData(() => Promise.all([call('examDebts', { student_id: sId }), call('getStudent', sId)])
    .then(([list, student]) => ({ reg: list.find((x) => x.id === regId) || null, student })), [regId, sId]);
  const title = payment ? 'Editar pago' : 'Registrar pago del examen';
  if (!data) return <Modal title={title} onClose={onClose}><Loading /></Modal>;
  if (!data.reg) return <Modal title={title} onClose={onClose}><p className="muted">No se encontró la inscripción a este examen.</p></Modal>;
  return <Form reg={data.reg} student={data.student} title={title} payment={payment} onClose={onClose} onSaved={onSaved} />;
}

function Form({ reg, student, title, payment, onClose, onSaved }) {
  const act = useAction();
  const { confirm } = useUi();
  const money = (n) => fmtMoney(n);
  const [values, setValues, bind] = useForm(payment || {
    date: today(), amount: reg.due || '', method: 'Efectivo', exempt: false, notes: '', receipt: null,
  });
  const submit = async (e) => {
    e.preventDefault();
    const { first_name, last_name, ...data } = values;
    const allowed = reg.due + (payment ? Number(payment.amount) || 0 : 0);
    if (!(await confirmAmount(confirm, amountWarning({ amount: data.amount, allowed, reference: reg.fee, what: 'el examen' })))) return;
    const ok = await act(() => call('savePayment', {
      ...data, student_id: student.id, exam_registration_id: reg.id, period: null,
      concept: `Examen ${reg.discipline} – ${reg.rank} (${fmtDate(reg.date)})`,
    }), data.exempt ? 'Registrado como exento (no suma ingresos)' : 'Pago del examen registrado');
    if (ok) onSaved();
  };
  return (
    <Modal title={title} onClose={onClose} width={560}>
      <form onSubmit={submit} className="form-grid">
        <div className="field-full fee-box">
          <div><strong>{fullName(student)}</strong></div>
          <div>{examLabel(reg)} <span className="muted">· costo {money(reg.fee)}</span></div>
          <div className="muted">
            {reg.paid + reg.exempt > 0 ? <>Ya registrado: {money(reg.paid + reg.exempt)}{payment ? ' (incluye este pago)' : ''}. </> : 'Todavía no pagó nada de este examen. '}
            {reg.due > 0 ? <strong className="text-warn">Falta {money(reg.due)}.</strong> : <strong className="text-ok">Examen pago.</strong>}
          </div>
        </div>
        <Field label="Monto ($) *"><input type="number" min="0.01" step="0.01" {...bind('amount')} required autoFocus /></Field>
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
