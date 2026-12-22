const { app, BrowserWindow, ipcMain, dialog, Menu, shell, safeStorage } = require('electron');
const names = require('./names');
const os = require('os');
const mailer = require('./mailer');
const { carnetPreviewHtml, carnetPageHtml, fichaHtml } = require('./carnet');
const { bookletHtml } = require('./booklet');
const { seminarListHtml, seminarCertificatesHtml, tournamentListHtml } = require('./seminar-docs');
const { merchSupplierHtml } = require('./merch-docs');
const { examCertificatesHtml, certPaper } = require('./exam-certs');
const { examListHtml, evaluatorSheetHtml } = require('./exam-sheets');
const path = require('path');
const fs = require('fs');
const { openDatabase, today, summarizeFile } = require('./db');
const { fmtStudentNumber } = require('./search');
const updater = require('./updater');

const isDev = !app.isPackaged && process.env.VITE_DEV_SERVER_URL;
// Carpeta de datos fija (%APPDATA%\mei-hua en Windows); ESCUELA_DATA_DIR permite usar otra para pruebas.
app.setPath('userData', process.env.ESCUELA_DATA_DIR || path.join(app.getPath('appData'), 'mei-hua'));
let win;
let store; // { api, exportTo, close }
// Envuelve un manejador: los errores vuelven como mensaje legible.
const wrap = (fn) => async (_e, args) => { try { return await fn(args); } catch (err) { return { error: err.message }; } };

function dbPath() {
  return path.join(app.getPath('userData'), 'escuela.sqlite');
}

async function loadDb() {
  store = await openDatabase(dbPath());
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1000,
    minHeight: 640,
    title: 'Mei Hua',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#f4f5f7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (isDev) win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

// Todas las operaciones de datos pasan por un único canal; los errores vuelven como mensaje legible.
ipcMain.handle('db', async (_e, method, args) => {
  if (!Object.prototype.hasOwnProperty.call(store.api, method)) return { error: `Operación desconocida: ${method}` };
  try {
    return { data: store.api[method](args) };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('backup:export', async () => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Guardar copia de seguridad',
    defaultPath: `respaldo-escuela-${today()}.sqlite`,
    filters: [{ name: 'Base de datos', extensions: ['sqlite'] }],
  });
  if (canceled || !filePath) return { canceled: true };
  store.exportTo(filePath);
  return { data: filePath };
});

// Restaurar en dos pasos: elegir la copia (y ver qué tiene, comparado con los datos actuales) y después confirmar.
const isSqlite = (file) => fs.readFileSync(file).subarray(0, 16).toString().startsWith('SQLite format 3');
ipcMain.handle('backup:pick', wrap(async () => {
  const picked = process.env.ESCUELA_PICK_FILE ? { canceled: false, filePaths: [process.env.ESCUELA_PICK_FILE] }
    : await dialog.showOpenDialog(win, {
      title: 'Restaurar copia de seguridad',
      defaultPath: [localBackupDir(), desktopBackupDir()].find((d) => fs.existsSync(d)) || desktopDir(),
      filters: [{ name: 'Base de datos', extensions: ['sqlite'] }],
      properties: ['openFile'],
    });
  if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
  const src = picked.filePaths[0];
  if (!isSqlite(src)) throw new Error('El archivo elegido no es una copia de seguridad válida');
  store.exportTo(path.join(os.tmpdir(), 'meihua-actual.sqlite')); // los datos actuales, para compararlos
  const chosen = { ...(await summarizeFile(src)), savedAt: fs.statSync(src).mtime.toISOString(), name: path.basename(src) };
  const current = await summarizeFile(path.join(os.tmpdir(), 'meihua-actual.sqlite'));
  return { data: { path: src, chosen, current } };
}));
const RESTORE_PREFIX = 'escuela-antes-de-restaurar-';
ipcMain.handle('backup:apply', wrap(async (src) => {
  if (!src || !fs.existsSync(src) || !isSqlite(src)) throw new Error('El archivo elegido no es una copia de seguridad válida');
  // Antes de pisar, se guarda la base actual: desde Configuración se puede deshacer la restauración.
  store.exportTo(path.join(app.getPath('userData'), `${RESTORE_PREFIX}${Date.now()}.sqlite`));
  store.close();
  fs.copyFileSync(src, dbPath());
  await loadDb();
  return { data: src };
}));
// Última restauración que se puede deshacer (la copia de los datos que había antes de restaurar).
function lastRestore() {
  const dir = app.getPath('userData');
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(RESTORE_PREFIX) && /^escuela-antes-de-restaurar-\d+\.sqlite$/.test(f)).sort();
  if (!files.length) return null;
  const f = files[files.length - 1];
  return { file: path.join(dir, f), at: new Date(Number(f.match(/(\d+)\.sqlite$/)[1])).toISOString() };
}
ipcMain.handle('backup:undoInfo', wrap(async () => ({ data: lastRestore() })));
ipcMain.handle('backup:undo', wrap(async () => {
  const last = lastRestore();
  if (!last) throw new Error('No hay ninguna restauración para deshacer');
  store.exportTo(path.join(app.getPath('userData'), `escuela-antes-de-deshacer-${Date.now()}.sqlite`));
  store.close();
  fs.copyFileSync(last.file, dbPath());
  fs.renameSync(last.file, last.file.replace(RESTORE_PREFIX, 'escuela-restauracion-deshecha-')); // no se vuelve a ofrecer
  await loadDb();
  return { data: true };
}));

