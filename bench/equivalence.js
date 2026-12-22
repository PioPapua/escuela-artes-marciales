// Verifica que dos versiones del código se comporten exactamente igual: ejecuta la misma secuencia de lecturas y
// escrituras sobre la base de prueba y compara cada respuesta (o error) y el contenido final de todas las tablas.
// Uso: node bench/equivalence.js --a <carpeta versión A> --b <carpeta versión B> [--db <base.sqlite>]
//   --db compara sobre una copia de otra base (p. ej. la real) y solo con lecturas (la base original no se toca).
//      (internamente: node bench/equivalence.js --src <carpeta> --dump <salida.json> genera las respuestas de una versión)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { build, FAKE_TODAY } = require('./fixture');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };

async function dump(src, fixture, out) {
  process.env.ESCUELA_FAKE_TODAY = FAKE_TODAY;
  const { openDatabase } = require(path.join(path.resolve(src), 'electron', 'db.js'));
  const file = path.join(path.dirname(out), `e-${path.basename(out)}.sqlite`);
  fs.copyFileSync(fixture, file);
  const { api, close } = await openDatabase(file);
  const log = [];
  const call = (method, args) => {
    let r;
    try { r = { data: api[method](args) }; } catch (e) { r = { error: e.message }; }
    // Se guarda una copia normalizada: sin marcas de hora reales (created_at) y sin el objeto interno de sql.js
    // que devuelven algunas escrituras (no tiene datos de la escuela).
    const norm = JSON.parse(JSON.stringify(r, (k, v) => (k === 'created_at' || k === 'updated_at' ? '<hora>'
      : v && typeof v === 'object' && typeof v.filename === 'string' && v.filename.startsWith('dbfile_') && 'db' in v ? '<Database>' : v)) ?? null);
    log.push([method, args, norm]);
    return r.data;
  };
  const months = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-03', '2027-06', '2027-09', '2027-10', '2027-11', '2027-12'];
  const reads = () => {
    const students = call('listStudents', { status: 'all' });
    call('listStudents', {}); call('listStudents', { status: 'inactive' }); call('listStudents', { instructorsOnly: true });
    call('listStudents', { unsignedOnly: true, status: 'all' }); call('listStudents', { search: 'Gar' }); call('listStudents', { search: '12', status: 'all' });
    for (const s of students) { call('getStudent', s.id); call('studentDebts', s.id); }
    for (const s of students.slice(0, 120)) {
      call('studentSheet', s.id); call('studentCard', s.id); call('gradeDisciplines', s.id); call('studentDisciplines', s.id);
      call('seminarDebts', { student_id: s.id }); call('tournamentDebts', { student_id: s.id }); call('examDebts', { student_id: s.id });
      for (const d of ['Taiji', 'Bak Siu Lam', 'Wing Chun']) {
        call('nextRank', { student_id: s.id, discipline: d });
        call('examFeeFor', { discipline: d, rank: 'Amarillo', date: '2027-10-16', student_id: s.id });
      }
      call('feeFor', { student_id: s.id, period: '2027-05' });
    }
    const classes = call('listClasses', { includeInactive: true }); call('listClasses', {});
    for (const c of classes) {
      for (const m of ['2026-11', '2027-03', '2027-10', '2027-11']) {
        call('getAttendanceRange', { class_id: c.id, from: `${m}-01`, to: `${m}-30` });
        call('getAttendanceRange', { class_id: c.id, from: `${m}-01`, to: `${m}-07`, all_days: true });
        call('getAttendance', { class_id: c.id, date: `${m}-10` });
      }
      call('holidaysFor', { class_id: c.id, from: '2027-01-01', to: '2027-12-31' });
    }
    for (const p of months) { call('debts', { period: p }); call('paymentStatus', { period: p }); }
    call('debtsYear', { year: '2027' }); call('debtsYear', { year: '2026' });
    call('listPayments', {}); call('listPayments', { from: '2027-10-01', to: '2027-10-31' }); call('listPayments', { search: 'Torneo' });
    call('listPayments', { student_id: students[5].id });
    for (const now of ['2027-11-15T08:00', '2027-11-15T18:10', '2027-11-14T23:00', '2027-12-24T12:00']) { call('dashboard', { now }); call('currentClass', { now }); }
    for (const d of ['2027-11-15', '2027-11-16', '2027-05-25']) call('classesOn', d);
    call('incomeByMonth', { year: '2027' }); call('attendanceByClass', { from: '2027-01-01', to: '2027-12-31' }); call('attendanceByClass', { from: '2026-11-01', to: '2026-11-30' });
    call('listHolidays', { year: 2027 });
    const exams = call('listExams'); for (const e of exams) call('getExam', e.id);
    call('listRegistrations', { pending: true }); call('recentExamDates'); call('listDisciplines'); call('gradeScales'); call('listGrades', {});
    const sems = call('listSeminars'); for (const s of sems) { call('getSeminar', s.id); call('seminarSheet', { seminar_id: s.id }); }
    call('seminarTopics'); call('listSeminarExternals');
    const tors = call('listTournaments'); for (const t of tors) { call('getTournament', t.id); call('tournamentSheet', t.id); }
    call('listFees'); call('currentFee'); call('publicSettings'); call('listInstructors'); call('listProfessors'); call('getTeacher'); call('nextStudentNumber');
    call('examCertificates', { exam_id: exams[0].id });
    return { students, classes, exams, sems, tors };
  };
  const { students, classes, exams, sems, tors } = reads();
  if (!process.env.ONLY_READS) writes();
  function writes() {
  // Escrituras: altas, ediciones, bajas, pagos, asistencia, exámenes, seminarios, torneos y configuración.
  const act = students.filter((s) => s.active);
  const c0 = classes[0].id; const c1 = classes[1].id;
  const nuevo = call('saveStudent', { first_name: 'Nuevo', last_name: 'Alumno', class_ids: [c0, c1] });
  call('saveStudent', { first_name: 'Dup', last_name: 'Número', student_number: students[0].student_number });
  call('saveStudent', { first_name: 'Bis', last_name: 'Alumno', student_number: '12 bis', class_ids: [c1] });
  call('saveStudent', { ...call('getStudent', act[0].id), class_ids: [c1] });
  call('deactivateStudent', { id: act[1].id, leave_date: '2027-11-12', leave_reason: 'Mudanza' });
  call('setAttendance', { class_id: c0, student_id: nuevo, date: FAKE_TODAY, present: true });
  call('saveAttendance', { class_id: c1, date: '2027-11-10', records: call('getAttendance', { class_id: c1, date: '2027-11-10' }).map((r, i) => ({ student_id: r.student_id, present: i % 2 === 0 })) });
  call('savePayment', { student_id: act[2].id, date: FAKE_TODAY, amount: 48000, period: '2027-11', concept: 'Cuota' });
  call('savePayment', { student_id: act[3].id, date: FAKE_TODAY, amount: 10, period: '2027-11', exempt: true });
  const pend = call('listRegistrations', { pending: true });
  if (pend[0]) call('savePayment', { student_id: pend[0].student_id, date: FAKE_TODAY, amount: 5000, exam_registration_id: pend[0].id });
  const ex = call('saveExam', { date: '2027-11-27' });
  call('registerToExam', { exam_id: ex, student_id: nuevo, discipline: classes[0].discipline, rank: 'Blanco' });
  call('registerToExam', { exam_id: exams[1].id, student_id: act[4].id, discipline: 'Taiji', rank: 'Amarillo' });
  const done = call('getExam', exams[1].id).registrations;
  if (done[0]) { call('setExamResult', { id: done[0].id, result: 'desaprobado' }); call('setExamResult', { id: done[0].id, result: 'aprobado' }); }
  call('saveSettings', { schoolName: 'Mei Hua Prueba', multiDisciplineDiscount: '15' });
  call('saveGradeScales', { Taiji: [{ rank: 'Blanco', pct: 100 }, { rank: 'Amarillo', pct: 40 }] });
  call('setCurrentFee', 50000);
  call('saveClass', { ...classes[2], schedules: [{ weekday: 6, start_time: '15:00', end_time: '16:30' }] });
  call('setClassActive', { id: classes[3].id, active: false });
  call('saveHoliday', { date: '2027-11-20', name: 'Prueba', kind: 'feriado' });
  call('registerToSeminar', { seminar_id: sems[0].id, student_id: nuevo });
  call('registerExternalToSeminar', { seminar_id: sems[1].id, external: { first_name: 'Ext', last_name: 'Prueba', dni: '40111222' } });
  call('saveTournamentRegistration', { tournament_id: tors[0].id, student_id: nuevo, age: 30, style: 'taiji', category: 'inicial' });
  call('savePayment', { tournament_id: tors[0].id, student_id: nuevo, date: FAKE_TODAY, amount: 1000 });
  const debt = call('studentDebts', act[5].id);
  call('cancelDebtsForAbandonment', { student_id: act[5].id, keys: debt.items.map((x) => x.key), deactivate: true });
  call('setFormSigned', { id: nuevo, date: FAKE_TODAY });
  call('deleteStudent', act[6].id);
  call('saveGrade', { student_id: act[7].id, date: '2027-11-01', discipline: 'Taiji', rank: 'Verde' });
  // Casos borde: la misma disciplina escrita distinto en dos clases (qué variante se muestra depende del orden de las
  // clases) y alumnos que dejan una de ellas; ids que llegan como texto.
  const taiji = classes.filter((c) => /taiji/i.test(c.discipline || '')).map((c) => c.id);
  const upper = call('saveClass', { name: 'Taiji mayúsculas', discipline: 'TAIJI', schedules: [{ weekday: 2, start_time: '10:00', end_time: '11:00' }] });
  const both = call('saveStudent', { first_name: 'Dos', last_name: 'Variantes', class_ids: [upper, ...taiji] });
  const leaves = call('saveStudent', { first_name: 'Deja', last_name: 'Variante', class_ids: [upper, classes[5].id] });
  process.env.ESCUELA_FAKE_TODAY = '2027-11-16';
  call('saveStudent', { ...call('getStudent', leaves), class_ids: [classes[5].id] });
  call('saveStudent', { ...call('getStudent', both), class_ids: [upper] });
  for (const id of [both, leaves, act[8].id, act[9].id]) {
    for (const per of ['2027-11', '2027-12']) { call('feeFor', { student_id: id, period: per }); call('feeFor', { student_id: String(id), period: per }); }
    call('examDebts', { student_id: String(id) }); call('seminarDebts', { student_id: String(id) }); call('tournamentDebts', { student_id: String(id) });
    call('studentDebts', String(id));
  }
  for (const s of students.slice(0, 40)) { call('seminarDebts', { student_id: String(s.id), onlyDue: true }); call('tournamentDebts', { student_id: String(s.id) }); call('examDebts', { student_id: `${s.id}`, period: '2027-10' }); }
  reads();
  process.env.ESCUELA_FAKE_TODAY = FAKE_TODAY;
  }
  // Contenido final de todas las tablas (sin las marcas de hora reales ni el hash de la contraseña).
  const tables = {};
  close();
  const initSqlJs = require(require.resolve('sql.js', { paths: [path.resolve(src)] }));
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(file));
  const names = db.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")[0].values.map((r) => r[0]);
  for (const t of names) {
    const r = db.exec(`SELECT * FROM ${t} ORDER BY rowid`)[0];
    if (!r) { tables[t] = []; continue; }
    const keep = r.columns.map((c, i) => [c, i]).filter(([c]) => c !== 'created_at' && c !== 'updated_at');
    tables[t] = r.values.map((v) => Object.fromEntries(keep.map(([c, i]) => [c, v[i]])));
  }
  db.close();
  fs.writeFileSync(out, JSON.stringify({ calls: log, tables }));
}

