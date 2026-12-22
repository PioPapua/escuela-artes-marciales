// Genera una base de prueba con el volumen de ~1 año de uso de la escuela (datos inventados, siempre los mismos).
// Uso: node bench/fixture.js <archivo.sqlite>
// Se usa para medir el rendimiento (bench/bench.js) y comparar versiones (bench/equivalence.js).
// Los datos se insertan con SQL directo (no con la API) para que el archivo sea idéntico sin importar la versión del código.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const FAKE_TODAY = '2027-11-15'; // «hoy» en la base de prueba: un año después de empezar a registrar deudas (2026-11)
const START = '2026-11-01';

// Generador pseudoaleatorio con semilla fija (mulberry32): siempre los mismos datos.
let seed = 20261117;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const weekday = (s) => ((new Date(s + 'T12:00:00').getDay() + 6) % 7) + 1;

const FIRST = ['Ana', 'Juan', 'Lucía', 'Pedro', 'Sofía', 'Martín', 'Valentina', 'Diego', 'Camila', 'Tomás', 'Julieta', 'Mateo', 'Florencia', 'Lucas', 'Agustina', 'Santiago', 'Paula', 'Nicolás', 'Carla', 'Federico'];
const LAST = ['García', 'Rodríguez', 'López', 'Martínez', 'Pérez', 'Gómez', 'Fernández', 'Díaz', 'Sánchez', 'Romero', 'Álvarez', 'Torres', 'Ruiz', 'Ramírez', 'Flores', 'Acosta', 'Benítez', 'Medina', 'Herrera', 'Suárez', 'Aguirre', 'Giménez', 'Molina', 'Castro', 'Ortiz'];

