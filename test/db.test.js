const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { openDatabase, today } = require('../electron/db');
// Ejecuta fn como si ya hubieran pasado los exámenes de las pruebas (que están en fechas futuras).
// Los pagos con fecha posterior a hoy se rechazan: en las pruebas se registran como si fuera el día del pago.
const onDay = (date, fn) => {
  if (!date || date <= today()) return fn();
  const prev = process.env.ESCUELA_FAKE_TODAY; process.env.ESCUELA_FAKE_TODAY = date;
  try { return fn(); } finally { if (prev === undefined) delete process.env.ESCUELA_FAKE_TODAY; else process.env.ESCUELA_FAKE_TODAY = prev; }
};
const savePay = (api, d) => onDay(d && d.date, () => api.savePayment(d));
// Fija «hoy» durante toda una prueba (las que usan fechas concretas de 2026 no deben depender del día en que se corren).
const fixToday = (t, date) => {
  const prev = process.env.ESCUELA_FAKE_TODAY; process.env.ESCUELA_FAKE_TODAY = date;
  t.after(() => { if (prev === undefined) delete process.env.ESCUELA_FAKE_TODAY; else process.env.ESCUELA_FAKE_TODAY = prev; });
};
const payMerch = (api, d) => onDay(d && d.date, () => api.payMerchDebts(d));
// El DNI es obligatorio en las altas: las pruebas que no lo indican usan uno inventado (distinto en cada alta).
let nextDni = 40000000;
const saveSt = (api, d) => api.saveStudent(d && !d.id && d.dni === undefined && !d.is_teacher ? { ...d, dni: String(nextDni++) } : d);
const later = (fn) => { process.env.ESCUELA_FAKE_TODAY = '2027-06-30'; try { return fn(); } finally { delete process.env.ESCUELA_FAKE_TODAY; } };

test('flujo completo de la escuela', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  // todos los días, para poder tomar asistencia "hoy" sea el día que sea
  const k = api.saveClass({ name: 'Karate Infantil', instructor: 'Ana', schedules: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start_time: '18:00', end_time: '19:00' })) });
  assert.throws(() => api.saveClass({ name: 'Mal', schedules: [{ weekday: 2, start_time: '19:00', end_time: '18:00' }] }), /posterior/);
  const a = saveSt(api, { first_name: 'Juan', last_name: 'Pérez', class_ids: [k] });
  const b = saveSt(api, { first_name: 'Lucía', last_name: 'Gómez', class_ids: [k] });
  assert.throws(() => saveSt(api, { first_name: 'Sin apellido' }), /obligatorio/);
  assert.equal(api.listClasses()[0].enrolled, 2);
  const period = today().slice(0, 7);
  savePay(api, { student_id: a, date: today(), amount: '15000', period, concept: 'Cuota' });
  assert.throws(() => savePay(api, { student_id: a, date: today(), amount: 0 }), /mayor a cero/);
  api.saveFee({ from_period: period, amount: 15000 });
  assert.deepEqual(api.debts({ period }).rows.filter((r) => r.due > 0).map((r) => r.id), [b]);
  api.saveGrade({ student_id: a, date: '2026-01-10', discipline: 'Karate Infantil', rank: 'Blanco' });
  api.saveGrade({ student_id: a, date: '2026-06-10', discipline: 'Karate Infantil', rank: 'Amarillo' });
  assert.throws(() => api.saveGrade({ student_id: a, date: '2026-06-10', discipline: 'Taiji', rank: 'Blanco' }), /no cursa Taiji/);
  api.saveAttendance({ class_id: k, date: today(), records: [{ student_id: a, present: true }, { student_id: b, present: false }] });
  api.saveAttendance({ class_id: k, date: today(), records: [{ student_id: b, present: true }] }); // corrección
  api.deactivateStudent({ id: b, leave_reason: 'Mudanza' });
  // desde el día de la baja ya no figura en la clase (lo cargado ese día se borra), ni en la lista de activos
  assert.equal(api.getAttendance({ class_id: k, date: today() }).length, 1);
  assert.equal(api.getAttendance({ class_id: k, date: '2030-01-01' }).length, 1);
  assert.equal(api.listStudents().length, 1);
  close();
  // persistencia: reabrir el archivo
  ({ api, close } = await openDatabase(file, { seed: false }));
  const juan = api.getStudent(a);
  assert.equal(juan.grades[0].rank, 'Amarillo');
  assert.equal(api.listStudents()[0].current_rank, 'Amarillo');
  assert.equal(api.incomeByMonth({ year: today().slice(0, 4) })[Number(period.slice(5)) - 1].total, 15000);
  const att = api.attendanceByClass({ from: today(), to: '2100-01-01' })[0];
  assert.deepEqual([att.sessions, att.presents, att.absents], [1, 1, 0]);
  assert.equal(api.getStudent(b).leave_reason, 'Mudanza');
  assert.throws(() => api.reactivateStudent(b), /al menos una clase/); // sin clases no puede estar activo
  saveSt(api, { id: b, first_name: 'Lucía', last_name: 'Gómez', class_ids: [k] }); // al inscribirlo vuelve a estar activo
  assert.equal(api.getStudent(b).active, 1);
  assert.equal(api.dashboard().activeStudents, 2);
  close();
});

test('una base nueva trae las clases de Mei Hua, y no se vuelven a cargar al reabrir', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file);
  const classes = api.listClasses();
  assert.equal(classes.length, 9);
  const taiji = classes.find((c) => c.name === 'Taiji 9:30');
  assert.deepEqual(taiji.schedules.map((s) => [s.weekday, s.start_time, s.end_time]), [[1, '09:30', '11:00'], [3, '09:30', '11:00'], [5, '09:30', '11:00']]);
  const wc = classes.find((c) => c.name === 'Wing Chun');
  assert.deepEqual(wc.schedules.map((s) => [s.weekday, s.start_time, s.end_time]), [[2, '20:00', '21:30'], [4, '20:00', '21:30']]);
  api.deleteClass(wc.id);
  close();
  ({ api, close } = await openDatabase(file));
  assert.equal(api.listClasses().length, 8);
  close();
});

test('planilla de asistencia por semana o mes', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  // Martes, jueves y sábado; después se saca el sábado (queda una carga vieja en un día sin horario)
  const tjs = [2, 4, 6].map((weekday) => ({ weekday, start_time: '20:00', end_time: '21:30' }));
  const c = api.saveClass({ name: 'Wing Chun', schedules: tjs });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [c] });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Luna', class_ids: [c] });
  // Semana del lunes 2 al domingo 8 de noviembre de 2026: martes 3 y jueves 5; se agrega el sábado 7 por tener asistencia cargada
  api.setAttendance({ class_id: c, student_id: a, date: '2026-11-03', present: true });
  api.setAttendance({ class_id: c, student_id: b, date: '2026-11-03', present: false });
  api.setAttendance({ class_id: c, student_id: a, date: '2026-11-07', present: true });
  api.saveClass({ id: c, name: 'Wing Chun', schedules: tjs.slice(0, 2) });
  let r = api.getAttendanceRange({ class_id: c, from: '2026-11-02', to: '2026-11-08' });
  assert.deepEqual(r.dates, ['2026-11-03', '2026-11-05', '2026-11-07']);
  assert.deepEqual(r.unscheduled, ['2026-11-07']);
  assert.throws(() => api.setAttendance({ class_id: c, student_id: a, date: '2026-11-07', present: false }), /no se dicta/);
  assert.equal(r.students.length, 2);
  assert.equal(r.records.length, 3);
  // borrar una celda
  api.setAttendance({ class_id: c, student_id: a, date: '2026-11-07', present: null });
  r = api.getAttendanceRange({ class_id: c, from: '2026-11-02', to: '2026-11-08' });
  assert.deepEqual(r.dates, ['2026-11-03', '2026-11-05']);
  // un alumno dado de baja sigue apareciendo en el período donde tiene asistencia, pero no en otros
  api.deactivateStudent({ id: b });
  assert.equal(api.getAttendanceRange({ class_id: c, from: '2026-11-01', to: '2026-11-30' }).students.length, 2);
  assert.equal(api.getAttendanceRange({ class_id: c, from: '2026-12-01', to: '2026-12-31' }).students.length, 1);
  // mes completo: 4 martes + 4 jueves en noviembre 2026
  assert.equal(api.getAttendanceRange({ class_id: c, from: '2026-11-01', to: '2026-11-30' }).dates.length, 8);
  close();
});

test('feriados oficiales y días sin clase', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file);
  const y2026 = api.listHolidays({ year: 2026 });
  assert.equal(y2026.length, 16);
  assert.ok(y2026.find((h) => h.date === '2026-11-23' && h.source === 'oficial' && h.kind === 'feriado'));
  assert.equal(api.listHolidays({ year: 2027 }).length, 16);
  // Wing Chun (martes y jueves): el martes 24/3/2026 es feriado
  const wc = api.listClasses().find((c) => c.name === 'Wing Chun');
  const r = api.getAttendanceRange({ class_id: wc.id, from: '2026-03-23', to: '2026-03-29' });
  assert.deepEqual(r.dates, ['2026-03-24', '2026-03-26']);
  assert.equal(r.holidays['2026-03-24'].name, 'Día Nacional de la Memoria por la Verdad y la Justicia');
  // día sin clase solo para Wing Chun el jueves 26; no afecta a otra clase
  assert.throws(() => api.saveHoliday({ date: '2026-03-26', name: 'Sin tipo', class_id: wc.id }), /Elegí si es/);
  assert.throws(() => api.saveHoliday({ date: '2026-03-26', name: 'Sin clase elegida', kind: 'suspendida' }), /qué clase/);
  api.saveHoliday({ date: '2026-03-26', name: 'Instructor de viaje', kind: 'suspendida', class_id: wc.id });
  assert.throws(() => api.saveHoliday({ date: '2026-03-26', name: 'Repetido', kind: 'suspendida', class_id: wc.id }), /suspendida en esa fecha/);
  assert.throws(() => api.saveHoliday({ date: '2026-03-24', name: 'Repetido', kind: 'feriado' }), /ya figura como feriado/);
  // un feriado manual siempre es para toda la escuela, aunque venga con clase
  api.saveHoliday({ date: '2026-09-21', name: 'Aniversario de la escuela', kind: 'feriado', class_id: wc.id });
  assert.equal(api.listHolidays({ year: 2026 }).find((h) => h.date === '2026-09-21').class_id, null);
  assert.equal(api.getAttendanceRange({ class_id: bsl_id(api), from: '2026-09-21', to: '2026-09-21' }).holidays['2026-09-21'].kind, 'feriado');
  assert.equal(api.getAttendanceRange({ class_id: wc.id, from: '2026-03-23', to: '2026-03-29' }).holidays['2026-03-26'].name, 'Instructor de viaje');
  const bsl = api.listClasses().find((c) => c.name === 'Bak Siu Lam Niños');
  assert.equal(api.getAttendanceRange({ class_id: bsl.id, from: '2026-03-26', to: '2026-03-26' }).holidays['2026-03-26'], undefined);
  // borrar un feriado oficial: no vuelve al reabrir
  const navidad = y2026.find((h) => h.date === '2026-12-25');
  api.deleteHoliday(navidad.id);
  close();
  ({ api, close } = await openDatabase(file));
  assert.equal(api.listHolidays({ year: 2026 }).length, 17); // 15 oficiales + 2 manuales
  assert.equal(api.listHolidays({ year: 2026 }).find((h) => h.date === '2026-12-25'), undefined);
  close();
});

function bsl_id(api) { return api.listClasses().find((c) => c.name === 'Bak Siu Lam Adultos 17:00').id; }

test('migración: días cargados con el esquema anterior toman el tipo según su alcance', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const c = api.saveClass({ name: 'Taiji' });
  close();
  // simular filas viejas escribiendo el archivo con sql.js
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const raw = new SQL.Database(fs.readFileSync(file));
  raw.run("INSERT INTO holidays (date, class_id, name, kind) VALUES ('2026-05-04', NULL, 'Cierre', 'sin_clase')");
  raw.run("INSERT INTO holidays (date, class_id, name, kind) VALUES ('2026-05-05', ?, 'Profe enfermo', 'sin_clase')", [c]);
  raw.run("INSERT INTO holidays (date, class_id, name, kind) VALUES ('2026-05-06', ?, 'Feriado de una clase', 'feriado')", [c]);
  fs.writeFileSync(file, Buffer.from(raw.export()));
  ({ api, close } = await openDatabase(file, { seed: false }));
  const kinds = Object.fromEntries(api.listHolidays({ year: 2026 }).map((h) => [h.date, h.kind]));
  assert.deepEqual(kinds, { '2026-05-04': 'feriado', '2026-05-05': 'suspendida', '2026-05-06': 'suspendida' });
  close();
});

test('instructores: marcar alumnos y asociarlos a clases', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const c = api.saveClass({ name: 'Wing Chun', instructor: 'Texto viejo', schedules: [{ weekday: 2, start_time: '20:00', end_time: '21:30' }] });
  assert.equal(api.listClasses()[0].instructors, 'Texto viejo'); // compatibilidad con el texto libre
  const ana = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', is_instructor: true, class_ids: [c] });
  const beto = saveSt(api, { first_name: 'Beto', last_name: 'Luna', class_ids: [c] });
  assert.deepEqual(api.listInstructors().map((i) => i.id), [ana]);
  assert.throws(() => api.saveClass({ id: c, name: 'Wing Chun', instructor_ids: [beto] }), /no está marcado como instructor/);
  api.saveClass({ id: c, name: 'Wing Chun', instructor_ids: [ana] });
  let cls = api.listClasses()[0];
  assert.deepEqual(cls.instructor_ids, [ana]);
  assert.equal(cls.instructors, 'Ana Ruiz');
  assert.equal(api.getStudent(ana).teaches[0].name, 'Wing Chun');
  assert.equal(api.listStudents({ instructorsOnly: true }).length, 1);
  assert.equal(api.listStudents().find((s) => s.id === ana).teaches, 'Wing Chun');
  // editar el alumno sin tocar el campo no lo saca de la clase
  saveSt(api, { id: ana, first_name: 'Ana', last_name: 'Ruiz', phone: '123' });
  assert.equal(api.listClasses()[0].instructors, 'Ana Ruiz');
  // dejar de ser instructor lo quita de las clases
  saveSt(api, { id: ana, first_name: 'Ana', last_name: 'Ruiz', is_instructor: false });
  assert.equal(api.listClasses()[0].instructors, '');
  // la baja también
  saveSt(api, { id: ana, first_name: 'Ana', last_name: 'Ruiz', is_instructor: true });
  api.saveClass({ id: c, name: 'Wing Chun', instructor_ids: [ana] });
  api.deactivateStudent({ id: ana });
  assert.equal(api.listClasses()[0].instructors, '');
  assert.equal(api.listInstructors().length, 0);
  close();
});

