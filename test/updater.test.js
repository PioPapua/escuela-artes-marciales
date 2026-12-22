const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { compareVersions, parseManifest, checkUpdate, prepareInstaller, buildManifest, UPDATES_FOLDER, MANIFEST_NAME } = require('../electron/updater');

// Carpeta de Drive simulada con un instalador falso y su manifiesto.
async function fakeDrive({ version = '1.2.0', content = 'instalador falso', manifest = {} } = {}) {
  const sync = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-drive-'));
  const dir = path.join(sync, UPDATES_FOLDER);
  fs.mkdirSync(dir);
  const exe = path.join(dir, `Mei Hua - Instalador ${version}.exe`);
  fs.writeFileSync(exe, content);
  const m = { ...(await buildManifest({ installerPath: exe, version, date: '2026-12-18', notes: ['Ficha y carnet impresos'] })), ...manifest };
  fs.writeFileSync(path.join(dir, MANIFEST_NAME), JSON.stringify(m));
  return { sync, dir, exe, m };
}

test('comparar versiones', () => {
  assert.equal(compareVersions('1.1.0', '1.0.0'), 1);
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.1.0', '1.1.0'), 0);
  assert.equal(compareVersions('1.1', '1.1.0'), 0);
  assert.equal(compareVersions('1.0.9', '1.1.0'), -1);
});

test('el manifiesto se valida (sin rutas, con huella y tamaño, de Mei Hua)', async () => {
  const { m } = await fakeDrive();
  assert.equal(parseManifest(JSON.stringify(m)).version, '1.2.0');
  assert.throws(() => parseManifest('{no es json'), /dañado/);
  assert.throws(() => parseManifest(JSON.stringify({ ...m, app: 'otra' })), /no es de Mei Hua/);
  assert.throws(() => parseManifest(JSON.stringify({ ...m, version: '1.2' })), /versión/);
  assert.throws(() => parseManifest(JSON.stringify({ ...m, file: '../malo.exe' })), /nombre del instalador/);
  assert.throws(() => parseManifest(JSON.stringify({ ...m, file: 'C:\\Windows\\malo.exe' })), /nombre del instalador/);
  assert.throws(() => parseManifest(JSON.stringify({ ...m, file: 'script.bat' })), /nombre del instalador/);
  assert.throws(() => parseManifest(JSON.stringify({ ...m, sha256: 'abc' })), /huella/);
  assert.throws(() => parseManifest(JSON.stringify({ ...m, size: 0 })), /tamaño/);
});

test('aviso solo con una versión más nueva y el instalador completo', async () => {
  const { sync, exe } = await fakeDrive({ version: '1.2.0' });
  assert.equal(checkUpdate({ syncFolder: '', currentVersion: '1.1.0' }), null); // sin carpeta de Drive
  assert.equal(checkUpdate({ syncFolder: fs.mkdtempSync(path.join(os.tmpdir(), 'mh-empty-')), currentVersion: '1.1.0' }), null); // sin manifiesto
  assert.equal(checkUpdate({ syncFolder: sync, currentVersion: '1.2.0' }), null); // ya instalada
  assert.equal(checkUpdate({ syncFolder: sync, currentVersion: '1.3.0' }), null); // nunca una más vieja
  const u = checkUpdate({ syncFolder: sync, currentVersion: '1.1.0' });
  assert.deepEqual({ v: u.version, ready: u.ready, notes: u.notes }, { v: '1.2.0', ready: true, notes: ['Ficha y carnet impresos'] });
  // Drive todavía lo está bajando: tamaño distinto → no está listo
  fs.writeFileSync(exe, 'instal');
  assert.equal(checkUpdate({ syncFolder: sync, currentVersion: '1.1.0' }).ready, false);
  fs.rmSync(exe);
  assert.equal(checkUpdate({ syncFolder: sync, currentVersion: '1.1.0' }).ready, false);
});

test('al instalar se comprueba la huella y se copia a una carpeta temporal', async () => {
  const { sync, exe } = await fakeDrive({ version: '1.2.0', content: 'instalador bueno' });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-tmp-'));
  const r = await prepareInstaller({ syncFolder: sync, currentVersion: '1.1.0', tempDir });
  assert.equal(r.version, '1.2.0');
  assert.equal(fs.readFileSync(r.file, 'utf8'), 'instalador bueno');
  assert.ok(r.file.startsWith(tempDir));
  // mismo tamaño pero otro contenido (archivo cambiado o a medias): no se instala
  fs.writeFileSync(exe, 'instalador MALO'.padEnd(16, '!'));
  await assert.rejects(prepareInstaller({ syncFolder: sync, currentVersion: '1.1.0', tempDir }), /no coincide/);
  // incompleto
  fs.writeFileSync(exe, 'inst');
  await assert.rejects(prepareInstaller({ syncFolder: sync, currentVersion: '1.1.0', tempDir }), /todavía se está descargando/);
  // nada nuevo
  await assert.rejects(prepareInstaller({ syncFolder: sync, currentVersion: '1.2.0', tempDir }), /No hay ninguna versión nueva/);
});