async function build(file) {
  // 1) Esquema y datos iniciales: se crea la base con la versión del código que esté en este proyecto.
  process.env.ESCUELA_FAKE_TODAY = START;
  const { openDatabase } = require(path.join(__dirname, '..', 'electron', 'db.js'));
  if (fs.existsSync(file)) fs.unlinkSync(file);
  const s0 = await openDatabase(file);
  s0.close();
  // 2) Volumen: SQL directo.
  const SQL = await initSqlJs({ wasmBinary: fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')) });
  const db = new SQL.Database(fs.readFileSync(file));
  const q = (sql, p = []) => { const st = db.prepare(sql); st.bind(p); const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out; };
  const run = (sql, p = []) => { db.run(sql, p); return q('SELECT last_insert_rowid() AS id')[0].id; };
  db.exec('BEGIN');
  const classes = q('SELECT c.id, c.discipline FROM classes c ORDER BY c.id');
  const sched = q('SELECT class_id, weekday FROM schedules');
  const teacher = q('SELECT id FROM students WHERE is_teacher = 1')[0].id;
  run("INSERT OR REPLACE INTO settings (key, value) VALUES ('gradeScales', ?)", [JSON.stringify({ Taiji: [{ rank: 'Blanco', pct: 100 }, { rank: 'Amarillo', pct: 30 }, { rank: 'Naranja', pct: 30 }, { rank: 'Verde', pct: 30 }] })]);
  run("INSERT INTO fees (from_period, amount) VALUES ('2027-04', 42000)");
  run("INSERT INTO fees (from_period, amount, exam_amount) VALUES ('2027-09', 48000, 50000)");

  // Alumnos: 434 anteriores (números 1..434) + 170 nuevos durante el año (894 en adelante).
  const students = [];
  for (let i = 0; i < 604; i++) {
    const legacy = i < 434;
    const join = legacy ? addDays('2015-01-01', Math.floor(rnd() * 4000)) : addDays(START, Math.floor(rnd() * 370));
    const id = run(`INSERT INTO students (first_name, last_name, dni, birth_date, phone, email, join_date, active, student_number, form_signed_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`, [pick(FIRST), `${pick(LAST)} ${i}`, String(20000000 + Math.floor(rnd() * 25000000)),
      addDays('1960-01-01', Math.floor(rnd() * 20000)), `11-${4000 + i}-0000`, `alumno${i}@ejemplo.com`, join,
      legacy ? i + 1 : 894 + i - 434, legacy ? join : (rnd() < 0.9 ? join : null)]);
    students.push({ id, join });
  }
  // Inscripciones: ~330 alumnos activos en 1 o 2 clases; ~150 que dejaron una clase durante el año (historial).
  const enrolled = new Map(); // class_id → [{ id, since }]
  for (const c of classes) enrolled.set(c.id, []);
  for (const st of students) {
    const r = rnd();
    const since = st.join > START ? st.join : START;
    if (r < 0.55) {
      const cs = rnd() < 0.2 ? [pick(classes), pick(classes)] : [pick(classes)];
      for (const c of new Set(cs)) {
        run('INSERT INTO enrollments (student_id, class_id, since) VALUES (?, ?, ?)', [st.id, c.id, since]);
        enrolled.get(c.id).push({ id: st.id, since, until: '9999-12-31' });
      }
      run('UPDATE students SET active = 1 WHERE id = ?', [st.id]);
    } else if (r < 0.8) {
      const c = pick(classes);
      const until = addDays(since, 30 + Math.floor(rnd() * 300));
      if (until < FAKE_TODAY && until > since) {
        run('INSERT INTO enrollment_history (student_id, class_id, since, until) VALUES (?, ?, ?, ?)', [st.id, c.id, since, until]);
        enrolled.get(c.id).push({ id: st.id, since, until });
        run("UPDATE students SET leave_date = ?, leave_reason = 'Sin clases asignadas' WHERE id = ?", [until, st.id]);
      }
    }
  }
  // Asistencia: cada día con horario de cada clase, desde el inicio hasta «hoy» (85% presentes).
  const holidays = new Set(q('SELECT date FROM holidays WHERE class_id IS NULL').map((r) => r.date));
  for (let d = START; d <= FAKE_TODAY; d = addDays(d, 1)) {
    if (holidays.has(d)) continue;
    const wd = weekday(d);
    for (const c of classes) {
      if (!sched.some((x) => x.class_id === c.id && x.weekday === wd)) continue;
      for (const m of enrolled.get(c.id)) {
        if (m.since <= d && d < m.until) run('INSERT INTO attendance (class_id, student_id, date, present) VALUES (?, ?, ?, ?)', [c.id, m.id, d, rnd() < 0.85 ? 1 : 0]);
      }
    }
  }
  // Pagos de cuota: cada mes, el 80% de los alumnos inscriptos paga (algunos parcial, algunos exentos).
  const months = [];
  for (let y = 2026, m = 11; `${y}-${String(m).padStart(2, '0')}` <= FAKE_TODAY.slice(0, 7); m === 12 ? (y++, m = 1) : m++) months.push(`${y}-${String(m).padStart(2, '0')}`);
  const payers = [...new Set([...enrolled.values()].flat().map((m) => m.id))];
  for (const p of months) {
    for (const sid of payers) {
      const x = rnd();
      if (x < 0.8) run(`INSERT INTO payments (student_id, date, amount, concept, period, method, exempt, currency) VALUES (?, ?, ?, 'Cuota', ?, ?, 0, 'ARS')`,
        [sid, `${p}-${String(1 + Math.floor(rnd() * 15)).padStart(2, '0')}`, x < 0.75 ? 37000 : 20000, p, pick(['efectivo', 'transferencia'])]);
      else if (x < 0.83) run(`INSERT INTO payments (student_id, date, amount, concept, period, exempt, currency) VALUES (?, ?, 37000, 'Cuota', ?, 1, 'ARS')`, [sid, `${p}-05`, p]);
    }
  }
  // Exámenes: uno cada dos meses, ~40 inscriptos cada uno; aprobados con su graduación y pagos.
  const ranks = ['Blanco', 'Amarillo', 'Naranja', 'Verde', 'Azul', 'Marrón', 'Negro'];
  for (const date of ['2026-12-12', '2027-02-20', '2027-04-17', '2027-06-19', '2027-08-21', '2027-10-16', '2027-12-11']) {
    const exam = run('INSERT INTO exams (date, fee) VALUES (?, 37000)', [date]);
    const used = new Set();
    for (let i = 0; i < 40; i++) {
      const c = pick(classes);
      const m = pick(enrolled.get(c.id));
      if (!m || used.has(`${m.id}|${c.discipline}`)) continue;
      used.add(`${m.id}|${c.discipline}`);
      const past = date <= FAKE_TODAY;
      const result = past ? pick(['aprobado', 'aprobado', 'aprobado', 'desaprobado', 'ausente']) : 'pendiente';
      const rank = pick(ranks);
      const grade = result === 'aprobado' ? run("INSERT INTO grades (student_id, date, discipline, rank, notes, result) VALUES (?, ?, ?, ?, 'Examen aprobado', 'aprobado')", [m.id, date, c.discipline, rank]) : null;
      const reg = run('INSERT INTO exam_registrations (exam_id, student_id, discipline, rank, result, grade_id, fee) VALUES (?, ?, ?, ?, ?, ?, ?)', [exam, m.id, c.discipline, rank, result, grade, 37000 + Math.floor(rnd() * 10) * 1000]);
      if (rnd() < 0.7) run(`INSERT INTO payments (student_id, date, amount, concept, period, exam_registration_id, exempt, currency) VALUES (?, ?, 30000, 'Examen', ?, ?, 0, 'ARS')`, [m.id, date, date.slice(0, 7), reg]);
    }
  }
  // Graduaciones cargadas a mano (historial previo).
  for (let i = 0; i < 300; i++) {
    const st = pick(students);
    run("INSERT INTO grades (student_id, date, discipline, rank, result) VALUES (?, ?, ?, ?, 'aprobado')", [st.id, addDays('2018-01-01', Math.floor(rnd() * 3000)), pick(classes).discipline, pick(ranks)]);
  }
  // Seminarios con alumnos y externos, asistencia y pagos (algunos en USD).
  for (let i = 0; i < 8; i++) {
    const start = addDays(START, 20 + i * 45);
    const sem = run('INSERT INTO seminars (discipline, topic, hours, start_date, end_date, fee, fee_usd) VALUES (?, ?, 6, ?, ?, 60000, ?)', [pick(classes).discipline, `Forma ${i}`, start, addDays(start, 1), i % 2 ? 60 : null]);
    for (let j = 0; j < 15; j++) {
      let reg;
      if (j < 12) {
        const st = pick(students);
        if (q('SELECT 1 FROM seminar_registrations WHERE seminar_id = ? AND student_id = ?', [sem, st.id]).length) continue;
        reg = run('INSERT INTO seminar_registrations (seminar_id, student_id) VALUES (?, ?)', [sem, st.id]);
        if (rnd() < 0.6) {
          const usd = i % 2 && rnd() < 0.5; // los seminarios impares aceptan dólares ($ 60.000 o USD 60)
          run(`INSERT INTO payments (student_id, date, amount, concept, period, seminar_registration_id, exempt, currency) VALUES (?, ?, ?, 'Seminario', ?, ?, 0, ?)`,
            [st.id, start, usd ? 60 : 60000, start.slice(0, 7), reg, usd ? 'USD' : 'ARS']);
        }
      } else {
        const x = run('INSERT INTO seminar_externals (first_name, last_name, dni) VALUES (?, ?, ?)', [pick(FIRST), `Externo ${i}-${j}`, String(30000000 + i * 100 + j)]);
        reg = run('INSERT INTO seminar_registrations (seminar_id, external_id) VALUES (?, ?)', [sem, x]);
        run(`INSERT INTO payments (student_id, date, amount, concept, period, seminar_registration_id, exempt, currency) VALUES (NULL, ?, 60000, 'Seminario', ?, ?, 0, 'ARS')`, [start, start.slice(0, 7), reg]);
      }
      for (const d of [start, addDays(start, 1)]) run('INSERT INTO seminar_attendance (registration_id, date, present) VALUES (?, ?, ?)', [reg, d, rnd() < 0.9 ? 1 : 0]);
    }
  }
  // Torneos internos y externos con inscripciones y pagos.
  for (let i = 0; i < 4; i++) {
    const date = addDays(START, 60 + i * 90);
    const kind = i % 2 ? 'externo' : 'interno';
    const t = run('INSERT INTO tournaments (kind, date, host, fee) VALUES (?, ?, ?, 25000)', [kind, date, kind === 'externo' ? 'Escuela Amiga' : null]);
    const used = new Set();
    for (let j = 0; j < 30; j++) {
      const st = pick(students);
      const style = pick(['internas', 'externas', 'taiji']);
      if (used.has(`${st.id}|${style}`)) continue;
      used.add(`${st.id}|${style}`);
      run('INSERT INTO tournament_registrations (tournament_id, student_id, age, style, category, demo_short) VALUES (?, ?, ?, ?, ?, 1)', [t, st.id, 20 + (j % 30), style, pick(['inicial', 'basico', 'avanzado'])]);
      if (rnd() < 0.6) run(`INSERT INTO payments (student_id, date, amount, concept, period, tournament_id, exempt, currency) VALUES (?, ?, 25000, 'Torneo', ?, ?, 0, 'ARS')`, [st.id, date, date.slice(0, 7), t]);
    }
  }
  // Clases suspendidas sueltas.
  for (let i = 0; i < 20; i++) run("INSERT OR IGNORE INTO holidays (date, class_id, name, kind, source) VALUES (?, ?, 'Suspendida', 'suspendida', 'manual')", [addDays(START, Math.floor(rnd() * 370)), pick(classes).id]);
  run('UPDATE students SET is_instructor = 1 WHERE id IN (SELECT id FROM students WHERE active = 1 AND is_teacher = 0 ORDER BY id LIMIT 5)');
  db.exec('COMMIT');
  // La base de prueba representa una base existente de una versión anterior: sin los índices que agrega el código
  // nuevo al abrirla (si no, la versión anterior también los aprovecharía y la comparación no sería justa).
  for (const { name } of q("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")) db.exec(`DROP INDEX ${name}`);
  db.exec('VACUUM');
  fs.writeFileSync(file, Buffer.from(db.export()));
  const counts = Object.fromEntries(['students', 'enrollments', 'enrollment_history', 'attendance', 'payments', 'grades', 'exam_registrations', 'seminar_registrations', 'tournament_registrations']
    .map((t) => [t, q(`SELECT COUNT(*) AS n FROM ${t}`)[0].n]));
  db.close();
  void teacher;
  return counts;
}

module.exports = { build, FAKE_TODAY };
if (require.main === module) {
  build(process.argv[2] || path.join(__dirname, 'fixture.sqlite')).then((c) => {
    console.log(JSON.stringify(c));
    console.log(`${(fs.statSync(process.argv[2] || path.join(__dirname, 'fixture.sqlite')).size / 1024 / 1024).toFixed(1)} MB`);
  });
}
