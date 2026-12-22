import React, { createContext, useContext, useEffect, useState } from 'react';
import NavIcon from './components/NavIcon.jsx';
import { Modal, PasswordInput, UiProvider, useUi } from './components/ui.jsx';
import { call, notifyChange } from './api.js';
import logo from './assets/logo.png';
import Inicio from './pages/Inicio.jsx';
import Alumnos from './pages/Alumnos.jsx';
import Clases from './pages/Clases.jsx';
import Asistencia from './pages/Asistencia.jsx';
import Pagos from './pages/Pagos.jsx';
import Examenes from './pages/Examenes.jsx';
import Seminarios from './pages/Seminarios.jsx';
import Torneos from './pages/Torneos.jsx';
import Merch from './pages/Merch.jsx';
import Reportes from './pages/Reportes.jsx';
import Configuracion from './pages/Configuracion.jsx';
import { UpdateBanner } from './components/Updates.jsx';

const PAGES = [
  { key: 'inicio', label: 'Inicio', Component: Inicio },
  { key: 'alumnos', label: 'Alumnos', Component: Alumnos },
  { key: 'clases', label: 'Clases y horarios', Component: Clases },
  { key: 'asistencia', label: 'Asistencia', Component: Asistencia },
  { key: 'pagos', label: 'Pagos', Component: Pagos },
  { key: 'examenes', label: 'Exámenes', Component: Examenes },
  { key: 'seminarios', label: 'Seminarios', Component: Seminarios },
  { key: 'torneos', label: 'Torneos', Component: Torneos },
  { key: 'merch', label: 'Compras', Component: Merch },
  { key: 'reportes', label: 'Reportes', Component: Reportes },
  { key: 'config', label: 'Configuración', Component: Configuracion },
];

// Secciones del acceso limitado (contraseña de acceso limitado): todo menos Alumnos, Pagos, Reportes y Configuración.
const LIMITED_PAGES = ['inicio', 'clases', 'asistencia', 'examenes', 'seminarios', 'torneos', 'merch'];

const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

export default function App() {
  const [page, setPage] = useState('inicio');
  const [settings, setSettings] = useState(null);
  // Cambia de sección y, opcionalmente, le pasa un parámetro (p. ej. la clase a la que se va a tomar asistencia).
  const [params, setParams] = useState(null);

  const reloadSettings = () => call('publicSettings').then(setSettings);
  useEffect(() => { reloadSettings(); }, []);

  // Con la contraseña general se entra a todo (Reportes y Configuración incluidas, sin volver a pedirla).
  // Con la de acceso limitado, solo a LIMITED_PAGES: ir a otra sección pide la contraseña general.
  const [asking, setAsking] = useState(null); // { key, p, full } que espera la contraseña general
  // Modo de ingreso: 'full' (contraseña general) o 'limited' (contraseña de acceso limitado).
  const [mode, setMode] = useState(null);
  const go = (key, p = null) => {
    // en modo limitado, ir a una sección que no está habilitada pide la contraseña general (y pasa a modo completo)
    if (mode === 'limited' && !LIMITED_PAGES.includes(key)) { setAsking({ key, p, full: true }); return; }
    setParams(p); setPage(key);
  };
  // el modo queda registrado en el historial de cambios de pagos
  useEffect(() => { if (mode) call('setSessionMode', mode).catch(() => {}); }, [mode]);
  const unlock = () => {
    setMode('full');
    if (asking.key) { setParams(asking.p); setPage(asking.key); }
    setAsking(null);
  };
  const toLimited = () => { setMode('limited'); setParams(null); setPage('inicio'); };
  const current = PAGES.find((p) => p.key === page);

  if (!settings) return null;
  if (!mode) return <UiProvider><LoginScreen schoolName={settings.schoolName} onOk={(m) => { setMode(m); setPage('inicio'); }} /></UiProvider>;
  const limited = mode === 'limited';
  return (
    <UiProvider>
      <AppContext.Provider value={{ settings, reloadSettings, go, params, limited }}>
        <div className="layout">
          <aside className="sidebar">
            <div className="brand">
              <img className="brand-logo" src={logo} alt="" />
              <span className="brand-name">{settings.schoolName}</span>
            </div>
            <nav>
              {PAGES.filter((p) => !limited || LIMITED_PAGES.includes(p.key)).map((p) => (
                <button key={p.key} className={`nav-item ${p.key === page ? 'active' : ''}`} onClick={() => go(p.key)}>
                  <NavIcon name={p.key} />{p.label}
                </button>
              ))}
            </nav>
            {/* modo limitado ↔ completo sin cerrar la app */}
            <div className="sidebar-foot">
              {limited
                ? <button className="nav-item" onClick={() => setAsking({ full: true })}><NavIcon name="lock" />Acceso completo</button>
                : <button className="nav-item" onClick={toLimited} title="Oculta Alumnos, Pagos, Reportes y Configuración; para volver se pide la contraseña general"><NavIcon name="lockOpen" />Pasar a modo limitado</button>}
            </div>
          </aside>
          <main className="content"><div className="content-inner">
            {!limited && <UpdateBanner />}
            <current.Component key={page + JSON.stringify(params)} />
          </div></main>
          <AutoBackupNotice />
          {asking && <PasswordPrompt section="Acceso completo" onOk={unlock} onCancel={() => setAsking(null)} />}
        </div>
      </AppContext.Provider>
    </UiProvider>
  );
}

