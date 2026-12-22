import React, { useState } from 'react';
import { backup, call, dataVersion, notifyChange, subscribe } from '../api.js';
import { useApp } from '../App.jsx';
import { Field, Modal, PageHeader, PasswordInput, useAction, useData, useForm, useUi } from '../components/ui.jsx';
import { fmtDate } from '../util.js';
import { UpdatesSection } from '../components/Updates.jsx';

export default function Configuracion() {
  const { settings, reloadSettings } = useApp();
  const { notify, confirm } = useUi();
  const act = useAction();
  const [values, setValues, bind] = useForm({ ...settings, monthlyFee: '' });
  const [instructors] = useData(() => call('listInstructors'));
  // Cuota vigente: se carga aparte (no es un ajuste de texto) y se guarda junto con el resto de la sección.
  React.useEffect(() => { call('currentFee').then((v) => setValues((x) => ({ ...x, monthlyFee: v ?? '' }))); }, []);

  const save = async (e) => {
    e.preventDefault();
    // Solo los campos de este formulario (las escalas se guardan en su propia sección).
    const { schoolName, multiDisciplineDiscount, defaultInstructorId, monthlyFee } = values;
    if (await act(() => call('saveSettings', { schoolName, multiDisciplineDiscount, defaultInstructorId: defaultInstructorId ?? '', monthlyFee: Number(monthlyFee) }), 'Configuración guardada')) reloadSettings();
  };
  // Restaurar: primero se elige la copia y se muestra qué tiene comparado con los datos actuales; después se confirma.
  const doImport = async () => {
    const picked = await backup.pick();
    if (picked.error) { notify(picked.error, 'error'); return; }
    if (picked.canceled) return;
    const { chosen, current } = picked.data;
    const n = (x) => Number(x || 0).toLocaleString('es-AR');
    const d = (x) => (x ? fmtDate(x) : '—');
    const summary = (x) => `${n(x.students)} alumnos (${n(x.activeStudents)} activos) · ${x.payments ? `${n(x.payments)} pagos, el último del ${d(x.lastPayment)}` : 'sin pagos'} · ${x.lastAttendance ? `última asistencia ${d(x.lastAttendance)}` : 'sin asistencia cargada'}`;
    const lastOf = (x) => [x.lastPayment, x.lastAttendance].filter(Boolean).sort().pop() || '';
    const older = lastOf(chosen) < lastOf(current);
    const msg = `Vas a reemplazar TODOS los datos actuales por los de esta copia.\n\n`
      + `Copia elegida («${chosen.name}», guardada el ${new Date(chosen.savedAt).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}):\n${summary(chosen)}\n\n`
      + `Datos actuales:\n${summary(current)}\n\n`
      + (older ? `⚠ La copia es más vieja que los datos actuales: se pierde lo cargado después del ${d(lastOf(chosen))}.\n\n` : '')
      + 'Antes de reemplazar se guardan los datos actuales: si te equivocás, podés deshacer la restauración desde esta misma sección.';
    if (!(await confirm(msg, { okLabel: 'Restaurar esta copia', danger: true }))) return;
    const r = await backup.apply(picked.data.path);
    if (r.error) notify(r.error, 'error');
    else { notify('Copia restaurada'); await reloadSettings(); }
  };

  return (
    <>
      <PageHeader title="Configuración" />
      <form className="card form-grid" onSubmit={save}>
        <h2 className="field-full">Escuela</h2>
        <Field label="Nombre de la escuela"><input {...bind('schoolName')} required /></Field>
        <Field label="Cuota mensual por disciplina ($)" hint="Todas las disciplinas cuestan lo mismo. Un cambio rige desde el mes actual">
          <input type="number" min="1" step="0.01" {...bind('monthlyFee')} required />
        </Field>
        <Field label="Descuento por 2 o más disciplinas (%)" hint="Se aplica sobre el total de la cuota">
          <input type="number" min="0" max="100" step="1" {...bind('multiDisciplineDiscount')} />
        </Field>
        <Field label="Instructor por defecto" hint="Viene elegido al crear una clase nueva">
          <select {...bind('defaultInstructorId')}>
            <option value="">Ninguno</option>
            {(instructors || []).map((i) => <option key={i.id} value={i.id}>{i.first_name} {i.last_name}</option>)}
          </select>
        </Field>
        <div className="modal-actions field-full"><button className="btn btn-primary">Guardar</button></div>
      </form>

      <GradeScales />
      <AdminPassword />
      <LimitedPassword />

      <Backups onRestore={doImport} />
      <MailAccount />
      <UpdatesSection />
    </>
  );
}