test('migración: una base sin la columna is_instructor la recibe al abrir', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  raw.run(`CREATE TABLE students (id INTEGER PRIMARY KEY AUTOINCREMENT, first_name TEXT NOT NULL, last_name TEXT NOT NULL, dni TEXT, birth_date TEXT,
    phone TEXT, email TEXT, address TEXT, emergency_contact TEXT, emergency_phone TEXT, join_date TEXT, active INTEGER NOT NULL DEFAULT 1,
    leave_date TEXT, leave_reason TEXT, notes TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  raw.run("INSERT INTO students (first_name, last_name) VALUES ('Vieja', 'Base')");
  fs.writeFileSync(file, Buffer.from(raw.export()));
  const { api, close } = await openDatabase(file, { seed: false });
  const vieja = api.listStudents({ status: 'all' })[0];
  assert.deepEqual([vieja.is_instructor, vieja.active], [0, 0]); // sin clases queda inactiva al abrir
  const cv = api.saveClass({ name: 'Taiji' });
  saveSt(api, { id: vieja.id, first_name: 'Vieja', last_name: 'Base', is_instructor: true, class_ids: [cv] });
  assert.equal(api.listInstructors().length, 1);
  close();
});

test('Diego González viene como instructor por defecto de todas las clases', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file);
  const [diego] = api.listInstructors();
  assert.equal(`${diego.first_name} ${diego.last_name}`, 'Diego González');
  assert.ok(api.listClasses().every((c) => c.instructors === 'Diego González'));
  assert.equal(Number(api.getSettings().defaultInstructorId), diego.id);
  // si se lo saca de una clase, no vuelve al reabrir
  const wc = api.listClasses().find((c) => c.name === 'Wing Chun');
  api.saveClass({ id: wc.id, name: wc.name, instructor_ids: [] });
  close();
  ({ api, close } = await openDatabase(file));
  assert.equal(api.listClasses().find((c) => c.name === 'Wing Chun').instructors, '');
  assert.equal(api.listInstructors().length, 1);
  close();
});

test('base existente: si ya hay un "Diego Gonzalez" se reutiliza y no se pisan instructores ya asignados', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const a = api.saveClass({ name: 'Taiji' });
  const b = api.saveClass({ name: 'Bagua' });
  const d = saveSt(api, { first_name: 'diego', last_name: 'Gonzalez' });
  const ana = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', is_instructor: true, class_ids: [b] });
  api.saveClass({ id: b, name: 'Bagua', instructor_ids: [ana] });
  close();
  ({ api, close } = await openDatabase(file)); // ahora con la carga inicial activada
  assert.equal(api.listStudents({ status: 'all' }).length, 1); // no se duplicó, y como maestro no figura entre los alumnos
  assert.equal(api.getTeacher().id, d);
  assert.deepEqual(api.listClasses().find((c) => c.id === a).instructor_ids, [d]);
  assert.deepEqual(api.listClasses().find((c) => c.id === b).instructor_ids, [ana]);
  close();
});

test('cuotas: precio por mes, una cuota por disciplina y 10% de descuento con dos o más', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-11', amount: 37000 });
  api.saveFee({ from_period: '2027-03', amount: 42000 });
  assert.throws(() => api.saveFee({ from_period: '2026-11', amount: 1 }), /Ya hay un precio/);
  assert.equal(api.priceFor('2026-10'), 37000); // antes del primer precio, rige el más antiguo
  assert.equal(api.priceFor('2027-02'), 37000);
  assert.equal(api.priceFor('2027-03'), 42000);
  const t930 = api.saveClass({ name: 'Taiji 9:30', discipline: 'Taiji' });
  const t1530 = api.saveClass({ name: 'Taiji 15:30', discipline: 'Taiji' });
  const bsl = api.saveClass({ name: 'Bak Siu Lam Adultos 17:00', discipline: 'Bak Siu Lam' });
  const wc = api.saveClass({ name: 'Wing Chun', discipline: 'Wing Chun' });
  const uno = saveSt(api, { first_name: 'Una', last_name: 'Disciplina', join_date: '2026-01-01', class_ids: [t930, t1530] });
  const dos = saveSt(api, { first_name: 'Dos', last_name: 'Disciplinas', join_date: '2026-01-01', class_ids: [t930, bsl] });
  const tres = saveSt(api, { first_name: 'Tres', last_name: 'Disciplinas', join_date: '2026-01-01', class_ids: [t930, bsl, wc] });
  const nada = saveSt(api, { first_name: 'Sin', last_name: 'Clases', join_date: '2026-01-01' });
  let f = api.feeFor({ student_id: uno, period: '2026-11' });
  assert.deepEqual([f.count, f.amount, f.discount_pct], [1, 37000, 0]); // dos horarios de Taiji = una disciplina
  f = api.feeFor({ student_id: dos, period: '2026-11' });
  assert.deepEqual([f.count, f.gross, f.discount, f.amount], [2, 74000, 7400, 66600]);
  f = api.feeFor({ student_id: tres, period: '2027-03' });
  assert.deepEqual([f.count, f.amount], [3, 113400]); // 3 x 42000 - 10%
  assert.equal(api.feeFor({ student_id: nada, period: '2026-11' }).amount, 0);
  // pagos parciales
  savePay(api, { student_id: dos, date: '2026-11-05', amount: 30000, period: '2026-11' });
  f = api.feeFor({ student_id: dos, period: '2026-11' });
  assert.deepEqual([f.paid, f.due], [30000, 36600]);
  savePay(api, { student_id: uno, date: '2026-11-05', amount: 37000, period: '2026-11' });
  const d = api.debts({ period: '2026-11' });
  assert.deepEqual([d.totals.expected, d.totals.paid, d.totals.due], [37000 + 66600 + 99900, 67000, 36600 + 99900]);
  // el descuento se configura
  api.saveSettings({ multiDisciplineDiscount: 15 });
  assert.equal(api.feeFor({ student_id: dos, period: '2026-12' }).amount, 62900);
  // no se puede borrar el último precio
  for (const x of api.listFees().slice(1)) api.deleteFee(x.id);
  assert.throws(() => api.deleteFee(api.listFees()[0].id), /al menos un precio/);
  close();
});

test('el maestro no es alumno: no figura, no paga, no cuenta, pero dicta clases', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file);
  const t = api.getTeacher();
  assert.equal(`${t.first_name} ${t.last_name}`, 'Diego González');
  assert.equal(api.listStudents({ status: 'all' }).length, 0);
  assert.equal(api.dashboard().activeStudents, 0);
  assert.equal(api.debts({ period: '2026-11' }).rows.length, 0);
  assert.equal(api.listInstructors()[0].is_teacher, 1);
  assert.ok(api.listClasses().every((c) => c.instructors === 'Diego González'));
  assert.throws(() => savePay(api, { student_id: t.id, date: '2026-11-01', amount: 100 }), /maestro no paga/);
  assert.throws(() => saveSt(api, { id: t.id, first_name: 'Diego', last_name: 'González' }), /Configuración/);
  api.saveTeacher({ first_name: 'Diego', last_name: 'González', phone: '11 4444-0000' });
  assert.equal(api.getTeacher().phone, '11 4444-0000');
  assert.equal(api.listFees()[0].amount, 37000);
  close();
});

test('base donde Diego ya estaba cargado como alumno: pasa a maestro y se lo saca de las clases donde cursaba', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file);
  const diego = api.getTeacher().id;
  const c = api.listClasses()[0].id;
  // simular el estado anterior: alumno instructor (no maestro) e inscripto en una clase
  close();
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const raw = new SQL.Database(fs.readFileSync(file));
  raw.run('UPDATE students SET is_teacher = 0 WHERE id = ?', [diego]);
  raw.run('INSERT INTO enrollments (student_id, class_id) VALUES (?, ?)', [diego, c]);
  raw.run("DELETE FROM settings WHERE key = 'teacherSeeded'");
  fs.writeFileSync(file, Buffer.from(raw.export()));
  ({ api, close } = await openDatabase(file));
  assert.equal(api.getTeacher().id, diego);
  assert.equal(api.listClasses().find((x) => x.id === c).enrolled, 0);
  assert.ok(api.listClasses().find((x) => x.id === c).instructor_ids.includes(diego));
  close();
});

test('exámenes: inscripción, pago, aprobación con graduación y carnet', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file); // con Diego como maestro y precio 37000 desde 2026-11
  const bsl = api.listClasses().find((c) => c.name === 'Bak Siu Lam Adultos 17:00');
  const ana = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', dni: '30111222', class_ids: [bsl.id] });
  assert.ok(api.listDisciplines().includes('Bak Siu Lam'));
  const ex = api.saveExam({ date: '2026-12-12' });
  let e = api.getExam(ex);
  assert.equal(e.fee, 37000); // costo = cuota del mes del examen
  const r = api.registerToExam({ exam_id: ex, student_id: ana, discipline: 'Bak Siu Lam', rank: 'Faja roja' });
  assert.throws(() => api.registerToExam({ exam_id: ex, student_id: ana, discipline: 'bak siu lam', rank: 'Otra' }), /ya está inscripto/);
  assert.throws(() => api.registerToExam({ exam_id: ex, student_id: api.getTeacher().id, discipline: 'Taiji', rank: 'x' }), /alumnos activos/);
  // pago parcial del examen: no cuenta como cuota
  savePay(api, { student_id: ana, date: '2026-12-01', amount: 20000, concept: 'Examen', period: '2026-12', exam_registration_id: r });
  e = api.getExam(ex);
  assert.deepEqual([e.registrations[0].paid, e.registrations[0].due], [20000, 17000]);
  assert.equal(api.feeFor({ student_id: ana, period: '2026-12' }).paid, 0);
  // aprobar: crea la graduación con la fecha del examen
  const gid = later(() => api.setExamResult({ id: r, score: 8 })).grade_id;
  let g = api.listGrades({ student_id: ana });
  assert.deepEqual([g.length, g[0].rank, g[0].discipline, g[0].date], [1, 'Faja roja', 'Bak Siu Lam', '2026-12-12']);
  assert.equal(api.listStudents().find((s) => s.id === ana).current_rank, 'Faja roja');
  assert.throws(() => api.deleteGrade(gid), /viene de un examen/);
  const card = api.studentCard(ana);
  assert.deepEqual([card.first_name, card.dni, card.teacher, card.school], ['Ana', '30111222', 'Diego González', 'Mei Hua']);
  assert.deepEqual(card.ranks.map((r) => [r.discipline, r.rank]), [['Bak Siu Lam', 'Faja roja']]);
  assert.throws(() => api.studentCard(api.getTeacher().id), /no existe/);
  // cambiar la fecha del examen mueve la fecha de la graduación
  later(() => api.saveExam({ id: ex, date: '2026-12-13', fee: 37000 }));
  assert.equal(api.listGrades({ student_id: ana })[0].date, '2026-12-13');
  assert.throws(() => api.deleteExam(ex), /pagos registrados/);
  // desaprobar quita la graduación
  later(() => api.setExamResult({ id: r, score: 3.5 }));
  assert.equal(api.listGrades({ student_id: ana }).length, 0);
  assert.equal(api.listExams()[0].approved, 0);
  close();
});

test('cuotas y deudas: vista anual (sin deuda antes de noviembre 2026)', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-01', amount: 37000 });
  const c = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', join_date: '2026-06-10', class_ids: [c] });
  savePay(api, { student_id: a, date: '2026-11-10', amount: 10000, period: '2026-11' });
  const y = api.debtsYear({ year: 2026 });
  const row = y.rows[0];
  assert.equal(row.months['2026-10'], undefined); // antes de noviembre 2026 no hay deuda
  assert.ok(y.totals[9].before_start && !y.totals[10].before_start);
  const pick = (m) => ({ amount: m.amount, paid: m.paid, due: m.due, count: m.count, total_due: m.total_due });
  assert.deepEqual(pick(row.months['2026-11']), { amount: 37000, paid: 10000, due: 27000, count: 1, total_due: 27000 });
  assert.equal(y.totals.length, 12);
  assert.equal(api.feeFor({ student_id: a, period: '2026-10' }).amount, 0);
  assert.deepEqual(api.debts({ period: '2026-09' }).rows, []);
  close();
});

test('graduación siguiente según la escala, por disciplina', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveSettings({ ranks: 'Faja blanca\nFaja amarilla\nFaja roja\nFaja negra' });
  const cls = ['Bak Siu Lam', 'Taiji', 'Wing Chun'].map((d) => api.saveClass({ name: d, discipline: d }));
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: cls });
  assert.deepEqual(api.nextRank({ student_id: a, discipline: 'Bak Siu Lam' }), { current: null, suggested: 'Faja blanca', reason: 'first' });
  api.saveGrade({ student_id: a, date: '2025-05-01', discipline: 'Bak Siu Lam', rank: 'Faja amarilla' });
  api.saveGrade({ student_id: a, date: '2026-05-01', discipline: 'bak siu lam', rank: 'faja  ROJA' }); // mayúsculas y espacios distintos
  api.saveGrade({ student_id: a, date: '2026-06-01', discipline: 'Taiji', rank: 'Faja blanca' });
  assert.deepEqual(api.nextRank({ student_id: a, discipline: 'Bak Siu Lam' }), { current: 'faja  ROJA', suggested: 'Faja negra', reason: 'next' });
  assert.equal(api.nextRank({ student_id: a, discipline: 'Taiji' }).suggested, 'Faja amarilla'); // cada disciplina por separado
  assert.equal(api.nextRank({ student_id: a, discipline: 'Wing Chun' }).suggested, 'Faja blanca');
  api.saveGrade({ student_id: a, date: '2026-07-01', discipline: 'Bak Siu Lam', rank: 'Faja negra' });
  assert.equal(api.nextRank({ student_id: a, discipline: 'Bak Siu Lam' }).reason, 'max');
  api.saveGrade({ student_id: a, date: '2026-08-01', discipline: 'Taiji', rank: 'Cinturón violeta' });
  assert.deepEqual(api.nextRank({ student_id: a, discipline: 'Taiji' }), { current: 'Cinturón violeta', suggested: '', reason: 'unknown' });
  close();
});

test('historial: el resultado de cada graduación; solo las aprobadas cuentan', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveSettings({ ranks: 'Faja blanca\nFaja amarilla\nFaja roja\nFaja negra' });
  const cls = ['Bak Siu Lam', 'Taiji'].map((d) => api.saveClass({ name: d, discipline: d }));
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: cls });
  api.saveGrade({ student_id: a, date: '2026-01-10', discipline: 'Bak Siu Lam', rank: 'Faja blanca' }); // sin resultado = aprobado
  const des = api.saveGrade({ student_id: a, date: '2026-06-10', discipline: 'Bak Siu Lam', rank: 'Faja amarilla', result: 'desaprobado' });
  assert.throws(() => api.saveGrade({ student_id: a, date: '2026-06-10', discipline: 'Taiji', rank: 'x', result: 'otro' }), /resultado/);
  assert.equal(api.listStudents()[0].current_rank, 'Faja blanca');
  assert.equal(api.getStudent(a).current_rank, 'Faja blanca');
  assert.equal(api.nextRank({ student_id: a, discipline: 'Bak Siu Lam' }).suggested, 'Faja amarilla'); // la desaprobada no cuenta
  api.saveGrade({ student_id: a, date: '2026-07-01', discipline: 'Taiji', rank: 'Faja amarilla' });
  // carnet: la faja actual (última aprobada) de cada disciplina, ordenadas por disciplina
  assert.deepEqual(api.studentCard(a).ranks.map((r) => [r.discipline, r.rank]), [['Bak Siu Lam', 'Faja blanca'], ['Taiji', 'Faja amarilla']]);
  assert.ok(des);
  assert.equal(api.listGrades({ student_id: a })[0].from_exam, 0);
  close();
});

test('no se carga asistencia en días en que la clase no se dicta (ni feriados)', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  // Taiji 15:30: lunes, miércoles y viernes
  const c = api.saveClass({ name: 'Taiji 15:30', schedules: [1, 3, 5].map((weekday) => ({ weekday, start_time: '15:30', end_time: '17:00' })) });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [c] });
  // martes 10/11/2026
  assert.throws(() => api.saveAttendance({ class_id: c, date: '2026-11-10', records: [{ student_id: a, present: true }] }), /no se dicta/);
  assert.throws(() => api.setAttendance({ class_id: c, student_id: a, date: '2026-11-10', present: true }), /no se dicta/);
  // lunes 9/11 sí
  api.saveAttendance({ class_id: c, date: '2026-11-09', records: [{ student_id: a, present: true }] });
  // feriado del miércoles 11/11: tampoco
  api.saveHoliday({ date: '2026-11-11', name: 'Feriado local', kind: 'feriado' });
  assert.throws(() => api.setAttendance({ class_id: c, student_id: a, date: '2026-11-11', present: true }), /no hubo clase/);
  assert.equal(api.attendanceBlock({ class_id: c, date: '2026-11-13' }), null);
  // una carga vieja en un día sin horario se puede borrar y aparece marcada en la planilla
  const initSqlJs = require('sql.js');
  void initSqlJs;
  api.setAttendance({ class_id: c, student_id: a, date: '2026-11-09', present: null });
  close();
});

const db_del = (api, f) => { if (api.listFees().length > 1) api.deleteFee(f.id); else api.saveFee({ ...f, from_period: '2000-01' }); };
test('cuota única: al cambiarla rige desde el mes actual y los meses anteriores conservan su precio', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const now = today().slice(0, 7);
  const [y, m] = now.split('-').map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  for (const f of api.listFees()) db_del(api, f);
  api.saveFee({ from_period: prev, amount: 37000 });
  api.saveFee({ from_period: next, amount: 99999 }); // un precio futuro viejo se descarta al guardar
  api.saveSettings({ schoolName: 'Mei Hua', monthlyFee: 40000 });
  assert.equal(api.currentFee(), 40000);
  assert.equal(api.priceFor(prev), 37000);
  assert.equal(api.priceFor(next), 40000);
  assert.equal(api.getSettings().monthlyFee, undefined); // no se guarda como ajuste de texto
  api.saveSettings({ monthlyFee: 41000 }); // otro cambio en el mismo mes: se corrige, no se duplica
  assert.equal(api.listFees().length, 2);
  api.saveSettings({ monthlyFee: 37000 }); // vuelve al precio anterior
  assert.equal(api.listFees().length, 1);
  assert.throws(() => api.saveSettings({ monthlyFee: 0 }), /mayor que cero/);
  close();
});

test('días sin clase: se ven en la planilla y se editan solo con confirmación explícita', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const c = api.saveClass({ name: 'Taiji 15:30', schedules: [1, 3, 5].map((weekday) => ({ weekday, start_time: '15:30', end_time: '17:00' })) });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [c], start_date: '2026-11-01' });
  // martes 10/11/2026: sin confirmar no; confirmado sí
  assert.throws(() => api.setAttendance({ class_id: c, student_id: a, date: '2026-11-10', present: true }), /no se dicta/);
  api.setAttendance({ class_id: c, student_id: a, date: '2026-11-10', present: true, unscheduled: true });
  api.saveAttendance({ class_id: c, date: '2026-11-10', unscheduled: true, records: [{ student_id: a, present: false }] });
  assert.equal(api.getAttendance({ class_id: c, date: '2026-11-10' })[0].present, 0);
  // los feriados siguen bloqueados aunque se confirme
  api.saveHoliday({ date: '2026-11-11', name: 'Feriado local', kind: 'feriado' });
  assert.throws(() => api.setAttendance({ class_id: c, student_id: a, date: '2026-11-11', present: true, unscheduled: true }), /no hubo clase/);
  // ni fechas futuras
  assert.throws(() => api.setAttendance({ class_id: c, student_id: a, date: '2099-01-06', present: true, unscheduled: true }), /futura/);
  // planilla: por defecto solo días de clase + días con datos; con all_days, toda la semana
  let r = api.getAttendanceRange({ class_id: c, from: '2026-11-09', to: '2026-11-15' });
  assert.deepEqual(r.dates, ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-13']);
  r = api.getAttendanceRange({ class_id: c, from: '2026-11-09', to: '2026-11-15', all_days: true });
  assert.equal(r.dates.length, 7);
  assert.deepEqual(r.unscheduled, ['2026-11-10', '2026-11-12', '2026-11-14', '2026-11-15']);
  close();
});

test('faja más alta en las listas, disciplinas en el carnet y fechas de examen recientes', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveSettings({ ranks: 'Faja blanca\nFaja amarilla\nFaja roja\nFaja negra' });
  const bsl = api.saveClass({ name: 'Bak Siu Lam', discipline: 'Bak Siu Lam', schedules: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start_time: '10:00', end_time: '11:00' })) });
  const tj = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const wc = api.saveClass({ name: 'Wing Chun', discipline: 'Wing Chun' });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [bsl, tj, wc] });
  api.saveGrade({ student_id: a, date: '2025-01-01', discipline: 'Bak Siu Lam', rank: 'Faja roja' });
  api.saveGrade({ student_id: a, date: '2026-09-01', discipline: 'Taiji', rank: 'Faja blanca' }); // más reciente pero más baja
  api.saveGrade({ student_id: a, date: '2026-10-01', discipline: 'Taiji', rank: 'Faja negra', result: 'desaprobado' }); // no cuenta
  assert.equal(api.listStudents()[0].current_rank, 'Faja roja');
  assert.equal(api.getStudent(a).current_rank, 'Faja roja');
  const d = new Date(); const t = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  assert.equal(api.getAttendance({ class_id: bsl, date: t })[0].current_rank, 'Faja roja');
  // carnet: todas las disciplinas, con o sin graduación
  assert.deepEqual(api.studentCard(a).ranks.map((r) => [r.discipline, r.rank]), [['Bak Siu Lam', 'Faja roja'], ['Taiji', 'Faja blanca'], ['Wing Chun', null]]);
  // fechas de exámenes del último año, ya tomados (sin futuros ni de hace más de un año)
  const shift = (days) => { const x = new Date(); x.setDate(x.getDate() + days); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  for (const days of [-400, -200, -10, 30]) api.saveExam({ date: shift(days), fee: 1 });
  assert.deepEqual(api.recentExamDates(), [shift(-10), shift(-200)]);
  close();
});

test('deuda: los exámenes se suman a la deuda del mes del examen desde la inscripción', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-01', amount: 37000 });
  const c = api.saveClass({ name: 'Bak Siu Lam', discipline: 'Bak Siu Lam' });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', join_date: '2026-01-01', class_ids: [c] });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Luna', join_date: '2026-12-15', class_ids: [c] }); // ingresa después del examen
  const ex = api.saveExam({ date: '2026-11-21', fee: 37000 });
  const ra = api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Bak Siu Lam', rank: 'Faja roja' });
  const rb = api.registerToExam({ exam_id: ex, student_id: b, discipline: 'Bak Siu Lam', rank: 'Faja blanca' });
  savePay(api, { student_id: a, date: '2026-11-02', amount: 37000, period: '2026-11' }); // cuota paga
  savePay(api, { student_id: a, date: '2026-11-20', amount: 10000, exam_registration_id: ra });
  let d = api.debts({ period: '2026-11' });
  const ana = d.rows.find((r) => r.id === a);
  assert.deepEqual([ana.due, ana.exam_fee, ana.exam_paid, ana.exam_due, ana.total_due], [0, 37000, 10000, 27000, 27000]);
  const beto = d.rows.find((r) => r.id === b); // aparece por el examen aunque todavía no pague cuota
  assert.deepEqual([beto.amount, beto.exam_due, beto.total_due], [0, 37000, 37000]);
  assert.deepEqual(d.totals.exams, { expected: 74000, paid: 10000, due: 64000 });
  assert.equal(d.totals.due, 64000);
  assert.deepEqual(api.examDebts({ student_id: a, onlyDue: true }).map((x) => x.due), [27000]);
  // la deuda existe desde la inscripción, aunque quede ausente (si no se cobra, se registra como exento)
  later(() => api.setExamResult({ id: rb, result: 'ausente' }));
  d = api.debts({ period: '2026-11' });
  assert.equal(d.rows.find((r) => r.id === b).exam_due, 37000);
  // el pago del examen queda con el mes del examen y no cuenta como cuota
  const pid = savePay(api, { student_id: b, date: '2026-12-20', amount: 37000, exam_registration_id: rb, period: '2026-12' });
  assert.equal(api.listPayments({ student_id: b }).find((p) => p.id === pid).period, '2026-11');
  assert.equal(api.feeFor({ student_id: b, period: '2026-11' }).paid, 0);
  // un examen anterior a noviembre 2026 no genera deuda
  const old = api.saveExam({ date: '2026-10-10', fee: 30000 });
  api.registerToExam({ exam_id: old, student_id: a, discipline: 'Bak Siu Lam', rank: 'Faja amarilla' });
  assert.equal(api.examDebts({ student_id: a }).filter((x) => x.date === '2026-10-10').length, 0);
  // la vista anual suma exámenes en el mes del examen
  const y = api.debtsYear({ year: 2026 });
  assert.equal(y.rows.find((r) => r.id === a).months['2026-11'].total_due, 27000);
  close();
});

test('pagos exentos: cancelan la deuda pero no son ingreso; listado de inscripciones', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-01', amount: 37000 });
  const c = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', join_date: '2026-01-01', class_ids: [c] });
  // cuota de noviembre: 20.000 cobrados + 17.000 exentos
  savePay(api, { student_id: a, date: '2026-11-03', amount: 20000, period: '2026-11', method: 'Efectivo' });
  savePay(api, { student_id: a, date: '2026-11-03', amount: 17000, period: '2026-11', method: 'Efectivo', exempt: true });
  const f = api.feeFor({ student_id: a, period: '2026-11' });
  assert.deepEqual([f.paid, f.exempt, f.due], [20000, 17000, 0]);
  assert.equal(api.listPayments({ student_id: a }).find((p) => p.exempt).method, null);
  assert.equal(api.incomeByMonth({ year: 2026 })[10].total, 20000); // el exento no es ingreso
  // examen exento completo
  const ex = api.saveExam({ date: '2026-11-21', fee: 37000 });
  const r = api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Taiji', rank: 'Faja blanca' });
  savePay(api, { student_id: a, date: '2026-11-21', amount: 37000, exam_registration_id: r, exempt: true });
  const d = api.debts({ period: '2026-11' });
  assert.deepEqual([d.totals.paid, d.totals.exempt, d.totals.due], [20000, 54000, 0]);
  // listado de inscripciones
  const ex2 = api.saveExam({ date: '2026-12-12', fee: 37000 });
  api.registerToExam({ exam_id: ex2, student_id: a, discipline: 'Taiji', rank: 'Faja amarilla' });
  assert.equal(api.listRegistrations().length, 2);
  assert.equal(api.listRegistrations({ exam_id: ex2 }).length, 1);
  later(() => api.setExamResult({ id: r, score: 8 }));
  assert.deepEqual(api.listRegistrations({ pending: true }).map((x) => x.rank), ['Faja amarilla']);
  assert.deepEqual(api.listRegistrations({ exam_id: ex }).map((x) => [x.paid, x.exempt, x.due]), [[0, 37000, 0]]);
  close();
});

test('precio por examen separado del precio por disciplina', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-01', amount: 37000 }); // sin precio de examen: igual al de la disciplina
  api.saveFee({ from_period: '2027-03', amount: 40000, exam_amount: 45000 });
  assert.equal(api.examPriceFor('2026-11'), 37000);
  assert.equal(api.examPriceFor('2027-04'), 45000);
  assert.equal(api.priceFor('2027-04'), 40000);
  assert.deepEqual(api.listFees().map((f) => [f.from_period, f.amount, f.exam_amount]), [['2027-03', 40000, 45000], ['2026-01', 37000, 37000]]);
  assert.equal(api.getExam(api.saveExam({ date: '2027-05-10' })).fee, 45000); // el examen toma el precio por examen
  close();
});

test('escalas por disciplina, costo de examen por porcentaje y solo disciplinas que cursa', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-11', amount: 37000 });
  const bsl = api.saveClass({ name: 'Bak Siu Lam Adultos', discipline: 'Bak Siu Lam' });
  const tj = api.saveClass({ name: 'Taiji 9:30', discipline: 'Taiji' });
  api.saveClass({ name: 'Wing Chun', discipline: 'Wing Chun' });
  api.saveGradeScales({
    'Bak Siu Lam': [{ rank: 'Faja blanca', pct: 100 }, { rank: 'Faja amarilla', pct: 30 }, { rank: 'Faja roja', pct: 30 }, { rank: 'Faja negra', pct: 50 }],
    Taiji: [{ rank: 'Nivel 1', pct: 100 }, { rank: 'Nivel 2', pct: 30 }],
  });
  assert.throws(() => api.saveGradeScales({ Taiji: [{ rank: 'A', pct: 100 }, { rank: 'a', pct: 100 }] }), /repetida/);
  assert.throws(() => api.saveGradeScales({ Taiji: [{ rank: 'A', pct: 0 }] }), /mayor a cero/);
  const sc = api.gradeScales();
  assert.deepEqual(Object.keys(sc).sort(), ['Bak Siu Lam', 'Taiji', 'Wing Chun']);
  assert.deepEqual(sc['Wing Chun'].slice(0, 2).map((r) => r.pct), [100, 30]); // sin escala propia: 100% y después +30%
  // primer nivel: % de la cuota
  assert.equal(api.examFeeFor({ discipline: 'Bak Siu Lam', rank: 'Faja blanca', date: '2026-12-12' }).fee, 37000);
  // sin examen anterior registrado: se encadena desde la cuota (37.000 × 1,3 × 1,3 = 62.530 → 63.000)
  assert.equal(api.examFeeFor({ discipline: 'bak siu lam', rank: 'faja roja', date: '2026-12-12' }).fee, 63000);
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [bsl, tj] });
  assert.deepEqual(api.studentDisciplines(a), ['Bak Siu Lam', 'Taiji']);
  assert.equal(api.nextRank({ student_id: a, discipline: 'Taiji' }).suggested, 'Nivel 1');
  const ex = api.saveExam({ date: '2026-12-12' });
  assert.throws(() => api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Wing Chun', rank: 'Blanco' }), /solo puede rendir/);
  const r = api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Bak Siu Lam', rank: 'Faja roja' });
  assert.equal(api.listRegistrations({ exam_id: ex })[0].fee, 63000);
  assert.equal(api.examDebts({ student_id: a })[0].due, 63000);
  // aprobado: el próximo nivel parte del valor de ESTE examen (63.000 × 1,5 = 94.500 → 95.000)
  later(() => api.setExamResult({ id: r, score: 8 }));
  const ex2 = api.saveExam({ date: '2027-06-12' });
  const r2 = api.registerToExam({ exam_id: ex2, student_id: a, discipline: 'Bak Siu Lam', rank: 'Faja negra' });
  assert.equal(api.listRegistrations({ exam_id: ex2 })[0].fee, 95000);
  // al editar la propia inscripción no se toma a sí misma como examen anterior
  api.registerToExam({ id: r2, exam_id: ex2, student_id: a, discipline: 'Bak Siu Lam', rank: 'Faja negra' });
  assert.equal(api.listRegistrations({ exam_id: ex2 })[0].fee, 95000);
  later(() => api.setExamResult({ id: r, result: 'pendiente' })); // vuelve a pendiente: no cuenta como examen aprobado
  // faja más alta entre escalas distintas: posición relativa (Nivel 2 = último de Taiji > Faja roja = 3.º de 4)
  api.saveGrade({ student_id: a, date: '2026-11-01', discipline: 'Bak Siu Lam', rank: 'Faja roja' });
  api.saveGrade({ student_id: a, date: '2026-11-02', discipline: 'Taiji', rank: 'Nivel 2' });
  assert.equal(api.getStudent(a).current_rank, 'Nivel 2');
  close();
});

test('número de alumno: autoincremental desde 894 y editable del 1 al 893', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file); // con el maestro cargado (sin número)
  assert.equal(api.nextStudentNumber(), 894);
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Nueva' });
  assert.equal(api.getStudent(a).student_number, 894);
  const old = saveSt(api, { first_name: 'Vieja', last_name: 'Alumna', student_number: 12 }); // carga de un alumno anterior
  assert.equal(api.getStudent(old).student_number, 12);
  assert.throws(() => saveSt(api, { first_name: 'X', last_name: 'Y', student_number: 12 }), /ya es de Vieja Alumna/);
  assert.throws(() => saveSt(api, { first_name: 'X', last_name: 'Y', student_number: 2000 }), /del 0001 al 0893/);
  assert.throws(() => saveSt(api, { first_name: 'X', last_name: 'Y', student_number: 0 }), /mayor a cero/);
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Nuevo', student_number: 895 }); // el siguiente, explícito
  assert.equal(api.getStudent(b).student_number, 895);
  saveSt(api, { id: a, first_name: 'Ana', last_name: 'Nueva', phone: '1' }); // editar sin tocar el número lo conserva
  assert.equal(api.getStudent(a).student_number, 894);
  assert.equal(api.listStudents({ search: '12', status: 'all' })[0].first_name, 'Vieja'); // se puede buscar por número
  assert.equal(api.studentSheet(a).student_number, 894);
  close();
});

test('migración: los alumnos ya cargados reciben números provisorios del 893 para abajo y el siguiente es 894', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'A', last_name: 'Uno' });
  const b = saveSt(api, { first_name: 'B', last_name: 'Dos' });
  close();
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const raw = new SQL.Database(fs.readFileSync(file));
  // simular el estado anterior: uno sin número y otro con número nuevo (894), antes de esta migración
  raw.run('UPDATE students SET student_number = NULL WHERE id = ?', [a]);
  raw.run('UPDATE students SET student_number = 894 WHERE id = ?', [b]);
  raw.run("DELETE FROM settings WHERE key = 'legacyNumbersAssigned'");
  fs.writeFileSync(file, Buffer.from(raw.export()));
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.deepEqual([api.getStudent(a).student_number, api.getStudent(b).student_number], [893, 892]);
  assert.equal(api.nextStudentNumber(), 894);
  const c = saveSt(api, { first_name: 'C', last_name: 'Tres' });
  assert.equal(api.getStudent(c).student_number, 894);
  close();
  // al reabrir no se vuelve a tocar: el 894 queda como está
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.equal(api.getStudent(c).student_number, 894);
  close();
});

test('examen redondeado al múltiplo de mil y contraseña de Reportes/Configuración', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-11', amount: 31000 });
  api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  api.saveClass({ name: 'Bagua', discipline: 'Bagua' });
  api.saveGradeScales({ Taiji: [{ rank: 'A', pct: 125 }], Bagua: [{ rank: 'B', pct: 124 }] });
  assert.equal(api.examFeeFor({ discipline: 'Taiji', rank: 'A', date: '2026-11-20' }).fee, 39000); // 38.750 → 39.000
  assert.equal(api.examFeeFor({ discipline: 'Bagua', rank: 'B', date: '2026-11-20' }).fee, 38000); // 38.440 → 38.000
  // contraseña
  assert.equal(api.checkAdminPassword('xiaoxin'), true);
  assert.equal(api.checkAdminPassword('otra'), false);
  assert.throws(() => api.changeAdminPassword({ current: 'mal', next: 'nueva123' }), /actual no es correcta/);
  assert.throws(() => api.changeAdminPassword({ current: 'xiaoxin', next: 'abc' }), /al menos 4/);
  api.changeAdminPassword({ current: 'xiaoxin', next: 'nueva123' });
  assert.equal(api.publicSettings().adminPasswordHash, undefined);
  close();
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.equal(api.checkAdminPassword('xiaoxin'), false);
  assert.equal(api.checkAdminPassword('nueva123'), true);
  // acceso limitado (solo Inicio): «meihua» hasta que se cambie; la general entra a todo
  assert.equal(api.loginMode('nueva123'), 'full');
  assert.equal(api.loginMode('meihua'), 'limited');
  assert.equal(api.loginMode('otra'), null);
  assert.throws(() => api.changeLimitedPassword({ admin: 'mal', next: 'recepcion' }), /general no es correcta/);
  assert.throws(() => api.changeLimitedPassword({ admin: 'nueva123', next: 'nueva123' }), /distinta de la contraseña general/);
  assert.throws(() => api.changeAdminPassword({ current: 'nueva123', next: 'meihua' }), /distinta de la contraseña de acceso limitado/);
  api.changeLimitedPassword({ admin: 'nueva123', next: 'recepcion' });
  assert.equal(api.publicSettings().limitedPasswordHash, undefined);
  close();
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.equal(api.loginMode('meihua'), null);
  assert.equal(api.loginMode('recepcion'), 'limited');
  assert.equal(api.loginMode('nueva123'), 'full');
  close();
});

test('estado de pagos sin montos (solapa Pagos)', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-11', amount: 37000 });
  const c = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const mk = (n) => saveSt(api, { first_name: n, last_name: n, join_date: '2026-01-01', class_ids: [c] });
  const [a, b, d, e] = ['Ana', 'Beto', 'Dani', 'Eva'].map(mk);
  const sinClases = saveSt(api, { first_name: 'Sin', last_name: 'Clases', join_date: '2026-01-01' });
  savePay(api, { student_id: a, date: '2026-11-02', amount: 37000, period: '2026-11' });
  savePay(api, { student_id: b, date: '2026-11-02', amount: 10000, period: '2026-11' });
  savePay(api, { student_id: d, date: '2026-11-02', amount: 37000, period: '2026-11', exempt: true });
  const ex = api.saveExam({ date: '2026-12-12' });
  api.registerToExam({ exam_id: ex, student_id: e, discipline: 'Taiji', rank: 'Blanco' });
  const rows = api.paymentStatus({ period: '2026-11' });
  const by = (id) => rows.find((r) => r.id === id);
  assert.deepEqual([by(a).fee_status, by(b).fee_status, by(d).fee_status, by(e).fee_status], ['al_dia', 'parcial', 'al_dia', 'pendiente']);
  assert.equal(by(sinClases), undefined); // sin clases está inactivo: no figura
  assert.equal(by(e).exams_pending.length, 1);
  assert.equal(by(d).last_payment, null); // el exento no figura como pago
  assert.ok(rows.every((r) => !('amount' in r) && !('due' in r) && !('paid' in r))); // sin montos
  assert.equal(api.paymentStatus({ period: '2026-10' })[0].fee_status, 'sin_cuota');
  close();
});

test('migración: escalas guardadas con el criterio anterior pasan a +30% desde el segundo nivel', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  close();
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const raw = new SQL.Database(fs.readFileSync(file));
  raw.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('gradeScales', ?)", [JSON.stringify({ Taiji: [{ rank: 'A', pct: 100 }, { rank: 'B', pct: 120 }, { rank: 'C', pct: 150 }] })]);
  raw.run("DELETE FROM settings WHERE key = 'gradePctMode'");
  fs.writeFileSync(file, Buffer.from(raw.export()));
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.deepEqual(api.scaleFor('Taiji').map((r) => r.pct), [100, 30, 30]);
  api.saveGradeScales({ Taiji: [{ rank: 'A', pct: 100 }, { rank: 'B', pct: 40 }, { rank: 'C', pct: 30 }] });
  close();
  ({ api, close } = await openDatabase(file, { seed: false })); // no se vuelve a migrar
  assert.deepEqual(api.scaleFor('Taiji').map((r) => r.pct), [100, 40, 30]);
  close();
});

test('reporte de asistencia: clases dadas según horario, sin feriados ni suspensiones', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const a = api.saveClass({ name: 'A Lun y Mié', schedules: [1, 3].map((weekday) => ({ weekday, start_time: '18:00', end_time: '19:00' })) });
  const b = api.saveClass({ name: 'B Martes', schedules: [{ weekday: 2, start_time: '20:00', end_time: '21:00' }] });
  const s1 = saveSt(api, { first_name: 'Uno', last_name: 'A', class_ids: [a] });
  const s2 = saveSt(api, { first_name: 'Dos', last_name: 'A', class_ids: [a, b] });
  api.saveHoliday({ date: '2026-03-23', name: 'Feriado', kind: 'feriado' });
  api.saveHoliday({ date: '2026-03-11', name: 'Suspendida', kind: 'suspendida', class_id: a });
  api.saveAttendance({ class_id: a, date: '2026-03-02', records: [{ student_id: s1, present: true }, { student_id: s2, present: false }] });
  const rows = api.attendanceByClass({ from: '2026-03-01', to: '2026-03-31' });
  // marzo 2026: 5 lunes + 4 miércoles = 9, menos el feriado del 23 y la suspensión del 11
  assert.deepEqual(rows.map((r) => [r.name, r.sessions, r.suspended, r.recorded, r.presents, r.absents]),
    [['A Lun y Mié', 7, 2, 1, 1, 1], ['B Martes', 5, 0, 0, 0, 0]]);
  // no cuenta días futuros
  const fut = api.attendanceByClass({ from: '2099-01-01', to: '2099-01-31' });
  assert.deepEqual(fut.map((r) => r.sessions), [0, 0]);

  // Inicio: clase en curso o la próxima, con sus alumnos activos
  api.deactivateStudent({ id: s1 });
  let cc = api.currentClass({ now: '2026-03-02T18:30' });
  assert.deepEqual([cc.name, cc.status, cc.students, cc.daysAhead], ['A Lun y Mié', 'en_curso', 1, 0]);
  cc = api.currentClass({ now: '2026-03-02T19:30' });
  assert.deepEqual([cc.name, cc.status, cc.date, cc.daysAhead], ['B Martes', 'proxima', '2026-03-03', 1]);
  cc = api.currentClass({ now: '2026-03-02T17:00' });
  assert.deepEqual([cc.name, cc.status], ['A Lun y Mié', 'proxima']);
  cc = api.currentClass({ now: '2026-03-22T21:00' }); // el lunes 23 es feriado
  assert.deepEqual([cc.name, cc.date], ['B Martes', '2026-03-24']);
  cc = api.currentClass({ now: '2026-03-10T21:30' }); // el miércoles 11 la clase A está suspendida
  assert.deepEqual([cc.name, cc.date], ['A Lun y Mié', '2026-03-16']);
  assert.equal(api.dashboard({ now: '2026-03-02T18:30' }).currentClass.name, 'A Lun y Mié');
  // Próximas clases: las de hoy que no terminaron; si no queda ninguna, las del próximo día con clase
  let dsh = api.dashboard({ now: '2026-03-02T18:30' });
  assert.deepEqual([dsh.upcoming.daysAhead, dsh.upcoming.classes.map((c) => [c.name, c.in_progress])], [0, [['A Lun y Mié', true]]]);
  assert.equal(dsh.attendanceClass.name, 'A Lun y Mié');
  dsh = api.dashboard({ now: '2026-03-02T19:00' });
  assert.deepEqual([dsh.upcoming.date, dsh.upcoming.classes.map((c) => c.name)], ['2026-03-03', ['B Martes']]);
  assert.equal(dsh.attendanceClass, null);
  dsh = api.dashboard({ now: '2026-03-03T19:40' }); // B empieza 20:00: carga rápida disponible desde 30 min antes
  assert.deepEqual([dsh.attendanceClass.name, dsh.attendanceClass.in_progress, dsh.attendanceClass.date], ['B Martes', false, '2026-03-03']);
  assert.equal(api.dashboard({ now: '2026-03-03T19:20' }).attendanceClass, null);
  dsh = api.dashboard({ now: '2026-03-23T10:00' }); // feriado: avisa y muestra las del martes
  assert.deepEqual([dsh.holidayToday, dsh.upcoming.date], ['Feriado', '2026-03-24']);
  close();
});

test('pagos con comprobante adjunto', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const s = saveSt(api, { first_name: 'Con', last_name: 'Comprobante' });
  const id = savePay(api, { student_id: s, date: '2026-11-05', amount: 37000, period: '2026-11', receipt: 'comprobante-2026-11-05-abc.jpg' });
  assert.equal(api.listPayments({ student_id: s })[0].receipt, 'comprobante-2026-11-05-abc.jpg');
  savePay(api, { id, student_id: s, date: '2026-11-05', amount: 37000, period: '2026-11', receipt: null });
  assert.deepEqual(api.receiptFiles(), []);
  close();
});

test('no se cargan resultados ni graduaciones a futuro', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const c = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '18:00', end_time: '19:00' }] });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Futuro', class_ids: [c] });
  const fut = new Date(); fut.setDate(fut.getDate() + 10);
  const futDate = `${fut.getFullYear()}-${String(fut.getMonth() + 1).padStart(2, '0')}-${String(fut.getDate()).padStart(2, '0')}`;
  assert.throws(() => api.saveGrade({ student_id: a, date: futDate, discipline: 'Taiji', rank: 'Faja blanca' }), /fecha futura/);
  api.saveGrade({ student_id: a, date: today(), discipline: 'Taiji', rank: 'Faja blanca' }); // hoy sí
  const ex = api.saveExam({ date: futDate, fee: 1000 });
  const r = api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Taiji', rank: 'Faja amarilla' });
  for (const x of [{ score: 8 }, { score: 3 }, { result: 'ausente' }]) assert.throws(() => api.setExamResult({ id: r, ...x }), /todavía no se tomó/);
  api.setExamResult({ id: r, result: 'pendiente' });
  // si se adelanta la fecha a hoy se puede cargar; después no se puede volver a pasar a futuro con resultados cargados
  api.saveExam({ id: ex, date: today(), fee: 1000 });
  api.setExamResult({ id: r, score: 8 });
  assert.throws(() => api.saveExam({ id: ex, date: futDate, fee: 1000 }), /resultados cargados/);
  close();
});

test('eliminar una inscripción a examen borra su graduación y sus pagos', async (ctx) => {
  fixToday(ctx, '2026-11-18');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const c = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '18:00', end_time: '19:00' }] });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Borra', class_ids: [c] });
  api.saveFee({ from_period: '2026-11', amount: 37000 });
  const ex = api.saveExam({ date: '2026-11-07', fee: 1000 });
  const ex2 = api.saveExam({ date: '2026-12-20', fee: 1000 });
  // pendiente y sin pagos
  const r0 = api.registerToExam({ exam_id: ex2, student_id: a, discipline: 'Taiji', rank: 'Faja amarilla' });
  const debtOf = (period) => api.debts({ period }).rows.find((x) => x.id === a);
  assert.equal(debtOf('2026-12').exam_fee, 37000); // la inscripción genera la deuda del examen
  api.deleteRegistration(r0);
  assert.equal(debtOf('2026-12').exam_fee, 0); // y al eliminarla se anula
  assert.equal(api.listRegistrations({}).length, 0);
  // aprobada y con pagos
  const r = api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Taiji', rank: 'Faja blanca' });
  savePay(api, { student_id: a, date: '2026-11-07', amount: 20000, exam_registration_id: r });
  savePay(api, { student_id: a, date: '2026-11-07', amount: 5000, period: '2026-11' }); // cuota: no se toca
  api.setExamResult({ id: r, score: 8 });
  assert.equal(api.listGrades({ student_id: a }).length, 1);
  const before = debtOf('2026-11');
  const { undo } = api.deleteRegistration(r);
  const after = debtOf('2026-11');
  assert.deepEqual([before.exam_fee, after.exam_fee, after.total_due], [37000, 0, 37000 - 5000]); // queda solo la cuota
  assert.deepEqual([api.listRegistrations({}).length, api.listGrades({ student_id: a }).length], [0, 0]);
  assert.deepEqual(api.listPayments({ student_id: a }).map((p) => p.amount), [5000]);
  assert.equal(api.listStudents().find((s) => s.id === a).current_rank, null);
  // «Deshacer»: vuelve la inscripción aprobada con su graduación y su pago, tal cual estaban
  api.restoreDeleted(undo);
  assert.deepEqual([api.listRegistrations({}).length, api.listGrades({ student_id: a }).length], [1, 1]);
  assert.deepEqual(api.listPayments({ student_id: a }).map((p) => p.amount).sort(), [20000, 5000]);
  assert.equal(api.listRegistrations({})[0].grade_id, api.listGrades({ student_id: a })[0].id);
  assert.deepEqual(debtOf('2026-11').exam_fee, 37000);
  assert.ok(api.paymentHistory(api.listPayments({ student_id: a }).find((p) => p.amount === 20000).id).some((l) => l.action === 'undelete'));
  assert.throws(() => api.restoreDeleted(undo), /Ya no se puede deshacer/); // una sola vez
  close();
});

test('historial de inscripciones: quien deja una clase sale de la asistencia y de la cuota desde ese día', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const all7 = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start_time: '08:00', end_time: '09:00' }));
  const taiji = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: all7 });
  const bsl = api.saveClass({ name: 'BSL', discipline: 'Bak Siu Lam', schedules: all7 });
  api.saveFee({ from_period: '2026-01', amount: 37000 });
  const shift = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const at = (date, fn) => { process.env.ESCUELA_FAKE_TODAY = date; try { return fn(); } finally { delete process.env.ESCUELA_FAKE_TODAY; } };
  const cami = at(shift(-5), () => saveSt(api, { first_name: 'Camila', last_name: 'Finke', class_ids: [taiji, bsl] }));
  const otro = at(shift(-5), () => saveSt(api, { first_name: 'Otro', last_name: 'Alumno', class_ids: [taiji] }));
  const ayer = shift(-1);
  api.saveAttendance({ class_id: taiji, date: ayer, records: [{ student_id: cami, present: true }] });
  api.saveAttendance({ class_id: taiji, date: today(), records: [{ student_id: cami, present: true }] });
  const feeBefore = api.feeFor({ student_id: cami, period: today().slice(0, 7) });
  saveSt(api, { id: cami, first_name: 'Camila', last_name: 'Finke', class_ids: [bsl] }); // deja Taiji hoy
  const names = (date) => api.getAttendance({ class_id: taiji, date }).map((r) => r.last_name);
  assert.deepEqual(names(today()), ['Alumno']); // hoy ya no figura (y su asistencia de hoy se borró)
  assert.deepEqual(names(ayer), ['Alumno', 'Finke']); // ayer sí estaba: queda su historia
  assert.equal(api.getAttendance({ class_id: taiji, date: ayer }).find((r) => r.last_name === 'Finke').until, today());
  assert.throws(() => api.setAttendance({ class_id: taiji, student_id: cami, date: today(), present: true }), /no estaba en esta clase/);
  api.setAttendance({ class_id: taiji, student_id: cami, date: ayer, present: false }); // corregir el pasado se puede
  const range = api.getAttendanceRange({ class_id: taiji, from: shift(-3), to: shift(3) });
  assert.equal(range.students.find((r) => r.last_name === 'Finke').until, today());
  assert.equal(api.getAttendanceRange({ class_id: taiji, from: shift(1), to: shift(3) }).students.some((r) => r.last_name === 'Finke'), false);
  // cuota: el mes en curso sigue contando Taiji (lo cursó parte del mes); el que viene, ya no
  assert.deepEqual(api.feeFor({ student_id: cami, period: today().slice(0, 7) }).disciplines, feeBefore.disciplines);
  const d = new Date(); const next = `${d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear()}-${String((d.getMonth() + 1) % 12 + 1).padStart(2, '0')}`;
  assert.deepEqual(api.feeFor({ student_id: cami, period: next }).disciplines, ['Bak Siu Lam']);
  // vuelve a Taiji: figura de nuevo
  saveSt(api, { id: cami, first_name: 'Camila', last_name: 'Finke', class_ids: [bsl, taiji] });
  assert.deepEqual(names(today()), ['Alumno', 'Finke']);
  close();
});

test('migración: asistencias de quien ya no está en la clase pasan al historial', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const all7 = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start_time: '08:00', end_time: '09:00' }));
  const taiji = api.saveClass({ name: 'Taiji', schedules: all7 });
  const cami = saveSt(api, { first_name: 'Camila', last_name: 'Finke', class_ids: [taiji] });
  const d = new Date(); d.setDate(d.getDate() - 1);
  const ayer = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  api.saveAttendance({ class_id: taiji, date: ayer, records: [{ student_id: cami, present: true }] });
  api.saveAttendance({ class_id: taiji, date: today(), records: [{ student_id: cami, present: true }] });
  close();
  // simula datos de antes del historial: se la sacó de la clase sin dejar constancia
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const raw = new SQL.Database(fs.readFileSync(file));
  raw.run('DELETE FROM enrollments'); raw.run('DELETE FROM enrollment_history'); raw.run("DELETE FROM settings WHERE key = 'enrollmentHistory'");
  fs.writeFileSync(file, Buffer.from(raw.export()));
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.equal(api.getAttendance({ class_id: taiji, date: today() }).length, 0);
  assert.equal(api.getAttendance({ class_id: taiji, date: ayer }).length, 1);
  close();
});

test('activo = inscripto en alguna clase', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const t = api.saveClass({ name: 'Taiji' });
  const w = api.saveClass({ name: 'Wing Chun' });
  const active = (id) => api.getStudent(id).active;
  const sin = saveSt(api, { first_name: 'Sin', last_name: 'Clases' });
  assert.equal(active(sin), 0); // alta sin clases: queda inactivo
  assert.equal(api.getStudent(sin).leave_reason, 'Sin clases asignadas');
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Doble', class_ids: [t, w], is_instructor: true });
  api.saveClass({ id: w, name: 'Wing Chun', instructor_ids: [a] });
  assert.equal(active(a), 1);
  saveSt(api, { id: a, first_name: 'Ana', last_name: 'Doble', class_ids: [w], is_instructor: true });
  assert.equal(active(a), 1); // le queda una clase
  saveSt(api, { id: a, first_name: 'Ana', last_name: 'Doble', class_ids: [], is_instructor: true });
  assert.equal(active(a), 0); // sin clases: inactiva y deja de dictar
  assert.deepEqual(api.listClasses().find((c) => c.id === w).instructor_ids, []);
  saveSt(api, { id: sin, first_name: 'Sin', last_name: 'Clases', class_ids: [t] });
  assert.deepEqual([active(sin), api.getStudent(sin).leave_reason], [1, null]); // al inscribirlo vuelve a estar activo
  // desactivar la única clase lo deja inactivo; reactivarla, activo otra vez
  api.setClassActive({ id: t, active: false });
  assert.equal(active(sin), 0);
  api.setClassActive({ id: t, active: true });
  assert.equal(active(sin), 1);
  api.deleteClass(t);
  assert.equal(active(sin), 0);
  close();
});

test('quien deja una clase o se da de baja antes del día 10 no debe ese mes', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const at = (date, fn) => { process.env.ESCUELA_FAKE_TODAY = date; try { return fn(); } finally { delete process.env.ESCUELA_FAKE_TODAY; } };
  api.saveFee({ from_period: '2026-11', amount: 37000 });
  api.saveSettings({ multiDisciplineDiscount: 10 });
  const t = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const b = api.saveClass({ name: 'BSL', discipline: 'Bak Siu Lam' });
  const mk = (n, cls) => at('2026-11-01', () => saveSt(api, { first_name: n, last_name: n, join_date: '2026-11-01', class_ids: cls }));
  const ana = mk('Ana', [t, b]);
  const beto = mk('Beto', [t]);
  const caro = mk('Caro', [t]);
  const fee = (id, p) => api.feeFor({ student_id: id, period: p });
  // Ana deja Taiji el 5/12 (antes del 10): diciembre solo Bak Siu Lam, sin descuento
  at('2026-12-05', () => saveSt(api, { id: ana, first_name: 'Ana', last_name: 'Ana', class_ids: [b] }));
  assert.deepEqual([fee(ana, '2026-11').disciplines, fee(ana, '2026-11').amount], [['Bak Siu Lam', 'Taiji'], 66600]);
  assert.deepEqual([fee(ana, '2026-12').disciplines, fee(ana, '2026-12').amount], [['Bak Siu Lam'], 37000]);
  // Beto se da de baja el 9/12: no debe diciembre ni figura en las deudas de diciembre
  at('2026-12-09', () => api.deactivateStudent({ id: beto, leave_reason: 'Mudanza' }));
  assert.equal(fee(beto, '2026-12').count, 0);
  // Caro se da de baja el 10/12 (no es antes del 10): debe diciembre y figura aunque esté inactiva; enero ya no
  at('2026-12-10', () => api.deactivateStudent({ id: caro }));
  assert.equal(fee(caro, '2026-12').amount, 37000);
  const dic = api.debts({ period: '2026-12' });
  assert.deepEqual(dic.rows.map((r) => [r.first_name, r.total_due]), [['Ana', 37000], ['Caro', 37000]]);
  assert.deepEqual(api.paymentStatus({ period: '2026-12' }).map((r) => [r.first_name, r.fee_status, r.active]), [['Ana', 'pendiente', 1], ['Caro', 'pendiente', 0]]);
  assert.deepEqual(api.debts({ period: '2027-01' }).rows.map((r) => r.first_name), ['Ana']);
  // noviembre lo deben los tres
  assert.deepEqual(api.debts({ period: '2026-11' }).rows.map((r) => r.first_name), ['Ana', 'Beto', 'Caro']);
  close();
});

test('clase agregada y quitada el mismo día no genera deuda ni historia', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  api.saveFee({ from_period: '2026-01', amount: 37000 });
  const t = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const b = api.saveClass({ name: 'BSL', discipline: 'Bak Siu Lam' });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Error', class_ids: [b] });
  saveSt(api, { id: a, first_name: 'Ana', last_name: 'Error', class_ids: [b, t] }); // se le agrega Taiji por error
  saveSt(api, { id: a, first_name: 'Ana', last_name: 'Error', class_ids: [b] }); // y se corrige en el día
  assert.deepEqual(api.feeFor({ student_id: a, period: today().slice(0, 7) }).disciplines, ['Bak Siu Lam']);
  close();
  // las que ya habían quedado registradas se limpian al abrir
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const raw = new SQL.Database(fs.readFileSync(file));
  raw.run('INSERT INTO enrollment_history (student_id, class_id, since, until) VALUES (?, ?, ?, ?)', [a, t, today(), today()]);
  fs.writeFileSync(file, Buffer.from(raw.export()));
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.deepEqual(api.feeFor({ student_id: a, period: today().slice(0, 7) }).disciplines, ['Bak Siu Lam']);
  close();
});

test('cancelar deudas por abandono', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const at = (date, fn) => { process.env.ESCUELA_FAKE_TODAY = date; try { return fn(); } finally { delete process.env.ESCUELA_FAKE_TODAY; } };
  api.saveFee({ from_period: '2026-11', amount: 37000 });
  const t = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const a = at('2026-11-01', () => saveSt(api, { first_name: 'Ana', last_name: 'Abandono', join_date: '2026-11-01', class_ids: [t] }));
  const ex = api.saveExam({ date: '2026-12-05' });
  const r = api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Taiji', rank: 'Faja blanca' });
  savePay(api, { student_id: a, date: '2026-11-05', amount: 10000, period: '2026-11' }); // pagó parte de noviembre
  at('2027-01-20', () => {
    const d = api.studentDebts(a);
    assert.deepEqual(d.items.map((x) => [x.key, x.due]), [['cuota:2026-11', 27000], ['cuota:2026-12', 37000], ['cuota:2027-01', 37000], [`examen:${r}`, 37000]]);
    assert.equal(api.getStudent(a).debt_total, 138000);
    assert.throws(() => api.cancelDebtsForAbandonment({ student_id: a, keys: [] }), /al menos una/);
    // cancela todo menos el examen y lo da de baja
    const res = api.cancelDebtsForAbandonment({ student_id: a, keys: ['cuota:2026-11', 'cuota:2026-12', 'cuota:2027-01'], deactivate: true });
    assert.deepEqual(res, { count: 3, total: 101000 });
    assert.deepEqual(api.studentDebts(a).items.map((x) => x.key), [`examen:${r}`]);
    const st = api.getStudent(a);
    assert.deepEqual([st.active, st.leave_reason, st.leave_date], [0, 'Abandono', '2027-01-20']);
    // no son ingresos
    assert.equal(api.incomeByMonth({ year: 2027 })[0].total, 0);
    const pays = api.listPayments({ student_id: a }).filter((p) => p.cancel_reason === 'abandono');
    assert.equal(pays.length, 3);
    assert.ok(pays.every((p) => p.exempt === 1));
    assert.equal(api.debts({ period: '2026-12' }).rows.find((x) => x.id === a).total_due, 37000); // queda el examen de diciembre
  });
  close();
});

test('días de examen: se suspenden las clases de la tarde y las de la mañana se dictan', async (ctx) => {
  fixToday(ctx, '2026-12-01');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  // viernes 4/12/2026
  const m = api.saveClass({ name: 'Mañana', schedules: [{ weekday: 5, start_time: '09:30', end_time: '11:00' }] });
  const t = api.saveClass({ name: 'Tarde', schedules: [{ weekday: 5, start_time: '15:30', end_time: '17:00' }] });
  const otroDia = api.saveClass({ name: 'Martes', schedules: [{ weekday: 2, start_time: '19:00', end_time: '20:00' }] });
  const susp = (date) => api.listHolidays({ year: date.slice(0, 4) }).filter((h) => h.date === date).map((h) => [h.class_id, h.source]);
  const ex = api.saveExam({ date: '2026-12-04' });
  assert.deepEqual(susp('2026-12-04'), [[t, 'examen']]);
  assert.match(api.attendanceBlock({ class_id: t, date: '2026-12-04' }), /Día de examen/);
  assert.equal(api.attendanceBlock({ class_id: m, date: '2026-12-04' }), null);
  // una clase nueva de la tarde ese día también se suspende; si pasa a la mañana, deja de estarlo
  const n = api.saveClass({ name: 'Noche', schedules: [{ weekday: 5, start_time: '20:30', end_time: '22:00' }] });
  assert.deepEqual(susp('2026-12-04').map((x) => x[0]).sort(), [t, n].sort());
  api.saveClass({ id: n, name: 'Noche', schedules: [{ weekday: 5, start_time: '08:00', end_time: '09:00' }] });
  assert.deepEqual(susp('2026-12-04'), [[t, 'examen']]);
  // una suspensión manual previa se respeta
  api.saveHoliday({ date: '2026-12-11', kind: 'suspendida', class_id: t, name: 'Viaje del profesor' });
  // mover el examen: la suspensión se va con él
  api.saveExam({ id: ex, date: '2026-12-11' });
  assert.deepEqual(susp('2026-12-04'), []);
  assert.deepEqual(susp('2026-12-11'), [[t, 'manual']]);
  // al borrar el examen, se quitan las automáticas pero no la manual
  api.saveExam({ id: ex, date: '2026-12-04' });
  api.deleteExam(ex);
  assert.deepEqual(susp('2026-12-04'), []);
  assert.deepEqual(susp('2026-12-11'), [[t, 'manual']]);
  assert.ok(otroDia);
  close();
});

test('graduaciones: a un alumno inactivo se le puede registrar cualquier disciplina', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const tj = api.saveClass({ name: 'Taiji 9:30', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '09:30', end_time: '11:00' }] });
  const wc = api.saveClass({ name: 'Wing Chun', discipline: 'Wing Chun', schedules: [{ weekday: 2, start_time: '20:00', end_time: '21:30' }] });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Activa', class_ids: [tj] });
  const v = saveSt(api, { first_name: 'Vero', last_name: 'Vieja', admission_date: '2015-03-01' });
  // activo: solo lo que cursa
  assert.deepEqual(api.gradeDisciplines(a), { inactive: false, list: ['Taiji'] });
  assert.throws(() => api.saveGrade({ student_id: a, date: '2020-05-10', discipline: 'Wing Chun', rank: 'Amarillo' }), /no cursa Wing Chun/);
  // inactivo (sin clases): cualquier disciplina de la escuela, aunque la clase esté desactivada
  api.setClassActive({ id: wc, active: false });
  assert.equal(api.getStudent(v).active, 0);
  assert.deepEqual(api.gradeDisciplines(v), { inactive: true, list: ['Taiji', 'Wing Chun'] });
  api.saveGrade({ student_id: v, date: '2016-11-20', discipline: 'Wing Chun', rank: 'Amarillo' });
  api.saveGrade({ student_id: v, date: '2017-11-20', discipline: 'Taiji', rank: 'Amarillo' });
  assert.deepEqual(api.getStudent(v).grades.map((g) => g.discipline).sort(), ['Taiji', 'Wing Chun']);
  // la fecha futura sigue sin poder cargarse
  assert.throws(() => api.saveGrade({ student_id: v, date: '2099-01-01', discipline: 'Taiji', rank: 'Verde' }), /fecha futura/);
  close();
});

test('seminarios: inscripción de alumnos y externos, pagos, asistencia y certificados', async (ctx) => {
  fixToday(ctx, '2026-12-03');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const tj = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '09:30', end_time: '11:00' }] });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Alumna', dni: '30.111.222', class_ids: [tj] });
  assert.throws(() => api.saveSeminar({ discipline: 'Bagua Zhang', topic: 'Espada', start_date: '2026-12-05' }), /carga horaria/);
  assert.throws(() => api.saveSeminar({ discipline: 'Bagua Zhang', topic: 'Espada', hours: 4, start_date: '2026-12-05', end_date: '2026-12-04' }), /anterior/);
  const sem = api.saveSeminar({ discipline: 'Bagua Zhang', topic: 'Sable', hours: '6,5', start_date: '2026-12-05', end_date: '2026-12-06', start_time: '10:00', end_time: '14:00', fee: 20000 });
  assert.equal(api.getSeminar(sem).hours, 6.5);
  // cualquier alumno, aunque no curse la disciplina
  const ra = api.registerToSeminar({ seminar_id: sem, student_id: a });
  assert.throws(() => api.registerToSeminar({ seminar_id: sem, student_id: a }), /ya está inscripto/);
  // externo: con DNI de un alumno se avisa; con DNI repetido se reutiliza
  assert.throws(() => api.registerExternalToSeminar({ seminar_id: sem, external: { first_name: 'X', last_name: 'Y', dni: '30111222' } }), /alumno de la escuela/);
  assert.throws(() => api.registerExternalToSeminar({ seminar_id: sem, external: { first_name: 'Sin', last_name: 'Dni' } }), /obligatorio/);
  const rx = api.registerExternalToSeminar({ seminar_id: sem, external: { first_name: 'Eva', last_name: 'Externa', dni: '40.555.666', origin: 'Escuela Norte' } });
  assert.equal(api.listSeminarExternals().length, 1);
  // deuda del alumno: en Pagos y en abandono; no cuenta como cuota
  assert.deepEqual(api.paymentStatus({ period: '2026-12' }).find((r) => r.id === a).seminars_pending.map((x) => x.topic), ['Sable']);
  assert.ok(api.studentDebts(a).items.some((x) => x.key === `seminario:${ra}`));
  savePay(api, { seminar_registration_id: ra, date: '2026-11-20', amount: 20000, method: 'Efectivo' });
  assert.equal(api.feeFor({ student_id: a, period: '2026-12' }).paid, 0);
  assert.equal(api.paymentStatus({ period: '2026-12' }).find((r) => r.id === a).seminars_pending.length, 0);
  // pago de un externo: sin alumno, figura con su nombre y suma ingresos
  savePay(api, { seminar_registration_id: rx, date: '2026-11-21', amount: 15000, method: 'Transferencia' });
  const pays = api.listPayments({});
  assert.deepEqual(pays.map((p) => [p.last_name, p.external, p.period]), [['Externa', 1, '2026-12'], ['Alumna', 0, '2026-12']]);
  assert.match(pays[0].concept, /Seminario Bagua Zhang – Sable/);
  assert.equal(api.incomeByMonth({ year: 2026 })[10].total, 35000);
  let g = api.getSeminar(sem);
  assert.deepEqual(g.dates, ['2026-12-05', '2026-12-06']);
  assert.deepEqual(g.registrations.map((r) => [r.last_name, r.external, r.due]), [['Alumna', 0, 0], ['Externa', 1, 5000]]);
  // asistencia: no en días futuros ni fuera del seminario
  assert.throws(() => api.setSeminarAttendance({ registration_id: ra, date: '2026-12-05', present: true }), /el día del seminario/);
  process.env.ESCUELA_FAKE_TODAY = '2026-12-06';
  try {
    assert.throws(() => api.setSeminarAttendance({ registration_id: ra, date: '2026-12-07', present: true }), /no es un día/);
    for (const d of ['2026-12-05', '2026-12-06']) api.setSeminarAttendance({ registration_id: ra, date: d, present: true });
    api.setSeminarAttendance({ registration_id: rx, date: '2026-12-05', present: true });
    api.setSeminarAttendance({ registration_id: rx, date: '2026-12-06', present: false });
    g = api.getSeminar(sem);
    assert.deepEqual(g.registrations.map((r) => r.complete), [true, false]);
    assert.equal(api.listSeminars()[0].complete, 1);
    // acortar el seminario a un día: se borra la asistencia del día que ya no es
    api.saveSeminar({ ...api.getSeminar(sem), end_date: '2026-12-05' });
    assert.deepEqual(api.getSeminar(sem).registrations.map((r) => r.complete), [true, true]);
  } finally { process.env.ESCUELA_FAKE_TODAY = '2026-12-03'; }
  const sheet = api.seminarSheet({ seminar_id: sem, registration_id: rx });
  assert.deepEqual(sheet.people.map((p) => p.last_name), ['Externa']);
  // con pagos no se borra el seminario; quitar la inscripción borra sus pagos
  assert.throws(() => api.deleteSeminar(sem), /pagos registrados/);
  const attBefore = api.getSeminar(sem).registrations.find((x) => x.id === rx);
  const { undo: undoSem } = api.deleteSeminarRegistration(rx);
  assert.equal(api.listPayments({}).length, 1);
  api.restoreDeleted(undoSem); // vuelve con su pago y su asistencia
  assert.equal(api.listPayments({}).length, 2);
  assert.deepEqual(api.getSeminar(sem).registrations.find((x) => x.id === rx), attBefore);
  api.deleteSeminarRegistration(rx);
  assert.equal(api.listPayments({}).length, 1);
  api.deleteSeminarRegistration(ra);
  api.deleteSeminar(sem);
  assert.equal(api.listSeminars().length, 0);
  close();
});

test('migración: pagos con alumno obligatorio pasan a admitir pagos de externos', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Vieja' });
  savePay(api, { student_id: a, date: '2026-11-02', amount: 37000, period: '2026-11', receipt: 'comprobante-x.png' });
  close();
  // simula el esquema anterior: student_id NOT NULL y sin seminar_registration_id
  const initSqlJs = require('sql.js'); const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(file));
  db.exec(`CREATE TABLE p2 (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    date TEXT NOT NULL, amount REAL NOT NULL, concept TEXT, period TEXT, method TEXT, notes TEXT, exam_registration_id INTEGER,
    exempt INTEGER NOT NULL DEFAULT 0, receipt TEXT, cancel_reason TEXT);
    INSERT INTO p2 SELECT id, student_id, date, amount, concept, period, method, notes, exam_registration_id, exempt, receipt, cancel_reason FROM payments;
    DROP TABLE payments; ALTER TABLE p2 RENAME TO payments;`);
  fs.writeFileSync(file, Buffer.from(db.export())); db.close();
  ({ api, close } = await openDatabase(file, { seed: false }));
  const p = api.listPayments({});
  assert.deepEqual(p.map((x) => [x.last_name, x.amount, x.receipt]), [['Vieja', 37000, 'comprobante-x.png']]);
  assert.equal(api.feeFor({ student_id: a, period: '2026-11' }).paid, 37000);
  const sem = api.saveSeminar({ discipline: 'Taiji', topic: 'Abanico', hours: 3, start_date: '2026-12-01', fee: 1000 });
  const rx = api.registerExternalToSeminar({ seminar_id: sem, external: { first_name: 'E', last_name: 'X', dni: '12345678' } });
  savePay(api, { seminar_registration_id: rx, date: '2026-11-03', amount: 1000 });
  assert.equal(api.listPayments({}).length, 2);
  close();
});

test('torneos: interno o externo, inscripción con edad, peso, disciplina, categoría y demostración', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Peleadora', birth_date: '2010-05-20' });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Bravo' });
  assert.throws(() => api.saveTournament({ kind: 'regional', date: '2026-12-12' }), /interno o externo/);
  const t = api.saveTournament({ kind: 'interno', date: '2026-12-12' });
  const base = { tournament_id: t, student_id: a, age: 16, weight: '52,5', style: 'internas', category: 'basico', demo_short: true, demo_empty: true };
  assert.throws(() => api.saveTournamentRegistration({ ...base, age: '' }), /edad/);
  assert.throws(() => api.saveTournamentRegistration({ ...base, style: 'externas', compete_combat: true, weight: 0 }), /peso/);
  assert.throws(() => api.saveTournamentRegistration({ ...base, compete_tui_shou: true, weight: '' }), /peso/);
  assert.throws(() => api.saveTournamentRegistration({ ...base, style: 'combate' }), /disciplina/);
  assert.throws(() => api.saveTournamentRegistration({ ...base, compete_combat: true }), /Combate se elige solo con la disciplina externas/);
  assert.throws(() => api.saveTournamentRegistration({ ...base, style: 'externas', compete_tui_shou: true }), /Tui shou se elige solo con la disciplina taiji o internas/);
  assert.throws(() => api.saveTournamentRegistration({ ...base, style: 'mixtas' }), /disciplina/);
  assert.throws(() => api.saveTournamentRegistration({ ...base, category: 'experto' }), /tiempo de práctica/);
  const r = api.saveTournamentRegistration(base);
  assert.throws(() => api.saveTournamentRegistration(base), /ya está inscripto en internas/);
  // también puede inscribirse en externas, con otra categoría y otras demostraciones
  const r2 = api.saveTournamentRegistration({ ...base, style: 'externas', category: 'avanzado', demo_short: false, demo_long: true, demo_empty: false });
  assert.throws(() => api.saveTournamentRegistration({ ...base, id: r2, style: 'internas' }), /ya está inscripto en internas/);
  const { undo: undoT } = api.deleteTournamentRegistration(r2);
  api.restoreDeleted(undoT); // «Deshacer» la vuelve a cargar con el mismo id
  assert.ok(api.getTournament(t).registrations.some((x) => x.id === r2));
  api.deleteTournamentRegistration(r2);
  api.saveTournamentRegistration({ tournament_id: t, student_id: b, age: 30, weight: 80, style: 'externas', category: 'profesores' });
  let g = api.getTournament(t);
  // el peso solo se guarda para tui shou o combate
  assert.deepEqual(g.registrations.map((x) => [x.last_name, x.weight, x.demo_short, x.demo_long, x.demo_empty]), [['Bravo', null, 0, 0, 0], ['Peleadora', null, 1, 0, 1]]);
  // taiji: otra disciplina; combate (externas) y tui shou (taiji/internas) se marcan y piden el peso; armas y formas especiales
  const rc = api.saveTournamentRegistration({ ...base, style: 'externas', compete_combat: true, category: 'superior', demo_short: false, demo_empty: false, demo_special_weapons: true });
  api.saveTournamentRegistration({ ...base, style: 'taiji', weight: '60', compete_tui_shou: true, demo_special_forms: true });
  assert.throws(() => api.saveTournamentRegistration({ ...base, style: 'taiji' }), /ya está inscripto en taiji/);
  g = api.getTournament(t);
  const byStyle = Object.fromEntries(g.registrations.filter((x) => x.student_id === a).map((x) => [x.style, [x.weight, x.category, x.demo_special_weapons, x.demo_special_forms, x.compete_tui_shou, x.compete_combat]]));
  assert.deepEqual(byStyle, { externas: [52.5, 'superior', 1, 0, 0, 1], internas: [null, 'basico', 0, 0, 0, 0], taiji: [60, 'basico', 0, 1, 1, 0] });
  assert.equal(api.listTournaments()[0].registered, 2); // personas distintas
  for (const x of g.registrations.filter((x) => x.student_id === a && x.id !== r)) api.deleteTournamentRegistration(x.id);
  assert.ok(rc);
  api.saveTournamentRegistration({ ...base, id: r, demo_short: false, demo_long: true, category: 'intermedio' });
  g = api.getTournament(t);
  assert.deepEqual(g.registrations.find((x) => x.id === r).category, 'intermedio');
  assert.equal(api.listTournaments()[0].registered, 2);
  // externo: la escuela anfitriona es obligatoria
  assert.throws(() => api.saveTournament({ id: t, kind: 'externo', date: '2026-12-13' }), /anfitriona/);
  api.saveTournament({ id: t, kind: 'externo', date: '2026-12-13', host: 'Escuela del Dragón' });
  assert.deepEqual([api.getTournament(t).kind, api.getTournament(t).host], ['externo', 'Escuela del Dragón']);
  assert.equal(api.listTournaments()[0].host_name, 'Escuela del Dragón');
  assert.deepEqual(api.tournamentSheet(t).registrations.map((x) => x.category), ['intermedio', 'profesores']);
  // al volver a interno, se quita el anfitrión
  api.saveTournament({ id: t, kind: 'interno', date: '2026-12-13', host: 'X' });
  assert.equal(api.getTournament(t).host, null);
  assert.equal(api.getTournament(t).host_name, 'Mei Hua'); // interno: la anfitriona es la propia escuela
  // costo: se carga a mano en el torneo; cada inscripción lo toma (y se puede cambiar por alumno)
  api.saveTournament({ id: t, kind: 'externo', date: '2026-12-13', host: 'Escuela del Dragón', fee: 15000 });
  assert.deepEqual(api.getTournament(t).registrations.map((x) => x.fee), [15000, 15000]); // tenían el costo anterior (0) → se actualizan
  close();
});

test('torneos: costo único por torneo y alumno, pagos y deudas', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const tj = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '09:30', end_time: '11:00' }] });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Uno', class_ids: [tj] });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Dos', class_ids: [tj] });
  const t = api.saveTournament({ kind: 'externo', date: '2026-12-12', host: 'Escuela Norte', fee: 10000 });
  const reg = (student_id, extra = {}) => api.saveTournamentRegistration({ tournament_id: t, student_id, age: 20, weight: 70, style: 'externas', category: 'inicial', ...extra });
  const ra = reg(a);
  const ra2 = reg(a, { style: 'internas', category: 'avanzado' }); // dos inscripciones: paga una sola vez
  const rb = reg(b);
  assert.deepEqual(api.tournamentDebts({ student_id: a }).map((x) => [x.fee, x.due]), [[10000, 10000]]);
  assert.equal(api.studentDebts(a).items.filter((x) => x.kind === 'torneo').length, 1);
  // cambiar el costo del torneo cambia lo que deben todos
  api.saveTournament({ id: t, kind: 'externo', date: '2026-12-12', host: 'Escuela Norte', fee: 12000 });
  assert.deepEqual(api.getTournament(t).registrations.map((x) => [x.last_name, x.style, x.due, x.first_of_student]),
    [['Dos', 'externas', 12000, true], ['Uno', 'externas', 12000, true], ['Uno', 'internas', 12000, false]]);
  // deuda en Pagos y en abandono; no cuenta como cuota
  assert.deepEqual(api.paymentStatus({ period: '2026-12' }).find((r) => r.id === a).tournaments_pending.map((x) => x.host), ['Escuela Norte']);
  assert.ok(api.studentDebts(a).items.some((x) => x.key === `torneo:${t}`));
  savePay(api, { tournament_id: t, student_id: a, date: '2026-11-25', amount: 12000, method: 'Efectivo' });
  assert.throws(() => savePay(api, { tournament_id: t, student_id: 999, date: '2026-11-25', amount: 1 }), /no está inscripto/);
  assert.equal(api.feeFor({ student_id: a, period: '2026-12' }).paid, 0);
  assert.equal(api.paymentStatus({ period: '2026-12' }).find((r) => r.id === a).tournaments_pending.length, 0);
  assert.deepEqual(api.getTournament(t).registrations.filter((x) => x.student_id === a).map((x) => x.due), [0, 0]);
  const p = api.listPayments({ student_id: a })[0];
  assert.deepEqual([p.period, p.concept], ['2026-12', 'Torneo externo (Escuela Norte) del 12/12/2026']);
  assert.equal(api.tournamentStudentDebt({ tournament_id: t, student_id: a }).due, 0);
  // torneo externo: el pago se registra para la anfitriona, pero no es ingreso de la escuela
  assert.equal(p.for_host, 'Escuela Norte');
  assert.equal(api.incomeByMonth({ year: 2026 })[10].total, 0);
  api.saveTournament({ id: t, kind: 'interno', date: '2026-12-12', fee: 12000 });
  assert.equal(api.incomeByMonth({ year: 2026 })[10].total, 12000);
  assert.equal(api.listPayments({ student_id: a })[0].for_host, null);
  api.saveTournament({ id: t, kind: 'externo', date: '2026-12-12', host: 'Escuela Norte', fee: 12000 });
  // quitar una de sus dos inscripciones no borra el pago; quitar la última, sí
  api.deleteTournamentRegistration(ra2);
  assert.equal(api.listPayments({ student_id: a }).length, 1);
  // abandono cancela la deuda del torneo
  api.cancelDebtsForAbandonment({ student_id: b, keys: [`torneo:${t}`] });
  assert.equal(api.tournamentDebts({ student_id: b, onlyDue: true }).length, 0);
  assert.throws(() => api.deleteTournament(t), /pagos registrados/);
  api.deleteTournamentRegistration(ra); api.deleteTournamentRegistration(rb);
  assert.equal(api.listPayments({}).length, 0);
  api.deleteTournament(t);
  close();
});

test('migración: inscripciones a torneos pasan a permitir internas y externas del mismo alumno', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Vieja' });
  const t = api.saveTournament({ kind: 'interno', date: '2026-12-12', fee: 5000 });
  const r = api.saveTournamentRegistration({ tournament_id: t, student_id: a, age: 20, weight: 60, style: 'internas', compete_tui_shou: true, category: 'inicial', demo_long: true });
  savePay(api, { tournament_registration_id: r, date: '2026-11-20', amount: 5000 });
  close();
  const initSqlJs = require('sql.js'); const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(file));
  db.exec(`CREATE TABLE tr2 (id INTEGER PRIMARY KEY AUTOINCREMENT, tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE, age INTEGER NOT NULL, weight REAL NOT NULL, style TEXT NOT NULL,
    category TEXT NOT NULL, demo_short INTEGER NOT NULL DEFAULT 0, demo_long INTEGER NOT NULL DEFAULT 0, demo_empty INTEGER NOT NULL DEFAULT 0,
    fee REAL NOT NULL DEFAULT 0, UNIQUE (tournament_id, student_id));
    INSERT INTO tr2 SELECT id, tournament_id, student_id, age, weight, style, category, demo_short, demo_long, demo_empty, fee FROM tournament_registrations; DROP TABLE tournament_registrations; ALTER TABLE tr2 RENAME TO tournament_registrations;`);
  fs.writeFileSync(file, Buffer.from(db.export())); db.close();
  ({ api, close } = await openDatabase(file, { seed: false }));
  const g = api.getTournament(t);
  assert.deepEqual(g.registrations.map((x) => [x.id, x.demo_long, x.fee, x.paid]), [[r, 1, 5000, 5000]]);
  api.saveTournamentRegistration({ tournament_id: t, student_id: a, age: 20, weight: 60, style: 'externas', category: 'basico' });
  assert.equal(api.getTournament(t).registrations.length, 2);
  close();
});

test('migración: combate y tui shou dejan de ser disciplinas y pasan a casillas de la inscripción', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Uno' });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Dos' });
  const t = api.saveTournament({ kind: 'interno', date: '2026-12-12' });
  const ext = api.saveTournamentRegistration({ tournament_id: t, student_id: a, age: 20, style: 'externas', category: 'avanzado', demo_short: true });
  close();
  // inscripciones viejas con disciplina «combate» / «tui_shou» (como quedaron con la versión anterior)
  const initSqlJs = require('sql.js'); const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(file));
  db.run(`INSERT INTO tournament_registrations (tournament_id, student_id, age, weight, style, category, demo_long) VALUES (${t}, ${a}, 20, 67, 'combate', 'avanzado', 1)`);
  db.run(`INSERT INTO tournament_registrations (tournament_id, student_id, age, weight, style, category) VALUES (${t}, ${b}, 30, 80, 'tui_shou', 'basico')`);
  fs.writeFileSync(file, Buffer.from(db.export())); db.close();
  ({ api, close } = await openDatabase(file, { seed: false }));
  const regs = api.getTournament(t).registrations.map((x) => [x.last_name, x.style, x.weight, x.compete_combat, x.compete_tui_shou, x.demo_short, x.demo_long]);
  // Ana: combate se suma a su inscripción en externas (con el peso y las demostraciones); Beto: pasa a internas con tui shou
  assert.deepEqual(regs, [['Dos', 'internas', 80, 0, 1, 0, 0], ['Uno', 'externas', 67, 1, 0, 1, 1]]);
  assert.equal(api.getTournament(t).registrations.find((x) => x.student_id === a).id, ext);
  close();
});

test('certificados de examen: modelo según la faja y número correlativo que se conserva', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const bsl = api.saveClass({ name: 'BSL', discipline: 'Bak Siu Lam', schedules: [{ weekday: 1, start_time: '17:00', end_time: '18:30' }] });
  const a = saveSt(api, { first_name: 'Sabina', last_name: 'Bonatto', dni: '30111222', birth_date: '1990-04-10', class_ids: [bsl] });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Alvarez', class_ids: [bsl] });
  const c = saveSt(api, { first_name: 'Ceci', last_name: 'Zapata', class_ids: [bsl] });
  const ex = api.saveExam({ date: '2026-12-05', fee: 1000 });
  const ra = api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Bak Siu Lam', rank: 'Rojo' });
  const rb = api.registerToExam({ exam_id: ex, student_id: b, discipline: 'Bak Siu Lam', rank: 'Negro' });
  const rc = api.registerToExam({ exam_id: ex, student_id: c, discipline: 'Bak Siu Lam', rank: 'Rojo línea negra' }); // faja de color
  // vista previa: números provisorios, sin gastarlos (faja negra también lleva número, en la misma numeración)
  let certs = api.examCertificates({ exam_id: ex });
  assert.deepEqual(certs.map((x) => [x.last_name, x.black, x.number, x.provisional]), [['Alvarez', true, 1, true], ['Bonatto', false, 2, true], ['Zapata', false, 3, true]]);
  assert.equal(certs.find((x) => x.id === ra).age, 36); // a la fecha del examen
  certs = api.examCertificates({ exam_id: ex, registration_ids: [rc] });
  assert.deepEqual(certs.map((x) => x.number), [1]);
  // al imprimir se asigna; reimprimir conserva el número
  api.examCertificates({ exam_id: ex, registration_ids: [rc], assign: true });
  certs = api.examCertificates({ exam_id: ex, assign: true });
  assert.deepEqual(certs.map((x) => [x.last_name, x.number]), [['Alvarez', 2], ['Bonatto', 3], ['Zapata', 1]]);
  assert.deepEqual(api.examCertificates({ exam_id: ex, registration_ids: [ra] }).map((x) => [x.number, x.provisional]), [[3, false]]);
  // ausentes o desaprobados no tienen certificado
  process.env.ESCUELA_FAKE_TODAY = '2026-12-05';
  try { api.setExamResult({ id: rb, result: 'ausente' }); } finally { delete process.env.ESCUELA_FAKE_TODAY; }
  assert.deepEqual(api.examCertificates({ exam_id: ex }).map((x) => x.last_name), ['Bonatto', 'Zapata']);
  assert.throws(() => api.examCertificates({ exam_id: ex, registration_ids: [rb] }), /No hay certificados/);
  close();
});

test('completar DNI y fecha de nacimiento en la ficha desde el certificado', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const tj = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '09:30', end_time: '11:00' }] });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Negra', phone: '221555', class_ids: [tj] });
  assert.throws(() => api.updateStudentIdentity({ student_id: a }), /Indicá el DNI/);
  assert.throws(() => api.updateStudentIdentity({ student_id: a, dni: '12' }), /entre 6 y 12/);
  assert.throws(() => api.updateStudentIdentity({ student_id: a, birth_date: '2999-01-01' }), /no es válida/);
  api.updateStudentIdentity({ student_id: a, dni: '30.111.222' });
  api.updateStudentIdentity({ student_id: a, birth_date: '1990-04-10' });
  const s = api.getStudent(a);
  assert.deepEqual([s.dni, s.birth_date, s.phone, s.first_name], ['30111222', '1990-04-10', '221555', 'Ana']); // no toca lo demás
  const ex = api.saveExam({ date: '2026-12-05', fee: 0 });
  api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Taiji', rank: 'Negro' });
  const c = api.examCertificates({ exam_id: ex })[0];
  assert.deepEqual([c.student_id, c.dni, c.age, c.black], [a, '30111222', 36, true]);
  close();
});

test('seminarios con equivalente en USD: se paga en cualquiera de las dos monedas, sin mezclar los totales; los torneos externos no esconden los demás ingresos', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const c = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '10:00', end_time: '11:00' }] });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [c] });
  const b = saveSt(api, { first_name: 'Bea', last_name: 'Sosa', class_ids: [c] });
  const sem = api.saveSeminar({ discipline: 'Taiji', topic: 'Abanico', hours: 4, start_date: '2026-12-05', fee: 100000, fee_usd: 100 });
  const solo = api.saveSeminar({ discipline: 'Taiji', topic: 'Espada', hours: 4, start_date: '2026-12-06', fee: 20000 });
  assert.equal(api.getSeminar(solo).fee_usd, null);
  assert.throws(() => api.saveSeminar({ discipline: 'Taiji', topic: 'X', hours: 1, start_date: '2026-12-06', fee: 0, fee_usd: 10 }), /costo en pesos/);
  const ra = api.registerToSeminar({ seminar_id: sem, student_id: a });
  const rb = api.registerToSeminar({ seminar_id: sem, student_id: b });
  const rs = api.registerToSeminar({ seminar_id: solo, student_id: a });
  // pago parcial en dólares: falta el 40% en cualquiera de las dos monedas
  savePay(api, { seminar_registration_id: ra, date: '2026-12-05', amount: 60, method: 'Efectivo', currency: 'USD' });
  let d = api.seminarDebts({ student_id: a }).find((x) => x.id === ra);
  assert.equal(d.due, 40000); assert.equal(d.due_usd, 40);
  // completa en pesos
  savePay(api, { seminar_registration_id: ra, date: '2026-12-05', amount: 40000, method: 'Efectivo' });
  d = api.seminarDebts({ student_id: a }).find((x) => x.id === ra);
  assert.equal(d.due, 0); assert.equal(d.due_usd, 0);
  // la otra alumna paga todo en pesos
  savePay(api, { seminar_registration_id: rb, date: '2026-12-05', amount: 100000, method: 'Transferencia' });
  assert.equal(api.getSeminar(sem).registrations.every((r) => r.due === 0), true);
  // un seminario sin equivalente no acepta dólares
  assert.throws(() => savePay(api, { seminar_registration_id: rs, date: '2026-12-06', amount: 10, currency: 'USD' }), /no acepta pagos en dólares/);
  // los demás pagos son siempre en pesos aunque se mande otra moneda
  const cuota = savePay(api, { student_id: a, date: '2026-12-05', amount: 37000, period: '2026-12', method: 'Efectivo', currency: 'USD' });
  assert.equal(api.listPayments({}).find((p) => p.id === cuota).currency, 'ARS');
  // un torneo externo con su pago no debe esconder los demás ingresos
  const t = api.saveTournament({ kind: 'externo', date: '2026-12-10', host: 'Otra escuela', fee: 5000 });
  api.saveTournamentRegistration({ tournament_id: t, student_id: a, style: 'internas', category: 'inicial', age: 30, weight: 60 });
  savePay(api, { tournament_id: t, student_id: a, date: '2026-12-05', amount: 5000 });
  const dec = api.incomeByMonth({ year: 2026 })[11];
  assert.equal(dec.total, 40000 + 100000 + 37000);
  assert.equal(dec.total_usd, 60);
  // con pagos en dólares no se puede quitar el equivalente
  assert.throws(() => api.saveSeminar({ ...api.getSeminar(sem), fee_usd: '' }), /no se puede quitar el equivalente/);
  api.saveSeminar({ ...api.getSeminar(solo), fee_usd: 25 });
  assert.equal(api.getSettings().currency, undefined);
  close();
});

test('profesores que no son alumnos: dictan clases pero no figuran como alumnos ni pagan cuota', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const wc = api.saveClass({ name: 'Wing Chun', discipline: 'Wing Chun', schedules: [{ weekday: 2, start_time: '19:00', end_time: '20:30' }] });
  const p = api.saveProfessor({ first_name: 'Santiago', last_name: 'Assad', phone: '221 555' });
  assert.throws(() => api.saveProfessor({ first_name: 'santiago', last_name: 'ASSAD' }), /Ya hay un profesor/);
  assert.ok(api.listInstructors().some((i) => i.id === p && i.is_teacher === 2));
  api.saveClass({ id: wc, name: 'Wing Chun', discipline: 'Wing Chun', schedules: [{ weekday: 2, start_time: '19:00', end_time: '20:30' }], instructor_ids: [p] });
  assert.deepEqual(api.listProfessors().map((x) => [x.first_name, x.teaches]), [['Santiago', 'Wing Chun']]);
  assert.equal(api.listClasses().find((c) => c.id === wc).instructors, 'Santiago Assad');
  // no es alumno: no aparece en Alumnos, no tiene cuota ni deuda, no se inscribe a torneos
  assert.equal(api.listStudents({ status: 'all' }).length, 0);
  assert.throws(() => savePay(api, { student_id: p, date: '2026-11-10', amount: 100 }), /maestro/);
  api.saveProfessor({ id: p, first_name: 'Santiago', last_name: 'Assad', email: 'sa@example.com' });
  assert.equal(api.listProfessors()[0].email, 'sa@example.com');
  // sigue activo aunque no curse clases (al reabrir también)
  assert.equal(api.listInstructors().find((i) => i.id === p).first_name, 'Santiago');
  api.deleteProfessor(p);
  assert.equal(api.listProfessors().length, 0);
  assert.ok(!api.listClasses().find((c) => c.id === wc).instructors);
  close();
});

test('número de alumno con «bis» (legajos con número repetido)', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Uno', student_number: 253 });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Dos', student_number: '253 BIS' });
  assert.equal(api.getStudent(b).student_number, '253 bis');
  assert.throws(() => saveSt(api, { first_name: 'Ceci', last_name: 'Tres', student_number: '253 bis' }), /ya es de Beto Dos/);
  assert.throws(() => saveSt(api, { first_name: 'Ceci', last_name: 'Tres', student_number: '900 bis' }), /alumno anterior/);
  assert.equal(api.nextStudentNumber(), 894); // el «bis» no cuenta para el siguiente
  saveSt(api, { id: b, first_name: 'Beto', last_name: 'Dos', student_number: '253 bis', dni: '20111222' }); // se edita sin cambiar el número
  assert.equal(api.getStudent(a).student_number, 253);
  close();
});

test('ficha de inscripción firmada', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Uno', student_number: 10 });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Dos', student_number: 11, form_signed_date: '2026-11-01' });
  assert.deepEqual(api.listStudents({ status: 'all', unsignedOnly: true }).map((s) => s.id), [a]);
  api.setFormSigned({ id: a, date: '2026-11-16' });
  assert.equal(api.getStudent(a).form_signed_date, '2026-11-16');
  assert.equal(api.listStudents({ status: 'all', unsignedOnly: true }).length, 0);
  api.setFormSigned({ id: b, date: '' });
  assert.equal(api.getStudent(b).form_signed_date, null);
  saveSt(api, { id: a, first_name: 'Ana', last_name: 'Uno', dni: '20111333' }); // editar sin el campo no borra la firma
  assert.equal(api.getStudent(a).form_signed_date, '2026-11-16');
  assert.throws(() => api.setFormSigned({ id: a, date: '16/11/2026' }), /no es válida/);
  close();
});

test('ficha y carnet impresos: al imprimir, a mano, en masa, filtros y quitar la marca', async (t) => {
  fixToday(t, '2026-12-18');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Uno', student_number: 10 });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Dos', student_number: 11 });
  const c = saveSt(api, { first_name: 'Ceci', last_name: 'Tres', student_number: 12 });
  const ids = (o) => api.listStudents({ status: 'all', carnetYear: 2026, ...o }).map((s) => s.id);
  // sin nada impreso: los tres aparecen en los dos filtros y sin marcas
  assert.equal(ids({ fichaUnprintedOnly: true }).length, 3);
  assert.equal(ids({ carnetUnprintedOnly: true }).length, 3);
  assert.deepEqual(api.getStudent(a).prints, { ficha: null, carnets: [] });

  // al imprimir la ficha con carnet (como hace main.js): ficha + carnet del año, automático y con fecha de hoy
  api.markPrinted({ student_ids: [a], ficha: true, carnetYear: 2026, manual: false });
  assert.deepEqual(api.getStudent(a).prints, { ficha: { date: '2026-12-18', manual: false }, carnets: [{ year: 2026, date: '2026-12-18', manual: false }] });
  const rowA = api.listStudents({ status: 'all', carnetYear: 2026 }).find((s) => s.id === a);
  assert.equal(rowA.ficha_printed_date, '2026-12-18');
  assert.equal(rowA.carnet_printed_date, '2026-12-18');
  // el carnet es por año: el de 2026 no cuenta para 2027
  assert.equal(api.listStudents({ status: 'all', carnetYear: 2027 }).find((s) => s.id === a).carnet_printed_date, null);
  assert.ok(api.listStudents({ status: 'all', carnetYear: 2027, carnetUnprintedOnly: true }).some((s) => s.id === a));

  // en masa, a mano, con fecha anterior: solo el carnet de b y c
  assert.equal(api.markPrinted({ student_ids: [b, c], carnetYear: 2026, date: '2026-03-10' }), 2);
  assert.deepEqual(ids({ carnetUnprintedOnly: true }), []);
  assert.deepEqual(ids({ fichaUnprintedOnly: true }).sort(), [b, c].sort());
  assert.deepEqual(api.getStudent(b).prints, { ficha: null, carnets: [{ year: 2026, date: '2026-03-10', manual: true }] });
  // volver a marcar actualiza la fecha (no duplica)
  api.markPrinted({ student_ids: [b], carnetYear: 2026, date: '2026-04-01' });
  assert.deepEqual(api.getStudent(b).prints.carnets, [{ year: 2026, date: '2026-04-01', manual: true }]);
  // varios años de carnet, del más nuevo al más viejo
  api.markPrinted({ student_ids: [b], carnetYear: 2025, date: '2025-05-05' });
  assert.deepEqual(api.getStudent(b).prints.carnets.map((x) => x.year), [2026, 2025]);

  // quitar la marca
  api.unmarkPrinted({ student_id: a, kind: 'ficha' });
  api.unmarkPrinted({ student_id: b, kind: 'carnet', year: 2025 });
  assert.equal(api.getStudent(a).prints.ficha, null);
  assert.equal(api.getStudent(a).prints.carnets.length, 1);
  assert.deepEqual(api.getStudent(b).prints.carnets.map((x) => x.year), [2026]);

  // validaciones
  assert.throws(() => api.markPrinted({ student_ids: [a] }), /ficha, el carnet o los dos/);
  assert.throws(() => api.markPrinted({ student_ids: [], ficha: true }), /al menos un alumno/);
  assert.throws(() => api.markPrinted({ student_ids: [a], ficha: true, date: '2026-12-19' }), /posterior a hoy/);
  assert.throws(() => api.markPrinted({ student_ids: [a], ficha: true, date: '18/12/2026' }), /no es válida/);
  assert.throws(() => api.markPrinted({ student_ids: [a, 99999], ficha: true }), /ya no existe/);
  assert.throws(() => api.unmarkPrinted({ student_id: a, kind: 'libreta' }), /desconocido/);

  // al eliminar al alumno se borran sus marcas
  api.deleteStudent(c);
  api.markPrinted({ student_ids: [a], ficha: true });
  assert.equal(api.listStudents({ status: 'all', carnetYear: 2026 }).length, 2);
  close();
});

test('la insignia «Maestro» no se puede asignar desde la app', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Otro', last_name: 'Instructor', student_number: 2, is_instructor: true, master_title: true });
  assert.equal(api.getStudent(a).master_title, 0);
  close();
});

test('cuotas y deudas con seminarios y torneos (opción): pesos y dólares por separado', async () => {
  process.env.ESCUELA_FAKE_TODAY = '2026-12-20';
  try {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
    const { api, close } = await openDatabase(file, { seed: false });
    api.saveFee({ from_period: '2026-11', amount: 10000 });
    const k = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '10:00', end_time: '11:00' }] });
    const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [k], join_date: '2026-11-01' });
    const b = saveSt(api, { first_name: 'Beto', last_name: 'Luna', join_date: '2026-11-01' }); // sin clases: solo el seminario
    // seminario de $ 100.000 o USD 100 (diciembre); Ana paga USD 60 → falta $ 40.000 o USD 40
    const s1 = api.saveSeminar({ discipline: 'Taiji', topic: 'Abanico', hours: 4, start_date: '2026-12-05', fee: 100000, fee_usd: 100 });
    const ra = api.registerToSeminar({ seminar_id: s1, student_id: a });
    savePay(api, { seminar_registration_id: ra, date: '2026-12-05', amount: 60, currency: 'USD' });
    // otro seminario de $ 100 o USD 100: Beto paga $ 30 en pesos
    const s2 = api.saveSeminar({ discipline: 'Taiji', topic: 'Sable', hours: 2, start_date: '2026-12-06', fee: 100, fee_usd: 100 });
    savePay(api, { seminar_registration_id: api.registerToSeminar({ seminar_id: s2, student_id: b }), date: '2026-12-06', amount: 30 });
    // torneo de $ 20.000 en diciembre, Ana paga 5.000
    const t = api.saveTournament({ kind: 'interno', date: '2026-12-12', fee: 20000 });
    api.saveTournamentRegistration({ tournament_id: t, student_id: a, age: 30, style: 'taiji', category: 'inicial' });
    savePay(api, { tournament_id: t, student_id: a, date: '2026-12-12', amount: 5000 });

    // sin la opción: como siempre (sin seminarios ni torneos, Beto no figura)
    const plain = api.debts({ period: '2026-12' });
    assert.deepEqual(plain.rows.map((r) => r.id), [a]);
    assert.equal(plain.totals.expected, 10000);
    assert.equal(plain.totals.usd, undefined);
    // con la opción
    const d = api.debts({ period: '2026-12', extras: true });
    assert.deepEqual(d.rows.map((r) => r.id).sort(), [a, b].sort());
    const ra2 = d.rows.find((r) => r.id === a);
    assert.equal(ra2.sem_fee, 40000); // lo que falta, en pesos
    assert.equal(ra2.sem_due, 40000);
    assert.equal(ra2.seminars[0].due_usd, 40); // equivalente informativo
    assert.equal(ra2.sem_usd_paid, 60); // lo cobrado en USD, aparte
    assert.equal(ra2.tour_fee, 20000);
    assert.equal(ra2.tour_due, 15000);
    assert.equal(ra2.total_amount, 10000 + 40000 + 20000);
    assert.equal(ra2.total_due, 10000 + 40000 + 15000);
    const rb = d.rows.find((r) => r.id === b);
    assert.deepEqual([rb.count, rb.sem_fee, rb.sem_paid, rb.sem_due, rb.total_usd_paid], [0, 100, 30, 70, 0]);
    // en cada moneda: a cobrar = cobrado + exento + falta cobrar
    assert.equal(d.totals.expected, d.totals.paid + d.totals.exempt + d.totals.due);
    assert.deepEqual(d.totals.usd, { expected: 60, paid: 60, exempt: 0 });
    assert.deepEqual(d.totals.seminars, { expected: 40100, paid: 30, due: 40070 });
    // vista anual
    const y = api.debtsYear({ year: '2026', extras: true });
    const ya = y.rows.find((r) => r.id === a);
    assert.equal(ya.months['2026-12'].sem_fee, 40000 + 60);
    assert.equal(ya.total.usd_paid, 60);
    assert.deepEqual(y.yearTotals.usd, { expected: 60, paid: 60 });
    assert.equal(api.debtsYear({ year: '2026' }).yearTotals.usd, undefined);
    close();
  } finally { delete process.env.ESCUELA_FAKE_TODAY; }
});

test('libreta: armado de páginas para imprimir y datos de exámenes', async () => {
  const { impose, pageCount, ROWS_PER_PAGE } = require('../electron/booklet');
  for (const n of [8, 16, 24]) {
    const sheets = impose(n);
    assert.equal(sheets.length, n / 8);
    const seen = [];
    sheets.forEach((s) => [0, 1].forEach((h) => {
      const [fl, fr] = s.front[h]; const [bl, br] = s.back[h];
      seen.push(fl, fr, bl, br);
      // el dorso de la página de la derecha es la siguiente; el de la izquierda, la anterior (al girar la hoja)
      assert.equal(bl, fr + 1); assert.equal(br, fl - 1);
      assert.equal(fl + fr, n + 1); // al doblar, quedan enfrentadas las páginas que suman n + 1
    }));
    assert.deepEqual(seen.sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1));
    assert.deepEqual(sheets[0].front[0], [n, 1]); // la media hoja de afuera lleva la contratapa y la tapa
  }
  assert.throws(() => impose(12), /múltiplo de 8/);
  assert.equal(pageCount(0), 8); // siempre 8 páginas: una sola hoja A4 en doble faz
  assert.equal(pageCount(ROWS_PER_PAGE * 6 + 1), 8);

  process.env.ESCUELA_FAKE_TODAY = '2027-06-30';
  try {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
    const { api, close } = await openDatabase(file, { seed: false });
    const k = api.saveClass({ name: 'Taiji', discipline: 'Taiji', schedules: [{ weekday: 1, start_time: '10:00', end_time: '11:00' }] });
    const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [k], dni: '30111222' });
    api.saveGrade({ student_id: a, date: '2019-05-10', discipline: 'Taiji', rank: 'Blanco' }); // historial (antes del sistema)
    const e1 = api.saveExam({ date: '2027-03-10' });
    const r1 = api.registerToExam({ exam_id: e1, student_id: a, discipline: 'Taiji', rank: 'Amarillo' });
    api.setExamResult({ id: r1, score: 8 });
    const e2 = api.saveExam({ date: '2027-05-10' });
    const r2 = api.registerToExam({ exam_id: e2, student_id: a, discipline: 'Taiji', rank: 'Naranja' });
    api.setExamResult({ id: r2, score: 3.5 });
    const e3 = api.saveExam({ date: '2027-08-10' });
    api.registerToExam({ exam_id: e3, student_id: a, discipline: 'Taiji', rank: 'Naranja' }); // pendiente: todavía no se rindió
    const b = api.studentBooklet(a);
    assert.deepEqual(b.exams.map((x) => [x.date, x.rank, x.result, x.source]), [
      ['2019-05-10', 'Blanco', 'aprobado', 'historial'],
      ['2027-03-10', 'Amarillo', 'aprobado', 'examen'], // la graduación del examen aprobado no se repite
    ]); // solo graduaciones reconocidas: el desaprobado y el pendiente no van
    assert.equal(b.dni, '30111222');
    const bookletHtmlFor = (x) => require('../electron/booklet').bookletHtml({ ...x, school: 'Mei Hua' }, 'data:,', { preview: true });
    // una sola libreta para siempre: sin datos que cambian (faja actual, edad)
    const page = bookletHtmlFor(b);
    assert.doesNotMatch(page, /faja actual|años\)/i);
    // página de datos: sin teléfono ni firma del alumno; firma del maestro a mano (sin imagen) con su nombre debajo
    const signed = require('../electron/booklet').bookletHtml({ ...b, phone: '11-5555-1234', school: 'Mei Hua', teacher: 'Diego González' }, 'data:,', { preview: true, firma: 'data:image/png;base64,AAAA' });
    assert.doesNotMatch(signed, /Firma del alumno|Teléfono|11-5555-1234|base64,AAAA/);
    assert.match(signed, /<div class="sl"><\/div><span class="sg-name">Shifu Diego Martín González<\/span>/);
    // páginas 2 y 3: graduaciones reconocidas (faja y fecha); 4 a 8: curriculum de formas
    assert.equal((signed.match(/<b>Graduaciones reconocidas<\/b>/g) || []).length, 2);
    assert.equal((signed.match(/<b>Curriculum de formas<\/b>/g) || []).length, 5);
    assert.match(signed, /<th>Faja<\/th><th>Fecha<\/th>/);
    assert.match(signed, /<th>Formas<\/th><th>Fecha<\/th>/);
    assert.match(signed, /<b>Amarillo<\/b> <span class="muted">Taiji<\/span><\/td><td>10\/03\/2027/);
    const { bookletHtml } = require('../electron/booklet');
    const html = bookletHtml({ ...b, school: 'Mei Hua' }, 'data:,', {});
    assert.equal((html.match(/class="sheet[ "]/g) || []).length, 2); // hojas interiores: 1 hoja A4, frente y dorso
    assert.doesNotMatch(html, /class="a6 cover"/); // la tapa va aparte
    const tapa = bookletHtml({ ...b, school: 'Mei Hua' }, 'data:,', { part: 'tapa' });
    assert.equal((tapa.match(/class="sheet[ "]/g) || []).length, 1); // tapa y contratapa: una cara
    assert.match(tapa, /class="a6 back".*class="a6 cover"/s); // contratapa a la izquierda, tapa a la derecha
    assert.match(bookletHtml({ ...b, school: 'Mei Hua' }, 'data:,', { preview: true }), /class="name">Ruiz<\/div><div class="given">Ana</); // apellido arriba, nombre abajo
    // la tapa es igual para todos: sin nombre ni número del alumno
    const cover = tapa.match(/<section class="a6 cover[^]*?<\/section>/)[0];
    assert.doesNotMatch(cover, /Ruiz|Ana|Alumno N/);
    // imagen de fondo de la tapa: queda guardada en la base, pero la tapa ya no la usa
    assert.deepEqual(b.cover, { image: null, opacity: 35 });
    const img = 'data:image/jpeg;base64,AAAA';
    assert.deepEqual(api.saveBookletCover({ image: img, opacity: 50 }), { image: img, opacity: 50 });
    assert.equal(api.publicSettings().bookletCover, undefined); // no viaja con los ajustes de la interfaz
    const b2 = api.studentBooklet(b.id);
    const tapa2 = bookletHtml({ ...b2, school: 'Mei Hua' }, 'data:,', { part: 'tapa' });
    // la tapa reproduce el diseño de la escuela, sin fondo (va sobre hoja de color): la imagen guardada no se usa
    assert.doesNotMatch(tapa2, /data:image\/jpeg;base64,AAAA|cover-bg|has-bg/);
    for (const t of ['MEI HUA', 'Núcleo Central', 'Artes Marciales Chinas Tradicionales', 'ESCUELA DE KUNG FU',
      'Escuela MEI HUA de Kung Fu Tradicional.', 'diegokungfu2009@hotmail.com']) assert.ok(tapa2.includes(t), t);
    assert.match(tapa2, /class="b-kungfu" src="data:image\/svg\+xml;base64,/);
    assert.match(tapa2, /@font-face \{ font-family: 'Mei Hua Bookman'/);
    assert.throws(() => api.saveBookletCover({ image: 'javascript:alert(1)' }), /no es válida/);
    assert.throws(() => api.saveBookletCover({ opacity: 0 }), /entre 5 % y 100 %/);
    assert.deepEqual(api.saveBookletCover({ image: null }), { image: null, opacity: 50 });
    close();
  } finally { delete process.env.ESCUELA_FAKE_TODAY; }
});

test('merch: productos, pedidos, pagos y lista para el proveedor', async (ctx) => {
  fixToday(ctx, '2026-11-18');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  // productos iniciales (el buzo sin precio)
  const prods = api.listMerchProducts();
  assert.deepEqual(prods.map((p) => [p.name, p.price, p.has_sizes]), [['Remera', 33000, 1], ['Pantalón', 44000, 1], ['Buzo', null, 1], ['Set matero', 20000, 0], ['Cuellito', 7000, 0]]);
  const P = Object.fromEntries(prods.map((p) => [p.name, p.id]));
  const k = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [k] });
  assert.throws(() => api.saveMerchOrder({ date: '2026-11-18', items: [{ product_id: P.Remera, size: 'M', qty: 1 }] }), /Elegí un alumno/);
  assert.throws(() => api.saveMerchOrder({ date: '2026-11-18', student_id: a, items: [{ product_id: P.Remera, qty: 1 }] }), /Falta el talle de Remera/);
  assert.throws(() => api.saveMerchOrder({ date: '2026-11-18', student_id: a, items: [{ product_id: P.Buzo, size: 'L', qty: 1 }] }), /Falta el precio de Buzo/);
  const o1 = api.saveMerchOrder({ date: '2026-11-18', student_id: a, items: [{ product_id: P.Remera, size: 'M', qty: 2 }, { product_id: P.Cuellito, qty: 1 }] });
  const o2 = api.saveMerchOrder({ date: '2026-11-19', buyer_first_name: 'Luis', buyer_last_name: 'Paz', buyer_phone: '111', items: [{ product_id: P.Remera, size: 'M', qty: 1 }, { product_id: P.Buzo, size: 'L', qty: 1, unit_price: 50000 }] });
  let o = api.getMerchOrder(o1);
  assert.equal(o.total, 73000); assert.equal(o.pay_status, 'pendiente'); assert.equal(o.delivery_status, 'pendiente');
  assert.equal(o.summary, 'Remera M ×2, Cuellito');
  // pagos: parcial y total; no cuentan como cuota
  savePay(api, { merch_order_id: o1, date: '2026-11-18', amount: 30000, method: 'Efectivo' });
  assert.equal(api.getMerchOrder(o1).pay_status, 'parcial');
  assert.equal(api.feeFor({ student_id: a, period: '2026-11' }).paid, 0);
  assert.deepEqual(api.paymentStatus({ period: '2026-11' }).find((r) => r.id === a).merch_pending, [{ id: o1, date: '2026-11-18', summary: 'Remera M ×2, Cuellito' }]);
  savePay(api, { merch_order_id: o2, date: '2026-11-19', amount: 83000, method: 'Transferencia' });
  const pays = api.listPayments({ merch: true });
  const ext = pays.find((p) => p.merch_order_id === o2);
  assert.equal(`${ext.first_name} ${ext.last_name}`, 'Luis Paz'); assert.equal(ext.student_id, null);
  assert.match(ext.concept, /^Compra: Remera M, Buzo L \(pedido N.º \d+\)$/);
  // Compras va aparte de la caja: no suma en los ingresos ni aparece en Pagos registrados
  assert.equal(api.incomeByMonth({ year: 2026 })[10].total, 0);
  assert.equal(api.listPayments({}).filter((p) => p.merch_order_id).length, 0);
  assert.deepEqual(api.listMerchOrders({ payment: 'pending' }).map((x) => x.id), [o1]);
  // edición: no puede quedar por debajo de lo pagado; los renglones conservan su estado
  assert.throws(() => api.saveMerchOrder({ id: o2, date: '2026-11-19', buyer_first_name: 'Luis', buyer_last_name: 'Paz', items: [{ product_id: P.Cuellito, qty: 1 }] }), /por debajo/);
  assert.throws(() => api.deleteMerchOrder(o2), /tiene pagos/);
  // proveedor: a pedir, sumado por producto y talle
  let sup = api.merchSupplierList();
  assert.deepEqual(sup.toOrder.map((g) => [g.product, g.size, g.qty]), [['Remera', 'M', 3], ['Buzo', 'L', 1], ['Cuellito', null, 1]]);
  const remeras = sup.toOrder[0].items.map((i) => i.id);
  api.setMerchItemsStatus({ item_ids: remeras, status: 'pedido', date: '2026-11-20' });
  sup = api.merchSupplierList();
  assert.deepEqual(sup.toOrder.map((g) => g.product), ['Buzo', 'Cuellito']);
  assert.deepEqual(sup.ordered.map((g) => [g.product, g.size, g.qty, g.items[0].supplier_date]), [['Remera', 'M', 3, '2026-11-20']]);
  // entrega
  o = api.getMerchOrder(o1);
  api.setMerchItemsStatus({ item_ids: [o.items[0].id], status: 'entregado' });
  assert.equal(api.getMerchOrder(o1).delivery_status, 'parcial');
  api.setMerchItemsStatus({ item_ids: o.items.map((i) => i.id), status: 'entregado' });
  assert.equal(api.getMerchOrder(o1).delivery_status, 'entregado');
  // pendientes de entrega: el pedido de Luis y la reposición para stock que se generó al entregar de lo que había en la
  // escuela las remeras ya pedidas al proveedor (queda esperando la mercadería)
  const pend = api.listMerchOrders({ delivery: 'pending' });
  assert.deepEqual(pend.filter((x) => !x.internal).map((x) => x.id), [o2]);
  assert.deepEqual(pend.filter((x) => x.internal).map((x) => [x.delivery_status, x.summary]), [['a_recibir', 'Remera M ×2']]);
  // deuda total de un comprador con dos pedidos: el pago se reparte del más viejo al más nuevo
  const o3 = api.saveMerchOrder({ date: '2026-11-25', student_id: a, items: [{ product_id: P['Set matero'], qty: 1 }] });
  assert.throws(() => payMerch(api, { order_ids: [o1, o3], date: '2026-11-26', amount: 70000 }), /supera lo que debe/);
  payMerch(api, { order_ids: [o3, o1], date: '2026-11-26', amount: 50000, method: 'Efectivo' });
  assert.equal(api.getMerchOrder(o1).due, 0); // le faltaban 43.000
  assert.equal(api.getMerchOrder(o3).due, 13000); // 7.000 al set matero
  // productos: uno usado no se borra
  assert.throws(() => api.deleteMerchProduct(P.Remera), /desactivalo/);
  api.saveMerchProduct({ id: P.Buzo, name: 'Buzo', price: 52000, has_sizes: true });
  assert.equal(api.listMerchProducts().find((p) => p.id === P.Buzo).price, 52000);
  close();
});

test('torneos internos: inscripción de externos, pagos e ingresos', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const k = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Ruiz', class_ids: [k], dni: '30111222' });
  const tin = api.saveTournament({ kind: 'interno', date: '2026-12-05', fee: 10000 });
  const tex = api.saveTournament({ kind: 'externo', date: '2026-12-06', host: 'Otra', fee: 10000 });
  const base = { age: 30, style: 'taiji', category: 'inicial' };
  const ext = { first_name: 'Luis', last_name: 'Paz', dni: '28.555.666', origin: 'Escuela X' };
  assert.throws(() => api.saveTournamentRegistration({ ...base, tournament_id: tex, external: ext }), /Solo en los torneos internos/);
  assert.throws(() => api.saveTournamentRegistration({ ...base, tournament_id: tin, external: { ...ext, dni: '30111222' } }), /alumno de la escuela/);
  api.saveTournamentRegistration({ ...base, tournament_id: tin, student_id: a });
  const r1 = api.saveTournamentRegistration({ ...base, tournament_id: tin, external: ext });
  api.saveTournamentRegistration({ ...base, style: 'internas', tournament_id: tin, external: ext }); // misma persona, otra disciplina (la encuentra por DNI)
  assert.throws(() => api.saveTournamentRegistration({ ...base, tournament_id: tin, external: ext }), /ya está inscripta en taiji/);
  let t = api.getTournament(tin);
  assert.equal(t.registrations.length, 3);
  assert.equal(api.listTournaments().find((x) => x.id === tin).registered, 2);
  const e = t.registrations.find((r) => r.id === r1);
  assert.equal(e.external, 1); assert.equal(e.origin, 'Escuela X'); assert.equal(e.dni, '28555666');
  assert.equal(t.registrations.filter((r) => r.external && r.first_of_student).length, 1); // un solo pago por persona
  // pago del externo: ingreso de la escuela, sin alumno
  const d = api.tournamentStudentDebt({ tournament_id: tin, external_id: e.external_id });
  assert.equal(d.due, 10000);
  savePay(api, { tournament_id: tin, external_id: e.external_id, date: '2026-12-05', amount: 10000, method: 'Efectivo' });
  t = api.getTournament(tin);
  assert.equal(t.registrations.find((r) => r.id === r1).due, 0);
  assert.equal(t.registrations.find((r) => r.student_id === a).due, 10000);
  const p = api.listPayments({}).find((x) => x.external_id === e.external_id);
  assert.equal(`${p.first_name} ${p.last_name}`, 'Luis Paz'); assert.equal(p.student_id, null);
  assert.equal(api.incomeByMonth({ year: 2026 })[11].total, 10000);
  // al quitar sus dos inscripciones se borran sus pagos
  for (const r of api.getTournament(tin).registrations.filter((x) => x.external)) api.deleteTournamentRegistration(r.id);
  assert.equal(api.listPayments({}).filter((x) => x.external_id).length, 0);
  close();
});


test('si no se puede grabar en disco, el cambio no queda a medias (ni duplicado al reintentar ni perdido al cerrar)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-disco-'));
  const file = path.join(dir, 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const k = api.saveClass({ name: 'Taiji', schedules: [{ weekday: 1, start_time: '09:00', end_time: '10:00' }] });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Disco', class_ids: [k] });
  const pago = { student_id: a, date: today(), amount: 1000, period: today().slice(0, 7), concept: 'Cuota mensual' };
  savePay(api, pago);
  fs.chmodSync(dir, 0o555); // carpeta de datos bloqueada
  try {
    assert.throws(() => savePay(api, pago), (e) => /No se pudo guardar/.test(e.message) && !/rollback/i.test(e.message));
    assert.equal(api.listPayments({ student_id: a }).length, 1, 'lo que se ve coincide con lo grabado');
    assert.throws(() => saveSt(api, { first_name: 'Otro', last_name: 'Alumno' }), /No se pudo guardar/);
    assert.equal(api.listStudents({ status: 'all' }).length, 1);
  } finally { fs.chmodSync(dir, 0o755); }
  savePay(api, pago); // reintento con la carpeta ya disponible
  assert.equal(api.listPayments({ student_id: a }).length, 2);
  close();
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.equal(api.listPayments({ student_id: a }).length, 2, 'al reabrir están exactamente los pagos grabados');
  close();
});

test('prevención de errores: fechas futuras, historial de pagos y alumnos duplicados', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-prev-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const k = api.saveClass({ name: 'Taiji', schedules: [{ weekday: 1, start_time: '09:00', end_time: '10:00' }] });
  const a = saveSt(api, { first_name: 'María José', last_name: 'Pérez', dni: '30.123.456', class_ids: [k] });
  // fechas
  const tomorrow = new Date(Date.now() + 86400000); const iso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  assert.throws(() => api.savePayment({ student_id: a, date: iso, amount: 100, period: today().slice(0, 7) }), /posterior a hoy/);
  assert.throws(() => api.savePayment({ student_id: a, date: '0202-11-01', amount: 100 }), /no es válida/);
  assert.throws(() => saveSt(api, { first_name: 'Bebé', last_name: 'Futuro', birth_date: iso }), /nacimiento no puede ser posterior/);
  assert.throws(() => saveSt(api, { first_name: 'Muy', last_name: 'Viejo', birth_date: '0198-05-01' }), /no es válida/);
  // duplicados: mismo DNI (con o sin puntos) o mismo nombre y apellido (sin tildes ni mayúsculas)
  assert.equal(api.findSimilarStudents({ dni: '30123456', first_name: 'Otro', last_name: 'Nombre' })[0].reason, 'dni');
  assert.equal(api.findSimilarStudents({ first_name: 'maria jose', last_name: 'PEREZ' })[0].id, a);
  assert.equal(api.findSimilarStudents({ id: a, first_name: 'María José', last_name: 'Pérez', dni: '30123456' }).length, 0, 'no se compara consigo mismo');
  assert.equal(api.findSimilarStudents({ first_name: 'María', last_name: 'Pérez' }).length, 0);
  // validateStudent: las mismas reglas que impiden guardar, sin guardar nada (el formulario las consulta antes del tipeo)
  const count = () => api.listStudents({ status: 'all' }).length;
  const before = count();
  assert.throws(() => api.validateStudent({ first_name: 'Otro', last_name: 'Nombre', dni: '30.123.456' }), /ya es de/);
  assert.throws(() => api.validateStudent({ first_name: 'Otro', last_name: 'Nombre' }), /Falta el DNI/);
  assert.throws(() => api.validateStudent({ first_name: 'Otro', last_name: 'Nombre', dni: '41000000', student_number: 99999 }), /número de alumno/);
  assert.throws(() => api.validateStudent({ first_name: 'Otro', last_name: 'Nombre', dni: '41000000', birth_date: iso }), /posterior a hoy/);
  const ok = api.validateStudent({ first_name: 'otro', last_name: 'nombre', dni: '41.000.000', nationality: 'peru' });
  assert.equal(ok.dni, '41000000'); assert.equal(ok.nationality, 'Perú'); assert.equal(ok.first_name, 'Otro');
  assert.equal(count(), before, 'validar no da de alta');
  // historial: edición y borrado
  const p = api.savePayment({ student_id: a, date: today(), amount: 37000, period: today().slice(0, 7), concept: 'Cuota mensual' });
  api.savePayment({ id: p, student_id: a, date: today(), amount: 37000, period: today().slice(0, 7), concept: 'Cuota mensual' }); // sin cambios
  assert.equal(api.paymentHistory(p).length, 0);
  api.setSessionMode('limited');
  api.savePayment({ id: p, student_id: a, date: today(), amount: 3700, period: today().slice(0, 7), concept: 'Cuota mensual' });
  let h = api.paymentHistory(p);
  assert.equal(h.length, 1); assert.equal(h[0].action, 'edit'); assert.equal(h[0].access, 'limitado');
  assert.equal(h[0].before.amount, 37000); assert.equal(h[0].after.amount, 3700); assert.equal(h[0].who, 'Pérez, María José');
  api.setSessionMode('full');
  api.deletePayment(p);
  h = api.paymentHistory(p);
  assert.deepEqual(h.map((x) => x.action), ['delete', 'edit']); assert.equal(h[0].before.amount, 3700); assert.equal(h[0].access, 'completo');
  assert.equal(api.paymentChanges().length, 2);
  close();
});

test('DNI: clave única del alumno, guardado sin puntos; el número de alumno tampoco se repite', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-dni-'));
  const file = path.join(dir, 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Uno', dni: '30.123.456' });
  assert.equal(api.getStudent(a).dni, '30123456', 'se guarda sin puntos');
  assert.throws(() => saveSt(api, { first_name: 'Otra', last_name: 'Persona', dni: '30 123 456' }), /ya es de Ana Uno.*mismo DNI/);
  const p = saveSt(api, { first_name: 'Pasaporte', last_name: 'Extranjero', dni: 'qf-889.789' });
  assert.equal(api.getStudent(p).dni, 'QF889789');
  assert.throws(() => saveSt(api, { first_name: 'Corto', last_name: 'Dni', dni: '1.234' }), /entre 6 y 12/);
  assert.throws(() => api.saveStudent({ first_name: 'Sin', last_name: 'Dni' }), /Falta el DNI/);
  assert.throws(() => api.saveStudent({ first_name: 'Tampoco', last_name: 'Dni', dni: ' . ' }), /Falta el DNI/);
  assert.throws(() => api.saveStudent({ id: a, first_name: 'Ana', last_name: 'Uno', dni: '' }), /No se puede borrar el DNI/);
  saveSt(api, { id: a, first_name: 'Ana', last_name: 'Uno', dni: '30123456' }); // editarse a sí mismo no choca
  assert.throws(() => api.updateStudentIdentity({ student_id: p, dni: '30.123.456' }), /mismo DNI/);
  assert.equal(api.listStudents({ status: 'all', search: '30.123' }).length, 1, 'se encuentra buscando con puntos');
  saveSt(api, { first_name: 'Legajo', last_name: 'Viejo', student_number: 100 });
  assert.throws(() => saveSt(api, { first_name: 'Repite', last_name: 'Numero', student_number: 100 }), /El número 0100 ya es de Legajo Viejo/);
  close();
  // una base vieja con DNI con puntos se normaliza al abrir y queda con las claves únicas
  const initSqlJs = require('sql.js'); const SQL = await initSqlJs();
  const d = new SQL.Database(fs.readFileSync(file)); d.run("DROP INDEX students_dni_unique"); d.run("UPDATE students SET dni = '30.123.456' WHERE id = ?", [a]); fs.writeFileSync(file, Buffer.from(d.export())); d.close();
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.equal(api.getStudent(a).dni, '30123456');
  assert.throws(() => saveSt(api, { first_name: 'X', last_name: 'Y', dni: '30123456' }), /mismo DNI/);
  close();
  const d2 = new SQL.Database(fs.readFileSync(file));
  assert.deepEqual(d2.exec("SELECT name FROM sqlite_master WHERE name LIKE 'students_%_unique' ORDER BY name")[0].values.flat(), ['students_dni_unique', 'students_number_unique']);
  d2.close();
});

test('pagos anulados (no se borran) y eliminación de alumnos con historial', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-anular-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const k = api.saveClass({ name: 'Taiji', schedules: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start_time: '09:00', end_time: '10:00' })) });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Pagos', dni: '30111222', class_ids: [k] });
  const period = today().slice(0, 7);
  api.saveFee({ from_period: period, amount: 10000 });
  const p = api.savePayment({ student_id: a, date: today(), amount: 10000, period, concept: 'Cuota mensual' });
  assert.equal(api.feeFor({ student_id: a, period }).due, 0);
  assert.throws(() => api.voidPayment({ id: p, reason: '  ' }), /motivo/);
  api.voidPayment({ id: p, reason: 'Se cargó en el alumno equivocado' });
  assert.equal(api.listPayments({ student_id: a }).length, 0, 'el anulado no cuenta');
  assert.equal(api.feeFor({ student_id: a, period }).due, 10000, 'vuelve a deber');
  const v = api.listVoidedPayments();
  assert.equal(v.length, 1); assert.equal(v[0].reason, 'Se cargó en el alumno equivocado'); assert.equal(v[0].data.amount, 10000); assert.equal(v[0].who, 'Pagos, Ana');
  assert.deepEqual(api.paymentHistory(p).map((x) => x.action), ['void']);
  assert.equal(api.studentHistory(a).deletable, false, 'el anulado cuenta como historial');
  api.restorePayment(p);
  assert.equal(api.listPayments({ student_id: a })[0].id, p, 'vuelve con el mismo número');
  assert.equal(api.listVoidedPayments().length, 0);
  assert.deepEqual(api.paymentHistory(p).map((x) => x.action), ['restore', 'void']);
  api.saveAttendance({ class_id: k, date: today(), records: [{ student_id: a, present: true }] });
  assert.match(api.studentHistory(a).items.join(', '), /1 pago, 1 asistencia/);
  // un alumno cargado por error, sin nada asociado, sí se puede eliminar
  const err = saveSt(api, { first_name: 'Cargado', last_name: 'Por Error', class_ids: [k] });
  assert.equal(api.studentHistory(err).deletable, true);
  api.deleteStudent(err);
  assert.equal(api.listStudents({ status: 'all' }).length, 1);
  // con historial también se puede eliminar (la pantalla pide confirmación): se va todo y el pago queda en el registro
  const p2 = api.savePayment({ student_id: a, date: today(), amount: 500, period, concept: 'Cuota mensual' });
  api.voidPayment({ id: p2, reason: 'prueba' });
  api.saveGrade({ student_id: a, date: today(), discipline: 'Taiji', rank: 'Faja blanca' });
  api.deleteStudent(a);
  assert.equal(api.listStudents({ status: 'all' }).length, 0);
  assert.equal(api.listPayments({}).length, 0);
  assert.equal(api.listVoidedPayments().length, 0);
  assert.equal(api.paymentHistory(p)[0].action, 'delete');
  assert.equal(api.paymentHistory(p)[0].reason, 'se eliminó al alumno');
  assert.throws(() => api.deleteStudent(a), /ya no existe/);
  close();
});

test('alumnos cargados antes sin DNI: quedan marcados y se pueden seguir editando', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-sindni-')), 'e.sqlite');
  let { api, close } = await openDatabase(file, { seed: false });
  const a = saveSt(api, { first_name: 'Viejo', last_name: 'Legajo' });
  close();
  const SQL = await require('sql.js')(); const d = new SQL.Database(fs.readFileSync(file));
  d.run('UPDATE students SET dni = NULL WHERE id = ?', [a]); fs.writeFileSync(file, Buffer.from(d.export())); d.close();
  ({ api, close } = await openDatabase(file, { seed: false }));
  assert.deepEqual(api.listStudents({ status: 'all', noDniOnly: true }).map((x) => x.id), [a], 'filtro «Sin DNI»');
  api.saveStudent({ id: a, first_name: 'Viejo', last_name: 'Legajo', phone: '221 555', dni: '' }); // se edita sin DNI
  assert.equal(api.getStudent(a).phone, '221 555');
  api.saveStudent({ id: a, first_name: 'Viejo', last_name: 'Legajo', dni: '25.444.333' });
  assert.equal(api.listStudents({ status: 'all', noDniOnly: true }).length, 0, 'al cargar el DNI se quita la marca');
  close();
});

test('pago de cuotas con reparto automático: de la deuda más vieja a la más nueva, y adelanto si sobra', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  process.env.ESCUELA_FAKE_TODAY = '2027-01-15';
  try {
    for (const x of api.listFees()) if (api.listFees().length > 1) api.deleteFee(x.id);
    api.saveFee({ from_period: '2026-01', amount: 10000 });
    const c = api.saveClass({ name: 'Taiji 9:30', discipline: 'Taiji', schedules: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start_time: '09:30', end_time: '11:00' })) });
    const a = saveSt(api, { first_name: 'Reparto', last_name: 'Prueba', join_date: '2026-10-01', class_ids: [c] });
    // debe noviembre, diciembre y enero (el actual)
    let p = api.feeAllocation({ student_id: a, amount: 0 });
    assert.equal(p.debt, 30000);
    assert.deepEqual(p.items.map((x) => [x.period, x.amount, x.previous, x.advance]),
      [['2026-11', 0, true, false], ['2026-12', 0, true, false], ['2027-01', 0, false, false]]);
    p = api.feeAllocation({ student_id: a, amount: 25000 });
    assert.deepEqual(p.items.map((x) => [x.period, x.amount]), [['2026-11', 10000], ['2026-12', 10000], ['2027-01', 5000]]);
    p = api.feeAllocation({ student_id: a, amount: 45000 });
    assert.deepEqual(p.items.map((x) => [x.period, x.amount, x.advance]),
      [['2026-11', 10000, false], ['2026-12', 10000, false], ['2027-01', 10000, false], ['2027-02', 10000, true], ['2027-03', 5000, true]]);
    assert.equal(p.leftover, 0);
    const ids = api.savePayment({ student_id: a, date: '2027-01-15', amount: 45000, concept: 'Cuota mensual', method: 'Efectivo', allocate: true });
    assert.equal(ids.length, 5);
    assert.equal(api.feeFor({ student_id: a, period: '2026-11' }).due, 0);
    assert.equal(api.feeFor({ student_id: a, period: '2027-03' }).due, 5000);
    assert.equal(api.studentDebts(a).total, 0);
    // el siguiente pago completa marzo
    api.savePayment({ student_id: a, date: '2027-01-15', amount: 3000, concept: 'Cuota mensual', method: 'Efectivo', allocate: true });
    assert.equal(api.feeFor({ student_id: a, period: '2027-03' }).due, 2000);
    // más que la deuda y 12 meses de adelanto: no se registra
    assert.ok(api.feeAllocation({ student_id: a, amount: 1e7 }).leftover > 0);
    assert.throws(() => api.savePayment({ student_id: a, date: '2027-01-15', amount: 1e7, concept: 'Cuota mensual', allocate: true }), /12 meses/);
    // asistencia: present = null vuelve a «sin dato» («Deshacer» de «Todos presentes»)
    api.saveAttendance({ class_id: c, date: '2027-01-15', records: [{ student_id: a, present: true }] });
    api.saveAttendance({ class_id: c, date: '2027-01-15', records: [{ student_id: a, present: null }] });
    assert.equal(api.getAttendance({ class_id: c, date: '2027-01-15' })[0].present, null);
  } finally { delete process.env.ESCUELA_FAKE_TODAY; close(); }
});

test('notas de examen: escala de 1 a 10 con 2 decimales, aprueba con 4 o más', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  try {
    const c = api.saveClass({ name: 'Taiji 9:30', discipline: 'Taiji' });
    const a = saveSt(api, { first_name: 'Nota', last_name: 'Prueba', join_date: '2026-01-01', class_ids: [c] });
    const ex = api.saveExam({ date: today(), fee: 1000 });
    const r = api.registerToExam({ exam_id: ex, student_id: a, discipline: 'Taiji', rank: 'Faja amarilla' });
    const reg = () => api.listRegistrations({ exam_id: ex })[0];
    for (const bad of [0.99, 10.01, 11, -1, 'x']) assert.throws(() => api.setExamResult({ id: r, score: bad }), /de 1 a 10/);
    assert.throws(() => api.setExamResult({ id: r, score: 7.555 }), /2 decimales/);
    assert.throws(() => api.setExamResult({ id: r, result: 'aprobado' }), /Cargá la nota/);
    assert.deepEqual(api.setExamResult({ id: r, score: 3.99 }).result, 'desaprobado');
    assert.deepEqual([reg().result, reg().score], ['desaprobado', 3.99]);
    assert.equal(api.listGrades({ student_id: a }).length, 0);
    api.setExamResult({ id: r, score: '4' }); // justo 4 aprueba
    assert.deepEqual([reg().result, reg().score], ['aprobado', 4]);
    assert.equal(api.listGrades({ student_id: a }).length, 1);
    api.setExamResult({ id: r, score: '9,75' }); // coma decimal
    assert.equal(reg().score, 9.75);
    api.setExamResult({ id: r, result: 'ausente' }); // sin nota: se quita la graduación
    assert.deepEqual([reg().result, reg().score], ['ausente', null]);
    assert.equal(api.listGrades({ student_id: a }).length, 0);
  } finally { close(); }
});

test('evaluadores del examen: de 2 a 3, instructores o el maestro; planilla ordenada por faja', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  try {
    const c = api.saveClass({ name: 'Taiji 9:30', discipline: 'Taiji' });
    const ins = [1, 2, 3, 4].map((i) => saveSt(api, { first_name: `Instr${i}`, last_name: 'Prueba', birth_date: '1980-01-01', is_instructor: true, class_ids: [c] }));
    const alumno = saveSt(api, { first_name: 'Alu', last_name: 'Mno', class_ids: [c] });
    assert.throws(() => api.saveExam({ date: today(), evaluator_ids: [ins[0]] }), /entre 2 y 3/);
    assert.throws(() => api.saveExam({ date: today(), evaluator_ids: ins }), /entre 2 y 3/);
    assert.throws(() => api.saveExam({ date: today(), evaluator_ids: [ins[0], alumno] }), /instructores o el maestro/);
    const ex = api.saveExam({ date: today(), evaluator_ids: [ins[2], ins[0], ins[1]] });
    assert.deepEqual(api.getExam(ex).evaluators.map((x) => x.id), [ins[2], ins[0], ins[1]]); // en el orden elegido
    api.saveExam({ id: ex, date: today(), evaluator_ids: [ins[3], ins[0]] }); // se pueden editar
    assert.deepEqual(api.examEvaluators(ex).map((x) => x.id), [ins[3], ins[0]]);
    // planilla: por nivel de la faja que rinden, después por orden de inscripción
    const scale = api.scaleFor('Taiji').map((x) => x.rank);
    const s2 = saveSt(api, { first_name: 'Otro', last_name: 'Alumno', class_ids: [c] });
    api.registerToExam({ exam_id: ex, student_id: alumno, discipline: 'Taiji', rank: scale[2] });
    api.registerToExam({ exam_id: ex, student_id: s2, discipline: 'Taiji', rank: scale[0] });
    const sh = api.examSheet(ex);
    assert.deepEqual(sh.rows.map((r) => [r.first_name, r.order]), [['Otro', 2], ['Alu', 1]]);
    assert.deepEqual(sh.evaluators, ['Instr4 Prueba', 'Instr1 Prueba']);
  } finally { close(); }
});

test('saveMerchProduct corrige el nombre al guardar (alta y edición)', async () => {
  const file = path.join(os.tmpdir(), `mh-prod-${Date.now()}.sqlite`);
  const { api, close } = await openDatabase(file, { seed: false });
  try {
    const id = api.saveMerchProduct({ name: 'remra negra', price: 1000, has_sizes: true });
    assert.equal(api.listMerchProducts().find((p) => p.id === id).name, 'Remera negra');
    api.saveMerchProduct({ id, name: 'buzo kung fu', price: 1000, has_sizes: true });
    assert.equal(api.listMerchProducts().find((p) => p.id === id).name, 'Buzo Kung Fu');
    assert.throws(() => api.saveMerchProduct({ name: '   ', price: 1 }), /Falta el nombre/);
  } finally { if (close) close(); fs.rmSync(file, { force: true }); }
});

test('alumno nuevo sin nacionalidad: se completa «Argentino»; con nacionalidad o al editar no se toca', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'n.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const get = (id) => api.listStudents({ status: 'all' }).find((s) => s.id === id);
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Sin Dato' });
  const b = saveSt(api, { first_name: 'Beto', last_name: 'Vacio', nationality: '  ' });
  const c = saveSt(api, { first_name: 'Ceci', last_name: 'Peruana', nationality: 'peru' });
  assert.deepEqual([get(a).nationality, get(b).nationality, get(c).nationality], ['Argentino', 'Argentino', 'Perú']);
  api.saveStudent({ ...get(a), nationality: '' }); // al editar se puede dejar vacía
  assert.equal(get(a).nationality, null);
  close();
});

test('stock de Compras: pedido para stock, conteo, «hay en la escuela», entrega anticipada y reposición', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 's.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const remera = api.saveMerchProduct({ name: 'Remera', price: 1000, has_sizes: true });
  const parche = api.saveMerchProduct({ name: 'Parche', price: 50, has_sizes: false });
  const st = (pid, size) => api.merchStock().find((r) => r.product_id === pid && (r.size || null) === (size || null)) || { stock: 0, coming: 0, to_order: 0, waiting: 0 };
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Stock' });
  // pedido para stock: sin comprador ni precio, no genera deuda
  const int = api.saveMerchOrder({ internal: true, date: '2026-12-01', items: [{ product_id: remera, size: 'M', qty: 5, unit_price: 999 }, { product_id: parche, qty: 10 }] });
  const io = api.getMerchOrder(int);
  assert.deepEqual([io.internal, io.total, io.due, io.pay_status, io.delivery_status, io.external], [1, 0, 0, 'na', 'a_recibir', 0]);
  assert.deepEqual([st(remera, 'M').to_order, st(remera, 'M').stock], [5, 0]);
  api.setMerchItemsStatus({ item_ids: io.items.map((i) => i.id), status: 'pedido' });
  assert.equal(st(remera, 'M').coming, 5);
  api.setMerchItemsStatus({ item_ids: io.items.map((i) => i.id), status: 'recibido' });
  assert.deepEqual([st(remera, 'M').stock, st(parche).stock, api.getMerchOrder(int).delivery_status], [5, 10, 'en_stock']);
  assert.throws(() => api.setMerchItemsStatus({ item_ids: [io.items[0].id], status: 'entregado' }), /no se entrega/);
  // un alumno pide 2 remeras M: «hay en la escuela» las saca del stock
  const o1 = api.saveMerchOrder({ student_id: a, date: '2026-12-02', items: [{ product_id: remera, size: 'M', qty: 2 }] });
  assert.equal(st(remera, 'M').waiting, 2);
  api.setMerchItemsStatus({ item_ids: api.getMerchOrder(o1).items.map((i) => i.id), status: 'recibido', from_stock: true });
  assert.deepEqual([st(remera, 'M').stock, st(remera, 'M').waiting], [3, 0]);
  api.setMerchItemsStatus({ item_ids: api.getMerchOrder(o1).items.map((i) => i.id), status: 'entregado' });
  assert.equal(st(remera, 'M').stock, 3); // entregar lo apartado no vuelve a descontar
  // otro pedido ya pedido al proveedor, entregado antes de que llegue: sale del stock y lo pedido pasa a reposición
  const o2 = api.saveMerchOrder({ student_id: a, date: '2026-12-02', items: [{ product_id: parche, qty: 1 }] });
  const it2 = api.getMerchOrder(o2).items[0].id;
  api.setMerchItemsStatus({ item_ids: [it2], status: 'pedido' });
  api.setMerchItemsStatus({ item_ids: [it2], status: 'entregado' });
  assert.deepEqual([st(parche).stock, st(parche).coming], [9, 1]);
  const refill = api.listMerchOrders({}).find((o) => o.internal && o.id !== int);
  assert.ok(refill && /Reposición/.test(refill.notes));
  // conteo: «hay 2» guarda la diferencia; los movimientos lo muestran
  api.adjustMerchStock({ product_id: remera, size: 'M', count: 2, reason: 'Conteo de diciembre' });
  assert.equal(st(remera, 'M').stock, 2);
  assert.throws(() => api.adjustMerchStock({ product_id: remera, count: 1 }), /talle/);
  const moves = api.merchStockMoves({ product_id: remera, size: 'M' });
  assert.deepEqual(moves.map((m) => m.qty).sort((x, y) => x - y), [-2, -1, 5]);
  // volver a «A pedir» devuelve al stock; los pedidos para stock no aparecen como deuda
  api.setMerchItemsStatus({ item_ids: api.getMerchOrder(o1).items.map((i) => i.id), status: 'a_pedir' });
  assert.equal(st(remera, 'M').stock, 4);
  assert.equal(api.listMerchOrders({ payment: 'pending' }).filter((o) => o.internal).length, 0);
  // un pedido para stock que ya llegó no se puede pasar a un comprador
  assert.throws(() => api.saveMerchOrder({ id: int, student_id: a, date: '2026-12-01', items: io.items }), /stock/);
  close();
});

test('pedido de un comprador con stock: sale del stock (y divide el renglón si alcanza para una parte)', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'u.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const remera = api.saveMerchProduct({ name: 'Remera', price: 1000, has_sizes: true });
  const st = () => api.merchStock().find((r) => r.product_id === remera && r.size === 'M')?.stock ?? 0;
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Stock' });
  api.adjustMerchStock({ product_id: remera, size: 'M', count: 2 });
  const o = api.saveMerchOrder({ student_id: a, date: '2026-12-02', use_stock: true, items: [{ product_id: remera, size: 'M', qty: 3 }] });
  const items = api.getMerchOrder(o).items.map((i) => [i.qty, i.status, i.from_stock]);
  assert.deepEqual(items, [[2, 'recibido', 1], [1, 'a_pedir', 0]]);
  assert.equal(st(), 0);
  assert.equal(api.getMerchOrder(o).total, 3000);
  assert.deepEqual(api.merchSupplierList().toOrder.map((g) => g.qty), [1]);
  // sin use_stock (o sin stock) va todo a «A pedir»
  const o2 = api.saveMerchOrder({ student_id: a, date: '2026-12-02', use_stock: true, items: [{ product_id: remera, size: 'M', qty: 1 }] });
  assert.deepEqual(api.getMerchOrder(o2).items.map((i) => i.status), ['a_pedir']);
  close();
});

test('registro de entregas de Compras: solo lo entregado a compradores, con fecha y origen', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'd.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const remera = api.saveMerchProduct({ name: 'Remera', price: 1000, has_sizes: true });
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Entrega' });
  api.adjustMerchStock({ product_id: remera, size: 'S', count: 1 });
  const o = api.saveMerchOrder({ student_id: a, date: '2026-11-20', use_stock: true, items: [{ product_id: remera, size: 'S', qty: 2 }] });
  const [fromStock, toOrder] = api.getMerchOrder(o).items;
  api.setMerchItemsStatus({ item_ids: [fromStock.id], status: 'entregado', date: '2026-11-25' });
  api.setMerchItemsStatus({ item_ids: [toOrder.id], status: 'pedido' });
  api.setMerchItemsStatus({ item_ids: [toOrder.id], status: 'recibido' });
  api.setMerchItemsStatus({ item_ids: [toOrder.id], status: 'entregado', date: '2026-12-03' });
  assert.deepEqual(api.listMerchDeliveries({}).map((d) => [d.delivered_date, d.qty, d.from_stock, d.last_name]),
    [['2026-12-03', 1, 0, 'Entrega'], ['2026-11-25', 1, 1, 'Entrega']]);
  assert.equal(api.listMerchDeliveries({ from: '2026-11-01', to: '2026-11-31' }).length, 1);
  close();
});

test('Compras: stock por renglón, conteo en planilla y recepción parcial del proveedor', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'g.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const remera = api.saveMerchProduct({ name: 'Remera', price: 1000, has_sizes: true });
  const parche = api.saveMerchProduct({ name: 'Parche', price: 500 });
  const st = (pid, size) => api.merchStock().find((r) => r.product_id === pid && (r.size || null) === (size || null))?.stock ?? 0;
  // planilla: solo guarda las diferencias; vacío = no se contó
  assert.equal(api.adjustMerchStockBulk({ counts: [{ product_id: remera, size: 'M', count: 3 }, { product_id: remera, size: 'L', count: 2 },
    { product_id: remera, size: 'S', count: '' }, { product_id: parche, count: 0 }] }), 2);
  assert.deepEqual([st(remera, 'M'), st(remera, 'L'), st(parche)], [3, 2, 0]);
  assert.equal(api.adjustMerchStockBulk({ counts: [{ product_id: remera, size: 'M', count: 3 }] }), 0);
  assert.throws(() => api.adjustMerchStockBulk({ counts: [{ product_id: remera, size: 'M', count: -1 }] }), /entero/);
  // cada renglón decide: M sale del stock, L se pide igual al proveedor
  const a = saveSt(api, { first_name: 'Ana', last_name: 'Grilla' });
  const o = api.saveMerchOrder({ student_id: a, date: '2026-12-03', items: [
    { product_id: remera, size: 'M', qty: 1, use_stock: true }, { product_id: remera, size: 'L', qty: 2, use_stock: false }] });
  assert.deepEqual(api.getMerchOrder(o).items.map((i) => [i.size, i.qty, i.status]), [['M', 1, 'recibido'], ['L', 2, 'a_pedir']]);
  assert.deepEqual([st(remera, 'M'), st(remera, 'L')], [2, 2]);
  // recepción parcial: primero los compradores, después el stock; el renglón cubierto en parte se divide
  const s = api.saveMerchOrder({ internal: true, date: '2026-12-03', items: [{ product_id: remera, size: 'L', qty: 3 }] });
  const ids = [...api.getMerchOrder(o).items, ...api.getMerchOrder(s).items].filter((i) => i.status === 'a_pedir').map((i) => i.id);
  api.setMerchItemsStatus({ item_ids: ids, status: 'pedido' });
  assert.throws(() => api.receiveMerchQty({ entries: [{ item_ids: ids, qty: 6 }] }), /más de los que estaban pedidos/);
  assert.equal(api.receiveMerchQty({ entries: [{ item_ids: ids, qty: 3 }] }), 3);
  assert.deepEqual(api.getMerchOrder(o).items.filter((i) => i.size === 'L').map((i) => i.status), ['recibido']);
  assert.deepEqual(api.getMerchOrder(s).items.map((i) => [i.qty, i.status]).sort(), [[1, 'recibido'], [2, 'pedido']]);
  assert.equal(st(remera, 'L'), 3);
  assert.equal(api.merchStock().find((r) => r.size === 'L').coming, 2);
  close();
});

test('ficha: clases que dicta, también las del registro de maestro/profesor de la misma persona', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api } = await openDatabase(file);
  const before = api.listClasses();
  const c1 = before.find((c) => /Taiji/i.test(c.name)); const c2 = before.find((c) => /Wing/i.test(c.name));
  const t = api.getTeacher();
  api.saveClass({ ...c1, instructor_ids: [t.id] });
  const prof = api.saveProfessor({ first_name: 'Santi', last_name: 'Ássad' });
  api.saveClass({ ...c2, instructor_ids: [prof] });
  const mk = (first_name, last_name, dni) => saveSt(api, { first_name, last_name, dni, birth_date: '1980-01-01', join_date: '2026-11-01', class_ids: [before[0].id] });
  const diego = mk(`${t.first_name} Martin`, t.last_name, '20111222');
  const santi = mk('Santi', 'Assad', '20111333');
  const otro = mk('Santiago', 'Assad', '20111444');
  const fromTeacher = api.listClasses().filter((c) => (c.instructor_ids || []).includes(t.id)).map((c) => c.id).sort();
  assert.ok(fromTeacher.length > 0);
  assert.deepEqual(api.studentSheet(diego).teaches.map((c) => c.id).sort(), fromTeacher);
  assert.deepEqual(api.studentSheet(santi).teaches.map((c) => c.discipline), [c2.discipline]);
  assert.deepEqual(api.studentSheet(otro).teaches, []);
});

test('alumnos exentos de cuota: no deben ningún mes, pero pueden pagar', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const at = (date, fn) => { process.env.ESCUELA_FAKE_TODAY = date; try { return fn(); } finally { delete process.env.ESCUELA_FAKE_TODAY; } };
  api.saveFee({ from_period: '2026-11', amount: 37000 });
  const t = api.saveClass({ name: 'Taiji', discipline: 'Taiji' });
  const a = at('2026-11-01', () => saveSt(api, { first_name: 'Beca', last_name: 'Exenta', join_date: '2026-11-01', class_ids: [t] }));
  const b = at('2026-11-01', () => saveSt(api, { first_name: 'Paga', last_name: 'Normal', join_date: '2026-11-01', class_ids: [t] }));
  api.setFeeExemption({ student_id: a, from_period: '2026-12', notes: 'Beca' });
  assert.throws(() => api.setFeeExemption({ student_id: a, from_period: '2027-01' }), /Ya está exento/);
  at('2027-02-10', () => {
    // noviembre (antes de la exención) se debe; diciembre en adelante, no
    assert.deepEqual(api.studentDebts(a).items.map((x) => [x.key, x.due]), [['cuota:2026-11', 37000]]);
    const dec = api.feeFor({ student_id: a, period: '2026-12' });
    assert.deepEqual([dec.due, dec.exempt, dec.paid, dec.fee_exempt], [0, 37000, 0, true]);
    const st = api.paymentStatus({ period: '2027-02' });
    assert.equal(st.find((x) => x.id === a).fee_status, 'exento');
    assert.equal(st.find((x) => x.id === b).fee_status, 'pendiente');
    // reportes: lo exento no es ingreso ni deuda
    const row = api.debts({ period: '2027-01' }).rows.find((x) => x.id === a);
    assert.deepEqual([row.total_due, row.total_exempt, row.total_paid], [0, 37000, 0]);
    // si igual paga (la excepción): el reparto salda la deuda vieja y lo demás va al mes actual, no a los exentos pasados
    const plan = api.feeAllocation({ student_id: a, amount: 50000 });
    assert.equal(plan.debt, 37000);
    assert.equal(plan.fee_exempt, true);
    assert.deepEqual(plan.items.filter((x) => x.amount > 0).map((x) => [x.period, x.amount]), [['2026-11', 37000], ['2027-02', 13000]]);
    api.savePayment({ student_id: a, date: '2027-02-10', amount: 50000, method: 'Efectivo', concept: 'Cuota mensual', allocate: true });
    const feb = api.feeFor({ student_id: a, period: '2027-02' });
    assert.deepEqual([feb.paid, feb.exempt, feb.due], [13000, 24000, 0]);
    assert.equal(api.paymentStatus({ period: '2027-02' }).find((x) => x.id === a).fee_status, 'al_dia');
    assert.equal(api.incomeByMonth({ year: 2027 })[1].total, 50000);
    // pago manual de un mes exento: se acepta
    api.savePayment({ student_id: a, date: '2027-02-10', amount: 5000, method: 'Efectivo', concept: 'Cuota mensual', period: '2027-01' });
    assert.equal(api.feeFor({ student_id: a, period: '2027-01' }).paid, 5000);
    // quitar la exención: desde marzo se cobra; diciembre–febrero siguen exentos
    api.changeFeeExemptionEnd({ student_id: a, last_period: '2027-02' });
  });
  at('2027-03-15', () => {
    assert.deepEqual(api.studentDebts(a).items.map((x) => [x.key, x.due]), [['cuota:2027-03', 37000]]);
    assert.deepEqual(api.getStudent(a).fee_exemptions.map((x) => [x.from_period, x.to_period, x.notes]), [['2026-12', '2027-02', 'Beca']]);
    // se puede volver a eximir más adelante
    api.setFeeExemption({ student_id: a, from_period: '2027-03' });
    assert.deepEqual(api.studentDebts(a).items, []);
  });
  close();
});

test('a Florencia Puppo (DNI 36273488) se le puede cargar foto como a cualquiera', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const photo = 'data:image/jpeg;base64,AAAA';
  const id = saveSt(api, { first_name: 'Florencia', last_name: 'Puppo', dni: '36.273.488' });
  assert.equal(api.setStudentPhoto({ student_id: id, photo }), true);
  assert.equal(api.getStudent(id).photo, photo);
  assert.equal(api.studentPhoto(id), photo);
  assert.equal(api.setStudentPhoto({ student_id: id, photo: null }), true);
  assert.equal(api.getStudent(id).photo, null);
  close();
});

test('cumpleaños de los alumnos activos: próximos días, mes, 29/02 y asistencia', async (t) => {
  fixToday(t, '2026-12-21');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'e.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  const k = api.saveClass({ name: 'Kung Fu', schedules: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, start_time: '18:00', end_time: '19:00' })) });
  const hoy = saveSt(api, { first_name: 'Hoy', last_name: 'Zeta', birth_date: '2000-12-21', class_ids: [k] });
  const hoy2 = saveSt(api, { first_name: 'Otra', last_name: 'Alfa', birth_date: '1990-12-21', class_ids: [k] });
  const prox = saveSt(api, { first_name: 'Prox', last_name: 'Beta', birth_date: '2010-12-28', class_ids: [k] });
  const enero = saveSt(api, { first_name: 'Ene', last_name: 'Gama', birth_date: '2015-01-02', class_ids: [k] });
  const bis = saveSt(api, { first_name: 'Bis', last_name: 'Delta', birth_date: '2004-02-29', class_ids: [k] });
  const ayer = saveSt(api, { first_name: 'Ayer', last_name: 'Epsilon', birth_date: '1980-12-20', class_ids: [k] });
  const inactivo = saveSt(api, { first_name: 'Sin', last_name: 'Clases', birth_date: '1999-12-22' }); // sin clases → inactivo
  saveSt(api, { first_name: 'Sin', last_name: 'Fecha', class_ids: [k] });
  api.saveProfessor && api.saveProfessor({ first_name: 'Profe', last_name: 'Omega', birth_date: '1970-12-21' });
  assert.equal(api.getStudent(inactivo).active, 0);

  const b = api.dashboard({ now: '2026-12-21T10:00' }).birthdays;
  assert.deepEqual(b.map((x) => [x.id, x.date, x.daysAhead, x.turns]),
    [[hoy2, '2026-12-21', 0, 36], [hoy, '2026-12-21', 0, 26], [prox, '2026-12-28', 7, 16]]);
  // cruza el año: del 30/12 al 06/01 entra el 02/01 del año siguiente; el de ayer queda para el año que viene
  assert.deepEqual(api.birthdays({ from: '2026-12-30', days: 7 }).map((x) => [x.id, x.date, x.turns]), [[enero, '2027-01-02', 12]]);
  assert.equal(api.birthdays({ from: '2026-12-21', days: 365 }).find((x) => x.id === ayer).date, '2027-12-20');
  // 29/02: el 28/02 en años no bisiestos, el 29/02 en los bisiestos
  assert.deepEqual(api.birthdaysInMonth({ month: '2027-02' }).map((x) => [x.id, x.date, x.turns]), [[bis, '2027-02-28', 23]]);
  assert.deepEqual(api.birthdaysInMonth({ month: '2028-02' }).map((x) => [x.date]), [['2028-02-29']]);
  assert.deepEqual(api.birthdaysInMonth({ month: '2026-12' }).map((x) => x.id), [ayer, hoy2, hoy, prox]);
  // la lista de asistencia trae la fecha de nacimiento para marcar al que cumple
  assert.equal(api.getAttendance({ class_id: k, date: '2026-12-21' }).find((r) => r.student_id === hoy).birth_date, '2000-12-21');
  close();
});
