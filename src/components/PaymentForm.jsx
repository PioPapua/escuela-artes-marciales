import React, { useEffect, useRef, useState } from 'react';
import { call } from '../api.js';
import { useApp } from '../App.jsx';
import { Badge, Field, Modal, useAction, useData, useDebounced, useForm, useUi } from './ui.jsx';
import { PaymentHistory, amountWarning, confirmAmount } from './PaymentHistory.jsx';
import { ReceiptField } from './Receipt.jsx';
import SeminarPaymentForm, { seminarLabel } from './SeminarPaymentForm.jsx';
import ExamPaymentForm, { examLabel } from './ExamPaymentForm.jsx';
import { MerchPaymentForm } from '../pages/Merch.jsx';
import StudentTypeahead from './StudentTypeahead.jsx';
import { DEBT_START, PAYMENT_METHODS, currencySymbol, currentPeriod, fmtDate, fmtMoney, fmtPeriod, fullName, periodOptions, today } from '../util.js';

// Alta o edición de un pago. Si viene studentId, el alumno queda fijo. defaults permite proponer valores
// (por ejemplo, el mes que se está mirando en el reporte de deudas).
// Un pago es de una cuota mensual (por defecto), de un examen o de un seminario.
// Los pagos de seminarios y torneos, y los de un examen ya elegido (defaults.exam_registration_id o al editar),
// usan su propio formulario, con el examen o el seminario fijo.
export default function PaymentForm(props) {
  if (props.payment?.merch_order_id) return <MerchPaymentForm payment={props.payment} onClose={props.onClose} onSaved={props.onSaved} />;
  if (props.payment?.seminar_registration_id || props.payment?.tournament_id) return <SeminarPaymentForm payment={props.payment} onClose={props.onClose} onSaved={props.onSaved} />;
  const examReg = props.payment ? props.payment.exam_registration_id : props.defaults?.exam_registration_id;
  if (examReg) return <ExamPaymentForm registrationId={examReg} studentId={props.payment?.student_id || props.studentId} payment={props.payment} onClose={props.onClose} onSaved={props.onSaved} />;
  return <FeeOrExamPaymentForm {...props} />;
}