// Escala de grados/fajas de cada disciplina, en orden, con el % de la cuota que cuesta rendir cada nivel.
function GradeScales() {
  const { settings } = useApp();
  const act = useAction();
  const [scales, setScales] = useState(null);
  const [disc, setDisc] = useState('');
  const [dirty, setDirty] = useState(false);
  const load = () => call('gradeScales').then((sc) => { setScales(sc); setDisc((d) => d || Object.keys(sc)[0] || ''); setDirty(false); });
  React.useEffect(() => { load(); }, []);
  // Arrastrar y soltar (ver moveTo): estado declarado antes del return anticipado (regla de los hooks).
  const [grab, setGrab] = useState(null);   // fila tomada desde el asa (habilita el arrastre)
  const [drag, setDrag] = useState(null);   // { from, over }
  if (!scales) return null;
  const names = Object.keys(scales);
  const list = scales[disc] || [];
  const setList = (l) => { setScales((x) => ({ ...x, [disc]: l })); setDirty(true); };
  const update = (i, k, v) => setList(list.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const move = (i, d) => { const l = [...list]; [l[i], l[i + d]] = [l[i + d], l[i]]; setList(l); };
  // Arrastrar y soltar: se toma la fila desde el asa (⠿) y se suelta sobre la posición nueva.
  const moveTo = (from, to) => { if (from === to) return; const l = [...list]; const [r] = l.splice(from, 1); l.splice(to, 0, r); setList(l); };
  const endDrag = () => { setDrag(null); setGrab(null); };
  const save = async () => { if (await act(() => call('saveGradeScales', scales), 'Escalas guardadas')) load(); };

  return (
    <section className="card">
      <div className="attendance-head">
        <h2 style={{ margin: 0 }}>Grados por disciplina</h2>
        <button className="btn btn-sm btn-primary" onClick={save} disabled={!dirty}>Guardar escalas</button>
      </div>
      <p className="muted">Cada disciplina tiene su escala, del primer nivel al último (para cambiar el orden, arrastrá la fila desde ⠿ o usá las flechas): con este orden se calcula qué faja le toca rendir a cada alumno. El primer nivel cuesta un % de la cuota; cada nivel siguiente cuesta el valor del último examen que rindió el alumno más el % de aumento indicado.</p>
      {names.length === 0 ? <p className="muted">Todavía no hay disciplinas cargadas en las clases.</p> : (
        <>
          <div className="segmented scale-tabs">
            {names.map((d) => <button key={d} className={d === disc ? 'active' : ''} onClick={() => setDisc(d)}>{d}</button>)}
          </div>
          <table className="table scale-table" data-nosort>
            <thead><tr><th style={{ width: 56 }}>#</th><th>Grado / faja</th><th className="right" style={{ width: 260 }}>Costo del examen</th><th style={{ width: 120 }} /></tr></thead>
            <tbody>
              {list.map((r, i) => (
                <tr key={i} draggable={grab === i}
                  className={drag && drag.over === i && drag.from !== i ? (drag.from < i ? 'drop-below' : 'drop-above') : drag && drag.from === i ? 'dragging' : ''}
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); setDrag({ from: i, over: i }); }}
                  onDragOver={(e) => { if (!drag) return; e.preventDefault(); if (drag.over !== i) setDrag({ ...drag, over: i }); }}
                  onDrop={(e) => { e.preventDefault(); if (drag) moveTo(drag.from, i); endDrag(); }}
                  onDragEnd={endDrag}>
                  <td className="muted nowrap"><span className="drag-handle" title="Arrastrar para cambiar el orden" aria-hidden="true"
                    onMouseDown={() => setGrab(i)} onMouseUp={() => { if (!drag) setGrab(null); }}>⠿</span> {i + 1}</td>
                  <td><input value={r.rank} onChange={(e) => update(i, 'rank', e.target.value)} aria-label={`Nivel ${i + 1}`} /></td>
                  <td className="right nowrap">
                    {i > 0 && <span className="muted small">examen anterior + </span>}
                    <input className="pct" type="number" min={i === 0 ? 1 : 0} step="1" value={r.pct} onChange={(e) => update(i, 'pct', e.target.value)} aria-label={`Porcentaje de ${r.rank}`} /> %
                    {i === 0 && <span className="muted small"> de la cuota</span>}
                  </td>
                  <td className="right nowrap">
                    <button className="icon-btn" title="Subir" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                    <button className="icon-btn" title="Bajar" disabled={i === list.length - 1} onClick={() => move(i, 1)}>↓</button>
                    <button className="icon-btn" title="Quitar" onClick={() => setList(list.filter((_, j) => j !== i))}>×</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="page-actions" style={{ justifyContent: 'space-between', marginTop: 10 }}>
            <button className="btn btn-sm" onClick={() => setList([...list, { rank: '', pct: list.length ? 30 : 100 }])}>+ Agregar nivel</button>
            {dirty && <span className="muted small">Hay cambios sin guardar</span>}
          </div>
        </>
      )}
      <span className="muted small">Ejemplo con una cuota de $37.000: el primer nivel (100%) cuesta $37.000; el siguiente (+30%), $48.100 → se cobra $48.000; el otro (+30% sobre $48.000), $62.400 → $62.000. Siempre se redondea al múltiplo de mil más cercano.</span>
    </section>
  );
}

// Contraseña de Reportes y Configuración.
function AdminPassword() {
  const act = useAction();
  const [values, setValues, bind] = useForm({ current: '', next: '', repeat: '' });
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    if (values.next !== values.repeat) { setError('Las contraseñas nuevas no coinciden'); return; }
    setError('');
    if (await act(() => call('changeAdminPassword', { current: values.current, next: values.next }), 'Contraseña cambiada')) {
      setValues({ current: '', next: '', repeat: '' });
    }
  };
  return (
    <form className="card form-grid" onSubmit={save}>
      <h2 className="field-full" style={{ marginBottom: 0 }}>Contraseña general</h2>
      <p className="field-full muted" style={{ margin: 0 }}>Da acceso a todo el sistema. Se pide al abrir la app y, desde el acceso limitado, para pasar al completo.</p>
      <Field label="Contraseña actual"><PasswordInput {...bind('current')} required /></Field>
      <div />
      <Field label="Nueva contraseña"><PasswordInput {...bind('next')} required minLength={4} /></Field>
      <Field label="Repetir la nueva"><PasswordInput {...bind('repeat')} required /></Field>
      {error && <p className="field-full text-danger small">{error}</p>}
      <div className="modal-actions field-full"><button className="btn btn-primary">Cambiar contraseña</button></div>
    </form>
  );
}

