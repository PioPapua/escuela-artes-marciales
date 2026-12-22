// Prepara una actualización para la escuela: toma el instalador ya generado (npm run dist:win) y arma la carpeta
// release/Actualizaciones con el instalador y mei-hua-actualizacion.json. Esos dos archivos se suben a la subcarpeta
// «Actualizaciones» de la carpeta de Google Drive de Mei Hua (reemplazando los anteriores).
// Uso: node scripts/publicar-actualizacion.js notas.txt   (una novedad por renglón, en castellano)
const fs = require('fs');
const path = require('path');
const { buildManifest, parseManifest, MANIFEST_NAME, UPDATES_FOLDER } = require('../electron/updater');

(async () => {
  const root = path.join(__dirname, '..');
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const installer = path.join(root, 'release', `Mei Hua - Instalador ${version}.exe`);
  if (!fs.existsSync(installer)) throw new Error(`No está el instalador de la versión ${version}: primero npm run dist:win`);
  const notesFile = process.argv[2];
  const notes = notesFile ? fs.readFileSync(notesFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const out = path.join(root, 'release', UPDATES_FOLDER);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(installer, path.join(out, path.basename(installer)));
  const manifest = await buildManifest({ installerPath: path.join(out, path.basename(installer)), version, date, notes });
  parseManifest(JSON.stringify(manifest)); // que la app lo acepte
  fs.writeFileSync(path.join(out, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Listo: ${out}\n  ${path.basename(installer)}\n  ${MANIFEST_NAME} (versión ${version}, ${notes.length} novedades)`);
})().catch((err) => { console.error(err.message); process.exit(1); });