ipcMain.handle('backup:import', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Restaurar copia de seguridad',
    filters: [{ name: 'Base de datos', extensions: ['sqlite'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths[0]) return { canceled: true };
  const src = filePaths[0];
  const header = fs.readFileSync(src).subarray(0, 16).toString();
  if (!header.startsWith('SQLite format 3')) return { error: 'El archivo elegido no es una copia de seguridad válida' };
  // Antes de pisar, se guarda la base actual por si hay que volver atrás.
  store.exportTo(dbPath().replace(/\.sqlite$/, `-antes-de-restaurar-${Date.now()}.sqlite`));
  store.close();
  fs.copyFileSync(src, dbPath());
  await loadDb();
  return { data: src };
});

// Imágenes fijas del programa como data URL: se leen y convierten una sola vez (no cambian mientras la app está abierta).
const once = (fn) => { let v; return () => (v === undefined ? (v = fn()) : v); };
const logoDataUri = once(() => 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'icon.png')).toString('base64'));

// Firma del maestro (PNG con fondo transparente), impresa sobre la línea «Maestro» del carnet.
const firmaDataUri = once(() => 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'firma.png')).toString('base64'));

// Documentos del alumno: 'carnet' (hoja A4 con el carnet) o 'ficha' (ficha de inscripción + carnet en la misma hoja).
function docHtml({ kind, student_id, year, withCard, preview, seminar_id, registration_id, tournament_id, exam_id, registration_ids, extra, part, item_ids, evaluator, blanks }) {
  // Planillas del examen: lista de inscriptos (por faja que rinden) y planillas de evaluación (una por evaluador;
  // evaluator = índice para imprimir solo esa, sin él van todas).
  if (kind === 'exam-list' || kind === 'exam-eval') {
    const sh = store.api.examSheet(exam_id);
    // blanks: renglones vacíos para quienes rinden sin estar inscriptos (se completan a mano).
    const nBlank = Math.max(0, Math.min(200, Math.floor(Number(blanks) || 0)));
    if (!sh.rows.length && !nBlank) throw new Error('El examen todavía no tiene inscriptos: indicá cuántos espacios agregar para completar a mano');
    if (kind === 'exam-list') return { sheet: sh, html: examListHtml(sh.exam, sh.rows, logoDataUri(), nBlank) };
    if (sh.evaluators.length < 2) throw new Error('Faltan los evaluadores del examen (de 2 a 3): cargalos con «Editar»');
    return { sheet: sh, landscape: true, html: evaluatorSheetHtml(sh.exam, sh.rows, logoDataUri(), sh.evaluators, evaluator ?? null, nBlank) };
  }
  if (kind === 'exam-cert') {
    // En la vista previa no se gasta el número de certificado; se asigna al imprimir o guardar en PDF.
    const certs = store.api.examCertificates({ exam_id, registration_ids, assign: !preview });
    // Faja negra: DNI y edad salen de la ficha; ciudad y provincia de nacimiento se escriben al generar.
    for (const c of certs) if (c.black) { const x = (extra && extra[c.id]) || {}; c.birth_city = names.placeName(x.birth_city); c.birth_province = names.placeName(x.birth_province); }
    const faltan = certs.filter((c) => c.black && (!c.dni || c.age === null || !String(c.birth_city || '').trim() || !String(c.birth_province || '').trim()));
    if (!preview && faltan.length) throw new Error(`Faltan datos del certificado de faja negra de ${faltan.map((c) => `${c.first_name} ${c.last_name}`).join(', ')}: DNI y fecha de nacimiento (en la ficha), ciudad y provincia`);
    return { certs, landscape: true, paper: certPaper(certs), html: examCertificatesHtml(certs, { preview }) };
  }
  if (kind === 'merch-supplier') {
    // solo lo elegido (cada proveedor recibe lo suyo)
    const pick = new Set((item_ids || []).map(Number));
    const list = store.api.merchSupplierList().toOrder.map((g) => {
      const items = g.items.filter((i) => !pick.size || pick.has(i.id));
      return { ...g, items, qty: items.reduce((t, i) => t + i.qty, 0) };
    }).filter((g) => g.items.length);
    if (!list.length) throw new Error('No hay nada pendiente de pedir al proveedor');
    return { html: merchSupplierHtml(list, store.api.getSettings().schoolName || 'Mei Hua', logoDataUri()) };
  }
  if (kind === 'tournament-list') {
    const t = store.api.tournamentSheet(tournament_id);
    return { tournament: t, landscape: true, html: tournamentListHtml(t, logoDataUri()) };
  }
  if (kind === 'seminar-list' || kind === 'seminar-cert') {
    const sem = store.api.seminarSheet({ seminar_id, registration_id });
    const cur = '$';
    for (const p of sem.people) p.due_text = `${cur} ${Number(p.due).toLocaleString('es-AR')}`;
    if (kind === 'seminar-list') return { sem, html: seminarListHtml(sem, logoDataUri()) };
    if (!sem.people.some((p) => p.complete)) throw new Error('Nadie estuvo presente en todos los días del seminario: no hay certificados para generar');
    return { sem, landscape: true, html: seminarCertificatesHtml(sem, logoDataUri(), firmaDataUri()) };
  }
  if (kind === 'libreta') {
    // Libreta A6: en la vista previa, armada y en orden. Para imprimir, dos partes: hojas interiores (armadas en hojas A4,
    // doble faz) y tapa (part 'tapa': papel grueso, de un solo lado).
    const st = store.api.studentBooklet(student_id);
    const p = part === 'tapa' ? 'tapa' : 'interior';
    return { st, part: p, duplex: p === 'interior', html: bookletHtml(st, logoDataUri(), { preview, part: p, firma: firmaDataUri() }) };
  }
  const st = store.api.studentSheet(student_id);
  const y = Number(year) || new Date().getFullYear();
  if (kind === 'ficha') return { st, html: fichaHtml(st, logoDataUri(), y, firmaDataUri(), withCard !== false) };
  return { st, html: preview ? carnetPreviewHtml(st, logoDataUri(), y, firmaDataUri()) : carnetPageHtml(st, logoDataUri(), y, firmaDataUri()) };
}
// Carga el documento en una ventana oculta desde un archivo temporal (una URL «data:» tiene un límite de tamaño
// y varios certificados con su imagen de fondo lo superan).
async function loadHidden(html) {
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  const file = path.join(os.tmpdir(), `meihua-doc-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(file, html);
  try { await w.loadFile(file); } finally { fs.rmSync(file, { force: true }); }
  return w;
}

ipcMain.handle('doc:html', async (_e, args) => {
  try { return { data: docHtml(args).html }; } catch (err) { return { error: err.message }; }
});

// Guarda el documento en PDF (A4) donde elija el usuario y lo abre.
ipcMain.handle('doc:pdf', async (_e, args) => {
  try {
    const { st, sem, tournament, certs, html, paper, part, sheet } = docHtml({ ...args, preview: false });
    const safe = (x) => String(x || '').replace(/[\\/:*?"<>|]/g, '').trim();
    const y = Number(args.year) || new Date().getFullYear();
    const semName = sem && `${safe(sem.discipline)} ${safe(sem.topic)} ${sem.start_date}`;
    const defaultName = args.kind === 'exam-cert'
      ? (certs.length === 1 ? `Certificado ${safe(certs[0].rank)} - ${safe(certs[0].last_name)} ${safe(certs[0].first_name)}.pdf` : `Certificados examen ${certs[0].exam_date}.pdf`)
      : args.kind === 'exam-list' ? `Examen ${sheet.exam.date} - inscriptos.pdf`
      : args.kind === 'exam-eval' ? (args.evaluator != null ? `Examen ${sheet.exam.date} - planilla de evaluación - ${safe(sheet.evaluators[args.evaluator])}.pdf` : `Examen ${sheet.exam.date} - planillas de evaluación.pdf`)
      : args.kind === 'merch-supplier' ? `Pedido al proveedor ${today()}.pdf`
      : args.kind === 'tournament-list' ? `Torneo ${tournament.kind} ${tournament.date}${tournament.host_name ? ' - ' + safe(tournament.host_name) : ''} - inscriptos.pdf`
      : args.kind === 'seminar-list' ? `Seminario ${semName} - inscriptos.pdf`
      : args.kind === 'seminar-cert' ? (sem.people.length === 1 ? `Certificado - ${safe(sem.people[0].last_name)} ${safe(sem.people[0].first_name)} - ${semName}.pdf` : `Certificados - Seminario ${semName}.pdf`)
      : args.kind === 'ficha'
      ? `Ficha${args.withCard === false ? ' (sin carnet)' : ''} - ${safe(st.last_name)} ${safe(st.first_name)}.pdf`
      : args.kind === 'libreta' ? `Libreta (${part === 'tapa' ? 'tapa' : 'hojas'}) - ${safe(st.last_name)} ${safe(st.first_name)}.pdf`
      : `Carnet ${y} - ${safe(st.last_name)} ${safe(st.first_name)}.pdf`;
    // ESCUELA_CARNET_DIR: solo para pruebas automáticas (guarda sin preguntar).
    const { canceled, filePath } = process.env.ESCUELA_CARNET_DIR
      ? { canceled: false, filePath: path.join(process.env.ESCUELA_CARNET_DIR, defaultName) }
      : await dialog.showSaveDialog(win, { title: 'Guardar PDF', defaultPath: defaultName, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (canceled || !filePath) return { canceled: true };
    const w = await loadHidden(html);
    const pdf = await w.webContents.printToPDF({ pageSize: paper || 'A4', printBackground: true, margins: { marginType: 'none' }, preferCSSPageSize: true });
    w.destroy();
    fs.writeFileSync(filePath, pdf);
    if (!process.env.ESCUELA_NO_OPEN) shell.openPath(filePath);
    return { data: filePath };
  } catch (err) {
    return { error: err.message };
  }
});

// Imprime directamente, con el diálogo de impresión del sistema.
ipcMain.handle('doc:print', async (_e, args) => {
  try {
    const { html, landscape, paper, duplex } = docHtml({ ...args, preview: false });
    const w = await loadHidden(html);
    const result = await new Promise((resolve) => {
      // duplex (libreta): doble faz girando por el borde largo, para que el dorso quede alineado con el frente
      w.webContents.print({ silent: false, printBackground: true, margins: { marginType: 'none' }, pageSize: paper || 'A4', landscape: !!landscape,
        ...(duplex ? { duplexMode: 'longEdge' } : {}) },
        (ok, reason) => resolve(ok ? { data: true } : (reason === 'cancelled' ? { canceled: true } : { error: `No se pudo imprimir (${reason})` })));
    });
    w.destroy();
    if (result.data) recordPrint(args);
    return result;
  } catch (err) {
    return { error: err.message };
  }
});

// Ficha y carnet impresos: al terminar bien el diálogo de impresión (no al cancelar ni al guardar en PDF) se marcan
// solos. La ficha «con carnet» marca también el carnet del año elegido. Si no se puede registrar, la impresión igual vale.
function recordPrint(args) {
  if (args.kind !== 'ficha' && args.kind !== 'carnet') return;
  try {
    const year = Number(args.year) || new Date().getFullYear();
    const withCard = args.kind === 'carnet' || args.withCard !== false;
    store.api.markPrinted({ student_ids: [args.student_id], ficha: args.kind === 'ficha', carnetYear: withCard ? year : null, manual: false });
  } catch (err) {
    console.error('No se pudo registrar la impresión', err);
  }
}

// ---------- Actualizaciones por la carpeta de Google Drive (ver updater.js) ----------
// La versión sale del package.json de la app (va dentro del instalador). No se usa app.getVersion(): según cómo se
// abra Electron puede devolver la versión de Electron en lugar de la de Mei Hua.
const APP_VERSION = require('../package.json').version;
ipcMain.handle('update:check', async () => {
  try {
    const current = APP_VERSION;
    const syncFolder = store.api.getSettings().syncFolder || '';
    return { data: { current, folder: syncFolder ? path.join(syncFolder, updater.UPDATES_FOLDER) : '', update: updater.checkUpdate({ syncFolder, currentVersion: current }) } };
  } catch (err) {
    return { error: err.message };
  }
});

// Instala la versión nueva: copia de seguridad de la base, comprueba y copia el instalador, lo abre y cierra el programa
// (el instalador vuelve a abrirlo al terminar; los datos están en otra carpeta y no se tocan).
// ESCUELA_UPDATE_DRY_RUN: solo para pruebas (deja todo listo pero no abre el instalador ni cierra).
ipcMain.handle('update:install', async () => {
  try {
    const current = APP_VERSION;
    const syncFolder = store.api.getSettings().syncFolder || '';
    const found = updater.checkUpdate({ syncFolder, currentVersion: current });
    if (!found || found.error || !found.ready) {
      await updater.prepareInstaller({ syncFolder, currentVersion: current, tempDir: os.tmpdir() }); // da el motivo
    }
    fs.mkdirSync(localBackupDir(), { recursive: true });
    const backup = path.join(localBackupDir(), `Mei Hua - antes de actualizar a ${found.version}.sqlite`);
    store.exportTo(backup);
    const { file, version } = await updater.prepareInstaller({ syncFolder, currentVersion: current, tempDir: path.join(os.tmpdir(), 'meihua-actualizacion') });
    if (process.env.ESCUELA_UPDATE_DRY_RUN) return { data: { dryRun: true, file, version, backup } };
    const { spawn } = require('child_process');
    spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => { try { store.close(); } catch { /* ya cerrada */ } app.exit(0); }, 800);
    return { data: { installing: true, version, backup } };
  } catch (err) {
    return { error: err.message };
  }
});

// ---------- Copias de seguridad por mail y en el escritorio ----------
const DEFAULT_BACKUP_EMAIL = 'diegokungfu2009@hotmail.com';
// Cuenta de envío por defecto: la misma casilla de Hotmail (falta cargar su contraseña de aplicación).
const DEFAULT_SMTP = { host: 'smtp-mail.outlook.com', port: 587, user: 'diegokungfu2009@hotmail.com' };
const DRIVE_FILE_NAME = 'Mei Hua - copia de seguridad.sqlite'; // archivo único que se usaba antes de la copia semanal (ya no se escribe)
// ---------- Copia semanal (en esta computadora y en Google Drive) ----------
// Un archivo por día de la semana («Mei Hua - copia lunes.sqlite» … «… domingo.sqlite»): nunca hay más de 7 y cada
// uno se pisa el mismo día de la semana siguiente. Se hace al abrir el programa, una vez por día (y si queda abierto de
// un día para otro, en el chequeo de cada hora). Así la copia guarda los datos de antes de empezar a trabajar ese día.
// La escritura es segura: primero un temporal y después se reemplaza, así una falla no pisa la copia anterior.
const WEEKDAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const weeklyFileName = (d = nowDate()) => `Mei Hua - copia ${WEEKDAY_NAMES[d.getDay()]}.sqlite`;
const localBackupDir = () => process.env.ESCUELA_LOCAL_BACKUP_DIR || path.join(app.getPath('documents'), 'Mei Hua - copias');
function replaceFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + '.tmp';
  fs.copyFileSync(src, tmp);
  fs.renameSync(tmp, dest);
}
let weeklyRunning = false;
function checkWeeklyBackup() {
  if (weeklyRunning || !store) return;
  weeklyRunning = true;
  try {
    const st = store.api.getSettings();
    const day = today();
    let file = null;
    const backupFile = () => file || (file = makeBackupFile(nowDate()));
    if (st.weeklyLocalLast !== day) {
      try {
        replaceFile(backupFile(), path.join(localBackupDir(), weeklyFileName()));
        store.api.saveSettings({ weeklyLocalLast: day, weeklyLocalAt: new Date().toISOString(), weeklyLocalError: '' });
      } catch (err) {
        store.api.saveSettings({ weeklyLocalError: err.message });
        if (win) win.webContents.send('backup:auto', { ok: false, kind: 'local', error: err.message });
      }
    }
    if (st.syncFolder && st.weeklyDriveLast !== day) {
      try {
        saveToSyncFolder(backupFile());
        store.api.saveSettings({ weeklyDriveLast: day, autoDriveLastAt: new Date().toISOString(), autoDriveError: '' });
      } catch (err) {
        store.api.saveSettings({ autoDriveError: err.message });
        if (win) win.webContents.send('backup:auto', { ok: false, kind: 'drive', error: err.message });
      }
    }
  } finally {
    weeklyRunning = false;
  }
}
ipcMain.handle('backup:openLocal', wrap(async () => { fs.mkdirSync(localBackupDir(), { recursive: true }); await shell.openPath(localBackupDir()); return { data: true }; }));

// La contraseña de la cuenta de envío se guarda cifrada con el sistema operativo (DPAPI en Windows).
function encryptSecret(text) {
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(text).toString('base64');
  return 'b64:' + Buffer.from(text).toString('base64');
}
function decryptSecret(value) {
  if (!value) return '';
  if (value.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
  if (value.startsWith('b64:')) return Buffer.from(value.slice(4), 'base64').toString();
  return '';
}
function smtpConfig() {
  const st = store.api.getSettings();
  return {
    host: st.smtpHost || DEFAULT_SMTP.host, port: Number(st.smtpPort) || DEFAULT_SMTP.port, user: st.smtpUser || DEFAULT_SMTP.user,
    pass: decryptSecret(st.smtpPassEnc), fromName: st.schoolName || 'Mei Hua',
  };
}
// Genera el archivo de la copia en una carpeta temporal.
function makeBackupFile(date = new Date()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meihua-'));
  const file = path.join(dir, mailer.backupFileName(date));
  store.exportTo(file);
  return file;
}
const desktopDir = () => process.env.ESCUELA_DESKTOP_DIR || app.getPath('desktop');
// Las copias «en el escritorio» van a una carpeta propia del escritorio (no sueltas, para no llenarlo de archivos).
const DESKTOP_BACKUP_FOLDER = 'Mei Hua - copias de seguridad';
const desktopBackupDir = () => path.join(desktopDir(), DESKTOP_BACKUP_FOLDER);
const LOOSE_BACKUP = /^Mei Hua - copia de seguridad \d{4}-\d{2}-\d{2}( \(\d+\))?\.sqlite$/;
function saveToDesktopFolder(file) {
  const dir = desktopBackupDir();
  fs.mkdirSync(dir, { recursive: true });
  // Las copias que quedaron sueltas en el escritorio (versiones anteriores) se ordenan dentro de la carpeta.
  try {
    for (const name of fs.readdirSync(desktopDir())) {
      if (!LOOSE_BACKUP.test(name)) continue;
      const to = path.join(dir, name);
      if (!fs.existsSync(to)) fs.renameSync(path.join(desktopDir(), name), to);
    }
  } catch { /* si no se pueden mover, quedan donde estaban */ }
  const dest = path.join(dir, path.basename(file));
  replaceFile(file, dest);
  return dest;
}
// Fecha actual (ESCUELA_FAKE_TODAY permite simular otra en las pruebas).
const nowDate = () => (process.env.ESCUELA_FAKE_TODAY ? new Date(process.env.ESCUELA_FAKE_TODAY + 'T12:00:00') : new Date());

ipcMain.handle('mail:config', async () => {
  const st = store.api.getSettings();
  return { data: {
    backupEmail: st.backupEmail || DEFAULT_BACKUP_EMAIL, smtpHost: st.smtpHost || DEFAULT_SMTP.host, smtpPort: st.smtpPort || DEFAULT_SMTP.port,
    smtpUser: st.smtpUser || DEFAULT_SMTP.user, smtpPassSet: !!st.smtpPassEnc,
    autoBackupLastSent: st.autoBackupLastSent || '', autoBackupLastAt: st.autoBackupLastAt || '', autoBackupError: st.autoBackupError || '',
    syncFolder: st.syncFolder || '', syncFolderOk: !!st.syncFolder && fs.existsSync(st.syncFolder), driveFile: st.syncFolder ? path.join(st.syncFolder, weeklyFileName()) : '',
    localDir: localBackupDir(), weeklyLocalAt: st.weeklyLocalAt || '', weeklyLocalError: st.weeklyLocalError || '',
    autoDriveLastSaved: st.autoDriveLastSaved || '', autoDriveLastAt: st.autoDriveLastAt || '', autoDriveError: st.autoDriveError || '',
    presets: mailer.PRESETS,
  } };
});
ipcMain.handle('mail:saveConfig', async (_e, cfg) => {
  try {
    const data = { backupEmail: (cfg.backupEmail || '').trim(), smtpHost: (cfg.smtpHost || '').trim(), smtpPort: String(cfg.smtpPort || ''), smtpUser: (cfg.smtpUser || '').trim() };
    if (cfg.smtpPass) data.smtpPassEnc = encryptSecret(cfg.smtpPass);
    store.api.saveSettings(data);
    if (cfg.smtpPass) setTimeout(checkAutoBackup, 1000); // si había un envío mensual pendiente, sale ahora
    return { data: true };
  } catch (err) { return { error: err.message }; }
});
// Copia en la carpeta sincronizada con Google Drive: siempre el mismo archivo, reemplazado de forma segura.
function saveToSyncFolder(file) {
  const folder = store.api.getSettings().syncFolder;
  if (!folder) throw new Error('No hay carpeta de Google Drive elegida');
  if (!fs.existsSync(folder)) throw new Error('No se encuentra la carpeta de Google Drive. ¿Está abierto Google Drive para escritorio?');
  const dest = path.join(folder, weeklyFileName());
  replaceFile(file, dest);
  syncReceipts();
  try { syncLegajos(); } catch { /* no impide la copia de la base */ }
  return dest;
}
// ---------- Comprobantes de pago ----------
// Se copian a la carpeta de datos (…\mei-hua\comprobantes) y el pago guarda solo el nombre del archivo.
// Si hay carpeta de Google Drive, se replican en «Mei Hua - comprobantes» dentro de ella.
const RECEIPT_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', pdf: 'application/pdf' };
const RECEIPT_MAX = 20 * 1024 * 1024;
const receiptsDir = () => path.join(app.getPath('userData'), 'comprobantes');
const DRIVE_RECEIPTS = 'Mei Hua - comprobantes';
const receiptFile = (name) => {
  if (typeof name !== 'string' || !/^comprobante-[\w-]+\.[a-z]+$/.test(name)) throw new Error('Comprobante no válido');
  return path.join(receiptsDir(), name);
};
function storeReceipt(ext, write) {
  ext = String(ext || '').toLowerCase().replace(/^\./, '');
  if (!RECEIPT_TYPES[ext]) throw new Error('El comprobante tiene que ser una imagen (JPG, PNG, WEBP, GIF, BMP) o un PDF');
  fs.mkdirSync(receiptsDir(), { recursive: true });
  const name = `comprobante-${nowDate().toISOString().slice(0, 10)}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
  write(path.join(receiptsDir(), name));
  try { syncReceipts(); } catch { /* Drive no disponible: se replica en la próxima copia */ }
  return name;
}
function addReceiptFromPath(p) {
  if (!p || !fs.existsSync(p)) throw new Error('No se encuentra el archivo');
  if (fs.statSync(p).size > RECEIPT_MAX) throw new Error('El archivo es demasiado grande (máximo 20 MB)');
  return storeReceipt(path.extname(p), (dest) => fs.copyFileSync(p, dest));
}
// Copia a Google Drive los comprobantes nuevos. Nunca borra nada en Drive (decisión de la usuaria, 02/12):
// si se borra el pago o el comprobante en la app, el archivo queda en Drive.
function syncReceipts() {
  const folder = store.api.getSettings().syncFolder;
  if (!folder || !fs.existsSync(folder) || !fs.existsSync(receiptsDir())) return;
  const dest = path.join(folder, DRIVE_RECEIPTS);
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(receiptsDir())) {
    if (!/^comprobante-/.test(f)) continue;
    if (!fs.existsSync(path.join(dest, f))) fs.copyFileSync(path.join(receiptsDir(), f), path.join(dest, f));
  }
}
// Al abrir: borra los comprobantes que no quedaron asociados a ningún pago (formularios cancelados, pagos borrados).
function cleanReceipts() {
  if (!fs.existsSync(receiptsDir())) return;
  const used = new Set(store.api.receiptFiles());
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  for (const f of fs.readdirSync(receiptsDir())) {
    const full = path.join(receiptsDir(), f);
    if (!used.has(f) && fs.statSync(full).mtimeMs < dayAgo) fs.rmSync(full, { force: true });
  }
}
ipcMain.handle('receipt:pick', wrap(async () => {
  // ESCUELA_PICK_FILE: solo para pruebas automáticas
  const picked = process.env.ESCUELA_PICK_FILE ? { canceled: false, filePaths: [process.env.ESCUELA_PICK_FILE] }
    : await dialog.showOpenDialog(win, { title: 'Elegí el comprobante de pago', defaultPath: desktopDir(), properties: ['openFile'],
      filters: [{ name: 'Imágenes y PDF', extensions: Object.keys(RECEIPT_TYPES) }] });
  if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
  return { data: addReceiptFromPath(picked.filePaths[0]) };
}));
ipcMain.handle('receipt:addPath', wrap(async (p) => ({ data: addReceiptFromPath(p) })));
ipcMain.handle('receipt:addBytes', wrap(async ({ ext, bytes }) => {
  if (!bytes || bytes.byteLength > RECEIPT_MAX) throw new Error('El archivo es demasiado grande (máximo 20 MB)');
  return { data: storeReceipt(ext, (dest) => fs.writeFileSync(dest, Buffer.from(bytes))) };
}));
ipcMain.handle('receipt:get', wrap(async (name) => {
  const file = receiptFile(name);
  if (!fs.existsSync(file)) throw new Error('No se encuentra el archivo del comprobante');
  const type = RECEIPT_TYPES[path.extname(file).slice(1)];
  return { data: { type, url: type.startsWith('image/') ? `data:${type};base64,${fs.readFileSync(file).toString('base64')}` : null } };
}));
ipcMain.handle('receipt:open', wrap(async (name) => {
  const err = await shell.openPath(receiptFile(name));
  if (err) throw new Error(err);
  return { data: true };
}));
ipcMain.handle('receipt:saveAs', wrap(async (name) => {
  const file = receiptFile(name);
  const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Guardar comprobante', defaultPath: path.join(desktopDir(), name) });
  if (canceled || !filePath) return { canceled: true };
  fs.copyFileSync(file, filePath);
  return { data: filePath };
}));

