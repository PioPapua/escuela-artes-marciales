// Compara el rendimiento de dos versiones del código con la misma base de prueba y los mismos pasos.
// Uso: node bench/compare.js --a <carpeta versión anterior> --b <carpeta versión nueva> [--rounds 3] [--reps 7]
// Ejecuta bench/bench.js de cada versión alternadamente varias veces (para que el ruido de la máquina afecte a
// las dos por igual) y muestra, por operación, la mediana en milisegundos y cuántas veces más rápida es la nueva.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const A = path.resolve(arg('--a')); const B = path.resolve(arg('--b', path.join(__dirname, '..')));
const ROUNDS = Number(arg('--rounds', 3)); const REPS = arg('--reps', '7');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-'));
const runs = { a: [], b: [] };
for (let r = 0; r < ROUNDS; r++) {
  for (const v of ['a', 'b']) {
    const out = path.join(dir, `${v}${r}.json`);
    execFileSync(process.execPath, [path.join(__dirname, 'bench.js'), '--src', v === 'a' ? A : B, '--reps', REPS, '--out', out], { stdio: 'ignore' });
    runs[v].push(JSON.parse(fs.readFileSync(out)));
    process.stderr.write('.');
  }
}
process.stderr.write('\n');
fs.rmSync(dir, { recursive: true, force: true });
const median = (xs) => { const s = [...xs].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const keys = Object.keys(runs.a[0]);
const w = Math.max(...keys.map((k) => k.length));
const fmt = (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(1)).padStart(7);
console.log(`${'Operación'.padEnd(w)}  ${'antes'.padStart(7)}  ${'ahora'.padStart(7)}   mejora`);
for (const k of keys) {
  const a = median(runs.a.map((x) => x[k])); const b = median(runs.b.map((x) => x[k]));
  const ratio = a / b;
  const label = ratio >= 1.15 ? `${ratio.toFixed(1)}× más rápido` : ratio <= 0.87 ? `${(1 / ratio).toFixed(1)}× más lento` : 'igual';
  console.log(`${k.padEnd(w)}  ${fmt(a)}  ${fmt(b)}   ${label}`);
}
console.log(`(milisegundos, mediana de ${ROUNDS} rondas × ${REPS} repeticiones; base de prueba de un año de uso)`);