// onlyFee: solo cuota mensual (la tarjeta «Registrar pago» de Inicio): sin la elección de qué paga.
// studentId: el alumno viene elegido (se abrió desde su fila o su ficha); lockStudent = false deja cambiarlo.
// Cuota nueva: el monto se reparte solo, de la deuda más vieja a la más nueva, y lo que sobra va como adelanto
// de los meses siguientes (con confirmación). Al editar un pago, el mes se elige a mano como antes.
function FeeOrExamPaymentForm({ payment, studentId, lockStudent = true, defaults, onlyFee = false, onClose, onSaved }) {
  const { settings } = useApp();
  const act = useAction();
  const { confirm, notify } = useUi();
  const [students] = useData(() => call('listStudents', { status: 'all' }));
  const [values, setValues, bind] = useForm(payment || {
    student_id: studentId || '', date: today(), period: currentPeriod(), concept: 'Cuota mensual',
    method: 'Efectivo', amount: '', exam_registration_id: '', exempt: false, ...defaults,
  });
  const [kind, setKind] = useState('cuota');
  const amountTouched = useRef(!!payment);
  // Reparto automático: pago nuevo de cuota mensual (si el concepto es otro, p. ej. «Matrícula», no se reparte).
  const auto = !payment && kind === 'cuota' && /cuota/i.test(values.concept || '');
  const [plan, setPlan] = useState(null);
  const planRef = useRef(null);
  planRef.current = plan;
  // Al elegir el alumno se propone el total adeudado (si no se escribió otro monto). El reparto se recalcula cuando
  // el monto deja de cambiar (no con cada tecla).
  const debouncedAmount = useDebounced(values.amount, 200);
  const planAmount = useRef(null); // monto con el que se calculó el plan actual
  useEffect(() => {
    setPlan(null);
    if (!auto || !values.student_id) return undefined;
    let alive = true;
    call('feeAllocation', { student_id: Number(values.student_id), amount: amountTouched.current ? Number(values.amount) || 0 : 0 }).then((p) => {
      if (!alive) return;
      if (!amountTouched.current) { planAmount.current = p.debt || 0; setValues((v) => ({ ...v, amount: p.debt || '' })); }
      else planAmount.current = Number(values.amount) || 0;
      // sin deuda, el plan con monto 0 ya es el definitivo; con deuda, el plan con el monto propuesto
      setPlan(p.debt && !amountTouched.current ? { ...p, items: p.items.map((x) => (x.advance ? x : { ...x, amount: x.due })) } : p);
    });
    return () => { alive = false; };
  }, [auto, values.student_id]);
  useEffect(() => {
    if (!auto || !values.student_id || plan === null) return undefined;
    const n = Number(debouncedAmount) || 0;
    // todavía no se asentó el monto que se escribió (o ya está calculado): se espera
    if (n !== (Number(values.amount) || 0) || n === planAmount.current) return undefined;
    let alive = true;
    call('feeAllocation', { student_id: Number(values.student_id), amount: n }).then((p) => { if (alive) { planAmount.current = n; setPlan(p); } });
    return () => { alive = false; };
  }, [auto, values.student_id, debouncedAmount, plan === null]);
  const [semRegId, setSemRegId] = useState('');
  const [semCurrency, setSemCurrency] = useState('ARS'); // moneda del pago del seminario (USD solo si tiene equivalente)
  const money = (n) => fmtMoney(n);

  // Cuota del alumno para el mes elegido. En un pago nuevo, el monto se completa con lo que falta pagar
  // mientras no se lo haya escrito a mano.
  const [fee, setFee] = useState(null);
  useEffect(() => {
    setFee(null);
    if (auto || kind !== 'cuota' || !values.student_id || !values.period) return undefined;
    let alive = true; // si cambia el alumno, el mes o el tipo antes de que llegue la respuesta, se descarta
    call('feeFor', { student_id: Number(values.student_id), period: values.period }).then((f) => {
      if (!alive) return;
      setFee(f);
      if (!amountTouched.current) setValues((v) => ({ ...v, amount: f.due || '' }));
    });
    return () => { alive = false; };
  }, [auto, kind, values.student_id, values.period]);

  // Exámenes del alumno con saldo pendiente (y, al editar, el del propio pago).
  const [exams, setExams] = useState(null);
  useEffect(() => {
    setExams(null);
    if (kind !== 'examen' || !values.student_id) return undefined;
    let alive = true;
    call('examDebts', { student_id: Number(values.student_id) }).then((list) => {
      if (!alive) return;
      const own = Number(values.exam_registration_id);
      const pending = list.filter((x) => x.due > 0 || x.id === own);
      setExams(pending);
      const chosen = pending.find((x) => x.id === own) || pending[0];
      if (chosen) {
        setValues((v) => ({ ...v, exam_registration_id: chosen.id, amount: amountTouched.current ? v.amount : chosen.due || '' }));
      } else {
        setValues((v) => ({ ...v, exam_registration_id: '' }));
      }
    });
    return () => { alive = false; };
  }, [kind, values.student_id]);
  // Seminarios del alumno con saldo pendiente: se propone el primero y el monto que debe.
  const [seminars, setSeminars] = useState(null);
  useEffect(() => {
    setSeminars(null); setSemRegId('');
    if (kind !== 'seminario' || !values.student_id) return undefined;
    let alive = true;
    call('seminarDebts', { student_id: Number(values.student_id), onlyDue: true }).then((list) => {
      if (!alive) return;
      setSeminars(list);
      setSemCurrency('ARS');
      if (list[0]) {
        setSemRegId(list[0].id);
        if (!amountTouched.current) setValues((v) => ({ ...v, amount: list[0].due }));
      }
    });
    return () => { alive = false; };
  }, [kind, values.student_id]);
  const seminar = (seminars || []).find((x) => x.id === Number(semRegId));
  const chooseSeminar = (id) => {
    setSemRegId(Number(id));
    const x = (seminars || []).find((r) => r.id === Number(id));
    const cur = x && x.fee_usd ? semCurrency : 'ARS';
    setSemCurrency(cur);
    if (x && !amountTouched.current) setValues((v) => ({ ...v, amount: cur === 'USD' ? x.due_usd : x.due }));
  };
  const chooseSemCurrency = (cur) => {
    setSemCurrency(cur);
    amountTouched.current = false;
    if (seminar) setValues((v) => ({ ...v, amount: cur === 'USD' ? seminar.due_usd : seminar.due }));
  };
  const payUsd = kind === 'seminario' && semCurrency === 'USD' && !!seminar?.fee_usd;
  const exam = (exams || []).find((x) => x.id === Number(values.exam_registration_id));
  const chooseExam = (id) => {
    const x = (exams || []).find((e) => e.id === Number(id));
    setValues((v) => ({ ...v, exam_registration_id: Number(id), amount: amountTouched.current ? v.amount : (x ? x.due || '' : '') }));
  };
  const changeKind = (k) => {
    if (k === kind) return;
    amountTouched.current = false;
    setValues((v) => ({ ...v, amount: '', concept: k === 'cuota' ? 'Cuota mensual' : v.concept, period: k === 'cuota' ? (v.period || currentPeriod()) : v.period }));
    setKind(k);
  };

  // Aviso si el monto parece un error: cuota o examen ya pagos, más de lo que falta, o mucho menos que el costo.
  // Al editar, lo que falta ya descuenta este mismo pago: se le suma su monto original.
  const own = (same) => (payment && same ? Number(payment.amount) || 0 : 0);
  const paymentWarning = (data) => {
    if (kind === 'cuota' && fee && data.period && !fee.before_start && fee.count > 0) {
      const same = payment && payment.period === data.period && Number(payment.student_id) === data.student_id && !payment.exam_registration_id;
      return amountWarning({ amount: data.amount, allowed: (fee.fee_exempt ? fee.payable : fee.due) + own(same), reference: fee.amount, what: `la cuota de ${fmtPeriod(data.period).toLowerCase()}` });
    }
    if (kind === 'examen' && exam) {
      const same = payment && Number(payment.exam_registration_id) === exam.id;
      return amountWarning({ amount: data.amount, allowed: exam.due + own(same), reference: exam.fee, what: 'el examen' });
    }
    if (kind === 'seminario' && seminar) {
      return amountWarning({ amount: data.amount, allowed: payUsd ? seminar.due_usd : seminar.due, reference: payUsd ? seminar.fee_usd : seminar.fee, what: 'el seminario', currency: payUsd ? 'USD' : 'ARS' });
    }
    return null;
  };

  const submit = async (e) => {
    e.preventDefault();
    const data = { ...values, student_id: Number(values.student_id) };
    if (kind === 'examen') {
      if (!exam) return;
      Object.assign(data, { exam_registration_id: exam.id, period: null, concept: `Examen ${exam.discipline} – ${exam.rank} (${fmtDate(exam.date)})` });
    } else if (kind === 'seminario') {
      if (!seminar) return;
      Object.assign(data, { seminar_registration_id: seminar.id, exam_registration_id: null, period: null, concept: null, currency: payUsd ? 'USD' : 'ARS' }); // el concepto sale del seminario
    } else {
      data.exam_registration_id = null;
    }
    delete data.first_name; delete data.last_name;
    if (auto) {
      if (!planRef.current) return;
      let plan = planRef.current;
      if ((Number(data.amount) || 0) !== planAmount.current) { // guardó antes de que se recalculara el reparto
        plan = await call('feeAllocation', { student_id: data.student_id, amount: Number(data.amount) || 0 });
        planAmount.current = Number(data.amount) || 0; setPlan(plan);
      }
      if (plan.teacher) { notify('El maestro no paga cuota', 'error'); return; }
      if (plan.leftover > 0) { notify('El monto supera la deuda y 12 meses de adelanto: revisalo', 'error'); return; }
      const paid = plan.items.filter((x) => x.amount > 0);
      if (!paid.length) return;
      const ref = paid[0].fee;
      if (ref > 0 && Number(data.amount) < ref * 0.1
        && !(await confirmAmount(confirm, `El monto (${money(data.amount)}) es mucho menor que la cuota (${money(ref)}). ¿Faltó un cero?`))) return;
      const adv = paid.filter((x) => x.advance);
      if (adv.length) {
        const extra = adv.reduce((a, x) => a + x.amount, 0);
        const ok = await confirm(`${plan.debt > 0 ? `Después de saldar la deuda (${money(plan.debt)}) sobran ${money(extra)}` : `No tiene deuda de cuotas: los ${money(extra)} son un adelanto`}.\n\nSe registran como adelanto de: ${adv.map((x) => `${fmtPeriod(x.period).toLowerCase()} (${money(x.amount)}${x.amount < x.due ? ', parcial' : ''})`).join(', ')}.\n\n¿Confirmás el adelanto?`, { okLabel: 'Registrar con adelanto' });
        if (!ok) return;
      }
      data.allocate = true;
      data.concept = data.concept || 'Cuota mensual';
      delete data.period;
      const n = paid.length;
      const ok = await act(() => call('savePayment', data), `${data.exempt ? 'Registrado como exento' : 'Pago registrado'}${n > 1 ? `: ${n} meses (${paid.map((x) => fmtPeriod(x.period).toLowerCase()).join(', ')})` : `: ${fmtPeriod(paid[0].period).toLowerCase()}`}`);
      if (ok) onSaved();
      return;
    }
    // Cuota sin mes: el alumno seguiría figurando como deudor. Solo tiene sentido para otros conceptos (matrícula…).
    if (kind === 'cuota' && !data.period && /cuota/i.test(data.concept || '')) {
      await confirm('Una cuota mensual tiene que tener el mes que paga: si no, el alumno sigue figurando como deudor.\n\nElegí el mes en «Mes que paga». Si es otro concepto (matrícula, indumentaria…), cambiá el concepto.', { okLabel: 'Entendido' });
      return;
    }
    if (!(await confirmAmount(confirm, paymentWarning(data)))) return;
    const msg = data.exempt ? 'Registrado como exento (no suma ingresos)' : kind === 'examen' ? 'Pago del examen registrado' : kind === 'seminario' ? 'Pago del seminario registrado' : 'Pago registrado';
    const ok = await act(() => call('savePayment', data), msg);
    if (ok) onSaved();
  };

  return (
    <Modal title={payment ? 'Editar pago' : onlyFee ? 'Registrar pago de cuota' : 'Registrar pago'} onClose={onClose} width={560}>
      <form onSubmit={submit} className="form-grid">
        <div className="field field-full">
          <span className="field-label">Alumno *</span>
          <StudentTypeahead students={(students || []).filter((s) => s.active || String(s.id) === String(values.student_id))}
            value={values.student_id} locked={!!studentId && lockStudent} autoFocus={!studentId} required
            onChange={(id) => { amountTouched.current = !!payment; setValues((v) => ({ ...v, student_id: id, amount: payment ? v.amount : '' })); }} />
        </div>
        {!onlyFee && <div className="field field-full">
          <span className="field-label">Qué paga</span>
          <div className="segmented" role="radiogroup" aria-label="Qué paga">
            <button type="button" role="radio" aria-checked={kind === 'cuota'} className={kind === 'cuota' ? 'active' : ''} onClick={() => changeKind('cuota')}>Cuota mensual</button>
            <button type="button" role="radio" aria-checked={kind === 'examen'} className={kind === 'examen' ? 'active' : ''} onClick={() => changeKind('examen')}>Examen</button>
            {!payment && <button type="button" role="radio" aria-checked={kind === 'seminario'} className={kind === 'seminario' ? 'active' : ''} onClick={() => changeKind('seminario')}>Seminario</button>}
          </div>
        </div>}
        {kind === 'examen' && (
          <Field label="Examen *" full>
            {!values.student_id ? <select disabled><option>Elegí primero un alumno</option></select>
              : !exams ? <select disabled><option>Cargando…</option></select>
              : exams.length === 0 ? <select disabled><option>No tiene exámenes pendientes de pago</option></select>
              : (
                <select value={values.exam_registration_id} onChange={(e) => chooseExam(e.target.value)} required>
                  {exams.map((x) => <option key={x.id} value={x.id}>{examLabel(x)} · debe {money(x.due)}</option>)}
                </select>
              )}
          </Field>
        )}
        {kind === 'seminario' && (
          <Field label="Seminario *" full>
            {!values.student_id ? <select disabled><option>Elegí primero un alumno</option></select>
              : !seminars ? <select disabled><option>Cargando…</option></select>
              : seminars.length === 0 ? <select disabled><option>No tiene seminarios pendientes de pago</option></select>
              : (
                <select value={semRegId} onChange={(e) => chooseSeminar(e.target.value)} required>
                  {seminars.map((x) => <option key={x.id} value={x.id}>{seminarLabel(x)} · debe {fmtMoney(x.due)}{x.fee_usd ? ` o ${fmtMoney(x.due_usd, 'USD')}` : ''}</option>)}
                </select>
              )}
          </Field>
        )}
        {kind === 'seminario' && seminar?.fee_usd > 0 && (
          <div className="field field-full">
            <span className="field-label">Paga en</span>
            <div className="segmented" role="radiogroup" aria-label="Moneda del pago">
              {[['ARS', 'Pesos ($)'], ['USD', 'Dólares (USD)']].map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={semCurrency === k} className={semCurrency === k ? 'active' : ''}
                  onClick={() => chooseSemCurrency(k)}>{l}</button>
              ))}
            </div>
          </div>
        )}
        {kind === 'seminario' && values.student_id && seminars && seminars.length === 0 && (
          <p className="field-full muted small">Para cobrar un seminario, primero inscribí al alumno desde la solapa Seminarios.</p>
        )}
        {kind === 'examen' && values.student_id && exams && exams.length === 0 && (
          <p className="field-full muted small">Para cobrar un examen, primero inscribí al alumno desde la solapa Exámenes.</p>
        )}
        <Field label={`Monto (${currencySymbol(payUsd ? 'USD' : 'ARS')}) *`}>
          <input type="number" min="0.01" step="0.01" {...bind('amount')} onInput={() => { amountTouched.current = true; }} required autoFocus={!!studentId} />
        </Field>
        <Field label="Fecha de pago *"><input type="date" {...bind('date')} max={today()} required /></Field>
        {auto && values.student_id && plan && <AllocationBox plan={plan} amount={values.amount} />}
        {kind === 'cuota' && (
          <>
            {!auto && <Field label="Mes que paga" hint="Se usa para saber quién debe la cuota">
              <select {...bind('period')}>
                <option value="">— No corresponde a un mes —</option>
                {periodOptions().map((p) => <option key={p} value={p}>{fmtPeriod(p)}</option>)}
              </select>
            </Field>}
            <Field label="Concepto" hint={!payment && !auto ? 'Otro concepto: no se reparte entre las cuotas' : undefined}><input {...bind('concept')} list="concepts" /></Field>
            <datalist id="concepts">
              <option value="Cuota mensual" /><option value="Matrícula" /><option value="Indumentaria" /><option value="Seminario" />
            </datalist>
          </>
        )}
        {!values.exempt && (
          <Field label="Medio de pago">
            <select {...bind('method')}>{PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select>
          </Field>
        )}
        <Field label="Notas" full={kind === 'cuota' && !values.exempt}><input {...bind('notes')} placeholder={values.exempt ? 'Motivo de la exención' : ''} /></Field>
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
        {!auto && kind === 'cuota' && fee && values.period && (
          <div className="field-full fee-box">
            {fee.before_start ? (
              <span>No se registran deudas de cuotas anteriores a {fmtPeriod(DEBT_START).toLowerCase()}.</span>
            ) : fee.count === 0 ? (
              <span>No tiene clases asignadas, así que no se le calcula cuota para {fmtPeriod(values.period).toLowerCase()}.</span>
            ) : (
              <>
                <div>
                  <strong>Cuota de {fmtPeriod(values.period).toLowerCase()}: {money(fee.amount)}</strong>
                  <span className="muted"> · {fee.count} {fee.count === 1 ? 'disciplina' : 'disciplinas'} ({fee.disciplines.join(', ')}) × {money(fee.price)}
                    {fee.discount_pct > 0 && <> − {fee.discount_pct}&nbsp;% ({money(fee.discount)})</>}</span>
                </div>
                <div className="muted">
                  {fee.fee_exempt ? <>{fee.paid > 0 ? <>Ya pagó {money(fee.paid)}{payment ? ' (incluye este pago)' : ''}. </> : null}<strong className="text-ok">Exento de cuota ese mes:</strong> no debe nada; si igual paga, se registra como pago.</>
                    : <>{fee.paid + fee.exempt > 0 ? <>Ya registrado: {money(fee.paid + fee.exempt)}{payment ? ' (incluye este pago)' : ''}. </> : 'Todavía no pagó nada de ese mes. '}
                  {fee.due > 0 ? <strong className="text-warn">Falta {money(fee.due)}.</strong> : <strong className="text-ok">Cuota completa.</strong>}</>}
                </div>
              </>
            )}
          </div>
        )}
        {kind === 'seminario' && seminar && (
          <div className="field-full fee-box">
            <div><span className="muted">Seminario de</span> <strong>{seminarLabel(seminar)}</strong><span className="muted"> · costo {fmtMoney(seminar.fee)}{seminar.fee_usd ? ` o ${fmtMoney(seminar.fee_usd, 'USD')}` : ''}</span></div>
            <div className="muted">
              {seminar.any_paid ? <>Ya registrado: {[seminar.paid + seminar.exempt > 0 && fmtMoney(seminar.paid + seminar.exempt), seminar.paid_usd + seminar.exempt_usd > 0 && fmtMoney(seminar.paid_usd + seminar.exempt_usd, 'USD')].filter(Boolean).join(' + ')}. </> : 'Todavía no pagó nada de este seminario. '}
              <strong className="text-warn">Falta {fmtMoney(seminar.due)}{seminar.fee_usd ? ` o ${fmtMoney(seminar.due_usd, 'USD')}` : ''}.</strong>
            </div>
          </div>
        )}
        {kind === 'examen' && exam && (
          <div className="field-full fee-box">
            <div><strong>{examLabel(exam)}</strong><span className="muted"> · costo {money(exam.fee)}</span></div>
            <div className="muted">
              {exam.paid + exam.exempt > 0 ? <>Ya registrado: {money(exam.paid + exam.exempt)}{payment ? ' (incluye este pago)' : ''}. </> : 'Todavía no pagó nada de este examen. '}
              {exam.due > 0 ? <strong className="text-warn">Falta {money(exam.due)}.</strong> : <strong className="text-ok">Examen pago.</strong>}
            </div>
          </div>
        )}
        {payment && <PaymentHistory id={payment.id} />}
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={(kind === 'examen' && !exam) || (kind === 'seminario' && !seminar)}>Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

// Cómo se reparte un pago de cuotas: de la deuda más vieja a la más nueva y, si sobra, adelanto de los meses siguientes.
// Los meses anteriores al actual llevan la marca «Deuda previa» (aviso, sin interacción).
function AllocationBox({ plan, amount }) {
  const money = (n) => fmtMoney(n);
  if (plan.teacher) return <div className="field-full fee-box">El maestro no paga cuota.</div>;
  const shown = plan.items.filter((x) => x.amount > 0 || !x.advance);
  const previous = plan.items.some((x) => x.previous && x.amount > 0);
  const n = Number(amount) || 0;
  return (
    <div className="field-full fee-box alloc-box">
      {previous && <div className="alloc-previous"><Badge tone="warn">Deuda previa</Badge> <span>Este pago salda meses anteriores al actual.</span></div>}
      {plan.fee_exempt && <div><Badge tone="exempt">Exento de cuota</Badge> <span>No tiene que pagar: si igual paga, se registra como pago de este mes (y los siguientes, si sobra).</span></div>}
      {plan.debt > 0 ? <div><strong>Debe {money(plan.debt)} de cuotas.</strong> <span className="muted">El pago se aplica de la deuda más vieja a la más nueva.</span></div>
        : plan.fee_exempt ? null
        : <div><strong className="text-ok">Está al día con las cuotas.</strong> <span className="muted">Lo que pague se registra como adelanto de los meses siguientes.</span></div>}
      {shown.length > 0 && (
        <table className="alloc-table">
          <tbody>
            {shown.map((x) => (
              <tr key={x.period}>
                <td>{fmtPeriod(x.period)}</td>
                <td>{x.previous && !x.fee_exempt && <Badge tone="warn">Deuda previa</Badge>}{x.advance && <Badge tone="info">Adelanto</Badge>}{x.fee_exempt && !x.advance && <Badge tone="exempt">Exento</Badge>}</td>
                <td className="right muted small">{x.fee_exempt && !x.advance ? "cuota" : "debe"} {money(x.due)}</td>
                <td className="right"><strong>{x.amount > 0 ? money(x.amount) : '—'}</strong></td>
                <td className="small">{x.amount <= 0 ? <span className="text-warn">sigue pendiente</span>
                  : x.amount < x.due ? <span className="text-warn">parcial: falta {money(x.due - x.amount)}</span>
                  : <span className="text-ok">completa</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {plan.leftover > 0 && <div className="text-danger">Sobran {money(plan.leftover)}: supera la deuda y 12 meses de adelanto.</div>}
      {n > 0 && plan.debt > 0 && n < plan.debt && <div className="muted small">Queda debiendo {money(plan.debt - n)}.</div>}
    </div>
  );
}