// Contraseña de acceso limitado: al abrir la app con ella solo se ve Inicio. Para cambiarla se pide la general.
function LimitedPassword() {
  const act = useAction();
  const [values, setValues, bind] = useForm({ admin: '', next: '', repeat: '' });
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    if (values.next !== values.repeat) { setError('Las contraseñas nuevas no coinciden'); return; }
    setError('');
    if (await act(() => call('changeLimitedPassword', { admin: values.admin, next: values.next }), 'Contraseña de acceso limitado cambiada')) {
      setValues({ admin: '', next: '', repeat: '' });
    }
  };
  return (
    <form className="card form-grid" onSubmit={save}>
      <h2 className="field-full" style={{ marginBottom: 0 }}>Contraseña de acceso limitado</h2>
      <p className="field-full muted" style={{ margin: 0 }}>Al abrir el sistema con esta contraseña se ven Inicio, Clases y horarios, Asistencia, Exámenes, Seminarios, Torneos y Compras (no Alumnos, Pagos, Reportes ni Configuración). Para ir a esas se pide la contraseña general. La inicial es «meihua».</p>
      <Field label="Contraseña general"><PasswordInput {...bind('admin')} required /></Field>
      <div />
      <Field label="Nueva contraseña de acceso limitado"><PasswordInput {...bind('next')} required minLength={4} /></Field>
      <Field label="Repetir la nueva"><PasswordInput {...bind('repeat')} required /></Field>
      {error && <p className="field-full text-danger small">{error}</p>}
      <div className="modal-actions field-full"><button className="btn btn-primary">Cambiar contraseña</button></div>
    </form>
  );
}

