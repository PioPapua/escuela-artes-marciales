import React, { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { call, dataVersion, subscribe } from '../api.js';

// ---------- Avisos y confirmaciones ----------
const UiContext = createContext(null);

export function UiProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);

  // action: { label, onClick } agrega un botón al aviso (p. ej. «Deshacer»); ese aviso dura 8 segundos.
  const notify = useCallback((text, type = 'ok', { action } = {}) => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, type, action }].slice(-3));
    // los errores largos (p. ej. «No se pudo guardar…») quedan más tiempo para poder leerlos
    const ms = action ? 8000 : type === 'error' ? Math.min(15000, Math.max(6000, String(text).length * 70)) : 3000;
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
  }, []);

  // danger: el foco queda en «Cancelar» (un Enter de más no borra). typeToConfirm: texto que hay que escribir para habilitar
  // el botón (p. ej. el nombre del alumno antes de eliminarlo definitivamente).
  // altLabel: un tercer botón (resuelve 'alt'); Cancelar y la X resuelven false.
  const confirm = useCallback((message, { okLabel = 'Confirmar', danger = false, typeToConfirm = null, altLabel = null } = {}) =>
    new Promise((resolve) => setConfirmState({ message, okLabel, danger, typeToConfirm, altLabel, resolve })), []);

  const close = (v) => { confirmState.resolve(v); setConfirmState(null); };

  // Posible error de tipeo en un nombre propio: la persona decide. Resuelve 'fix', 'keep' o null (volver al formulario).
  const [spellState, setSpellState] = useState(null);
  const askSpelling = useCallback((item) => new Promise((resolve) => setSpellState({ ...item, resolve })), []);
  const closeSpell = (v) => { spellState.resolve(v); setSpellState(null); };

  return (
    <UiContext.Provider value={{ notify, confirm, askSpelling }}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}${t.action ? ' toast-has-action' : ''}`}>
            {t.text}
            {t.action && <button type="button" className="toast-action" onClick={() => { setToasts((ts) => ts.filter((x) => x.id !== t.id)); t.action.onClick(); }}>{t.action.label}</button>}
          </div>
        ))}
      </div>
      {confirmState && (
        <ConfirmDialog state={confirmState} onClose={close} />
      )}
      {spellState && (
        <Modal title="¿Está bien escrito?" onClose={() => closeSpell(null)} width={460} guard={false}>
          <p className="spell-field">{spellState.label}: <span className="spell-value">{spellState.before}<mark>{spellState.word}</mark>{spellState.after}</span></p>
          <p>Puede haber un error de tipeo. ¿Quisiste decir <strong>«{spellState.suggestion}»</strong>?</p>
          <div className="modal-actions">
            <button className="btn" onClick={() => closeSpell('keep')}>Dejar «{spellState.word}»</button>
            <button className="btn btn-primary" onClick={() => closeSpell('fix')} autoFocus>Corregir a «{spellState.suggestion}»</button>
          </div>
        </Modal>
      )}
    </UiContext.Provider>
  );
}
export const useUi = () => useContext(UiContext);

const normalize = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
function ConfirmDialog({ state, onClose }) {
  const [typed, setTyped] = useState('');
  const needs = state.typeToConfirm;
  const ok = !needs || normalize(typed) === normalize(needs);
  return (
    <Modal title="Confirmar" onClose={() => onClose(false)} width={needs ? 480 : state.altLabel ? 520 : 420} guard={false}>
      {/* el texto largo se desplaza dentro del aviso: los botones quedan siempre a la vista */}
      <div className="confirm-message"><p style={{ whiteSpace: 'pre-line' }}>{state.message}</p></div>
      {needs && (
        <label className="field confirm-type">
          <span className="field-label">Para confirmar, escribí <strong>{needs}</strong></span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus aria-label="Texto de confirmación" />
        </label>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={() => onClose(false)} autoFocus={state.danger && !needs}>Cancelar</button>
        {state.altLabel && <button className="btn" onClick={() => onClose('alt')}>{state.altLabel}</button>}
        <button className={`btn ${state.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => onClose(true)} disabled={!ok} autoFocus={!state.danger}>
          {state.okLabel}
        </button>
      </div>
    </Modal>
  );
}

// Ejecuta una acción mostrando el error como aviso; devuelve true si salió bien.
export function useAction() {
  const { notify } = useUi();
  return useCallback(async (fn, okMessage) => {
    try {
      const r = await fn();
      if (okMessage) notify(okMessage);
      return r === undefined ? true : r;
    } catch (e) {
      notify(e.message, 'error');
      return false;
    }
  }, [notify]);
}

