// Mide cuánto tarda cada operación de la capa de datos (las que usan las pantallas) sobre la base de prueba.
// Uso: node bench/bench.js [--src <carpeta del proyecto>] [--out resultados.json] [--reps 7]
//   --src permite medir otra versión del código (por ejemplo, una copia anterior) con la misma base y los mismos pasos.
// Cada operación se repite varias veces y se informa la mediana en milisegundos (más estable que el promedio).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { build, FAKE_TODAY } = require('./fixture');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const SRC = path.resolve(arg('--src', path.join(__dirname, '..')));
const OUT = arg('--out', null);
const REPS = Number(arg('--reps', 7));
const NOW = `${FAKE_TODAY}T18:10`;

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
function time(fn, reps = REPS) {
  fn(); // calentamiento
  const ts = [];
  for (let i = 0; i < reps; i++) { const t = process.hrtime.bigint(); fn(); ts.push(Number(process.hrtime.bigint() - t) / 1e6); }
  return median(ts);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'));
  const fixture = path.join(dir, 'fixture.sqlite');
  await build(fixture);
  process.env.ESCUELA_FAKE_TODAY = FAKE_TODAY;
  const { openDatabase } = require(path.join(SRC, 'electron', 'db.js'));
  const file = path.join(dir, 'e.sqlite');
  const results = {};
  // Apertura. La primera vez que una versión abre una base puede actualizarla (p. ej. crear índices); eso pasa una
  // sola vez. Después, cada inicio de la app (y cada restauración de una copia ya actualizada) es una apertura normal.
  const openTime = async () => { const t = process.hrtime.bigint(); const s = await openDatabase(file); const ms = Number(process.hrtime.bigint() - t) / 1e6; s.close(); return ms; };
  {
    const first = [];
    for (let i = 0; i < 3; i++) { fs.copyFileSync(fixture, file); first.push(await openTime()); }
    results['abrir la base (1.ª vez con esta versión)'] = median(first);
    const next = [];
    for (let i = 0; i < 5; i++) next.push(await openTime());
    results['abrir la base'] = median(next);
  }
  fs.copyFileSync(fixture, file);
  const { api, close } = await openDatabase(file);
  const classes = api.listClasses();
  const cls = classes[0].id;
  const active = api.listStudents();
  const sid = active[10].id;
  const exam = api.listExams()[1].id;
  const sem = api.listSeminars()[0].id;
  const tor = api.listTournaments()[0].id;
  const month = FAKE_TODAY.slice(0, 7);

  const READS = {
    'Inicio: dashboard': () => api.dashboard({ now: NOW }),
    'Alumnos: lista (activos)': () => api.listStudents(),
    'Alumnos: lista (todos)': () => api.listStudents({ status: 'all' }),
    'Alumnos: ficha (getStudent)': () => api.getStudent(sid),
    'Alumnos: deudas del alumno': () => api.studentDebts(sid),
    'Clases: listClasses': () => api.listClasses(),
    'Asistencia: lista del día': () => api.getAttendance({ class_id: cls, date: '2027-11-10' }),
    'Asistencia: planilla del mes': () => api.getAttendanceRange({ class_id: cls, from: '2027-10-01', to: '2027-10-31' }),
    'Pagos: estado del mes': () => api.paymentStatus({ period: month }),
    'Pagos: pagos registrados (mes)': () => api.listPayments({ from: `${month}-01`, to: `${month}-31` }),
    'Pagos: pagos registrados (todos)': () => api.listPayments(),
    'Reportes: deudas del mes': () => api.debts({ period: month }),
    'Reportes: deudas del año': () => api.debtsYear({ year: '2027' }),
    'Reportes: ingresos por mes': () => api.incomeByMonth({ year: '2027' }),
    'Reportes: asistencia por clase (año)': () => api.attendanceByClass({ from: '2027-01-01', to: '2027-12-31' }),
    'Exámenes: lista': () => api.listExams(),
    'Exámenes: detalle': () => api.getExam(exam),
    'Seminarios: lista': () => api.listSeminars(),
    'Seminarios: detalle': () => api.getSeminar(sem),
    'Torneos: lista': () => api.listTournaments(),
    'Torneos: detalle': () => api.getTournament(tor),
    'Graduaciones: escalas': () => api.gradeScales(),
  };
  for (const [k, fn] of Object.entries(READS)) results[k] = time(fn);
  // Escrituras (cada una guarda la base completa en disco, como en la app)
  let n = 0;
  const WRITES = {
    'Guardar: marcar una asistencia': () => api.setAttendance({ class_id: cls, student_id: api.getAttendance({ class_id: cls, date: '2027-11-10' })[0].student_id, date: '2027-11-10', present: (n++) % 2 === 0 }),
    'Guardar: registrar un pago': () => api.savePayment({ student_id: sid, date: FAKE_TODAY, amount: 100, period: month, concept: 'Prueba' }),
    'Guardar: editar un alumno': () => api.saveStudent({ ...api.getStudent(sid), notes: `n${n++}` }),
  };
  for (const [k, fn] of Object.entries(WRITES)) results[k] = time(fn, Math.max(REPS, 25)); // las escrituras varían más: más repeticiones
  close();
  fs.rmSync(dir, { recursive: true, force: true });
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  const w = Math.max(...Object.keys(results).map((k) => k.length));
  for (const [k, v] of Object.entries(results)) console.log(`${k.padEnd(w)}  ${v.toFixed(2).padStart(9)} ms`);
})();