// ---------- Legajos en papel digitalizados ----------
// La imagen del legajo (girada, recortada al papel, máx. 2000 px) se guarda como archivo en …\mei-hua\legajos
// (legajo-<id del alumno>.jpg), fuera de la base para que no la haga pesada. Si hay carpeta de Google Drive, se
// replica en «Mei Hua - legajos» con nombres legibles («Legajo 472 - Fuentes Marcos Leonel.jpg»).
const legajosDir = () => path.join(app.getPath('userData'), 'legajos');
const DRIVE_LEGAJOS = 'Mei Hua - legajos';
const LEGAJO_MAX = 8 * 1024 * 1024;
function legajoFile(studentId) {
  const id = Number(studentId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Alumno no válido');
  return path.join(legajosDir(), `legajo-${id}.jpg`);
}
function legajoDriveName(st) {
  const clean = (x) => String(x || '').replace(/[\\/:*?"<>|]/g, '').trim();
  return `Legajo ${fmtStudentNumber(st.student_number ?? st.id)} - ${clean(st.last_name)} ${clean(st.first_name)}.jpg`.replace(/\s+/g, ' ');
}
// Guarda y actualiza los legajos en Drive: copia los nuevos, reemplaza los que cambiaron y, si cambió el nombre
// o el N.º del alumno, renombra su archivo. Nunca borra nada en Drive (decisión de la usuaria, 02/12): si se quita
// el legajo o se borra el alumno en la app, el archivo queda en Drive.
// legajos-drive.json (en los datos) recuerda con qué nombre se subió cada legajo, para poder renombrarlo.
const legajosDriveIndex = () => path.join(app.getPath('userData'), 'legajos-drive.json');
function syncLegajos() {
  const folder = store.api.getSettings().syncFolder;
  if (!folder || !fs.existsSync(folder) || !fs.existsSync(legajosDir())) return;
  const dest = path.join(folder, DRIVE_LEGAJOS);
  fs.mkdirSync(dest, { recursive: true });
  let index = {};
  try { index = JSON.parse(fs.readFileSync(legajosDriveIndex(), 'utf8')) || {}; } catch { index = {}; }
  const byId = new Map(store.api.listStudents({ status: 'all' }).map((st) => [st.id, st]));
  for (const f of fs.readdirSync(legajosDir())) {
    const m = /^legajo-(\d+)\.jpg$/.exec(f);
    if (!m) continue;
    const st = byId.get(Number(m[1]));
    if (!st) continue;
    const name = legajoDriveName(st);
    const src = path.join(legajosDir(), f);
    const to = path.join(dest, name);
    const prev = index[st.id];
    if (prev && prev !== name && !fs.existsSync(to) && fs.existsSync(path.join(dest, prev))) {
      fs.renameSync(path.join(dest, prev), to);
    }
    if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(src).size) fs.copyFileSync(src, to);
    index[st.id] = name;
  }
  try { fs.writeFileSync(legajosDriveIndex(), JSON.stringify(index)); } catch { /* se reintenta en la próxima copia */ }
}
ipcMain.handle('legajo:get', wrap(async (studentId) => {
  const file = legajoFile(studentId);
  return { data: fs.existsSync(file) ? `data:image/jpeg;base64,${fs.readFileSync(file).toString('base64')}` : null };
}));
// data: imagen JPEG como data URL (la arma la app); null la quita.
ipcMain.handle('legajo:set', wrap(async ({ student_id, data }) => {
  const file = legajoFile(student_id);
  if (data === null || data === undefined) {
    fs.rmSync(file, { force: true });
  } else {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(data));
    if (!m) throw new Error('La imagen del legajo no es válida');
    const buf = Buffer.from(m[1], 'base64');
    if (buf.length > LEGAJO_MAX) throw new Error('La imagen del legajo es demasiado grande');
    fs.mkdirSync(legajosDir(), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
  }
  try { syncLegajos(); } catch { /* Drive no disponible: se replica en la próxima copia */ }
  return { data: true };
}));
ipcMain.handle('legajo:open', wrap(async (studentId) => {
  const file = legajoFile(studentId);
  if (!fs.existsSync(file)) throw new Error('Este alumno no tiene el legajo digitalizado');
  const err = await shell.openPath(file);
  if (err) throw new Error(err);
  return { data: true };
}));

// ---------- Lectura de legajos en papel (OCR local, sin internet) ----------
// Se reciben las 4 rotaciones de la foto (0°, 90°, 270°, 180°, ya en PNG) y se usa la que muestra los rótulos del legajo.
const { parseLegajo, matchDisciplines, mergeLines } = require('./legajo');
const { readLines } = require('./legajo-ocr');
let ocrWorker = null;
async function getOcrWorker() {
  if (!ocrWorker) {
    const { createWorker } = require('tesseract.js');
    ocrWorker = createWorker('spa', 1, { langPath: path.join(__dirname, 'ocr'), workerPath: path.join(__dirname, 'ocr-worker.js'), cacheMethod: 'none', gzip: true });
  }
  return ocrWorker;
}
ipcMain.handle('ocr:legajo', wrap(async ({ images }) => {
  if (!Array.isArray(images) || !images.length) throw new Error('No llegó la imagen');
  const worker = await getOcrWorker();
  let best = null;
  for (let i = 0; i < images.length; i++) {
    const { data } = await worker.recognize(Buffer.from(images[i]));
    const parsed = parseLegajo(data.text);
    const cur = { index: i, text: data.text, confidence: data.confidence, words: data.words, ...parsed };
    if (!best || cur.labels > best.labels || (cur.labels === best.labels && cur.confidence > best.confidence)) best = cur;
    if (cur.labels >= 8) break; // esta orientación ya se lee bien
  }
  if (!best || best.labels < 3) throw new Error('No se reconoce un legajo en la foto. Probá con una foto más nítida, de frente y con buena luz.');
  // segunda lectura de los renglones que el OCR de página entera lee peor (e-mail y domicilio)
  const lines = await readLines(worker, images[best.index], best.words);
  best.fields = mergeLines(best.fields, best.raw, lines);
  delete best.words; delete best.raw;
  // «Sistema de Kung Fu» → disciplinas de la escuela; si la disciplina tiene una sola clase, se la propone.
  const classes = store.api.listClasses();
  const disciplines = matchDisciplines(best.system, store.api.listDisciplines());
  const discOf = (c) => String(c.discipline || c.name).trim().toLowerCase();
  const suggestions = disciplines.map((d) => ({ discipline: d, classes: classes.filter((c) => discOf(c) === d.toLowerCase()).map((c) => ({ id: c.id, name: c.name })) }));
  const class_ids = suggestions.filter((x) => x.classes.length === 1).map((x) => x.classes[0].id);
  return { data: { ...best, disciplines: suggestions, class_ids } };
}));
app.on('will-quit', () => { if (ocrWorker) ocrWorker.then((w) => w.terminate()).catch(() => {}); });

ipcMain.handle('drive:chooseFolder', async () => {
  // ESCUELA_PICK_FOLDER: solo para pruebas automáticas
  const picked = process.env.ESCUELA_PICK_FOLDER ? { canceled: false, filePaths: [process.env.ESCUELA_PICK_FOLDER] }
    : await dialog.showOpenDialog(win, { title: 'Elegí la carpeta de Google Drive', properties: ['openDirectory', 'createDirectory'] });
  if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
  store.api.saveSettings({ syncFolder: picked.filePaths[0], autoDriveError: '' });
  try { saveToSyncFolder(makeBackupFile()); } catch (err) { return { error: err.message }; }
  store.api.saveSettings({ autoDriveLastAt: new Date().toISOString(), weeklyDriveLast: today() });
  return { data: picked.filePaths[0] };
});
ipcMain.handle('drive:clear', async () => { store.api.saveSettings({ syncFolder: '', autoDriveError: '' }); return { data: true }; });

ipcMain.handle('mail:test', async (_e, { to }) => {
  try { await mailer.sendBackupMail({ smtp: smtpConfig(), to, reason: 'prueba' }); return { data: true }; } catch (err) { return { error: friendlyMailError(err) }; }
});
// Guardar copia: por mail, en el escritorio, o ambas. Devuelve el resultado de cada una.
ipcMain.handle('backup:run', async (_e, { email, to, desktop, drive }) => {
  const file = makeBackupFile();
  const out = {};
  if (drive) {
    try { out.drive = { ok: true, path: saveToSyncFolder(file) }; store.api.saveSettings({ autoDriveLastAt: new Date().toISOString(), autoDriveError: '' }); }
    catch (err) { out.drive = { ok: false, error: err.message }; }
  }
  if (desktop) {
    try { out.desktop = { ok: true, path: saveToDesktopFolder(file), folder: DESKTOP_BACKUP_FOLDER }; } catch (err) { out.desktop = { ok: false, error: err.message }; }
  }
  if (email) {
    try { await mailer.sendBackupMail({ smtp: smtpConfig(), to, filePath: file }); out.email = { ok: true, to }; } catch (err) { out.email = { ok: false, error: friendlyMailError(err) }; }
  }
  return { data: out };
});
function friendlyMailError(err) {
  const m = String(err && err.message || err);
  const server = String((err && err.response) || '').slice(0, 200); // respuesta textual del servidor, para diagnosticar
  if (/Falta configurar|no es válida/.test(m)) return m;
  // Microsoft desactivó el inicio de sesión con contraseña (autenticación básica) en muchas cuentas Hotmail/Outlook.
  if (/5\.7\.139|basic authentication is disabled/i.test(m + server)) {
    return 'Microsoft no permite enviar mails desde programas con contraseña en esta cuenta de Hotmail/Outlook (tiene desactivada la «autenticación básica»). '
      + 'Para el envío conviene usar una cuenta de Gmail con contraseña de aplicación. (Respuesta del servidor: ' + server + ')';
  }
  // Gmail: con la contraseña habitual rechaza el acceso; hace falta una contraseña de aplicación.
  if (/5\.7\.8|5\.7\.9|BadCredentials|Application-specific password/i.test(m + server) && /gmail|google/i.test(m + server)) {
    return 'Google rechazó el acceso. Para enviar desde Gmail hay que usar una «contraseña de aplicación» de 16 letras '
      + '(Cuenta de Google › Seguridad › Verificación en dos pasos › Contraseñas de aplicaciones), no la contraseña habitual. (Respuesta del servidor: ' + server.replace(/\s+/g, ' ') + ')';
  }
  if (/Invalid login|535|auth/i.test(m)) {
    return 'La cuenta de envío rechazó el usuario o la contraseña. Revisá la contraseña de aplicación en Configuración.'
      + (server ? ' (Respuesta del servidor: ' + server + ')' : '');
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ESOCKET|getaddrinfo/i.test(m)) return 'No se pudo conectar con el servidor de correo. Revisá la conexión a internet.';
  return 'No se pudo enviar el mail: ' + m;
}

// Envío automático mensual: el último día del mes (o al abrir, si ese día no se abrió). Se revisa al abrir y cada hora.
let autoRunning = false;
async function checkAutoBackup() {
  if (autoRunning || !store) return;
  autoRunning = true;
  try {
    const st = store.api.getSettings();
    const init = mailer.initialLastSent(nowDate());
    // Google Drive: ya no es mensual (ver checkWeeklyBackup). Acá queda solo el mail mensual.
    // Mail: en pausa mientras no esté la contraseña de la cuenta de envío (sin avisos de error).
    if (!st.autoBackupLastSent) store.api.saveSettings({ autoBackupLastSent: init });
    if (!st.smtpPassEnc) return;
    const target = mailer.autoBackupDue(nowDate(), store.api.getSettings().autoBackupLastSent);
    if (!target) return;
    const to = st.backupEmail || DEFAULT_BACKUP_EMAIL;
    try {
      await mailer.sendBackupMail({ smtp: smtpConfig(), to, filePath: makeBackupFile(nowDate()), reason: 'mensual', period: target });
      store.api.saveSettings({ autoBackupLastSent: target, autoBackupLastAt: new Date().toISOString(), autoBackupError: '' });
      if (win) win.webContents.send('backup:auto', { ok: true, kind: 'mail', period: target, to });
    } catch (err) {
      const msg = friendlyMailError(err);
      store.api.saveSettings({ autoBackupError: msg });
      if (win) win.webContents.send('backup:auto', { ok: false, kind: 'mail', period: target, error: msg });
    }
  } finally {
    autoRunning = false;
  }
}

app.whenReady().then(async () => {
  await loadDb();
  try { cleanReceipts(); } catch { /* no impide abrir la app */ }
  try { checkWeeklyBackup(); } catch { /* no impide abrir la app; se reintenta cada hora */ }
  try { syncLegajos(); } catch { /* Drive no disponible */ }
  if (!isDev) Menu.setApplicationMenu(null);
  createWindow();
  // Si se suelta un archivo fuera de la zona del comprobante, no hay que navegar hacia él.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // envío automático: a los 15 segundos de abrir (para no demorar el arranque) y después cada hora
  setTimeout(checkAutoBackup, Number(process.env.ESCUELA_AUTO_BACKUP_DELAY_MS) || 15000);
  setInterval(checkAutoBackup, 60 * 60 * 1000);
  setInterval(checkWeeklyBackup, 60 * 60 * 1000); // si queda abierto de un día para otro
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (store) store.close();
  if (process.platform !== 'darwin') app.quit();
});