// Eliminar con aviso de consecuencias y «Deshacer» durante 8 segundos (inscripciones a exámenes, seminarios y torneos).
// question: «¿Eliminar…?»; consequences: lo que se borra además (p. ej. pagos o la graduación); run: la llamada que
// elimina y devuelve { undo }; done: el aviso al terminar; onChanged: se llama al eliminar y al deshacer.
export function useUndoableDelete() {
  const { confirm, notify } = useUi();
  const act = useAction();
  return useCallback(async ({ question, consequences = [], run, done, onChanged }) => {
    const also = consequences.filter(Boolean);
    const msg = `${question}${also.length ? `\n\nTambién se eliminan ${also.join(' y ')}.` : ''}`
      + '\n\nEs una eliminación definitiva: no se puede revertir. Solo vas a poder deshacerla durante 8 segundos, desde el aviso que aparece abajo.';
    if (!(await confirm(msg, { okLabel: 'Eliminar', danger: true }))) return false;
    const r = await act(run);
    if (!r) return false;
    onChanged?.();
    notify(done, 'ok', r.undo ? { action: { label: 'Deshacer', onClick: async () => {
      if (await act(() => call('restoreDeleted', r.undo), 'Se deshizo la eliminación')) onChanged?.();
    } } } : {});
    return true;
  }, [confirm, notify, act]);
}

// Carga datos y permite recargarlos. Se recarga sola cuando cualquier parte de la app modifica datos.
export function useData(loader, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);
  const version = useSyncExternalStore(subscribe, dataVersion);
  // Varias señales seguidas (el aviso general de cambios y una recarga pedida a mano después de guardar) se juntan en
  // una sola consulta: se espera al próximo ciclo y, si llegó otra señal antes, se cancela la anterior.
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      loader().then((d) => alive && (setData(d), setError(null))).catch((e) => alive && setError(e.message));
    }, 0);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, version]);
  return [data, () => setTick((t) => t + 1), error];
}

// ---------- Componentes ----------
// Pila de ventanas abiertas: Escape cierra solo la de más arriba.
const modalStack = [];