function firstDiff(a, b, p = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return `${p}: ${JSON.stringify(a)?.slice(0, 200)} ≠ ${JSON.stringify(b)?.slice(0, 200)}`;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  if (JSON.stringify(Object.keys(a)) !== JSON.stringify(Object.keys(b))) return `${p}: claves distintas ${JSON.stringify(Object.keys(a))} ≠ ${JSON.stringify(Object.keys(b))}`;
  for (const k of keys) { const d = firstDiff(a[k], b[k], `${p}.${k}`); if (d) return d; }
  return null;
}

(async () => {
  if (arg('--src')) { await dump(arg('--src'), arg('--fixture'), arg('--dump')); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'equiv-'));
  const fixture = path.join(dir, 'fixture.sqlite');
  if (arg('--db')) { fs.copyFileSync(arg('--db'), fixture); process.env.ONLY_READS = '1'; } else await build(fixture);
  const out = {};
  for (const v of ['a', 'b']) {
    out[v] = path.join(dir, `${v}.json`);
    execFileSync(process.execPath, [__filename, '--src', arg(`--${v}`), '--fixture', fixture, '--dump', out[v]], { stdio: 'inherit', maxBuffer: 1 << 30 });
  }
  const A = JSON.parse(fs.readFileSync(out.a)); const B = JSON.parse(fs.readFileSync(out.b));
  let bad = 0;
  if (A.calls.length !== B.calls.length) { console.log(`Distinta cantidad de llamadas: ${A.calls.length} ≠ ${B.calls.length}`); bad++; }
  for (let i = 0; i < Math.min(A.calls.length, B.calls.length); i++) {
    const d = firstDiff(A.calls[i][2], B.calls[i][2]);
    if (d) { bad++; if (bad <= 15) console.log(`✗ ${A.calls[i][0]}(${JSON.stringify(A.calls[i][1])?.slice(0, 80)})${d}`); }
  }
  for (const t of Object.keys({ ...A.tables, ...B.tables })) {
    const d = firstDiff(A.tables[t], B.tables[t], t);
    if (d) { bad++; console.log(`✗ tabla ${d}`); }
  }
  const errors = A.calls.filter((c) => c[2].error).length;
  console.log(bad ? `${bad} diferencias` : `Idénticas: ${A.calls.length} llamadas (${errors} con error esperado, iguales en ambas) y ${Object.keys(A.tables).length} tablas`);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