// Pantalla de ingreso: con la contraseña general se entra a todo; con la de acceso limitado, solo a Inicio.
function LoginScreen({ schoolName, onOk }) {
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const m = await call('loginMode', pw); // 'full', 'limited' o null
    setBusy(false);
    if (m) onOk(m);
    else { setError('Contraseña incorrecta'); setPw(''); }
  };
  return (
    <div className="login-screen">
      <form onSubmit={submit} className="login-card">
        <img className="login-logo" src={logo} alt="" />
        <h1>{schoolName}</h1>
        <p className="muted">Ingresá la contraseña para entrar al sistema.</p>
        <label className="field">
          <span className="field-label">Contraseña</span>
          <PasswordInput value={pw} onChange={(e) => { setPw(e.target.value); setError(''); }} autoFocus aria-label="Contraseña de ingreso" />
          {error && <span className="field-hint text-danger">{error}</span>}
        </label>
        <button className="btn btn-primary" disabled={busy || !pw}>Ingresar</button>
      </form>
    </div>
  );
}

// Pide la contraseña general (para pasar del acceso limitado al completo).
function PasswordPrompt({ section, onOk, onCancel }) {
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    if (await call('checkAdminPassword', pw)) onOk();
    else { setError('Contraseña incorrecta'); setPw(''); }
  };
  return (
    <Modal title={section} onClose={onCancel} width={400} guard={false}>
      <form onSubmit={submit} className="password-form">
        <label className="field">
          <span className="field-label">Contraseña</span>
          <PasswordInput value={pw} onChange={(e) => { setPw(e.target.value); setError(''); }} autoFocus aria-label="Contraseña" />
          {error && <span className="field-hint text-danger">{error}</span>}
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancelar</button>
          <button className="btn btn-primary">Ingresar</button>
        </div>
      </form>
    </Modal>
  );
}

// Aviso cuando la app envía (o no puede enviar) la copia de seguridad mensual por mail.
function AutoBackupNotice() {
  const { notify } = useUi();
  React.useEffect(() => window.backend.onAutoBackup((r) => {
    if (r.kind === 'local') notify(`No se pudo guardar la copia semanal en esta computadora: ${r.error}`, 'error');
    else if (r.kind === 'drive') notify(r.ok ? 'Se actualizó la copia de seguridad en Google Drive' : `No se pudo actualizar la copia en Google Drive: ${r.error}`, r.ok ? 'ok' : 'error');
    else notify(r.ok ? `Se envió la copia de seguridad mensual a ${r.to}` : `No se pudo enviar la copia de seguridad mensual: ${r.error}`, r.ok ? 'ok' : 'error');
    notifyChange();
  }), []);
  return null;
}
