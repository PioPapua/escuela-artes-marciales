import React, { useCallback, useEffect, useState } from 'react';
import { useUi } from './ui.jsx';
import { fmtDate } from '../util.js';

// Actualizaciones por la carpeta de Google Drive (electron/updater.js). Se busca al abrir y cada 30 minutos.
const EVERY_MS = 30 * 60 * 1000;

// El último resultado se comparte: «Buscar ahora» en Configuración también actualiza el aviso de arriba.
let lastInfo = null;
const listeners = new Set();

export function useUpdateCheck() {
  const [info, setInfo] = useState(lastInfo); // { current, folder, update }
  useEffect(() => { listeners.add(setInfo); return () => listeners.delete(setInfo); }, []);
  const check = useCallback(async () => {
    const r = await window.backend.checkUpdate();
    if (!r.error) { lastInfo = r.data; listeners.forEach((fn) => fn(r.data)); }
    return r;
  }, []);
  useEffect(() => {
    check();
    const t = setInterval(check, EVERY_MS);
    return () => clearInterval(t);
  }, [check]);
  return [info, check];
}

// Pide confirmación, guarda la copia y abre el instalador (el programa se cierra y se vuelve a abrir solo).
export function useInstallUpdate() {
  const { confirm, notify } = useUi();
  const [busy, setBusy] = useState(false);
  const install = async (u) => {
    const ok = await confirm(`¿Instalar la versión ${u.version} de Mei Hua?\n\nAntes se guarda una copia de seguridad de los datos. El programa se va a cerrar, se instala la versión nueva y se vuelve a abrir solo (tarda alrededor de un minuto). Los datos no se tocan.\n\nSi Windows pregunta si querés ejecutarlo, elegí «Más información» → «Ejecutar de todas formas».`,
      { okLabel: 'Instalar ahora' });
    if (!ok) return;
    setBusy(true);
    const r = await window.backend.installUpdate();
    if (r.error) { setBusy(false); notify(r.error, 'error'); return; }
    if (r.data.dryRun) { setBusy(false); notify(`Prueba: instalador listo en ${r.data.file}`); return; }
    notify(`Instalando la versión ${r.data.version}… el programa se cierra y vuelve a abrir solo.`);
  };
  return [install, busy];
}

const fmtNotesDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? fmtDate(d) : d);

// Aviso arriba de todo cuando hay una versión nueva (solo con acceso completo). «Más tarde» lo oculta hasta que se
// vuelva a abrir el programa.
export function UpdateBanner() {
  const [info, check] = useUpdateCheck();
  const [install, busy] = useInstallUpdate();
  const [later, setLater] = useState(null); // versión que se pospuso
  const u = info?.update;
  // mientras Drive lo baja, se vuelve a mirar cada minuto
  useEffect(() => {
    if (!u || u.error || u.ready) return undefined;
    const t = setInterval(check, 60 * 1000);
    return () => clearInterval(t);
  }, [u, check]);
  if (!u || u.error || later === u.version) return null;
  return (
    <div className="update-banner" role="status">
      <div className="update-text">
        <strong>Hay una versión nueva de Mei Hua: {u.version}{u.date ? ` (${fmtNotesDate(u.date)})` : ''}.</strong>
        {u.notes?.length > 0 && <ul className="update-notes">{u.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        {!u.ready && <div className="muted small">Google Drive todavía está bajando el instalador; el botón se activa cuando termine.</div>}
      </div>
      <div className="update-actions">
        <button className="btn btn-primary" onClick={() => install(u)} disabled={!u.ready || busy}>{busy ? 'Preparando…' : 'Instalar ahora'}</button>
        <button className="btn" onClick={() => setLater(u.version)} disabled={busy}>Más tarde</button>
      </div>
    </div>
  );
}

// Configuración: versión instalada, dónde se buscan las actualizaciones y «Buscar ahora».
export function UpdatesSection() {
  const { notify } = useUi();
  const [info, check] = useUpdateCheck();
  const [install, busy] = useInstallUpdate();
  if (!info) return null;
  const u = info.update;
  const searchNow = async () => {
    const r = await check();
    if (r.error) notify(r.error, 'error');
    else if (!r.data.folder) notify('Primero elegí la carpeta de Google Drive (en Copias de seguridad).', 'error');
    else if (r.data.update?.error) notify(r.data.update.error, 'error');
    else if (!r.data.update) notify(`No hay versiones nuevas: la ${r.data.current} es la más reciente.`);
  };
  return (
    <section className="card">
      <h2>Actualizaciones</h2>
      <p>Versión instalada: <strong>{info.current}</strong></p>
      <p className="muted">
        {info.folder
          ? <>Las versiones nuevas llegan por Google Drive, a la carpeta <code>{info.folder}</code>. Cuando hay una, aparece un aviso arriba con el botón «Instalar ahora».</>
          : <>Para recibir versiones nuevas, elegí la carpeta de Google Drive en Copias de seguridad: llegan a su subcarpeta «Actualizaciones».</>}
      </p>
      {u?.error && <p className="text-danger">{u.error}</p>}
      {u && !u.error && <p className="text-ok">Hay una versión nueva: {u.version}{!u.ready && ' (Google Drive todavía la está bajando)'}.</p>}
      <div className="page-actions" style={{ justifyContent: 'flex-start' }}>
        <button className="btn" onClick={searchNow}>Buscar ahora</button>
        {u && !u.error && <button className="btn btn-primary" onClick={() => install(u)} disabled={!u.ready || busy}>Instalar la versión {u.version}</button>}
      </div>
    </section>
  );
}