// ---------- Copias de seguridad ----------
// Configuración de mails; se recarga cuando cualquier parte de la app guarda cambios.
function useMailConfig() {
  const [cfg, setCfg] = useState(null);
  const version = React.useSyncExternalStore(subscribe, dataVersion);
  const load = () => window.backend.mailConfig().then((r) => setCfg(r.data));
  React.useEffect(() => { load(); }, [version]);
  return [cfg, load];
}

// «Deshacer la restauración»: vuelve a los datos que había antes de la última restauración.
function RestoreUndo() {
  const { confirm, notify } = useUi();
  const { reloadSettings } = useApp();
  const version = React.useSyncExternalStore(subscribe, dataVersion);
  const [info, setInfo] = useState(null);
  React.useEffect(() => { backup.undoInfo().then((r) => setInfo(r.data || null)); }, [version]);
  if (!info) return null;
  const at = new Date(info.at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  const undo = async () => {
    if (!(await confirm(`¿Deshacer la restauración del ${at}?\n\nSe vuelve a los datos que había justo antes de restaurar. Lo cargado después de restaurar se pierde (queda guardado aparte, por las dudas).`, { okLabel: 'Deshacer la restauración', danger: true }))) return;
    const r = await backup.undo();
    if (r.error) notify(r.error, 'error');
    else { notify('Se deshizo la restauración'); await reloadSettings(); }
  };
  return (
    <p className="small restore-undo">Última restauración de una copia: {at}. <button type="button" className="btn-link" onClick={undo}>Deshacer la restauración</button></p>
  );
}

function Backups({ onRestore }) {
  const [cfg, reload] = useMailConfig();
  const [open, setOpen] = useState(false);
  if (!cfg) return null;
  const fmtAt = (iso) => (iso ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '');
  const label = (p) => (p ? `${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}` : '');
  return (
    <section className="card">
      <h2>Copias de seguridad</h2>
      <p className="muted">Todos los datos se guardan en esta computadora. Además de las copias manuales, la app hace sola una <b>copia semanal</b>: al abrir el programa guarda la copia de ese día de la semana (lunes, martes…) en esta computadora y en Google Drive, y pisa la del mismo día de la semana anterior, así nunca hay más de 7. El último día de cada mes envía además una copia por mail (si ese día no se abre, lo hace apenas se abra).</p>
      <div className="backup-status">
        <div>
          <strong>Mail mensual a {cfg.backupEmail}:</strong>{' '}
          {!cfg.smtpPassSet ? <span className="text-warn">en pausa: falta la contraseña de la cuenta de envío (más abajo). Cuando se cargue, se envía la copia pendiente.</span>
            : cfg.autoBackupError ? <span className="text-danger">no se pudo enviar. {cfg.autoBackupError}</span>
            : cfg.autoBackupLastAt ? <span className="text-ok">última copia enviada: {label(cfg.autoBackupLastSent)} ({fmtAt(cfg.autoBackupLastAt)})</span>
            : <span className="muted">todavía no hubo envíos automáticos.</span>}
        </div>
        <div>
          <strong>Copia semanal en esta computadora:</strong>{' '}
          {cfg.weeklyLocalError ? <span className="text-danger">no se pudo guardar. {cfg.weeklyLocalError}</span>
            : cfg.weeklyLocalAt ? <span className="text-ok">última del {fmtAt(cfg.weeklyLocalAt)}</span>
            : <span className="muted">se hace la próxima vez que se abra el programa.</span>}
          {' '}<span className="muted small">({cfg.localDir})</span>{' '}
          <button type="button" className="btn-link" onClick={() => backup.openLocal()}>Abrir carpeta</button>
        </div>
        <div>
          <strong>Copia semanal en Google Drive:</strong>{' '}
          {!cfg.syncFolder ? <span className="muted">sin carpeta elegida.</span>
            : cfg.autoDriveError ? <span className="text-danger">no se pudo actualizar. {cfg.autoDriveError}</span>
            : !cfg.syncFolderOk ? <span className="text-danger">no se encuentra la carpeta. ¿Está abierto Google Drive para escritorio?</span>
            : <span className="text-ok">{cfg.autoDriveLastAt ? `última del ${fmtAt(cfg.autoDriveLastAt)}` : 'carpeta elegida'}</span>}
        </div>
      </div>
      <div className="page-actions" style={{ justifyContent: 'flex-start' }}>
        <button className="btn btn-primary" onClick={() => setOpen(true)}>Guardar copia de seguridad…</button>
        <button className="btn" onClick={onRestore}>Restaurar una copia…</button>
      </div>
      <RestoreUndo />
      <DriveFolder cfg={cfg} />
      {open && <BackupDialog cfg={cfg} onClose={() => { setOpen(false); reload(); }} />}
    </section>
  );
}

// Carpeta sincronizada con Google Drive para escritorio: la app guarda ahí la copia semanal (un archivo por día de la semana).
function DriveFolder({ cfg }) {
  const { notify, confirm } = useUi();
  const choose = async () => {
    const r = await window.backend.chooseDriveFolder();
    if (r.canceled) return;
    notifyChange();
    notify(r.error ? r.error : 'Listo: la copia se guardó en la carpeta de Google Drive', r.error ? 'error' : 'ok');
  };
  const clear = async () => {
    if (await confirm('¿Dejar de guardar la copia en Google Drive? Los archivos que ya están en Drive no se borran.', { okLabel: 'Dejar de guardar' })) {
      await window.backend.clearDriveFolder(); notifyChange();
    }
  };
  return (
    <div className="drive-box">
      <h3>Google Drive</h3>
      {cfg.syncFolder ? (
        <p>Se guarda la copia semanal en <code>{cfg.syncFolder}</code>: un archivo por día de la semana («Mei Hua - copia lunes.sqlite», etc.), que se pisa a la semana siguiente. Google Drive los sube solos.</p>
      ) : (
        <p className="muted">Instalá <b>Google Drive para escritorio</b> en esta computadora, iniciá sesión y elegí una carpeta dentro de «Mi unidad» (por ejemplo <code>G:\Mi unidad\Mei Hua</code>). La app va a guardar ahí la copia semanal: un archivo por día de la semana, como mucho 7.</p>
      )}
      <div className="page-actions" style={{ justifyContent: 'flex-start' }}>
        <button className="btn btn-sm" onClick={choose}>{cfg.syncFolder ? 'Cambiar carpeta…' : 'Elegir carpeta de Google Drive…'}</button>
        {cfg.syncFolder && <button className="btn btn-sm btn-ghost-danger" onClick={clear}>Dejar de guardar en Drive</button>}
      </div>
    </div>
  );
}

function BackupDialog({ cfg, onClose }) {
  const { notify } = useUi();
  const [email, setEmail] = useState(cfg.smtpPassSet);
  const [to, setTo] = useState(cfg.backupEmail);
  const [desktop, setDesktop] = useState(true);
  const [drive, setDrive] = useState(!!cfg.syncFolder);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const r = (await window.backend.runBackup({ email, to: to.trim(), desktop, drive })).data;
    setBusy(false);
    notifyChange();
    if (r.desktop) notify(r.desktop.ok ? `Copia guardada en el escritorio, en la carpeta «${r.desktop.folder}»` : `No se pudo guardar en el escritorio: ${r.desktop.error}`, r.desktop.ok ? 'ok' : 'error');
    if (r.email) notify(r.email.ok ? `Copia enviada a ${r.email.to}` : r.email.error, r.email.ok ? 'ok' : 'error');
    if (r.drive) notify(r.drive.ok ? 'Copia de hoy actualizada en Google Drive' : `No se pudo guardar en Google Drive: ${r.drive.error}`, r.drive.ok ? 'ok' : 'error');
    if ([r.desktop, r.email, r.drive].every((x) => !x || x.ok)) onClose();
  };
  return (
    <Modal title="Guardar copia de seguridad" onClose={onClose} width={520}>
      <form onSubmit={submit} className="backup-form">
        <label className="check"><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> <span><strong>Enviar por mail</strong></span></label>
        {email && (
          <div className="field backup-to">
            <input type="email" value={to} onChange={(e) => setTo(e.target.value)} required aria-label="Enviar a" />
            {!cfg.smtpPassSet && <span className="field-hint text-warn">El envío por mail está en pausa: falta la contraseña de la cuenta de envío (Configuración › Cuenta para enviar mails).</span>}
          </div>
        )}
        <label className="check"><input type="checkbox" checked={desktop} onChange={(e) => setDesktop(e.target.checked)} /> <span><strong>Guardar en el escritorio</strong> <span className="muted small">(en la carpeta «Mei Hua - copias de seguridad»)</span></span></label>
        {cfg.syncFolder && <label className="check"><input type="checkbox" checked={drive} onChange={(e) => setDrive(e.target.checked)} /> <span><strong>Actualizar la copia de hoy en Google Drive</strong></span></label>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={busy || (!email && !desktop && !drive)}>{busy ? 'Guardando…' : 'Guardar copia'}</button>
        </div>
      </form>
    </Modal>
  );
}

// Cuenta desde la que la app envía los mails (Gmail u Outlook/Hotmail con contraseña de aplicación).
function MailAccount() {
  const { notify } = useUi();
  const [cfg, reload] = useMailConfig();
  const [values, setValues] = useState(null);
  const [busy, setBusy] = useState(false);
  React.useEffect(() => { if (cfg && !values) setValues({ ...cfg, smtpPass: '' }); }, [cfg]);
  if (!values) return null;
  const set = (k, v) => setValues((x) => ({ ...x, [k]: v }));
  const preset = (k) => { const p = cfg.presets[k]; setValues((x) => ({ ...x, smtpHost: p.host, smtpPort: p.port })); };
  const save = async (e) => {
    e && e.preventDefault();
    const r = await window.backend.saveMailConfig(values);
    if (r.error) { notify(r.error, 'error'); return false; }
    notify('Cuenta de envío guardada'); setValues((x) => ({ ...x, smtpPass: '' })); notifyChange();
    return true;
  };
  const test = async () => {
    setBusy(true);
    if (await save()) {
      const r = await window.backend.testMail({ to: values.backupEmail });
      notify(r.error ? r.error : `Mail de prueba enviado a ${values.backupEmail}`, r.error ? 'error' : 'ok');
    }
    setBusy(false);
  };
  return (
    <form className="card form-grid" onSubmit={save}>
      <h2 className="field-full" style={{ marginBottom: 0 }}>Cuenta para enviar mails</h2>
      <p className="field-full muted" style={{ margin: 0 }}>La app envía las copias desde esta casilla. Hay que cargar una «contraseña de aplicación» generada en la configuración de seguridad de la cuenta (no la contraseña habitual). Mientras no esté, el envío por mail queda en pausa.</p>
      <Field label="Enviar las copias a" full><input type="email" value={values.backupEmail} onChange={(e) => set('backupEmail', e.target.value)} required /></Field>
      <div className="field field-full">
        <span className="field-label">Tipo de cuenta de envío</span>
        <div className="page-actions" style={{ justifyContent: 'flex-start' }}>
          <button type="button" className="btn btn-sm" onClick={() => preset('gmail')}>Gmail</button>
          <button type="button" className="btn btn-sm" onClick={() => preset('outlook')}>Outlook / Hotmail</button>
        </div>
      </div>
      <Field label="Servidor"><input value={values.smtpHost} onChange={(e) => set('smtpHost', e.target.value)} placeholder="smtp.gmail.com" /></Field>
      <Field label="Puerto"><input type="number" value={values.smtpPort} onChange={(e) => set('smtpPort', e.target.value)} placeholder="465" /></Field>
      <Field label="Casilla de envío (usuario)"><input type="email" value={values.smtpUser} onChange={(e) => set('smtpUser', e.target.value)} placeholder="escuela@gmail.com" /></Field>
      <Field label="Contraseña de aplicación" hint={cfg.smtpPassSet ? 'Ya hay una guardada (cifrada). Escribí otra solo para cambiarla.' : undefined}>
        <PasswordInput value={values.smtpPass} onChange={(e) => set('smtpPass', e.target.value)} placeholder={cfg.smtpPassSet ? '••••••••' : ''} autoComplete="new-password" />
      </Field>
      <div className="modal-actions field-full">
        <button type="button" className="btn" onClick={test} disabled={busy}>{busy ? 'Enviando…' : 'Guardar y enviar mail de prueba'}</button>
        <button className="btn btn-primary">Guardar</button>
      </div>
    </form>
  );
}
