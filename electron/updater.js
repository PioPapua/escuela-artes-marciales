// Actualizaciones por la carpeta de Google Drive (la misma de la copia semanal).
// Quien publica deja en «<carpeta de Drive>/Actualizaciones» el instalador y el archivo MANIFEST_NAME, que dice qué
// versión es, cuánto pesa, su huella (sha256) y qué cambia. Al abrir el programa (y cada tanto) se mira esa carpeta:
// si hay una versión más nueva que la instalada se muestra un aviso, y solo se instala cuando alguien lo pide.
// Nunca se busca en internet ni se instala una versión igual o más vieja.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const UPDATES_FOLDER = 'Actualizaciones';
const MANIFEST_NAME = 'mei-hua-actualizacion.json';

// '1.10.0' > '1.9.2'; partes que faltan cuentan como 0. Devuelve -1, 0 o 1.
function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0; const y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

// Valida el manifiesto; devuelve el objeto normalizado o lanza un Error con el motivo.
function parseManifest(text) {
  let m;
  try { m = JSON.parse(text); } catch { throw new Error('El archivo de la actualización está dañado'); }
  if (!m || m.app !== 'mei-hua') throw new Error('El archivo de la actualización no es de Mei Hua');
  if (!/^\d+\.\d+\.\d+$/.test(String(m.version || ''))) throw new Error('La versión de la actualización no es válida');
  // el instalador tiene que estar en la misma carpeta: solo un nombre de archivo .exe, sin rutas
  const file = String(m.file || '');
  if (!file || file !== path.basename(file) || /[\\/]/.test(file) || !/\.exe$/i.test(file)) throw new Error('El nombre del instalador no es válido');
  if (!/^[a-f0-9]{64}$/.test(String(m.sha256 || ''))) throw new Error('Falta la huella del instalador');
  if (!(Number.isInteger(m.size) && m.size > 0)) throw new Error('Falta el tamaño del instalador');
  const notes = Array.isArray(m.notes) ? m.notes.map(String).filter(Boolean) : [];
  return { version: m.version, date: m.date ? String(m.date) : '', file, sha256: m.sha256, size: m.size, notes };
}

// Mira la carpeta de actualizaciones. Devuelve null si no hay nada para instalar (sin carpeta, sin manifiesto o versión
// igual/más vieja), o { version, date, notes, file, ready, error? }. ready = el instalador ya está completo en esta
// computadora (Drive puede estar todavía bajándolo); se compara el tamaño, la huella se comprueba al instalar.
function checkUpdate({ syncFolder, currentVersion }) {
  if (!syncFolder) return null;
  const dir = path.join(syncFolder, UPDATES_FOLDER);
  const manifestPath = path.join(dir, MANIFEST_NAME);
  if (!fs.existsSync(manifestPath)) return null;
  let m;
  try { m = parseManifest(fs.readFileSync(manifestPath, 'utf8')); } catch (err) { return { error: err.message }; }
  if (compareVersions(m.version, currentVersion) <= 0) return null;
  const installer = path.join(dir, m.file);
  let size = -1;
  try { size = fs.statSync(installer).size; } catch { /* todavía no llegó */ }
  return { version: m.version, date: m.date, notes: m.notes, file: m.file, ready: size === m.size };
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}

// Deja el instalador listo para correr: vuelve a leer el manifiesto (no se confía en lo que dijo el aviso), comprueba
// tamaño y huella y lo copia a tempDir (así Drive no lo tiene tomado mientras se instala). Devuelve la ruta de la copia.
async function prepareInstaller({ syncFolder, currentVersion, tempDir }) {
  const found = checkUpdate({ syncFolder, currentVersion });
  if (!found) throw new Error('No hay ninguna versión nueva para instalar');
  if (found.error) throw new Error(found.error);
  if (!found.ready) throw new Error('El instalador todavía se está descargando de Google Drive. Probá de nuevo en unos minutos.');
  const dir = path.join(syncFolder, UPDATES_FOLDER);
  const m = parseManifest(fs.readFileSync(path.join(dir, MANIFEST_NAME), 'utf8'));
  const src = path.join(dir, m.file);
  if (await sha256File(src) !== m.sha256) {
    throw new Error('El instalador no está completo o no coincide con el que se publicó. Esperá a que Google Drive termine de bajarlo y probá de nuevo.');
  }
  fs.mkdirSync(tempDir, { recursive: true });
  const dest = path.join(tempDir, m.file);
  fs.copyFileSync(src, dest);
  if (await sha256File(dest) !== m.sha256) throw new Error('No se pudo copiar el instalador. Probá de nuevo.');
  return { file: dest, version: m.version };
}

// Para publicar: el manifiesto de un instalador ya generado.
async function buildManifest({ installerPath, version, date, notes }) {
  return {
    app: 'mei-hua',
    version,
    date,
    file: path.basename(installerPath),
    size: fs.statSync(installerPath).size,
    sha256: await sha256File(installerPath),
    notes,
  };
}

module.exports = { UPDATES_FOLDER, MANIFEST_NAME, compareVersions, parseManifest, checkUpdate, prepareInstaller, buildManifest, sha256File };