// Confirmación de cierre: si se escribió o cambió algo en la ventana (no en otra ventana abierta encima), cerrarla
// con clic afuera, Escape o la × pregunta antes de descartar. Los botones «Cancelar» de cada formulario cierran directo.
// Solo cuentan los campos dentro de un <form>; los que tienen data-nodirty (o están en .toolbar / .search) no. guard={false} lo desactiva.
export function Modal({ title, children, onClose, width = 640, guard = true }) {
  const ui = useContext(UiContext);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const boxRef = useRef(null);
  const dirty = useRef(false);
  const asking = useRef(false);
  const markDirty = (e) => {
    const t = e.target;
    // solo cuentan los campos de un formulario (los controles que guardan al instante, como el resultado de un
    // examen o la foto del alumno, no están en un <form>); buscadores y filtros tampoco
    if (!guard || !t?.closest || !t.closest('form') || t.closest('[data-nodirty], .toolbar, .search')) return;
    if (t.closest?.('.modal') !== boxRef.current) return; // cambio en otra ventana abierta encima
    dirty.current = true;
  };
  const requestClose = async () => {
    if (asking.current) return;
    if (guard && dirty.current && ui) {
      asking.current = true;
      const ok = await ui.confirm('Hay datos cargados sin guardar en esta ventana.\n\n¿Cerrarla y descartarlos?', { okLabel: 'Descartar y cerrar', danger: true });
      asking.current = false;
      if (!ok) return;
    }
    closeRef.current();
  };
  const requestRef = useRef(requestClose);
  requestRef.current = requestClose;
  // Un formulario que guarda y sigue abierto («Inscribir y seguir») avisa con markClean que ya no hay cambios pendientes.
  useEffect(() => {
    const el = boxRef.current;
    const clean = (e) => { if (e.target.closest?.('.modal') === el) dirty.current = false; };
    el?.addEventListener('modalclean', clean);
    return () => el?.removeEventListener('modalclean', clean);
  }, []);
  useEffect(() => {
    const token = {};
    modalStack.push(token);
    const onKey = (e) => {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === token) { e.stopImmediatePropagation(); requestRef.current(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); modalStack.splice(modalStack.indexOf(token), 1); };
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
      <div className="modal" ref={boxRef} style={{ width }} role="dialog" aria-label={title} onInput={markDirty} onChange={markDirty}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={requestClose} aria-label="Cerrar">×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

// Avisa a la ventana que contiene a el (p. ej. el <form>) que lo cargado ya se guardó.
export const markClean = (el) => el?.dispatchEvent(new Event('modalclean', { bubbles: true }));

export function Field({ label, children, full, hint }) {
  return (
    <label className={`field ${full ? 'field-full' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      <div className="page-actions" id="page-actions">{children}</div>
    </div>
  );
}

// Clic en una fila que abre algo (registrar un pago, editar…), salvo que el clic sea en un botón, casilla, enlace o
// campo de esa fila. La fila lleva className="row-click" (se resalta al pasar el mouse, como table-hover).
export const rowClick = (fn) => (e) => { if (e.target.closest('button, input, select, textarea, a, label')) return; fn(); };

// El botón principal de una solapa (p. ej. «+ Programar examen»): se muestra arriba a la derecha, en el encabezado de la
// página, en el mismo lugar que el de las páginas sin solapas («+ Nuevo alumno», «+ Registrar pago»…).
export function PageAction({ children }) {
  const [el, setEl] = useState(null);
  useEffect(() => { setEl(document.getElementById('page-actions')); }, []);
  return el ? createPortal(children, el) : null;
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

// Interruptor de dos estados (p. ej. Activo / Inactivo). onChange recibe el valor pedido; quien lo usa decide si
// pide confirmación antes de cambiarlo (el switch solo refleja `checked`).
export function Switch({ checked, onChange, label, hint }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span className="switch__track" aria-hidden><span className="switch__thumb" /></span>
      <span className="switch__label">{label}</span>
      {hint && <span className="switch__hint">{hint}</span>}
    </button>
  );
}

export function Badge({ children, tone = 'neutral' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
// Etiqueta que además es un botón (p. ej. «Pendiente ›» abre el registro del pago). Se distingue por la flechita y el
// realce al pasar el mouse; label = descripción para lectores de pantalla.
export function BadgeButton({ children, tone = 'neutral', onClick, label }) {
  return <button type="button" className={`badge badge-${tone} badge-btn`} onClick={onClick} aria-label={label}>{children} <span aria-hidden>›</span></button>;
}

// Estado del pago de algo que se cobra (cuota de un mes, examen, seminario, torneo, pedido): los mismos nombres y
// colores en toda la app — Pagado, Exento (saldado sin cobrar), Pago parcial y Pendiente. Si se debe y hay onPay, la
// etiqueta es el botón para registrar el pago. Muestra solo el estado: el monto va al lado, donde corresponda.
export function payStatusLabel({ due, paid = 0, exempt = 0 }) {
  if (due > 0) return paid + exempt > 0 ? 'Pago parcial' : 'Pendiente';
  return paid > 0 || !(exempt > 0) ? 'Pagado' : 'Exento';
}
export const PAY_TONES = { Pagado: 'ok', Exento: 'exempt', 'Pago parcial': 'warn', Pendiente: 'danger' };
export function PayStatus({ due, paid = 0, exempt = 0, onPay, label = 'Registrar pago' }) {
  const text = payStatusLabel({ due, paid, exempt });
  return due > 0 && onPay ? <BadgeButton tone={PAY_TONES[text]} onClick={onPay} label={label}>{text}</BadgeButton> : <Badge tone={PAY_TONES[text]}>{text}</Badge>;
}

export function Loading({ error }) {
  return <div className="empty">{error ? `Error: ${error}` : 'Cargando…'}</div>;
}

// Campo de contraseña con la opción «Mostrar contraseña», para verificar lo que se escribe.
export function PasswordInput({ className, ...props }) {
  const [show, setShow] = useState(false);
  return (
    <span className={`password-input ${className || ''}`}>
      <input {...props} type={show ? 'text' : 'password'} />
      <label className="password-show">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Mostrar contraseña
      </label>
    </span>
  );
}

// Valor que se actualiza recién cuando deja de cambiar durante ms milisegundos (p. ej. lo que se escribe en un
// buscador o en el monto de un pago): evita una consulta por cada tecla.
export function useDebounced(value, ms = 200) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

// Para formularios: estado + setter por campo.
export function useForm(initial) {
  const [values, setValues] = useState(initial);
  const bind = (name) => ({
    value: values[name] ?? '',
    onChange: (e) => setValues((v) => ({ ...v, [name]: e.target.value })),
  });
  return [values, setValues, bind];
}
