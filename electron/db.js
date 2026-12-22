// Capa de datos: SQLite en un archivo local usando sql.js (WebAssembly).
// No necesita módulos nativos, así que el instalador de Windows se arma desde cualquier sistema.
const fs = require('fs');
const { sortByRank } = require('./exam-sheets');
const path = require('path');
const initSqlJs = require('sql.js');
const crypto = require('crypto');
const OFFICIAL_HOLIDAYS = require('./holidays');
const names = require('./names');
const spelling = require('./spelling');
const { matchesPerson, searchWords, fmtStudentNumber } = require('./search');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  dni TEXT,
  birth_date TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  emergency_contact TEXT,
  emergency_phone TEXT,
  join_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  leave_date TEXT,
  leave_reason TEXT,
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  discipline TEXT,
  instructor TEXT,
  level TEXT,
  capacity INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL,      -- 1 = lunes ... 7 = domingo
  start_time TEXT NOT NULL,      -- HH:MM
  end_time TEXT NOT NULL
);

-- Precio mensual por disciplina. Cada precio rige desde from_period (YYYY-MM) hasta el siguiente cambio.
CREATE TABLE IF NOT EXISTS fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_period TEXT NOT NULL UNIQUE,
  amount REAL NOT NULL
);

-- Exámenes de graduación. fee = costo por inscripción (por defecto, el precio de la cuota del mes del examen).
CREATE TABLE IF NOT EXISTS exams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  fee REAL NOT NULL DEFAULT 0,
  notes TEXT
);
-- Inscripción de un alumno a un examen para rendir una graduación de una disciplina.
-- result: 'pendiente' | 'aprobado' | 'desaprobado' | 'ausente'. Al aprobar se crea la graduación (grade_id).
-- score: nota de 1 a 10 con hasta 2 decimales (columna agregada por migración); aprueba con 4 o más.
CREATE TABLE IF NOT EXISTS exam_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  discipline TEXT NOT NULL,
  rank TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT 'pendiente',
  grade_id INTEGER REFERENCES grades(id) ON DELETE SET NULL,
  UNIQUE (exam_id, student_id, discipline)
);
-- Evaluadores de cada examen (mesa de 2 a 3): instructores o el maestro. position = orden en que se eligieron.
CREATE TABLE IF NOT EXISTS exam_evaluators (
  exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (exam_id, student_id)
);

-- Instructores de cada clase: son alumnos marcados como instructores (students.is_instructor).
-- Seminarios: de una disciplina, con una forma o arma, carga horaria y uno o más días (start_date..end_date).
-- Se inscribe cualquier alumno (curse o no esa disciplina) y también externos (seminar_externals).
CREATE TABLE IF NOT EXISTS seminars (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discipline TEXT NOT NULL,
  topic TEXT NOT NULL,           -- forma o arma
  hours REAL NOT NULL,           -- carga horaria total
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  fee REAL NOT NULL DEFAULT 0,       -- costo en pesos
  currency TEXT NOT NULL DEFAULT 'ARS', -- (sin uso: el costo es siempre en pesos)
  fee_usd REAL,                      -- equivalente en dólares, si también se acepta el pago en USD
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS seminar_externals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  dni TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  origin TEXT,                   -- escuela o instructor de origen
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS seminar_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seminar_id INTEGER NOT NULL REFERENCES seminars(id) ON DELETE CASCADE,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  external_id INTEGER REFERENCES seminar_externals(id) ON DELETE CASCADE,
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (seminar_id, student_id),
  UNIQUE (seminar_id, external_id)
);
CREATE TABLE IF NOT EXISTS seminar_attendance (
  registration_id INTEGER NOT NULL REFERENCES seminar_registrations(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  present INTEGER NOT NULL,
  PRIMARY KEY (registration_id, date)
);

-- Torneos: internos o externos, con fecha. Cada inscripción registra edad, peso, disciplina (internas/externas),
-- categoría y en qué va a demostrar (arma corta, arma larga, mano vacía: puede ser más de una o ninguna).
CREATE TABLE IF NOT EXISTS tournaments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,            -- 'interno' | 'externo'
  date TEXT NOT NULL,
  host TEXT,                     -- escuela anfitriona (obligatoria en los externos)
  fee REAL NOT NULL DEFAULT 0,   -- costo propuesto para cada inscripción (se carga a mano)
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- Merch: productos que vende la escuela, pedidos (de un alumno o de alguien de afuera) y sus renglones.
-- Cada renglón sigue su camino: a_pedir (hay que pedirlo al proveedor) → pedido → recibido → entregado.
-- Los pagos de un pedido son pagos comunes con payments.merch_order_id (cuentan como ingreso).
CREATE TABLE IF NOT EXISTS merch_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  price REAL,                    -- NULL: todavía sin precio
  has_sizes INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS merch_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE, -- NULL: comprador de afuera
  buyer_first_name TEXT, buyer_last_name TEXT, buyer_phone TEXT,
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS merch_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES merch_orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES merch_products(id),
  product_name TEXT NOT NULL,    -- copia del nombre al hacer el pedido
  size TEXT,
  qty INTEGER NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'a_pedir', -- a_pedir | pedido | recibido | entregado
  supplier_date TEXT,            -- cuándo se pidió al proveedor
  delivered_date TEXT
);
-- Foto de perfil del alumno (JPEG achicado, como data URL). Tabla aparte para no cargarla en los listados.
-- Va dentro de la base, así viaja con las copias de seguridad.
CREATE TABLE IF NOT EXISTS student_photos (
  student_id INTEGER PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- Alumnos exentos de la cuota mensual (becados): desde from_period hasta to_period inclusive (aaaa-mm; to_period
-- NULL = sin fecha de fin). En esos meses la cuota queda saldada sin registrar nada mes a mes; si igual paga, el pago
-- se registra como cualquier otro (es la excepción).
CREATE TABLE IF NOT EXISTS fee_exemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  from_period TEXT NOT NULL,
  to_period TEXT,
  notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_fee_exemptions_student ON fee_exemptions (student_id);
CREATE TABLE IF NOT EXISTS tournament_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  age INTEGER NOT NULL,
  weight REAL,                   -- kg (solo para quienes compiten en tui shou o combate)
  style TEXT NOT NULL,           -- disciplina: internas | externas | taiji
  category TEXT NOT NULL,        -- tiempo de práctica: inicial | basico | intermedio | avanzado | superior | profesores
  demo_short INTEGER NOT NULL DEFAULT 0,
  demo_long INTEGER NOT NULL DEFAULT 0,
  demo_empty INTEGER NOT NULL DEFAULT 0,
  demo_special_weapons INTEGER NOT NULL DEFAULT 0,
  demo_special_forms INTEGER NOT NULL DEFAULT 0,
  compete_tui_shou INTEGER NOT NULL DEFAULT 0,   -- solo en taiji o internas
  compete_combat INTEGER NOT NULL DEFAULT 0,     -- solo en externas
  fee REAL NOT NULL DEFAULT 0,   -- lo que paga este alumno (por defecto, el costo del torneo)
  UNIQUE (tournament_id, student_id, style) -- puede inscribirse en internas y en externas
);

CREATE TABLE IF NOT EXISTS class_instructors (
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY (class_id, student_id)
);

CREATE TABLE IF NOT EXISTS enrollments (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  since TEXT,
  PRIMARY KEY (student_id, class_id)
);

-- Clases que un alumno dejó: estuvo en la clase hasta el día anterior a «until».
CREATE TABLE IF NOT EXISTS enrollment_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  since TEXT,
  until TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  present INTEGER NOT NULL DEFAULT 1,
  UNIQUE (class_id, student_id, date)
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER REFERENCES students(id) ON DELETE CASCADE, -- NULL: pago de un externo a un seminario
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  concept TEXT,
  period TEXT,                   -- YYYY-MM al que corresponde la cuota
  method TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS grades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  discipline TEXT,
  rank TEXT NOT NULL,
  notes TEXT
);

-- Días sin clase. Dos tipos:
--   'feriado'    = feriado o día no laborable: la escuela no abre (class_id NULL, afecta a todas las clases).
--   'suspendida' = clase suspendida: solo esa clase (class_id obligatorio).
CREATE TABLE IF NOT EXISTS holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'suspendida',  -- 'feriado' | 'suspendida'
  source TEXT NOT NULL DEFAULT 'manual'     -- 'oficial' | 'manual'
);
CREATE UNIQUE INDEX IF NOT EXISTS holidays_date_scope ON holidays (date, IFNULL(class_id, 0));

-- Historial de cambios de pagos: cada edición o borrado guarda cómo estaba antes (y cómo quedó), cuándo y con qué acceso.
CREATE TABLE IF NOT EXISTS payment_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL,     -- sin FK: el registro queda aunque el pago se borre
  at TEXT NOT NULL,                -- fecha y hora local (AAAA-MM-DD HH:MM)
  action TEXT NOT NULL,            -- 'edit' | 'delete' | 'void' | 'restore' (anulado restaurado) | 'undelete' (se deshizo el borrado)
  access TEXT,                     -- 'completo' | 'limitado'
  reason TEXT,                     -- motivo del borrado, si no fue a mano (p. ej. «se quitó la inscripción al examen»)
  who TEXT,                        -- nombre del alumno o comprador (por si después se borra)
  before TEXT NOT NULL,            -- JSON del pago antes del cambio
  after TEXT                       -- JSON del pago después (solo en 'edit')
);
CREATE INDEX IF NOT EXISTS payment_log_payment ON payment_log (payment_id);

-- Pagos anulados: salen de payments (así no cuentan en ingresos, deudas ni reportes) pero quedan acá completos,
-- con el motivo, y se pueden restaurar con el mismo número de pago.
CREATE TABLE IF NOT EXISTS voided_payments (
  id INTEGER PRIMARY KEY,          -- el mismo id que tenía en payments
  voided_at TEXT NOT NULL,         -- fecha y hora local (AAAA-MM-DD HH:MM)
  reason TEXT NOT NULL,
  access TEXT,                     -- 'completo' | 'limitado'
  who TEXT,                        -- alumno o comprador
  data TEXT NOT NULL               -- JSON con todas las columnas del pago
);
-- Ficha y carnet impresos: una fila por alumno y documento (la ficha con year = 0; el carnet, una por año).
-- Se registra sola al imprimir (manual = 0) o se marca a mano (manual = 1) para lo impreso antes de que existiera esto.
-- Guardar en PDF no cuenta: el PDF puede quedar sin imprimir.
CREATE TABLE IF NOT EXISTS student_prints (
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,              -- 'ficha' | 'carnet'
  year INTEGER NOT NULL DEFAULT 0, -- año del carnet (0 en la ficha)
  printed_date TEXT NOT NULL,      -- AAAA-MM-DD (la última vez que se imprimió o la fecha que se marcó)
  manual INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (student_id, kind, year)
);
`;

// Índices de las búsquedas frecuentes (se crean al abrir la base si no están; ver openDatabase).
// Solo en tablas que crecen mucho y para consultas cuyo resultado no depende del orden en que SQLite recorre las filas
// (tienen ORDER BY completo, buscan por igualdad o suman). Por eso NO hay índices en asistencia, inscripciones ni
// instructores: cambiarían el orden de filas empatadas (p. ej. dos asistencias del mismo día en la ficha) y cada índice
// agranda el archivo, que se reescribe entero en cada guardado.
const INDEXES = `
CREATE INDEX IF NOT EXISTS idx_payments_student ON payments (student_id, period);
CREATE INDEX IF NOT EXISTS idx_payments_exam_reg ON payments (exam_registration_id);
CREATE INDEX IF NOT EXISTS idx_payments_seminar_reg ON payments (seminar_registration_id);
CREATE INDEX IF NOT EXISTS idx_payments_tournament ON payments (tournament_id, student_id);
CREATE INDEX IF NOT EXISTS idx_exam_registrations_student ON exam_registrations (student_id);
-- la graduación que otorgó cada examen aprobado (historial y ficha: «examen», con su nota)
CREATE INDEX IF NOT EXISTS idx_exam_registrations_grade ON exam_registrations (grade_id);
CREATE INDEX IF NOT EXISTS idx_grades_student ON grades (student_id);
CREATE INDEX IF NOT EXISTS idx_seminar_registrations_student ON seminar_registrations (student_id);
CREATE INDEX IF NOT EXISTS idx_tournament_registrations_student ON tournament_registrations (student_id);
`;

const STUDENT_FIELDS = ['first_name', 'last_name', 'dni', 'birth_date', 'phone', 'email', 'address',
  'emergency_contact', 'emergency_phone', 'join_date', 'notes', 'is_instructor', 'student_number', 'martial_background',
  'nationality', 'profession', 'form_signed_date'];
const CLASS_FIELDS = ['name', 'discipline', 'instructor', 'level', 'capacity', 'notes'];
const PAYMENT_FIELDS = ['student_id', 'date', 'amount', 'concept', 'period', 'method', 'notes', 'exam_registration_id', 'exempt', 'receipt', 'cancel_reason', 'seminar_registration_id', 'tournament_registration_id', 'tournament_id', 'currency', 'merch_order_id', 'external_id'];
// Productos iniciales del merch (se cargan una vez; después se editan en Merch › Productos). El buzo, sin precio todavía.
const MERCH_DEFAULTS = [['Remera', 33000, 1], ['Pantalón', 44000, 1], ['Buzo', null, 1], ['Set matero', 20000, 0], ['Cuellito', 7000, 0]];
const MERCH_SIZES = ['4', '6', '8', '10', '12', '14', '16', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
const MERCH_STATUSES = ['a_pedir', 'pedido', 'recibido', 'entregado'];
// Faja negra: el nombre de la faja empieza con «Negro/Negra» (o «Faja negra…»). «Rojo línea negra» es de color.
const isBlackBelt = (rank) => /^(faja\s+)?negr[oa]\b/i.test(String(rank || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim());
const TOURNAMENT_KINDS = ['interno', 'externo'];
// Pagos de torneos externos: se registran para pagarle a la escuela anfitriona, pero no son ingresos de la escuela.
// Se calcula por el tipo actual del torneo (si se cambia de interno a externo, o al revés, se recalcula solo).
// IFNULL: en los pagos sin torneo (tournament_id NULL) el IN da NULL, y «NOT NULL» los dejaría afuera de los ingresos.
const FOR_HOST_SQL = `IFNULL(tournament_id IN (SELECT id FROM tournaments WHERE kind = 'externo'), 0)`;
const TOURNAMENT_STYLES = ['internas', 'externas', 'taiji'];
const TOURNAMENT_STYLE_LABELS = { internas: 'internas', externas: 'externas', taiji: 'taiji' };
// Tui shou (para taiji o internas) y combate (para externas) se marcan en la inscripción; solo ellos piden el peso.
const TUI_SHOU_STYLES = ['taiji', 'internas'];
const COMBAT_STYLES = ['externas'];
const TOURNAMENT_CATEGORIES = ['inicial', 'basico', 'intermedio', 'avanzado', 'superior', 'profesores'];
const TOURNAMENT_DEMOS = ['demo_short', 'demo_long', 'demo_empty', 'demo_special_weapons', 'demo_special_forms'];
const SEMINAR_FIELDS = ['discipline', 'topic', 'hours', 'start_date', 'end_date', 'start_time', 'end_time', 'fee', 'fee_usd', 'notes'];
// Pagos en dólares (solo seminarios que aceptan USD). Nunca se suman con los pesos.
const USD_SQL = `(IFNULL(currency, 'ARS') = 'USD')`;
// Lo pagado y lo exento de una inscripción a un seminario, por moneda.
const SEM_PAID_SQL = (reg) => ['paid|0|ARS', 'paid_usd|0|USD', 'exempt|1|ARS', 'exempt_usd|1|USD'].map((x) => {
  const [as, ex, cur] = x.split('|');
  return `(SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.seminar_registration_id = ${reg} AND p.exempt = ${ex} AND IFNULL(p.currency, 'ARS') = '${cur}') AS ${as}`;
}).join(',\n          ');
// Saldo de una inscripción: lo pagado en cada moneda cubre su parte del costo (USD contra el equivalente en dólares).
// Ej.: costo $100.000 o USD 100; pagó USD 60 → falta el 40%: $40.000 o USD 40.
function seminarBalance(r, fee, feeUsd) {
  const usd = feeUsd > 0 ? feeUsd : null;
  const covered = fee > 0 ? (r.paid + r.exempt) / fee + (usd ? (r.paid_usd + r.exempt_usd) / usd : 0) : 1;
  const left = covered >= 0.9995 ? 0 : 1 - covered;
  r.fee_usd = usd;
  r.due = Math.round(fee * left * 100) / 100;
  r.due_usd = usd ? Math.round(usd * left * 100) / 100 : null;
  r.any_paid = r.paid + r.paid_usd + r.exempt + r.exempt_usd > 0;
  return r;
}
const GRADE_FIELDS = ['student_id', 'date', 'discipline', 'rank', 'notes', 'result'];
const GRADE_RESULTS = ['aprobado', 'desaprobado', 'ausente'];

// Clases que dicta Mei Hua. Se cargan solas la primera vez que se crea la base (después se editan desde la app).
// Cada horario es una clase aparte para que los alumnos se anoten en su turno y la asistencia no se mezcle.
// Duración supuesta: 1 h 30 min.
const LMV = [1, 3, 5];
const MJ = [2, 4];
const SEED_CLASSES = [
  { name: 'Taiji 9:30', discipline: 'Taiji', level: 'Adultos', days: LMV, start: '09:30' },
  { name: 'Taiji 15:30', discipline: 'Taiji', level: 'Adultos', days: LMV, start: '15:30' },
  { name: 'Bak Siu Lam Adultos 11:00', discipline: 'Bak Siu Lam', level: 'Adultos', days: LMV, start: '11:00' },
  { name: 'Bak Siu Lam Adultos 17:00', discipline: 'Bak Siu Lam', level: 'Adultos', days: LMV, start: '17:00' },
  { name: 'Bak Siu Lam Adultos 20:30', discipline: 'Bak Siu Lam', level: 'Adultos', days: LMV, start: '20:30' },
  { name: 'Bagua Zhang', discipline: 'Bagua Zhang', level: 'Adultos', days: LMV, start: '19:00' },
  { name: 'Bak Siu Lam Niños', discipline: 'Bak Siu Lam', level: 'Niños', days: MJ, start: '17:00' },
  { name: 'Bak Siu Lam Jóvenes', discipline: 'Bak Siu Lam', level: 'Jóvenes', days: MJ, start: '18:30' },
  { name: 'Wing Chun', discipline: 'Wing Chun', level: 'Adultos', days: MJ, start: '20:00' },
];
const SEED_MINUTES = 90;
const FIRST_LEVEL_PCT = 100; // primer nivel: % de la cuota
const STEP_PCT = 30;         // niveles siguientes: % de aumento sobre el último examen
const DEFAULT_RANKS = 'Blanco\nAmarillo\nNaranja\nVerde\nAzul\nMarrón\nNegro'; // escala de grados por defecto (editable en Configuración)
const DEBT_START = '2026-11';

const MIN_EVALUATORS = 2; const MAX_EVALUATORS = 3; // mesa de examen
const PASSING_SCORE = 4; // nota mínima para aprobar un examen (escala de 1 a 10)
const AFTERNOON_FROM = '12:00'; // los días de examen se suspenden las clases que empiezan desde esta hora
const EXAM_SUSPENSION = 'Día de examen';
const DEFAULT_ADMIN_PASSWORD = 'xiaoxin'; // contraseña inicial de Reportes y Configuración
const DEFAULT_LIMITED_PASSWORD = 'meihua'; // acceso limitado (solo Inicio), mientras no se cambie en Configuración
const LEGACY_STUDENTS = 893; // alumnos que ya tenía la escuela: los números 1..893 quedan para cargarlos a mano // no se registra deuda (cuotas ni exámenes) de meses anteriores
const INITIAL_FEE = { from: '2026-11', amount: 37000 }; // precio por disciplina vigente al instalar
const DEFAULT_INSTRUCTOR = { first: 'diego', last: 'gonzalez' }; // se compara sin tildes ni mayúsculas

function addMinutes(hhmm, min) {
  const [h, m] = hhmm.split(':').map(Number);
  const t = h * 60 + m + min;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

// Fecha local en formato AAAA-MM-DD.
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Día de la semana como en los horarios: 1 = lunes ... 7 = domingo (de un Date o de una fecha AAAA-MM-DD).
const weekdayOf = (d) => ((d.getDay() + 6) % 7) + 1;
const weekdayOfIso = (iso) => weekdayOf(new Date(iso + 'T00:00:00'));
// Texto para comparar nombres de fajas: sin mayúsculas, tildes ni espacios repetidos.
const plainText = (x) => (x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// DNI tal como se guarda: sin puntos, espacios ni guiones, letras en mayúscula (pasaportes: «QF889789»). Vacío → null.
function normDni(v) {
  const t = String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return t || null;
}
function checkDniFormat(dni) {
  if (dni && (dni.length < 6 || dni.length > 12)) throw new Error('El DNI no es válido: tiene que tener entre 6 y 12 caracteres (sin puntos)');
}

function today() {
  // ESCUELA_FAKE_TODAY permite simular otra fecha en las pruebas.
  const d = process.env.ESCUELA_FAKE_TODAY ? new Date(process.env.ESCUELA_FAKE_TODAY + 'T12:00:00') : new Date();
  return isoDate(d);
}

// Nombres propios con mayúscula al guardar (electron/names.js). Solo toca los campos presentes.
function properNames(data) {
  if (!data || typeof data !== 'object') return data;
  const out = { ...data };
  for (const k of ['first_name', 'last_name', 'buyer_first_name', 'buyer_last_name']) if (typeof out[k] === 'string') out[k] = names.personName(out[k]);
  if (typeof out.origin === 'string') out.origin = names.placeName(out.origin);
  if (typeof out.nationality === 'string') out.nationality = names.nationality(out.nationality);
  if (typeof out.address === 'string') out.address = names.address(out.address);
  if (typeof out.profession === 'string') out.profession = names.profession(out.profession);
  return out;
}

function clean(v) {
  if (v === undefined || v === '') return null;
  return typeof v === 'string' ? v.trim() || null : v;
}

async function openDatabase(filePath, { seed = true } = {}) {
  const isNew = !fs.existsSync(filePath);
  const wasmBinary = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
  const SQL = await initSqlJs({ wasmBinary });
  // let: si falla el guardado en disco, se vuelve a cargar lo último grabado (ver commitToDisk)
  let db = fs.existsSync(filePath) ? new SQL.Database(fs.readFileSync(filePath)) : new SQL.Database();
  db.run('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const statements = new Map(); // sentencias preparadas reutilizables (ver prepared())
  let reuse = false; // se activa al terminar las migraciones
  const columnsOf = (table) => all(`PRAGMA table_info(${table})`).map((c) => c.name);
  // Migración: columna de instructor en alumnos (bases creadas antes de existir).
  const studentCols = columnsOf('students');
  if (!studentCols.includes('is_instructor')) db.run('ALTER TABLE students ADD COLUMN is_instructor INTEGER NOT NULL DEFAULT 0');
  // is_teacher = el maestro de la escuela: figura como instructor de las clases pero NO es alumno
  // (no paga cuota, no tiene asistencia, no cuenta en listados ni reportes de alumnos).
  if (!studentCols.includes('is_teacher')) db.run('ALTER TABLE students ADD COLUMN is_teacher INTEGER NOT NULL DEFAULT 0');
  // Número de alumno: autoincremental desde el último (los nuevos empiezan en 894); editable para cargar los anteriores.
  if (!studentCols.includes('student_number')) db.run('ALTER TABLE students ADD COLUMN student_number INTEGER');
  // Currículum marcial: experiencia previa del ingresante.
  if (!studentCols.includes('martial_background')) db.run('ALTER TABLE students ADD COLUMN martial_background TEXT');
  // Nacionalidad y profesión (vienen en los legajos en papel).
  if (!studentCols.includes('nationality')) db.run('ALTER TABLE students ADD COLUMN nationality TEXT');
  if (!studentCols.includes('profession')) db.run('ALTER TABLE students ADD COLUMN profession TEXT');
  // Ficha de inscripción firmada: fecha en que se firmó (vacía = todavía no se firmó).
  if (!studentCols.includes('form_signed_date')) db.run('ALTER TABLE students ADD COLUMN form_signed_date TEXT');
  // Solo para mostrar: el instructor figura con la insignia «Maestro» (la lógica es la de cualquier instructor).
  // Es únicamente Diego Martín González (N.º 1): no se edita desde la app (no está en STUDENT_FIELDS).
  if (!studentCols.includes('master_title')) db.run('ALTER TABLE students ADD COLUMN master_title INTEGER NOT NULL DEFAULT 0');
  db.run('CREATE UNIQUE INDEX IF NOT EXISTS students_number ON students (student_number)');
  let migrated = false;
  // Los alumnos sin número (y, una sola vez, los ya cargados con número mayor a 893) son alumnos previos: reciben
  // números provisorios del 893 para abajo, para editarlos después con el que corresponda. Así el primer alumno
  // nuevo es el 894.
  {
    const q = (sql, params = []) => { const st = db.prepare(sql); st.bind(params); const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out; };
    const flag = q("SELECT value FROM settings WHERE key = 'legacyNumbersAssigned'")[0];
    const toAssign = q(`SELECT id FROM students WHERE is_teacher = 0 AND (student_number IS NULL ${flag ? '' : `OR (typeof(student_number) = 'integer' AND student_number > ${LEGACY_STUDENTS})`}) ORDER BY id`).map((r) => r.id);
    if (toAssign.length) {
      for (const id of toAssign) db.run('UPDATE students SET student_number = NULL WHERE id = ?', [id]);
      const used = new Set(q('SELECT student_number AS n FROM students WHERE student_number IS NOT NULL').map((r) => r.n));
      let n = LEGACY_STUDENTS;
      for (const id of toAssign) {
        while (used.has(n) && n > 0) n--;
        if (n <= 0) break; // (no debería pasar: hay lugar para 893)
        db.run('UPDATE students SET student_number = ? WHERE id = ?', [n, id]);
        used.add(n);
      }
    }
    if (!flag) db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('legacyNumbersAssigned', '1')");
    if (toAssign.length || !flag) migrated = true;
  }
  // Migración: pagos asociados a una inscripción a examen (no cuentan como cuota).
  const paymentCols = columnsOf('payments');
  // Migración: resultado de cada graduación del historial (solo las aprobadas otorgan la faja).
  const gradeCols = columnsOf('grades');
  if (!gradeCols.includes('result')) db.run("ALTER TABLE grades ADD COLUMN result TEXT NOT NULL DEFAULT 'aprobado'");
  if (!paymentCols.includes('exam_registration_id')) db.run('ALTER TABLE payments ADD COLUMN exam_registration_id INTEGER');
  // Migración: precio por examen en cada precio vigente (NULL = igual al precio por disciplina).
  const feeCols = columnsOf('fees');
  if (!feeCols.includes('exam_amount')) db.run('ALTER TABLE fees ADD COLUMN exam_amount REAL');
  // Migración: costo de cada inscripción a examen (porcentaje de la cuota según la faja que se rinde).
  const regCols = columnsOf('exam_registrations');
  // Migración: nota del examen (1 a 10, dos decimales). Los resultados cargados antes quedan sin nota.
  if (!regCols.includes('score')) db.run('ALTER TABLE exam_registrations ADD COLUMN score REAL');
  if (!regCols.includes('fee')) {
    db.run('ALTER TABLE exam_registrations ADD COLUMN fee REAL');
    db.run('UPDATE exam_registrations SET fee = (SELECT fee FROM exams WHERE exams.id = exam_registrations.exam_id)');
  }
  // Migración: antes todos los niveles eran «% de la cuota»; ahora, desde el segundo nivel, son «% de aumento sobre el
  // examen anterior». Se pasan una sola vez al valor por defecto (30%).
  {
    const st = db.prepare("SELECT key, value FROM settings WHERE key IN ('gradeScales', 'gradePctMode')");
    const kv = {}; while (st.step()) { const r = st.getAsObject(); kv[r.key] = r.value; } st.free();
    if (kv.gradePctMode !== 'increase') {
      if (kv.gradeScales) {
        try {
          const sc = JSON.parse(kv.gradeScales);
          for (const d of Object.keys(sc)) sc[d] = sc[d].map((r, i) => (i === 0 ? r : { ...r, pct: STEP_PCT }));
          db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('gradeScales', ?)", [JSON.stringify(sc)]);
        } catch { /* escala ilegible: se deja como está */ }
      }
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('gradePctMode', 'increase')");
      migrated = true;
    }
  }
  // Migración: pagos exentos (cancelan la deuda pero no son un ingreso).
  if (!paymentCols.includes('exempt')) db.run('ALTER TABLE payments ADD COLUMN exempt INTEGER NOT NULL DEFAULT 0');
  // Migración: comprobante de pago (nombre del archivo en la carpeta «comprobantes» de los datos).
  if (!paymentCols.includes('receipt')) { db.run('ALTER TABLE payments ADD COLUMN receipt TEXT'); migrated = true; }
  // Los pagos de examen llevan el mes del examen (para la columna «Mes» de la tabla de pagos).
  db.run(`UPDATE payments SET period = (SELECT substr(e.date, 1, 7) FROM exam_registrations r JOIN exams e ON e.id = r.exam_id
    WHERE r.id = payments.exam_registration_id) WHERE exam_registration_id IS NOT NULL AND period IS NULL`);

  // Migración: el tipo ahora define el alcance (feriado = toda la escuela, suspendida = una clase).
  db.run(`UPDATE holidays SET kind = CASE WHEN class_id IS NULL THEN 'feriado' ELSE 'suspendida' END
    WHERE kind NOT IN ('feriado', 'suspendida') OR (kind = 'feriado') != (class_id IS NULL)`);

  // Guardado atómico: se escribe un temporal y se renombra, para no corromper el archivo si se corta la luz.
  function persist() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(db.export()));
    fs.renameSync(tmp, filePath);
  }
  // Si no se puede grabar (disco lleno, carpeta bloqueada por el antivirus u OneDrive…), lo que se ve en el programa
  // tiene que coincidir con lo grabado: se vuelve a cargar la base desde el archivo y se avisa con un mensaje claro.
  // Sin esto, el cambio quedaba solo en memoria: al reintentar se grababa duplicado y al cerrar se perdía.
  function reloadFromDisk() {
    const fresh = new SQL.Database(fs.readFileSync(filePath)); // si no se puede leer, queda la base en memoria
    for (const st of statements.values()) st.free();
    statements.clear();
    db.close();
    db = fresh;
    db.run('PRAGMA foreign_keys = ON;');
  }
  function commitToDisk() {
    try {
      persist();
    } catch (err) {
      try { fs.rmSync(filePath + '.tmp', { force: true }); } catch { /* sin permiso: se pisa en el próximo guardado */ }
      try { reloadFromDisk(); } catch { /* no se pudo leer el archivo: queda lo que hay en memoria */ }
      const why = err && err.code === 'ENOSPC' ? 'el disco de la computadora está lleno'
        : 'la computadora no dejó escribir en la carpeta de datos (puede estar bloqueada por el antivirus, OneDrive u otro programa)';
      const e = new Error(`No se pudo guardar: ${why}. Lo último que cargaste NO quedó guardado. Probá de nuevo en un momento; si sigue pasando, cerrá y volvé a abrir el programa.`);
      e.code = 'SAVE_FAILED';
      throw e;
    }
  }
  // Migración (una sola vez): las asistencias de alumnos que ya no están en esa clase se pasan al historial de
  // inscripciones. Dejaron la clase hoy (o el día de su baja, si están inactivos): lo cargado desde ese día se borra.
  if (!all("SELECT 1 AS x FROM settings WHERE key = 'enrollmentHistory'").length) {
    const orphans = all(`SELECT a.student_id, a.class_id, MIN(a.date) AS since, s.active, s.leave_date FROM attendance a
      JOIN students s ON s.id = a.student_id
      WHERE NOT (s.active = 1 AND EXISTS (SELECT 1 FROM enrollments e WHERE e.student_id = a.student_id AND e.class_id = a.class_id))
      GROUP BY a.student_id, a.class_id`);
    for (const o of orphans) {
      const until = (!o.active && o.leave_date) || today();
      db.run('INSERT INTO enrollment_history (student_id, class_id, since, until) VALUES (?, ?, ?, ?)', [o.student_id, o.class_id, o.since, until]);
      db.run('DELETE FROM attendance WHERE student_id = ? AND class_id = ? AND date >= ?', [o.student_id, o.class_id, until]);
    }
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('enrollmentHistory', '1')");
    migrated = true;
  }
  // Migración (una sola vez): la cuota pasa a ser un único valor en Configuración › Escuela. Los precios cargados
  // para meses futuros (eran de prueba) se borran; los de meses ya empezados quedan para calcular deudas viejas.
  if (!all("SELECT 1 AS x FROM settings WHERE key = 'singleFee'").length) {
    db.run('DELETE FROM fees WHERE from_period > ? AND (SELECT COUNT(*) FROM fees f2 WHERE f2.from_period <= ?) > 0', [today().slice(0, 7), today().slice(0, 7)]);
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('singleFee', '1')");
    migrated = true;
  }
  // Clases agregadas y quitadas el mismo día: no cuentan (cargas por error).
  db.run('DELETE FROM enrollment_history WHERE since IS NOT NULL AND since >= until');
  if (db.getRowsModified()) migrated = true;
  // Migración: pagos que cancelan una deuda por abandono (son exentos con este motivo).
  { const pc = columnsOf('payments');
    if (!pc.includes('cancel_reason')) { db.run('ALTER TABLE payments ADD COLUMN cancel_reason TEXT'); migrated = true; } }
  // Migración: pagos de seminarios (columna seminar_registration_id) y student_id opcional (pagos de externos).
  { const info = all('PRAGMA table_info(payments)');
    const sid = info.find((c) => c.name === 'student_id');
    if (sid && sid.notnull) {
      db.exec(`CREATE TABLE payments_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
        date TEXT NOT NULL, amount REAL NOT NULL, concept TEXT, period TEXT, method TEXT, notes TEXT,
        exam_registration_id INTEGER, exempt INTEGER NOT NULL DEFAULT 0, receipt TEXT, cancel_reason TEXT,
        seminar_registration_id INTEGER, tournament_registration_id INTEGER, tournament_id INTEGER);
        INSERT INTO payments_new (id, student_id, date, amount, concept, period, method, notes, exam_registration_id, exempt, receipt, cancel_reason)
          SELECT id, student_id, date, amount, concept, period, method, notes, exam_registration_id, exempt, receipt, cancel_reason FROM payments;
        DROP TABLE payments;
        ALTER TABLE payments_new RENAME TO payments;`);
      migrated = true;
    } else if (!info.some((c) => c.name === 'seminar_registration_id')) {
      db.run('ALTER TABLE payments ADD COLUMN seminar_registration_id INTEGER'); migrated = true;
    } }
  // Migración: número de certificado de examen (correlativo, se asigna al imprimir o guardar el certificado).
  { const rc = columnsOf('exam_registrations');
    if (!rc.includes('cert_number')) { db.run('ALTER TABLE exam_registrations ADD COLUMN cert_number INTEGER'); migrated = true; } }
  // Ya no hay símbolo de moneda configurable: todo es en pesos salvo los seminarios en USD.
  db.run("DELETE FROM settings WHERE key = 'currency'");
  if (db.getRowsModified()) migrated = true;
  // Migración: moneda de los seminarios (los existentes, en pesos).
  { const sc = columnsOf('seminars');
    if (!sc.includes('currency')) { db.run("ALTER TABLE seminars ADD COLUMN currency TEXT NOT NULL DEFAULT 'ARS'"); migrated = true; }
    if (!sc.includes('fee_usd')) { db.run('ALTER TABLE seminars ADD COLUMN fee_usd REAL'); migrated = true; } }
  // Migración: moneda de cada pago (por defecto, pesos). Los seminarios que se habían cargado «en USD» pasan a tener
  // ese valor como equivalente en dólares, y sus pagos quedan en USD.
  { const pc = columnsOf('payments');
    if (!pc.includes('currency')) {
      db.run("ALTER TABLE payments ADD COLUMN currency TEXT NOT NULL DEFAULT 'ARS'");
      db.run(`UPDATE payments SET currency = 'USD' WHERE seminar_registration_id IN
        (SELECT r.id FROM seminar_registrations r JOIN seminars s ON s.id = r.seminar_id WHERE s.currency = 'USD')`);
      db.run("UPDATE seminars SET fee_usd = fee, currency = 'ARS' WHERE currency = 'USD'");
      migrated = true;
    } }
  // Migración: torneos con anfitrión y costo; pagos de torneos.
  { const cols = columnsOf;
    const tc = cols('tournaments');
    if (!tc.includes('host')) { db.run('ALTER TABLE tournaments ADD COLUMN host TEXT'); migrated = true; }
    if (!tc.includes('fee')) { db.run('ALTER TABLE tournaments ADD COLUMN fee REAL NOT NULL DEFAULT 0'); migrated = true; }
    if (!cols('tournament_registrations').includes('fee')) { db.run('ALTER TABLE tournament_registrations ADD COLUMN fee REAL NOT NULL DEFAULT 0'); migrated = true; }
    if (!cols('payments').includes('tournament_registration_id')) { db.run('ALTER TABLE payments ADD COLUMN tournament_registration_id INTEGER'); migrated = true; }
    // El costo es único por torneo: los pagos pasan a asociarse al torneo (y al alumno), no a cada inscripción.
    if (!cols('payments').includes('tournament_id')) {
      db.run('ALTER TABLE payments ADD COLUMN tournament_id INTEGER');
      db.run(`UPDATE payments SET tournament_id = (SELECT tournament_id FROM tournament_registrations r WHERE r.id = payments.tournament_registration_id)
        WHERE tournament_registration_id IS NOT NULL`);
      migrated = true;
    }
    // Un alumno puede inscribirse dos veces al mismo torneo (internas y externas): la unicidad pasa a incluir la disciplina.
    const trSql = (all("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tournament_registrations'")[0] || {}).sql || '';
    if (trSql.includes('UNIQUE (tournament_id, student_id)')) {
      db.exec(`CREATE TABLE tournament_registrations_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
          student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
          age INTEGER NOT NULL, weight REAL NOT NULL, style TEXT NOT NULL, category TEXT NOT NULL,
          demo_short INTEGER NOT NULL DEFAULT 0, demo_long INTEGER NOT NULL DEFAULT 0, demo_empty INTEGER NOT NULL DEFAULT 0,
          fee REAL NOT NULL DEFAULT 0,
          UNIQUE (tournament_id, student_id, style));
        INSERT INTO tournament_registrations_new (id, tournament_id, student_id, age, weight, style, category, demo_short, demo_long, demo_empty, fee)
          SELECT id, tournament_id, student_id, age, weight, style, category, demo_short, demo_long, demo_empty, fee FROM tournament_registrations;
        DROP TABLE tournament_registrations;
        ALTER TABLE tournament_registrations_new RENAME TO tournament_registrations;`);
      migrated = true;
    } }
  // Torneos: disciplinas taiji/combate/tui shou (el peso pasa a ser opcional: solo se pide en combate)
  // y demostraciones de armas especiales y formas especiales.
  {
    const weightCol = all('PRAGMA table_info(tournament_registrations)').find((c) => c.name === 'weight');
    if (weightCol && weightCol.notnull) {
      db.exec(`CREATE TABLE tournament_registrations_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
          student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
          age INTEGER NOT NULL, weight REAL, style TEXT NOT NULL, category TEXT NOT NULL,
          demo_short INTEGER NOT NULL DEFAULT 0, demo_long INTEGER NOT NULL DEFAULT 0, demo_empty INTEGER NOT NULL DEFAULT 0,
          demo_special_weapons INTEGER NOT NULL DEFAULT 0, demo_special_forms INTEGER NOT NULL DEFAULT 0,
          fee REAL NOT NULL DEFAULT 0,
          UNIQUE (tournament_id, student_id, style));
        INSERT INTO tournament_registrations_new (id, tournament_id, student_id, age, weight, style, category, demo_short, demo_long, demo_empty, fee)
          SELECT id, tournament_id, student_id, age, weight, style, category, demo_short, demo_long, demo_empty, fee FROM tournament_registrations;
        DROP TABLE tournament_registrations;
        ALTER TABLE tournament_registrations_new RENAME TO tournament_registrations;`);
      migrated = true;
    }
  }
  // Tui shou y combate dejan de ser disciplinas: pasan a ser casillas de la inscripción (tui shou en taiji/internas,
  // combate en externas). Las inscripciones viejas con esas disciplinas se suman a la inscripción del mismo alumno en
  // externas (combate) o en taiji/internas (tui shou); si no la tiene, se convierten en una.
  {
    const trCols = columnsOf('tournament_registrations');
    for (const col of ['compete_tui_shou', 'compete_combat']) {
      if (!trCols.includes(col)) { db.run(`ALTER TABLE tournament_registrations ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`); migrated = true; }
    }
    const DEMO_COLS = ['demo_short', 'demo_long', 'demo_empty', 'demo_special_weapons', 'demo_special_forms'];
    for (const old of all("SELECT * FROM tournament_registrations WHERE style IN ('combate', 'tui_shou')")) {
      const combat = old.style === 'combate';
      const flag = combat ? 'compete_combat' : 'compete_tui_shou';
      const targets = combat ? ['externas'] : ['taiji', 'internas'];
      const into = all(`SELECT * FROM tournament_registrations WHERE tournament_id = ? AND student_id = ? AND style IN (${targets.map(() => '?').join(', ')})
        ORDER BY CASE style WHEN 'taiji' THEN 0 ELSE 1 END`, [old.tournament_id, old.student_id, ...targets])[0];
      if (into) {
        db.run(`UPDATE tournament_registrations SET ${flag} = 1, weight = COALESCE(?, weight),
          ${DEMO_COLS.map((k) => `${k} = MAX(${k}, ?)`).join(', ')} WHERE id = ?`, [old.weight, ...DEMO_COLS.map((k) => old[k]), into.id]);
        db.run('DELETE FROM tournament_registrations WHERE id = ?', [old.id]);
      } else {
        db.run(`UPDATE tournament_registrations SET style = ?, ${flag} = 1 WHERE id = ?`, [combat ? 'externas' : 'internas', old.id]);
      }
      migrated = true;
    }
  }
  // Índices para las búsquedas frecuentes (pagos, asistencia e inscripciones de un alumno, etc.). Sin ellos, cada
  // consulta por alumno recorre la tabla entera: con un año de datos, los reportes de deudas tardaban segundos.
  // No cambian ningún dato; se crean una sola vez (las bases nuevas y las copias de seguridad viejas los reciben al abrir).
  // Torneos internos con externos (personas de otras escuelas, en la misma tabla que los externos de seminarios):
  // la inscripción es de un alumno (student_id) o de un externo (external_id), y sus pagos llevan payments.external_id.
  {
    const sid = all('PRAGMA table_info(tournament_registrations)').find((c) => c.name === 'student_id');
    if (sid && sid.notnull) {
      db.exec(`CREATE TABLE tournament_registrations_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
          student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
          external_id INTEGER REFERENCES seminar_externals(id),
          age INTEGER NOT NULL, weight REAL, style TEXT NOT NULL, category TEXT NOT NULL,
          demo_short INTEGER NOT NULL DEFAULT 0, demo_long INTEGER NOT NULL DEFAULT 0, demo_empty INTEGER NOT NULL DEFAULT 0,
          demo_special_weapons INTEGER NOT NULL DEFAULT 0, demo_special_forms INTEGER NOT NULL DEFAULT 0,
          compete_tui_shou INTEGER NOT NULL DEFAULT 0, compete_combat INTEGER NOT NULL DEFAULT 0,
          fee REAL NOT NULL DEFAULT 0,
          UNIQUE (tournament_id, student_id, style),
          UNIQUE (tournament_id, external_id, style));
        INSERT INTO tournament_registrations_new (id, tournament_id, student_id, age, weight, style, category, demo_short, demo_long, demo_empty,
            demo_special_weapons, demo_special_forms, compete_tui_shou, compete_combat, fee)
          SELECT id, tournament_id, student_id, age, weight, style, category, demo_short, demo_long, demo_empty,
            demo_special_weapons, demo_special_forms, compete_tui_shou, compete_combat, fee FROM tournament_registrations;
        DROP TABLE tournament_registrations;
        ALTER TABLE tournament_registrations_new RENAME TO tournament_registrations;
        CREATE INDEX IF NOT EXISTS idx_tournament_registrations_student ON tournament_registrations (student_id);`);
      migrated = true;
    }
    if (!columnsOf('payments').includes('external_id')) { db.run('ALTER TABLE payments ADD COLUMN external_id INTEGER'); migrated = true; }
  }
  // Merch: columna de los pagos y productos iniciales (una sola vez).
  if (!columnsOf('payments').includes('merch_order_id')) { db.run('ALTER TABLE payments ADD COLUMN merch_order_id INTEGER'); migrated = true; }
  // Stock de la escuela (02/12): pedidos internos (para tener en la escuela, sin comprador ni pago), renglones de
  // compradores que se sacaron del stock y ajustes por conteo. El stock no se guarda: se calcula (ver merchStock).
  if (!columnsOf('merch_orders').includes('internal')) db.run('ALTER TABLE merch_orders ADD COLUMN internal INTEGER NOT NULL DEFAULT 0');
  {
    const itemCols = columnsOf('merch_order_items');
    if (!itemCols.includes('from_stock')) db.run('ALTER TABLE merch_order_items ADD COLUMN from_stock INTEGER NOT NULL DEFAULT 0');
    if (!itemCols.includes('received_date')) db.run('ALTER TABLE merch_order_items ADD COLUMN received_date TEXT');
  }
  db.run(`CREATE TABLE IF NOT EXISTS merch_stock_adjustments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    product_id INTEGER REFERENCES merch_products(id),
    product_name TEXT NOT NULL,
    size TEXT,
    qty INTEGER NOT NULL,          -- con signo: + entra, - sale
    reason TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`);
  if (!all("SELECT 1 AS x FROM settings WHERE key = 'merchSeeded'").length) {
    MERCH_DEFAULTS.forEach(([name, price, sizes], i) => db.run('INSERT INTO merch_products (name, price, has_sizes, sort) VALUES (?, ?, ?, ?)', [name, price, sizes, i]));
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('merchSeeded', '1')");
    migrated = true;
  }
  if (!all("SELECT 1 AS x FROM sqlite_master WHERE type = 'index' AND name = 'idx_payments_student'").length) {
    db.exec(INDEXES);
    migrated = true;
  }
  // Si alguna migración cambió datos al abrir, se guarda enseguida (si no, quedaría solo en memoria hasta el próximo cambio).
  // DNI sin puntos (alumnos y externos) y claves únicas: el DNI y el número de alumno no se repiten.
  for (const table of ['students', 'seminar_externals']) {
    for (const r of all(`SELECT id, dni FROM ${table} WHERE dni IS NOT NULL`)) {
      const n = normDni(r.dni);
      if (n !== r.dni && !(table === 'seminar_externals' && !n)) { db.run(`UPDATE ${table} SET dni = ? WHERE id = ?`, [n, r.id]); migrated = true; }
    }
  }
  const hasIndex = (name) => all('SELECT 1 AS x FROM sqlite_master WHERE type = ? AND name = ?', ['index', name]).length > 0;
  if (!hasIndex('students_dni_unique') && !all('SELECT dni FROM students WHERE dni IS NOT NULL GROUP BY dni HAVING COUNT(*) > 1').length) {
    db.run('CREATE UNIQUE INDEX students_dni_unique ON students (dni) WHERE dni IS NOT NULL'); migrated = true;
  }
  if (!hasIndex('students_number_unique') && !all('SELECT student_number FROM students WHERE student_number IS NOT NULL GROUP BY student_number HAVING COUNT(*) > 1').length) {
    db.run('CREATE UNIQUE INDEX students_number_unique ON students (student_number) WHERE student_number IS NOT NULL'); migrated = true;
  }
  if (!fs.existsSync(filePath) || migrated) persist();

  // Consultas. Las sentencias se preparan una sola vez y se reutilizan (preparar una consulta en sql.js cuesta
  // bastante más que ejecutarla). Durante las migraciones de arriba no se guardan, porque cambian las tablas.
  function prepared(sql) {
    if (!reuse) return db.prepare(sql);
    let st = statements.get(sql);
    if (!st) {
      if (statements.size >= 1000) { for (const s of statements.values()) s.free(); statements.clear(); }
      st = db.prepare(sql);
      statements.set(sql, st);
    }
    return st;
  }
  function release(st) { if (reuse) st.reset(); else st.free(); }
  function all(sql, params = []) {
    const st = prepared(sql);
    try {
      st.bind(params);
      const rows = [];
      if (st.step()) {
        // los nombres de las columnas se leen una vez por consulta (no una por fila)
        const cols = st.getColumnNames();
        do {
          const v = st.get();
          const row = {};
          for (let i = 0; i < cols.length; i++) row[cols[i]] = v[i];
          rows.push(row);
        } while (st.step());
      }
      return rows;
    } finally { release(st); }
  }
  // Primera fila (o null): no lee el resto.
  function get(sql, params = []) {
    const st = prepared(sql);
    try {
      st.bind(params);
      return st.step() ? st.getAsObject() : null;
    } finally { release(st); }
  }
  function run(sql, params = []) {
    db.run(sql, params);
    return get('SELECT last_insert_rowid() AS id').id;
  }
  // Ejecuta varias escrituras como una sola transacción y guarda al final.
  function tx(fn) {
    db.exec('BEGIN');
    let r;
    try {
      r = fn();
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ya no había transacción abierta */ }
      throw e;
    }
    commitToDisk(); // fuera del try: el COMMIT ya se hizo y no hay nada que deshacer con ROLLBACK
    return r;
  }
  function insert(table, fields, data) {
    const cols = fields.filter((f) => data[f] !== undefined);
    return run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
      cols.map((c) => clean(data[c])));
  }
  function update(table, fields, id, data) {
    const cols = fields.filter((f) => data[f] !== undefined);
    if (!cols.length) return;
    const before = table === 'payments' ? get('SELECT * FROM payments WHERE id = ?', [id]) : null;
    db.run(`UPDATE ${table} SET ${cols.map((c) => c + ' = ?').join(',')} WHERE id = ?`,
      [...cols.map((c) => clean(data[c])), id]);
    if (before) logPaymentEdit(before, get('SELECT * FROM payments WHERE id = ?', [id]));
  }
  // ---------- Historial de pagos ----------
  let sessionAccess = 'completo'; // lo informa la interfaz al entrar o al cambiar de modo (setSessionMode)
  const stamp = () => { const d = new Date(); return `${today()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const LOGGED = ['student_id', 'date', 'amount', 'concept', 'period', 'method', 'notes', 'exempt', 'receipt', 'currency', 'exam_registration_id', 'seminar_registration_id', 'tournament_id', 'merch_order_id', 'external_id'];
  const pick = (p) => Object.fromEntries(LOGGED.map((k) => [k, p[k] ?? null]));
  function payerName(p) {
    const r = p.student_id ? get('SELECT first_name, last_name FROM students WHERE id = ?', [p.student_id])
      : p.external_id ? get('SELECT first_name, last_name FROM seminar_externals WHERE id = ?', [p.external_id]) : null;
    return r ? `${r.last_name}, ${r.first_name}` : null;
  }
  function logPaymentEdit(before, after) {
    const a = pick(before); const b = pick(after);
    if (JSON.stringify(a) === JSON.stringify(b)) return; // se guardó sin cambios
    db.run('INSERT INTO payment_log (payment_id, at, action, access, who, before, after) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [before.id, stamp(), 'edit', sessionAccess, payerName(after), JSON.stringify(a), JSON.stringify(b)]);
  }
  // Registra los pagos que se van a borrar (llamar ANTES del DELETE). where/params: condición sobre la tabla payments.
  function logPaymentDeletes(where, params, reason = null) {
    for (const p of all(`SELECT * FROM payments WHERE ${where}`, params)) {
      db.run('INSERT INTO payment_log (payment_id, at, action, access, reason, who, before) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [p.id, stamp(), 'delete', sessionAccess, reason, payerName(p), JSON.stringify(pick(p))]);
    }
  }
  // «Deshacer» una eliminación: antes de borrar se guarda una copia de las filas (en orden: primero las que otras
  // necesitan, p. ej. la graduación antes que la inscripción que la apunta) y se devuelve un código para restaurarlas.
  // La copia vive en memoria unos minutos (la app ofrece deshacer durante 8 segundos) y no sobrevive a cerrar la app.
  const undoStore = new Map();
  function snapshot(parts) { // parts: [[tabla, where, params], ...]
    return parts.map(([table, where, params]) => ({ table, rows: all(`SELECT * FROM ${table} WHERE ${where}`, params) })).filter((x) => x.rows.length);
  }
  function keepForUndo(snap) {
    const token = crypto.randomBytes(8).toString('hex');
    const now = Date.now();
    for (const [k, v] of undoStore) if (now - v.at > 5 * 60 * 1000) undoStore.delete(k);
    undoStore.set(token, { at: now, snap });
    return token;
  }
  function restoreSnapshot(snap) {
    for (const { table, rows } of snap) {
      for (const r of rows) {
        const cols = Object.keys(r);
        db.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, cols.map((c) => r[c]));
        if (table === 'payments') db.run('INSERT INTO payment_log (payment_id, at, action, access, reason, who, before, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [r.id, stamp(), 'undelete', sessionAccess, 'se deshizo la eliminación de la inscripción', payerName(r), JSON.stringify(pick(r)), JSON.stringify(pick(r))]);
      }
    }
  }
  // Fecha de un pago: con formato válido y no posterior a hoy.
  function checkPayDate(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('La fecha de pago no es válida');
    if (date > today()) throw new Error('La fecha de pago no puede ser posterior a hoy');
    if (date < '2000-01-01') throw new Error('La fecha de pago no es válida (revisá el año)');
  }
  function required(data, fields) {
    for (const f of fields) if (data[f] === undefined || data[f] === null || String(data[f]).trim() === '')
      throw new Error(`Falta completar el campo obligatorio: ${f}`);
  }

  // Saca al alumno de una clase dejando constancia en el historial. Desde «until» ya no figura en la clase:
  // lo que tuviera cargado de asistencia desde ese día se borra.
  function endEnrollment(studentId, classId, until) {
    const e = get('SELECT since FROM enrollments WHERE student_id = ? AND class_id = ?', [studentId, classId]);
    db.run('DELETE FROM enrollments WHERE student_id = ? AND class_id = ?', [studentId, classId]);
    // Agregada y quitada el mismo día (o antes de empezar): fue una carga por error, no deja historia ni deuda.
    if (!(e && e.since && e.since >= until)) {
      db.run('INSERT INTO enrollment_history (student_id, class_id, since, until) VALUES (?, ?, ?, ?)', [studentId, classId, e ? e.since : null, until]);
    }
    db.run('DELETE FROM attendance WHERE student_id = ? AND class_id = ? AND date >= ?', [studentId, classId, until]);
  }
  // Baja: inactivo desde «until», sale de sus clases (queda en el historial) y deja de dictar.
  function deactivate(id, leaveDate, reason) {
    const until = clean(leaveDate) || today();
    db.run('UPDATE students SET active = 0, leave_date = ?, leave_reason = ? WHERE id = ?', [until, clean(reason), id]);
    for (const e of all('SELECT class_id FROM enrollments WHERE student_id = ?', [id])) endEnrollment(id, e.class_id, until);
    db.run('DELETE FROM class_instructors WHERE student_id = ?', [id]);
  }
  // ¿Estaba el alumno en la clase ese día? (inscripto ahora y activo, o la dejó después de esa fecha)
  function memberOn(studentId, classId, date) {
    return !!get(`SELECT 1 AS x FROM students s WHERE s.id = ? AND (
        (s.active = 1 AND EXISTS (SELECT 1 FROM enrollments e WHERE e.student_id = s.id AND e.class_id = ?))
        OR EXISTS (SELECT 1 FROM enrollment_history h WHERE h.student_id = s.id AND h.class_id = ? AND h.until > ?))`,
    [studentId, classId, classId, date]);
  }
  // Hasta cuándo estuvo en la clase quien ya no está (null si sigue inscripto).
  function leftClassOn(rows, classId) {
    const current = new Set(all(`SELECT e.student_id FROM enrollments e JOIN students s ON s.id = e.student_id
      WHERE e.class_id = ? AND s.active = 1`, [classId]).map((r) => r.student_id));
    for (const r of rows) {
      r.until = current.has(r.student_id) ? null
        : get('SELECT MAX(until) AS u FROM enrollment_history WHERE student_id = ? AND class_id = ?', [r.student_id, classId])?.u || null;
    }
    return rows;
  }

  // Un alumno está activo si y solo si está inscripto en alguna clase activa (el maestro no cuenta como alumno).
  // Sin clases pasa a inactivo (y deja de figurar como instructor); con clases, vuelve a estar activo.
  const NO_CLASSES = 'Sin clases asignadas';
  // Quien deja una clase (o se da de baja) antes del día 10 no genera deuda de esa clase en ese mes.
  const LEAVE_FREE_FROM = '-10';
  // Alumnos que corresponde mirar en un mes: los activos y los que se fueron después del día 10 de ese mes (deben
  // ese mes aunque hoy estén inactivos), que ya habían ingresado; más quien tenga un examen en ese mes.
  // extras = true: también quien tenga un seminario (que empieza ese mes) o un torneo ese mes.
  const studentsForPeriodSql = (cols, extras = false) => `SELECT ${cols} FROM students s
    WHERE s.is_teacher = 0 AND (
      ((s.active = 1 OR EXISTS (SELECT 1 FROM enrollment_history h WHERE h.student_id = s.id AND h.until >= :p || '${LEAVE_FREE_FROM}'))
        AND IFNULL(s.join_date, '0000-00') <= :p || '-31')
      OR EXISTS (SELECT 1 FROM exam_registrations r JOIN exams e ON e.id = r.exam_id WHERE r.student_id = s.id AND substr(e.date, 1, 7) = :p)${extras ? `
      OR EXISTS (SELECT 1 FROM seminar_registrations sr JOIN seminars sm ON sm.id = sr.seminar_id WHERE sr.student_id = s.id AND substr(sm.start_date, 1, 7) = :p)
      OR EXISTS (SELECT 1 FROM tournament_registrations tr JOIN tournaments t ON t.id = tr.tournament_id WHERE tr.student_id = s.id AND substr(t.date, 1, 7) = :p)` : ''})
    ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`;
  function syncActive(studentId) {
    const st = get('SELECT active, is_teacher FROM students WHERE id = ?', [studentId]);
    if (!st) return;
    if (st.is_teacher) { // el maestro y los profesores no cursan clases y siempre están activos
      if (!st.active) db.run('UPDATE students SET active = 1, leave_date = NULL, leave_reason = NULL WHERE id = ?', [studentId]);
      return;
    }
    const has = !!get(`SELECT 1 AS x FROM enrollments e JOIN classes c ON c.id = e.class_id
      WHERE e.student_id = ? AND c.active = 1`, [studentId]);
    if (!has && st.active) {
      db.run('UPDATE students SET active = 0, leave_date = ?, leave_reason = ? WHERE id = ?', [today(), NO_CLASSES, studentId]);
      db.run('DELETE FROM class_instructors WHERE student_id = ?', [studentId]);
    } else if (has && !st.active) {
      db.run('UPDATE students SET active = 1, leave_date = NULL, leave_reason = NULL WHERE id = ?', [studentId]);
    }
  }
  // Días de un seminario (de start_date a end_date inclusive).
  function seminarDays(sem) {
    const out = [];
    if (!sem.start_date) return out;
    const d = new Date(sem.start_date + 'T12:00:00');
    const end = sem.end_date || sem.start_date;
    for (let i = 0; i < 400; i++) {
      const iso = isoDate(d);
      if (iso > end) break;
      out.push(iso);
      d.setDate(d.getDate() + 1);
    }
    return out;
  }
  function syncAllActive() {
    for (const r of all('SELECT id FROM students')) syncActive(r.id);
  }
  // Días de examen: se suspenden las clases de la tarde (las que empiezan desde AFTERNOON_FROM ese día de la semana);
  // las de la mañana se dictan igual. Se guardan como suspensiones con source 'examen' y se recalculan por fecha.
  // Si ya había una suspensión manual de esa clase ese día, se respeta.
  function syncExamSuspensions(dates) {
    for (const date of new Set(dates.filter(Boolean))) {
      db.run("DELETE FROM holidays WHERE date = ? AND source = 'examen'", [date]);
      if (!get('SELECT 1 AS x FROM exams WHERE date = ?', [date])) continue;
      const wd = weekdayOfIso(date);
      const afternoon = all(`SELECT DISTINCT c.id FROM classes c JOIN schedules s ON s.class_id = c.id
        WHERE c.active = 1 AND s.weekday = ? AND s.start_time >= ?`, [wd, AFTERNOON_FROM]);
      for (const c of afternoon) {
        db.run("INSERT OR IGNORE INTO holidays (date, class_id, name, kind, source) VALUES (?, ?, ?, 'suspendida', 'examen')", [date, c.id, EXAM_SUSPENSION]);
      }
    }
  }
  // Tras cambiar clases u horarios: recalcula los exámenes de hoy en adelante.
  const syncUpcomingExamSuspensions = () => syncExamSuspensions(all('SELECT date FROM exams WHERE date >= ?', [today()]).map((r) => r.date));

  // ---------- Cuotas y deudas: cálculo en bloque ----------
  // Los reportes (deudas del mes y del año, estado de pagos, Inicio) necesitan la cuota y las deudas de cientos de
  // alumnos. En lugar de varias consultas por alumno, se leen de una vez los datos de todos (o de uno solo, con
  // studentId) y se calcula en memoria. La cuota de un alumno suelto (feeFor) usa este mismo cálculo.

  // Agrupa filas por alumno (la columna «owner» se quita de cada fila), conservando el orden de la consulta.
  function byStudent(rows) {
    const out = new Map();
    for (const r of rows) {
      const sid = r.owner;
      delete r.owner;
      if (!out.has(sid)) out.set(sid, []);
      out.get(sid).push(r);
    }
    return out;
  }
  const ownerFilter = (studentId, col, glue = 'WHERE') => (studentId === undefined ? '' : ` ${glue} ${col} = ?`);
  const ownerParams = (studentId) => (studentId === undefined ? [] : [studentId]);

  // Datos para calcular la cuota de un mes: precio, disciplina de cada clase activa, clases actuales y dejadas
  // (desde el día 10 de ese mes) y lo pagado de cuota por cada alumno.
  // shared: objeto para reutilizar entre varios meses lo que no depende del mes (clases y clases actuales).
  function feeData(period, studentId, shared = {}) {
    const p = ownerParams(studentId);
    const classIds = (rows) => { const m = new Map(); for (const r of rows) { if (!m.has(r.student_id)) m.set(r.student_id, []); m.get(r.student_id).push(r.class_id); } return m; };
    if (!shared.discipline) shared.discipline = new Map(all("SELECT id, TRIM(IFNULL(NULLIF(TRIM(discipline), ''), name)) AS d FROM classes WHERE active = 1").map((r) => [r.id, r.d]));
    if (!shared.enrolled) shared.enrolled = classIds(all(`SELECT student_id, class_id FROM enrollments${ownerFilter(studentId, 'student_id')} ORDER BY student_id, class_id`, p));
    return {
      period,
      one: studentId !== undefined, // datos de un solo alumno
      price: api.priceFor(period),
      discountPct: shared.discountPct ?? null, // se lee de la configuración solo si hace falta (alumnos con dos o más disciplinas)
      shared,
      discipline: shared.discipline,
      enrolled: shared.enrolled,
      left: classIds(all(`SELECT DISTINCT student_id, class_id FROM enrollment_history WHERE until >= ?${ownerFilter(studentId, 'student_id', 'AND')}
        ORDER BY student_id, class_id`, [`${period}${LEAVE_FREE_FROM}`, ...p])),
      waived: new Set(all(`SELECT DISTINCT student_id FROM fee_exemptions WHERE from_period <= ? AND (to_period IS NULL OR to_period >= ?)
        ${ownerFilter(studentId, 'student_id', 'AND')}`, [period, period, ...p]).map((r) => r.student_id)),
      pays: new Map(all(`SELECT student_id, IFNULL(SUM(CASE WHEN exempt = 0 THEN amount END), 0) AS paid, IFNULL(SUM(CASE WHEN exempt = 1 THEN amount END), 0) AS exempt
        FROM payments WHERE period = ? AND exam_registration_id IS NULL AND seminar_registration_id IS NULL AND tournament_registration_id IS NULL AND tournament_id IS NULL AND merch_order_id IS NULL
        ${ownerFilter(studentId, 'student_id', 'AND')} GROUP BY student_id`, [period, ...p]).map((r) => [r.student_id, r])),
    };
  }
  // Cuota de un alumno para el mes de «d» (ver feeFor). Disciplinas: las de sus clases actuales y luego las de las
  // clases que dejó (cada grupo por número de clase), sin repetir (sin distinguir mayúsculas), en orden alfabético.
  function feeOf(studentId, d) {
    const of = (map) => (d.one ? single(map) : map.get(studentId) || []);
    const ids = [...of(d.enrolled)];
    for (const c of of(d.left)) if (!ids.includes(c)) ids.push(c);
    const seen = new Map();
    for (const c of ids) {
      const name = d.discipline.get(c);
      if (name !== undefined && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
    }
    const disciplines = [...seen.values()].sort((a, b) => a.localeCompare(b, 'es'));
    const count = disciplines.length;
    const { period, price } = d;
    const gross = price * count;
    if (count >= 2 && d.discountPct === null) d.discountPct = d.shared.discountPct = Number(api.getSettings().multiDisciplineDiscount) || 0;
    const pct = count >= 2 ? d.discountPct : 0;
    const beforeStart = period < DEBT_START;
    const amount = beforeStart ? 0 : Math.round(gross * (1 - pct / 100));
    const pays = (d.one ? d.pays.values().next().value : d.pays.get(studentId)) || { paid: 0, exempt: 0 };
    // paid = lo cobrado de verdad; exempt = lo eximido (no es ingreso, pero cancela deuda).
    // Alumno exento de cuota ese mes (fee_exemptions): lo que falta cuenta como eximido y no debe nada; payable es lo
    // que todavía se le puede cobrar si igual paga (la excepción).
    const payable = Math.max(0, amount - pays.paid - pays.exempt);
    const feeExempt = !beforeStart && (d.one ? d.waived.size > 0 : d.waived.has(studentId));
    return { period, disciplines, count, price, gross, discount_pct: pct, discount: beforeStart ? 0 : gross - amount, amount, before_start: beforeStart,
      paid: pays.paid, exempt: pays.exempt + (feeExempt ? payable : 0), due: feeExempt ? 0 : payable, payable, fee_exempt: feeExempt };
  }
  // Exámenes que generan deuda (desde DEBT_START), por alumno; period filtra por el mes del examen.
  function examDebtsBy({ studentId, period } = {}) {
    const rows = byStudent(all(`SELECT r.id, r.exam_id, e.date, IFNULL(r.fee, e.fee) AS fee, r.discipline, r.rank, r.result,
        (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.exam_registration_id = r.id AND p.exempt = 0) AS paid,
        (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.exam_registration_id = r.id AND p.exempt = 1) AS exempt,
        r.student_id AS owner
      FROM exam_registrations r JOIN exams e ON e.id = r.exam_id
      WHERE substr(e.date, 1, 7) >= ? ${period ? 'AND substr(e.date, 1, 7) = ?' : ''}${ownerFilter(studentId, 'r.student_id', 'AND')}
      ORDER BY r.student_id, e.date, r.id`, [DEBT_START, ...(period ? [period] : []), ...ownerParams(studentId)]));
    for (const list of rows.values()) for (const r of list) r.due = Math.max(0, r.fee - r.paid - r.exempt);
    return rows;
  }
  // Seminarios de cada alumno con lo pagado y lo adeudado.
  function seminarDebtsBy(studentId) {
    const rows = byStudent(all(`SELECT r.id, r.seminar_id, s.start_date, s.end_date, s.discipline, s.topic, s.fee, s.fee_usd,
        ${SEM_PAID_SQL('r.id')},
        r.student_id AS owner
      FROM seminar_registrations r JOIN seminars s ON s.id = r.seminar_id
      WHERE r.student_id IS NOT NULL${ownerFilter(studentId, 'r.student_id', 'AND')} ORDER BY r.student_id, s.start_date, r.id`, ownerParams(studentId)));
    for (const list of rows.values()) for (const r of list) seminarBalance(r, r.fee, r.fee_usd);
    return rows;
  }
  // Torneos de cada alumno (uno por torneo, aunque tenga dos inscripciones) con lo pagado y lo adeudado.
  function tournamentDebtsBy(studentId) {
    const rows = byStudent(all(`SELECT t.id, t.id AS tournament_id, t.date, t.kind, t.host, t.fee,
        (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.tournament_id = t.id AND p.student_id = x.student_id AND p.exempt = 0) AS paid,
        (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.tournament_id = t.id AND p.student_id = x.student_id AND p.exempt = 1) AS exempt,
        x.student_id AS owner
      FROM (SELECT DISTINCT student_id, tournament_id FROM tournament_registrations WHERE student_id IS NOT NULL${ownerFilter(studentId, 'student_id', 'AND')}) x
      JOIN tournaments t ON t.id = x.tournament_id ORDER BY x.student_id, t.date, t.id`, ownerParams(studentId)));
    for (const list of rows.values()) for (const r of list) r.due = Math.max(0, r.fee - r.paid - r.exempt);
    return rows;
  }
  const onlyDueIf = (rows, onlyDue) => (onlyDue ? rows.filter((r) => r.due > 0) : rows);
  // Externo (persona de otra escuela, para seminarios y torneos internos): se busca por DNI y se actualizan sus datos.
  function saveExternal(x, knownId) {
    x = properNames(x);
    required(x, ['first_name', 'last_name', 'dni']);
    const dni = normDni(x.dni) || '';
    if (dni.length < 6) throw new Error('El DNI no es válido');
    const student = get('SELECT first_name, last_name FROM students WHERE dni = ?', [dni]);
    if (student) throw new Error(`Ese DNI es de ${student.first_name} ${student.last_name}, alumno de la escuela: inscribilo como alumno`);
    const fields = [String(x.first_name).trim(), String(x.last_name).trim(), dni, clean(x.phone), clean(x.email), clean(x.origin)];
    const id = knownId || get('SELECT id FROM seminar_externals WHERE dni = ?', [dni])?.id;
    if (id) { db.run('UPDATE seminar_externals SET first_name = ?, last_name = ?, dni = ?, phone = ?, email = ?, origin = ? WHERE id = ?', [...fields, id]); return id; }
    return run('INSERT INTO seminar_externals (first_name, last_name, dni, phone, email, origin) VALUES (?, ?, ?, ?, ?, ?)', fields);
  }
  // Merch: «Remera M ×2, Cuellito» (para listas y conceptos de pago).
  const merchSummary = (items) => items.map((i) => `${i.product_name}${i.size ? ' ' + i.size : ''}${i.qty > 1 ? ' ×' + i.qty : ''}`).join(', ');
  function merchTotals(o) {
    if (o.internal) {
      // Pedido para stock: sin precio ni pago; «entrega» = lo que ya llegó y está en la escuela.
      o.total = 0; o.due = 0; o.pay_status = 'na';
      const n = o.items.length, done = o.items.filter((i) => i.status === 'recibido').length;
      o.delivery_status = n && done === n ? 'en_stock' : done > 0 ? 'stock_parcial' : 'a_recibir';
      o.summary = merchSummary(o.items);
      return o;
    }
    o.total = o.items.reduce((t, i) => t + i.qty * i.unit_price, 0);
    o.due = Math.max(0, o.total - o.paid - o.exempt);
    o.pay_status = o.due === 0 ? 'pago' : (o.paid + o.exempt > 0 ? 'parcial' : 'pendiente');
    const n = o.items.length, done = o.items.filter((i) => i.status === 'entregado').length;
    o.delivery_status = n && done === n ? 'entregado' : done > 0 ? 'parcial' : 'pendiente';
    o.summary = merchSummary(o.items);
    return o;
  }
  // Resultado de una consulta filtrada por un solo alumno: el único grupo que devolvió (SQLite ya comparó el id,
  // aunque llegue como texto), o la lista vacía.
  const single = (map) => map.values().next().value || [];
  // Alumnos activos con fecha de nacimiento válida, para los cumpleaños.
  const birthdayStudents = () => all(`SELECT id, first_name, last_name, student_number, birth_date FROM students
      WHERE active = 1 AND is_teacher = 0 AND birth_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`);
  // Día del cumpleaños en ese año: el 29/02 pasa al 28/02 si el año no es bisiesto.
  const birthdayDay = (y, m, d) => (m === 2 && d === 29 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 28 : d);

  reuse = true;
  const api = {
    // ---------- Configuración ----------
    debtStart() { return DEBT_START; },
    // ---------- Contraseña de Reportes y Configuración ----------
    // Se guarda solo el hash (con sal); si nunca se cambió, vale la inicial.
    checkAdminPassword(password) {
      const st = api.getSettings();
      if (!st.adminPasswordHash) return String(password || '') === DEFAULT_ADMIN_PASSWORD;
      const [salt, hash] = st.adminPasswordHash.split(':');
      return crypto.createHash('sha256').update(salt + String(password || '')).digest('hex') === hash;
    },
    // Contraseña de acceso limitado: al abrir la app con ella solo se ve Inicio (asistencia, inscribir alumno y a examen).
    checkLimitedPassword(password) {
      const st = api.getSettings();
      if (!st.limitedPasswordHash) return String(password || '') === DEFAULT_LIMITED_PASSWORD;
      const [salt, hash] = st.limitedPasswordHash.split(':');
      return crypto.createHash('sha256').update(salt + String(password || '')).digest('hex') === hash;
    },
    // Ingreso: 'full' con la contraseña general, 'limited' con la de acceso limitado, null si no es ninguna.
    loginMode(password) {
      if (api.checkAdminPassword(password)) return 'full';
      if (api.checkLimitedPassword(password)) return 'limited';
      return null;
    },
    changeLimitedPassword({ admin, next }) {
      if (!api.checkAdminPassword(admin)) throw new Error('La contraseña general no es correcta');
      if (!next || String(next).length < 4) throw new Error('La nueva contraseña tiene que tener al menos 4 caracteres');
      if (api.checkAdminPassword(next)) throw new Error('Tiene que ser distinta de la contraseña general');
      const salt = crypto.randomBytes(8).toString('hex');
      const hash = crypto.createHash('sha256').update(salt + String(next)).digest('hex');
      db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['limitedPasswordHash', `${salt}:${hash}`]);
      commitToDisk();
      return true;
    },
    changeAdminPassword({ current, next }) {
      if (!api.checkAdminPassword(current)) throw new Error('La contraseña actual no es correcta');
      if (!next || String(next).length < 4) throw new Error('La nueva contraseña tiene que tener al menos 4 caracteres');
      if (api.checkLimitedPassword(next)) throw new Error('Tiene que ser distinta de la contraseña de acceso limitado');
      const salt = crypto.randomBytes(8).toString('hex');
      const hash = crypto.createHash('sha256').update(salt + String(next)).digest('hex');
      db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['adminPasswordHash', `${salt}:${hash}`]);
      commitToDisk();
      return true;
    },
    getSettings() {
      const s = { schoolName: 'Mei Hua', multiDisciplineDiscount: '10', ranks: DEFAULT_RANKS };
      for (const r of all('SELECT key, value FROM settings')) s[r.key] = r.value;
      return s;
    },
    // Configuración para la interfaz (sin el hash de la contraseña).
    publicSettings() {
      const { adminPasswordHash, limitedPasswordHash, smtpPassEnc, bookletCover, ...s } = api.getSettings();
      return s;
    },
    // Fondo de la tapa de la libreta: una imagen (data URL, viaja en las copias) y qué tan visible se imprime (%).
    // La imagen va aparte de publicSettings para no mandarla a la interfaz cada vez que se leen los ajustes.
    bookletCover() {
      const st = api.getSettings();
      const opacity = Number(st.bookletCoverOpacity);
      return { image: st.bookletCover || null, opacity: Number.isFinite(opacity) && opacity > 0 && opacity <= 100 ? opacity : 35 };
    },
    saveBookletCover({ image, opacity } = {}) {
      tx(() => {
        if (image !== undefined) {
          if (image && !/^data:image\/(jpeg|png|webp);base64,/.test(image)) throw new Error('La imagen no es válida');
          if (image) db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('bookletCover', ?)", [image]);
          else db.run("DELETE FROM settings WHERE key = 'bookletCover'");
        }
        if (opacity !== undefined) {
          const o = Math.round(Number(opacity));
          if (!(o >= 5 && o <= 100)) throw new Error('La transparencia tiene que estar entre 5 % y 100 %');
          db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('bookletCoverOpacity', ?)", [String(o)]);
        }
      });
      return api.bookletCover();
    },
    saveSettings(input) {
      const { monthlyFee, ...data } = input;
      if (monthlyFee !== undefined) api.setCurrentFee(monthlyFee);
      return tx(() => {
        for (const [k, v] of Object.entries(data)) db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [k, String(v ?? '')]);
        return api.getSettings();
      });
    },

    // ---------- Alumnos ----------
    listStudents({ search = '', status = 'active', instructorsOnly = false, unsignedOnly = false, noDniOnly = false,
      fichaUnprintedOnly = false, carnetUnprintedOnly = false, carnetYear } = {}) {
      const where = ['s.is_teacher = 0'];
      const params = [];
      // año del carnet que se muestra en la lista (y del filtro «Sin carnet»): el que se pide, o el actual
      const cy = Number(carnetYear) || Number(today().slice(0, 4));
      if (fichaUnprintedOnly) where.push("NOT EXISTS (SELECT 1 FROM student_prints sp WHERE sp.student_id = s.id AND sp.kind = 'ficha')");
      if (carnetUnprintedOnly) { where.push("NOT EXISTS (SELECT 1 FROM student_prints sp WHERE sp.student_id = s.id AND sp.kind = 'carnet' AND sp.year = ?)"); params.push(cy); }
      if (instructorsOnly) where.push('s.is_instructor = 1');
      if (unsignedOnly) where.push("IFNULL(s.form_signed_date, '') = ''");
      if (noDniOnly) where.push('s.dni IS NULL'); // marca «Sin DNI»: alumnos cargados antes de que el DNI fuera obligatorio
      if (status === 'active') where.push('s.active = 1');
      if (status === 'inactive') where.push('s.active = 0');
      const rows = all(`
        SELECT s.*,
          (SELECT MAX(p.date) FROM payments p WHERE p.student_id = s.id AND p.merch_order_id IS NULL) AS last_payment,
          (SELECT GROUP_CONCAT(c.name, ', ') FROM enrollments e JOIN classes c ON c.id = e.class_id WHERE e.student_id = s.id) AS class_names,
          (SELECT GROUP_CONCAT(c.name, ', ') FROM class_instructors ci JOIN classes c ON c.id = ci.class_id WHERE ci.student_id = s.id AND c.active = 1) AS teaches,
          (SELECT sp.printed_date FROM student_prints sp WHERE sp.student_id = s.id AND sp.kind = 'ficha') AS ficha_printed_date,
          (SELECT sp.printed_date FROM student_prints sp WHERE sp.student_id = s.id AND sp.kind = 'carnet' AND sp.year = ?) AS carnet_printed_date
        FROM students s
        WHERE ${where.join(' AND ')}
        ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`, [cy, ...params]);
      const top = api.topRanks();
      // búsqueda: igual que en todos los buscadores (sin tildes, palabras en cualquier orden, nombre, N.º o DNI)
      const words = searchWords(search);
      const found = words.length ? rows.filter((r) => matchesPerson(r, words)) : rows;
      for (const r of found) r.current_rank = top.get(r.id) || null;
      return found;
    },
    getStudent(id) {
      const s = get('SELECT * FROM students WHERE id = ?', [id]);
      if (!s) throw new Error('El alumno no existe');
      s.class_ids = all('SELECT class_id FROM enrollments WHERE student_id = ?', [id]).map((r) => r.class_id);
      s.teaches = all(`SELECT c.id, c.name FROM class_instructors ci JOIN classes c ON c.id = ci.class_id
        WHERE ci.student_id = ? AND c.active = 1 ORDER BY c.name COLLATE NOCASE`, [id]);
      s.grades = all(`SELECT g.*, EXISTS (SELECT 1 FROM exam_registrations r WHERE r.grade_id = g.id) AS from_exam,
        (SELECT r.score FROM exam_registrations r WHERE r.grade_id = g.id) AS exam_score
        FROM grades g WHERE g.student_id = ? ORDER BY g.date DESC, g.id DESC`, [id]);
      s.current_rank = api.topRanks(id).get(id) || null; // solo las graduaciones de este alumno
      s.payments = all('SELECT * FROM payments WHERE student_id = ? AND merch_order_id IS NULL ORDER BY date DESC, id DESC', [id]); // las compras se registran solo en Compras
      // start_time: horario de la clase ese día de la semana (para ordenar dos clases del mismo día)
      s.attendance = all(`SELECT a.date, a.present, c.name AS class_name,
          (SELECT MIN(sc.start_time) FROM schedules sc WHERE sc.class_id = a.class_id
            AND sc.weekday = ((CAST(strftime('%w', a.date) AS INTEGER) + 6) % 7) + 1) AS start_time
        FROM attendance a JOIN classes c ON c.id = a.class_id WHERE a.student_id = ? ORDER BY a.date DESC, start_time DESC LIMIT 100`, [id]);
      if (!s.is_teacher) {
        s.fee = api.feeFor({ student_id: id, period: today().slice(0, 7) });
        s.exam_debts = api.examDebts({ student_id: id, onlyDue: true });
        s.debt_total = api.studentDebts(id).total;
      }
      s.photo = api.studentPhoto(id);
      s.fee_exemptions = api.listFeeExemptions(id);
      s.prints = api.studentPrints(id);
      return s;
    },
    // ---------- Ficha y carnet impresos ----------
    // { ficha: { date, manual } | null, carnets: [{ year, date, manual }] (del año más nuevo al más viejo) }
    studentPrints(student_id) {
      const rows = all('SELECT kind, year, printed_date AS date, manual FROM student_prints WHERE student_id = ? ORDER BY year DESC', [student_id]);
      const f = rows.find((r) => r.kind === 'ficha');
      return {
        ficha: f ? { date: f.date, manual: !!f.manual } : null,
        carnets: rows.filter((r) => r.kind === 'carnet').map((r) => ({ year: r.year, date: r.date, manual: !!r.manual })),
      };
    },
    // Marca como impresos la ficha y/o el carnet de un año de uno o varios alumnos. Al imprimir se llama sola
    // (manual = false, fecha de hoy); a mano, para lo que ya se había impreso. Si ya estaba marcado, se actualiza la fecha.
    markPrinted({ student_ids, ficha = false, carnetYear = null, date, manual = true } = {}) {
      const ids = [...new Set((Array.isArray(student_ids) ? student_ids : [student_ids]).map(Number).filter((n) => n > 0))];
      if (!ids.length) throw new Error('Elegí al menos un alumno');
      const year = carnetYear == null || carnetYear === '' ? null : Number(carnetYear);
      if (!ficha && year == null) throw new Error('Elegí si se imprimió la ficha, el carnet o los dos');
      if (year != null && !(Number.isInteger(year) && year >= 2000 && year <= 2100)) throw new Error('El año del carnet no es válido');
      const d = date || today();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('La fecha no es válida');
      if (d > today()) throw new Error('La fecha no puede ser posterior a hoy');
      const ph = ids.map(() => '?').join(',');
      const found = all(`SELECT id FROM students WHERE id IN (${ph})`, ids).length;
      if (found !== ids.length) throw new Error('Alguno de los alumnos ya no existe');
      const up = (sid, kind, y) => db.run(`INSERT INTO student_prints (student_id, kind, year, printed_date, manual) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (student_id, kind, year) DO UPDATE SET printed_date = excluded.printed_date, manual = excluded.manual`, [sid, kind, y, d, manual ? 1 : 0]);
      return tx(() => {
        for (const sid of ids) {
          if (ficha) up(sid, 'ficha', 0);
          if (year != null) up(sid, 'carnet', year);
        }
        return ids.length;
      });
    },
    // Quita la marca (si se marcó por error): kind 'ficha', o 'carnet' con su año.
    unmarkPrinted({ student_id, kind, year } = {}) {
      if (kind !== 'ficha' && kind !== 'carnet') throw new Error('Documento desconocido');
      const y = kind === 'ficha' ? 0 : Number(year);
      return tx(() => { db.run('DELETE FROM student_prints WHERE student_id = ? AND kind = ? AND year = ?', [student_id, kind, y]); return true; });
    },
    // ---------- Exención de cuota (alumnos becados) ----------
    listFeeExemptions(student_id) {
      return all('SELECT id, from_period, to_period, notes FROM fee_exemptions WHERE student_id = ? ORDER BY from_period', [student_id]);
    },
    // Marca al alumno como exento de la cuota mensual desde un mes, sin fecha de fin.
    setFeeExemption({ student_id, from_period, notes }) {
      const st = get('SELECT is_teacher FROM students WHERE id = ?', [student_id]);
      if (!st) throw new Error('El alumno no existe');
      if (st.is_teacher) throw new Error('El maestro no paga cuota');
      if (!/^\d{4}-\d{2}$/.test(String(from_period || ''))) throw new Error('Elegí desde qué mes está exento');
      if (get('SELECT 1 AS x FROM fee_exemptions WHERE student_id = ? AND (to_period IS NULL OR to_period >= ?)', [student_id, from_period])) {
        throw new Error('Ya está exento en ese mes o después: quitá primero la exención actual');
      }
      return tx(() => insert('fee_exemptions', ['student_id', 'from_period', 'notes'], { student_id, from_period, notes: clean(notes) }));
    },
    // Termina la exención abierta: last_period es el último mes exento (el siguiente ya se cobra). Si es anterior al
    // inicio, la exención se borra (como si no hubiera existido).
    changeFeeExemptionEnd({ student_id, last_period }) {
      const ex = get('SELECT id, from_period FROM fee_exemptions WHERE student_id = ? AND to_period IS NULL', [student_id]);
      if (!ex) throw new Error('El alumno no está exento');
      if (!/^\d{4}-\d{2}$/.test(String(last_period || ''))) throw new Error('Elegí el último mes exento');
      return tx(() => {
        if (last_period < ex.from_period) db.run('DELETE FROM fee_exemptions WHERE id = ?', [ex.id]);
        else db.run('UPDATE fee_exemptions SET to_period = ? WHERE id = ?', [last_period, ex.id]);
        return true;
      });
    },
    studentPhoto(id) {
      const r = get('SELECT data FROM student_photos WHERE student_id = ?', [id]);
      return r ? r.data : null;
    },
    // Cargar, cambiar o quitar (photo vacío) la foto de perfil.
    setStudentPhoto({ student_id, photo }) {
      if (!get('SELECT id FROM students WHERE id = ?', [student_id])) throw new Error('El alumno no existe');
      if (!photo) { tx(() => db.run('DELETE FROM student_photos WHERE student_id = ?', [student_id])); return true; }
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(photo))) throw new Error('La foto no es una imagen válida');
      if (photo.length > 2 * 1024 * 1024) throw new Error('La foto es demasiado grande');
      tx(() => db.run('INSERT OR REPLACE INTO student_photos (student_id, data, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [student_id, photo])); return true;
    },
    // Siguiente número de alumno: uno más que el mayor cargado (nunca menos de 894).
    nextStudentNumber() {
      // (los números con «bis» se guardan como texto y no cuentan)
      return Math.max(get("SELECT MAX(student_number) AS m FROM students WHERE typeof(student_number) = 'integer'").m || 0, LEGACY_STUDENTS) + 1;
    },
    // Marca (o desmarca, con date vacío) la ficha de inscripción como firmada, sin tocar el resto de los datos.
    setFormSigned({ id, date }) {
      if (!get('SELECT id FROM students WHERE id = ? AND is_teacher = 0', [id])) throw new Error('El alumno no existe');
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('La fecha de firma no es válida');
      return tx(() => { db.run('UPDATE students SET form_signed_date = ? WHERE id = ?', [date || null, id]); return true; });
    },
    // Posibles errores de tipeo en nombres propios de los campos que cambiaron (la interfaz pregunta antes de guardar).
    // data/original: valores nuevos y anteriores del formulario. Devuelve [{ field, word, start, end, suggestion }].
    spellCheck({ data, original } = {}) {
      const people = all(`SELECT first_name, last_name FROM students UNION ALL SELECT first_name, last_name FROM seminar_externals
        UNION ALL SELECT buyer_first_name, buyer_last_name FROM merch_orders WHERE buyer_first_name IS NOT NULL`);
      const localities = all('SELECT address FROM students WHERE address IS NOT NULL')
        .map((r) => spelling.localityOf(r.address)?.word).filter(Boolean);
      let accepted = [];
      try { accepted = JSON.parse(api.getSettings().spellAccepted || '[]'); } catch { accepted = []; }
      return spelling.check(data || {}, original || {}, {
        firstNames: people.map((r) => r.first_name), lastNames: people.map((r) => r.last_name), localities,
      }, new Set(accepted));
    },
    // «Está bien escrito»: no se vuelve a preguntar por ese texto.
    acceptSpelling({ word }) {
      const w = String(word || '').trim().toLocaleLowerCase('es');
      if (!w) return;
      let list = [];
      try { list = JSON.parse(api.getSettings().spellAccepted || '[]'); } catch { list = []; }
      if (!list.includes(w)) list.push(w);
      tx(() => db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('spellAccepted', ?)", [JSON.stringify(list)]));
    },
    // Alumnos parecidos al que se está guardando: mismo DNI, o mismo nombre y apellido (sin importar tildes ni mayúsculas).
    findSimilarStudents({ id, dni, first_name, last_name } = {}) {
      const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      const digits = normDni(dni) || '';
      const fn = norm(first_name); const ln = norm(last_name);
      const out = [];
      for (const st of all('SELECT id, student_number, first_name, last_name, dni, active FROM students WHERE is_teacher = 0 AND id != ?', [id || 0])) {
        const sameDni = digits.length >= 6 && normDni(st.dni) === digits;
        const sameName = fn && ln && norm(st.first_name) === fn && norm(st.last_name) === ln;
        if (sameDni || sameName) out.push({ ...st, reason: sameDni ? 'dni' : 'nombre' });
      }
      return out;
    },
    // Reglas que impiden guardar un alumno (DNI, fechas, número). Devuelve los datos normalizados; no guarda nada.
    // El formulario las consulta antes de sugerir correcciones de tipeo, para no pedir corregir a quien no se puede cargar.
    validateStudent(data) {
      data = properNames(data);
      required(data, ['first_name', 'last_name']);
      // DNI: clave única del alumno, guardado sin puntos. Obligatorio en las altas; a los alumnos cargados antes sin DNI
      // se les permite seguir editando la ficha (quedan con la marca «Sin DNI»), pero a quien lo tiene no se le puede borrar.
      if (!data.is_teacher) {
        const had = data.id ? get('SELECT dni FROM students WHERE id = ?', [data.id])?.dni : null;
        const now = data.dni === undefined ? (data.id ? had : null) : normDni(data.dni);
        if (!data.id && !now) throw new Error('Falta el DNI: es obligatorio para dar de alta un alumno (sin puntos)');
        if (data.id && had && !now) throw new Error('No se puede borrar el DNI del alumno: es su dato único. Si estaba mal, corregilo.');
      }
      if (data.dni !== undefined) {
        data = { ...data, dni: normDni(data.dni) };
        checkDniFormat(data.dni);
        if (data.dni) {
          const other = get('SELECT first_name, last_name, student_number FROM students WHERE dni = ? AND id != ?', [data.dni, data.id || 0]);
          if (other) throw new Error(`El DNI ${data.dni} ya es de ${other.first_name} ${other.last_name} (N.º ${fmtStudentNumber(other.student_number) || '—'}). No puede haber dos alumnos con el mismo DNI: si es la misma persona, editá esa ficha.`);
        }
      }
      for (const [k, label] of [['birth_date', 'de nacimiento'], ['join_date', 'de ingreso']]) {
        const v = data[k];
        if (v === undefined || v === null || v === '') continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v)) || v < '1900-01-01') throw new Error(`La fecha ${label} no es válida (revisá el año)`);
        if (k === 'birth_date' && v > today()) throw new Error('La fecha de nacimiento no puede ser posterior a hoy');
      }
      // Número de alumno: si no viene, el siguiente. A mano solo se admite uno del 1 al 893 (alumnos anteriores),
      // el siguiente automático, o el que ya tenía.
      if (!data.is_teacher) {
        const prev = data.id ? get('SELECT student_number FROM students WHERE id = ?', [data.id])?.student_number : null;
        // Un alumno anterior cuyo número del legajo estaba repetido lleva «bis» detrás («253 bis»): se guarda como texto.
        const raw = data.student_number === undefined || data.student_number === null ? '' : String(data.student_number).trim();
        const bis = /^(\d+)\s*bis$/i.exec(raw);
        let n = raw === '' ? (prev || api.nextStudentNumber()) : bis ? `${Number(bis[1])} bis` : Number(raw);
        if (bis ? Number(bis[1]) < 1 || Number(bis[1]) > LEGACY_STUDENTS : (!Number.isInteger(n) || n < 1)) {
          throw new Error(bis ? `El número con «bis» tiene que ser de un alumno anterior (del 0001 al ${fmtStudentNumber(LEGACY_STUDENTS)})` : 'El número de alumno tiene que ser un número entero mayor a cero (o con «bis», p. ej. 0253 bis)');
        }
        if (!bis && n !== prev && n > LEGACY_STUDENTS && n !== api.nextStudentNumber()) {
          throw new Error(`El número de alumno tiene que ser del 0001 al ${fmtStudentNumber(LEGACY_STUDENTS)} (alumnos anteriores) o el siguiente disponible (${fmtStudentNumber(api.nextStudentNumber())})`);
        }
        const dup = get('SELECT first_name, last_name FROM students WHERE student_number = ? AND id != ?', [n, data.id || 0]);
        if (dup) throw new Error(`El número ${fmtStudentNumber(n)} ya es de ${dup.first_name} ${dup.last_name}`);
        data = { ...data, student_number: n };
      }
      return data;
    },
    saveStudent(data) {
      data = api.validateStudent(data);
      if (data.is_instructor !== undefined) data = { ...data, is_instructor: data.is_instructor ? 1 : 0 };
      if (data.id && get('SELECT is_teacher FROM students WHERE id = ?', [data.id])?.is_teacher) {
        throw new Error('El maestro no es alumno: sus datos se editan en Configuración');
      }
      return tx(() => {
        let id = data.id;
        if (id) update('students', STUDENT_FIELDS, id, data);
        else {
          // Alumno nuevo sin nacionalidad: se completa «Argentino» (pedido de la usuaria, 02/12).
          if (!clean(data.nationality)) data = { ...data, nationality: 'Argentino' };
          id = insert('students', STUDENT_FIELDS, { join_date: today(), ...data });
        }
        // Si deja de ser instructor, se lo quita de las clases que dictaba.
        if (data.is_instructor === 0) db.run('DELETE FROM class_instructors WHERE student_id = ?', [id]);
        if (Array.isArray(data.class_ids)) {
          const current = all('SELECT class_id FROM enrollments WHERE student_id = ?', [id]).map((r) => r.class_id);
          for (const c of current) if (!data.class_ids.includes(c)) endEnrollment(id, c, today());
          for (const c of data.class_ids) if (!current.includes(c)) db.run('INSERT INTO enrollments (student_id, class_id, since) VALUES (?, ?, ?)', [id, c, today()]);
        }
        syncActive(id);
        return id;
      });
    },
    // Baja lógica: el alumno queda en el historial (pagos, asistencia, grados) pero sale de las listas y clases.
    deactivateStudent({ id, leave_date, leave_reason }) {
      return tx(() => deactivate(id, leave_date, leave_reason));
    },
    // Deudas pendientes de un alumno: cuotas impagas desde que se registran deudas hasta el mes actual, y exámenes.
    studentDebts(student_id) {
      const st = get('SELECT join_date, is_teacher FROM students WHERE id = ?', [student_id]);
      if (!st || st.is_teacher) return { items: [], total: 0 };
      const items = [];
      const now = today().slice(0, 7);
      let p = [DEBT_START, (st.join_date || '').slice(0, 7)].sort().pop();
      const shared = {}; // clases del alumno: se leen una vez para todos los meses
      while (p <= now) {
        const f = feeOf(student_id, feeData(p, student_id, shared));
        if (f.due > 0) items.push({ kind: 'cuota', key: `cuota:${p}`, period: p, amount: f.amount, due: f.due, label: `Cuota de ${p}` });
        const [y, m] = p.split('-').map(Number);
        p = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
      }
      for (const x of api.examDebts({ student_id, onlyDue: true })) {
        items.push({ kind: 'examen', key: `examen:${x.id}`, registration_id: x.id, date: x.date, period: x.date.slice(0, 7), discipline: x.discipline, rank: x.rank, due: x.due });
      }
      for (const x of api.seminarDebts({ student_id, onlyDue: true })) {
        items.push({ kind: 'seminario', key: `seminario:${x.id}`, registration_id: x.id, date: x.start_date, period: x.start_date.slice(0, 7), discipline: x.discipline, topic: x.topic, due: x.due, due_usd: x.due_usd });
      }
      for (const x of api.tournamentDebts({ student_id, onlyDue: true })) {
        items.push({ kind: 'torneo', key: `torneo:${x.id}`, tournament_id: x.id, date: x.date, period: x.date.slice(0, 7), tournament_kind: x.kind, host: x.host, due: x.due });
      }
      for (const x of items) if (!x.currency) x.currency = 'ARS';
      const sum = (cur) => items.filter((x) => x.currency === cur).reduce((a, x) => a + x.due, 0);
      return { items, total: sum('ARS'), total_usd: sum('USD') };
    },
    // Reparto automático de un pago de cuotas: salda de la deuda más vieja a la más nueva (desde DEBT_START o el
    // ingreso, hasta el mes actual) y, si sobra, lo aplica como adelanto a los meses siguientes (hasta 12 meses).
    // items: [{ period, fee, due, amount, previous (mes anterior al actual), advance (mes futuro) }].
    // debt = deuda de cuotas hasta hoy; leftover = lo que no entra ni en los 12 meses de adelanto.
    feeAllocation({ student_id, amount }) {
      const st = get('SELECT join_date, is_teacher FROM students WHERE id = ?', [student_id]);
      if (!st) throw new Error('El alumno no existe');
      const cents = (n) => Math.round(Number(n) * 100);
      let left = Math.max(0, cents(amount) || 0);
      const out = { items: [], debt: 0, leftover: 0, teacher: !!st.is_teacher };
      if (st.is_teacher) { out.leftover = left / 100; return out; }
      const now = today().slice(0, 7);
      const [ny, nm] = now.split('-').map(Number);
      const last = `${ny + 1}-${String(nm).padStart(2, '0')}`; // 12 meses de adelanto como máximo
      let p = [DEBT_START, (st.join_date || '').slice(0, 7)].sort().pop();
      const shared = {};
      while (p <= last) {
        const f = feeOf(student_id, feeData(p, student_id, shared));
        // Exento: los meses pasados no se tocan; desde el actual, lo que pague se aplica como pago excepcional.
        const due = f.fee_exempt ? (p >= now ? cents(f.payable) : 0) : cents(f.due);
        if (p === now) out.fee_exempt = f.fee_exempt;
        if (p <= now && !f.fee_exempt) out.debt += due;
        if (due > 0 && (left > 0 || (p <= now && !f.fee_exempt))) {
          const take = Math.min(due, left);
          left -= take;
          if (take > 0 || p <= now) out.items.push({ period: p, fee: f.amount, due: due / 100, amount: take / 100, previous: p < now, advance: p > now, fee_exempt: f.fee_exempt });
        }
        if (p >= now && left === 0) break;
        const [y, m] = p.split('-').map(Number);
        p = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
      }
      out.debt /= 100;
      out.leftover = left / 100;
      return out;
    },
    // Cancela deudas por abandono: cada una queda saldada con un registro exento (no es ingreso) con ese motivo.
    // keys: las deudas elegidas (de studentDebts). deactivate: además lo da de baja con motivo «Abandono».
    cancelDebtsForAbandonment({ student_id, keys, date, deactivate: doDeactivate, notes }) {
      if (!Array.isArray(keys) || !keys.length) throw new Error('Elegí al menos una deuda para cancelar');
      const day = clean(date) || today();
      return tx(() => {
        const st = get('SELECT active FROM students WHERE id = ?', [student_id]);
        if (!st) throw new Error('El alumno no existe');
        if (doDeactivate && st.active) deactivate(student_id, day, 'Abandono');
        let count = 0;
        let total = 0;
        for (const item of api.studentDebts(student_id).items.filter((x) => keys.includes(x.key))) {
          insert('payments', PAYMENT_FIELDS, {
            student_id, date: day, amount: item.due, exempt: 1, cancel_reason: 'abandono', method: null,
            period: item.period, exam_registration_id: item.kind === 'examen' ? item.registration_id : null,
            seminar_registration_id: item.kind === 'seminario' ? item.registration_id : null,
            tournament_id: item.kind === 'torneo' ? item.tournament_id : null,
            concept: item.kind === 'examen' ? `Examen ${item.discipline} – ${item.rank} · deuda cancelada por abandono`
              : item.kind === 'seminario' ? `Seminario ${item.discipline} – ${item.topic} · deuda cancelada por abandono`
              : item.kind === 'torneo' ? `Torneo ${item.tournament_kind} del ${item.date.split('-').reverse().join('/')} · deuda cancelada por abandono` : 'Cuota · deuda cancelada por abandono',
            notes: clean(notes),
          });
          count += 1;
          total += item.due;
        }
        return { count, total };
      });
    },
    // El maestro primero, después los profesores (no alumnos) y los alumnos instructores.
    listInstructors() {
      return all(`SELECT id, first_name, last_name, birth_date, is_teacher FROM students
        WHERE (is_instructor = 1 OR is_teacher >= 1) AND active = 1
        ORDER BY CASE is_teacher WHEN 1 THEN 0 WHEN 2 THEN 1 ELSE 2 END, last_name COLLATE NOCASE, first_name COLLATE NOCASE`);
    },
    // Profesores de la escuela que NO son alumnos (is_teacher = 2): dictan clases, pero no pagan cuota, no tienen
    // asistencia ni aparecen en los listados de alumnos (igual que el maestro, que es is_teacher = 1).
    listProfessors() {
      return all(`SELECT s.id, s.first_name, s.last_name, s.phone, s.email,
          (SELECT GROUP_CONCAT(c.name, ', ') FROM class_instructors ci JOIN classes c ON c.id = ci.class_id WHERE ci.student_id = s.id AND c.active = 1) AS teaches
        FROM students s WHERE s.is_teacher = 2 ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`);
    },
    saveProfessor(data) {
      data = properNames(data);
      required(data, ['first_name', 'last_name']);
      const vals = [clean(data.first_name), clean(data.last_name), clean(data.phone), clean(data.email)];
      return tx(() => {
        if (data.id) {
          if (get('SELECT is_teacher FROM students WHERE id = ?', [data.id])?.is_teacher !== 2) throw new Error('El profesor no existe');
          db.run('UPDATE students SET first_name = ?, last_name = ?, phone = ?, email = ? WHERE id = ?', [...vals, data.id]);
          return data.id;
        }
        const dup = all('SELECT first_name, last_name FROM students WHERE is_teacher = 2')
          .some((x) => x.first_name.toLowerCase() === vals[0].toLowerCase() && x.last_name.toLowerCase() === vals[1].toLowerCase());
        if (dup) throw new Error('Ya hay un profesor con ese nombre');
        return run('INSERT INTO students (first_name, last_name, phone, email, is_teacher, is_instructor, active, join_date) VALUES (?, ?, ?, ?, 2, 1, 1, ?)', [...vals, today()]);
      });
    },
    // Quitar un profesor: deja de figurar en las clases que dictaba.
    deleteProfessor(id) {
      if (get('SELECT is_teacher FROM students WHERE id = ?', [id])?.is_teacher !== 2) throw new Error('El profesor no existe');
      return tx(() => { db.run('DELETE FROM class_instructors WHERE student_id = ?', [id]); db.run('DELETE FROM students WHERE id = ?', [id]); return true; });
    },
    getTeacher() {
      return get('SELECT id, first_name, last_name, phone, email FROM students WHERE is_teacher = 1 ORDER BY id LIMIT 1');
    },
    saveTeacher(data) {
      data = properNames(data);
      required(data, ['first_name', 'last_name']);
      const t = api.getTeacher();
      return tx(() => {
        if (t) {
          db.run('UPDATE students SET first_name = ?, last_name = ?, phone = ?, email = ? WHERE id = ?',
            [clean(data.first_name), clean(data.last_name), clean(data.phone), clean(data.email), t.id]);
          return t.id;
        }
        return run('INSERT INTO students (first_name, last_name, phone, email, is_teacher, is_instructor, join_date) VALUES (?, ?, ?, ?, 1, 1, ?)',
          [clean(data.first_name), clean(data.last_name), clean(data.phone), clean(data.email), today()]);
      });
    },
    // Reactivar = volver a inscribirlo en alguna clase (sin clases no puede estar activo).
    reactivateStudent(id) {
      const has = get(`SELECT 1 AS x FROM enrollments e JOIN classes c ON c.id = e.class_id WHERE e.student_id = ? AND c.active = 1`, [id]);
      if (!has) throw new Error('Para reactivarlo, inscribilo en al menos una clase');
      return tx(() => syncActive(id));
    },
    // Qué historial tiene un alumno (se muestra al confirmar su eliminación).
    studentHistory(id) {
      const n = (sql) => get(sql, [id]).n;
      const h = {
        payments: n('SELECT COUNT(*) AS n FROM payments WHERE student_id = ?') + n("SELECT COUNT(*) AS n FROM voided_payments WHERE json_extract(data, '$.student_id') = ?"),
        attendance: n('SELECT COUNT(*) AS n FROM attendance WHERE student_id = ?'),
        grades: n('SELECT COUNT(*) AS n FROM grades WHERE student_id = ?'),
        exams: n('SELECT COUNT(*) AS n FROM exam_registrations WHERE student_id = ?'),
        seminars: n('SELECT COUNT(*) AS n FROM seminar_registrations WHERE student_id = ?'),
        tournaments: n('SELECT COUNT(*) AS n FROM tournament_registrations WHERE student_id = ?'),
        orders: n('SELECT COUNT(*) AS n FROM merch_orders WHERE student_id = ?'),
      };
      const labels = { payments: ['pago', 'pagos'], attendance: ['asistencia', 'asistencias'], grades: ['graduación', 'graduaciones'], exams: ['inscripción a examen', 'inscripciones a exámenes'],
        seminars: ['inscripción a seminario', 'inscripciones a seminarios'], tournaments: ['inscripción a torneo', 'inscripciones a torneos'], orders: ['pedido de Compras', 'pedidos de Compras'] };
      const items = Object.entries(h).filter(([, v]) => v > 0).map(([k, v]) => `${v} ${labels[k][v === 1 ? 0 : 1]}`);
      return { ...h, items, deletable: items.length === 0 };
    },
    // Elimina al alumno con todo su historial (la confirmación la pide la pantalla). Los pagos borrados quedan
    // en el registro de cambios de pagos; los anulados del alumno se borran (no tienen FK que los arrastre).
    deleteStudent(id) {
      if (!get('SELECT 1 AS x FROM students WHERE id = ?', [id])) throw new Error('Ese alumno ya no existe');
      return tx(() => {
        logPaymentDeletes('student_id = ?', [id], 'se eliminó al alumno');
        db.run("DELETE FROM voided_payments WHERE json_extract(data, '$.student_id') = ?", [id]);
        db.run('DELETE FROM students WHERE id = ?', [id]);
      });
    },

    // ---------- Clases y horarios ----------
    listClasses({ includeInactive = false } = {}) {
      const classes = all(`SELECT c.*, (SELECT COUNT(*) FROM enrollments e JOIN students s ON s.id = e.student_id
          WHERE e.class_id = c.id AND s.active = 1) AS enrolled
        FROM classes c ${includeInactive ? '' : 'WHERE c.active = 1'} ORDER BY c.name COLLATE NOCASE`);
      const sch = all('SELECT * FROM schedules ORDER BY weekday, start_time');
      const ins = all(`SELECT ci.class_id, s.id, s.first_name, s.last_name FROM class_instructors ci
        JOIN students s ON s.id = ci.student_id ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`);
      for (const c of classes) {
        c.schedules = sch.filter((s) => s.class_id === c.id);
        const mine = ins.filter((i) => i.class_id === c.id);
        c.instructor_ids = mine.map((i) => i.id);
        // Nombre para mostrar: los instructores asociados, o el texto libre que se usaba antes.
        c.instructors = mine.map((i) => `${i.first_name} ${i.last_name}`).join(', ') || c.instructor || '';
      }
      return classes;
    },
    saveClass(data) {
      required(data, ['name']);
      return tx(() => {
        let id = data.id;
        if (id) update('classes', CLASS_FIELDS, id, data);
        else id = insert('classes', CLASS_FIELDS, data);
        if (Array.isArray(data.instructor_ids)) {
          db.run('DELETE FROM class_instructors WHERE class_id = ?', [id]);
          for (const sid of data.instructor_ids) {
            const st = get('SELECT is_instructor, active, first_name, last_name FROM students WHERE id = ?', [sid]);
            if (!st || !st.is_instructor || !st.active) throw new Error(`${st ? st.first_name + ' ' + st.last_name : 'Esa persona'} no está marcado como instructor activo`);
            db.run('INSERT INTO class_instructors (class_id, student_id) VALUES (?, ?)', [id, sid]);
          }
          // Reemplaza al texto libre que se usaba antes de poder asociar alumnos instructores.
          db.run('UPDATE classes SET instructor = NULL WHERE id = ?', [id]);
        }
        if (Array.isArray(data.schedules)) {
          db.run('DELETE FROM schedules WHERE class_id = ?', [id]);
          for (const s of data.schedules) {
            if (!s.weekday || !s.start_time || !s.end_time) throw new Error('Cada horario necesita día, hora de inicio y hora de fin');
            if (s.end_time <= s.start_time) throw new Error('La hora de fin tiene que ser posterior a la de inicio');
            db.run('INSERT INTO schedules (class_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)', [id, Number(s.weekday), s.start_time, s.end_time]);
          }
        }
        syncUpcomingExamSuspensions();
        return id;
      });
    },
    // Al desactivar o borrar una clase, quien solo estaba en esa clase queda inactivo (y al reactivarla, vuelve).
    setClassActive({ id, active }) {
      return tx(() => { db.run('UPDATE classes SET active = ? WHERE id = ?', [active ? 1 : 0, id]); syncAllActive(); syncUpcomingExamSuspensions(); });
    },
    deleteClass(id) {
      return tx(() => { db.run('DELETE FROM classes WHERE id = ?', [id]); syncAllActive(); });
    },

    // ---------- Asistencia ----------
    // Alumnos activos inscriptos en la clase, más los que ya tienen asistencia ese día (por si se dieron de baja después).
    getAttendance({ class_id, date }) {
      const rows = all(`
        SELECT s.id AS student_id, s.first_name, s.last_name, s.student_number, s.dni, s.birth_date, a.present
        FROM students s
        LEFT JOIN attendance a ON a.student_id = s.id AND a.class_id = ? AND a.date = ?
        WHERE (s.active = 1 AND s.id IN (SELECT student_id FROM enrollments WHERE class_id = ?))
           OR s.id IN (SELECT student_id FROM enrollment_history WHERE class_id = ? AND until > ?)
           OR a.id IS NOT NULL
        ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`, [class_id, date, class_id, class_id, date]);
      leftClassOn(rows, class_id);
      const top = api.topRanks();
      for (const r of rows) r.current_rank = top.get(r.student_id) || null;
      return rows;
    },
    // ¿Se puede tomar asistencia de esa clase ese día? Solo si la clase tiene horario ese día de la semana
    // y no es feriado / clase suspendida. Devuelve null si se puede, o el motivo si no.
    // Con unscheduled = true (el usuario confirmó dos veces) se permite un día en que la clase no tiene horario.
    attendanceBlock({ class_id, date, unscheduled = false }) {
      const wd = weekdayOfIso(date);
      if (unscheduled && date > today()) return 'Es una fecha futura: un día sin clase se carga solo después de esa fecha';
      if (!unscheduled && !get('SELECT 1 AS x FROM schedules WHERE class_id = ? AND weekday = ?', [class_id, wd])) {
        const c = get('SELECT name FROM classes WHERE id = ?', [class_id]);
        return `${c ? c.name : 'Esa clase'} no se dicta ese día de la semana`;
      }
      const h = get('SELECT name FROM holidays WHERE date = ? AND (class_id IS NULL OR class_id = ?) ORDER BY class_id IS NULL LIMIT 1', [date, class_id]);
      if (h) return `Ese día no hubo clase (${h.name})`;
      return null;
    },
    saveAttendance({ class_id, date, records, unscheduled = false }) {
      if (!class_id || !date) throw new Error('Elegí una clase y una fecha');
      const block = api.attendanceBlock({ class_id, date, unscheduled });
      if (block) throw new Error(`No se puede cargar asistencia: ${block.charAt(0).toLowerCase()}${block.slice(1)}`);
      for (const r of records) {
        if (r.present !== null && r.present !== undefined && !memberOn(r.student_id, class_id, date)) {
          throw new Error('Hay alumnos que no estaban en esta clase ese día: no se les puede cargar asistencia');
        }
      }
      return tx(() => {
        for (const r of records) {
          // present = null vuelve a «sin dato» (lo usa «Deshacer» después de «Todos presentes»)
          if (r.present === null) { db.run('DELETE FROM attendance WHERE class_id = ? AND student_id = ? AND date = ?', [class_id, r.student_id, date]); continue; }
          db.run(`INSERT INTO attendance (class_id, student_id, date, present) VALUES (?, ?, ?, ?)
            ON CONFLICT(class_id, student_id, date) DO UPDATE SET present = excluded.present`,
          [class_id, r.student_id, date, r.present ? 1 : 0]);
        }
      });
    },
    // Planilla de un rango de fechas (semana o mes) para una clase.
    // Columnas: los días en que la clase tiene horario, más cualquier día con asistencia cargada.
    // Filas: alumnos activos inscriptos, más quienes tengan asistencia en el rango (aunque ya no estén).
    // all_days = true: también los días en que la clase no se dicta (para verlos y, con doble confirmación, editarlos).
    getAttendanceRange({ class_id, from, to, all_days = false }) {
      if (!class_id || !from || !to) throw new Error('Elegí una clase y un período');
      const weekdays = all('SELECT DISTINCT weekday FROM schedules WHERE class_id = ?', [class_id]).map((r) => r.weekday);
      const records = all('SELECT student_id, date, present FROM attendance WHERE class_id = ? AND date BETWEEN ? AND ?', [class_id, from, to]);
      const dates = new Set(records.map((r) => r.date));
      for (let d = new Date(from + 'T00:00:00'); d <= new Date(to + 'T00:00:00'); d.setDate(d.getDate() + 1)) {
        const wd = weekdayOf(d);
        if (all_days || weekdays.includes(wd)) {
          dates.add(isoDate(d));
        }
      }
      const students = all(`
        SELECT s.id AS student_id, s.first_name, s.last_name, s.active FROM students s
        WHERE (s.active = 1 AND s.id IN (SELECT student_id FROM enrollments WHERE class_id = ?))
           OR s.id IN (SELECT student_id FROM enrollment_history WHERE class_id = ? AND until > ?)
           OR s.id IN (SELECT student_id FROM attendance WHERE class_id = ? AND date BETWEEN ? AND ?)
        ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`, [class_id, class_id, from, class_id, from, to]);
      leftClassOn(students, class_id);
      const holidays = {};
      for (const h of api.holidaysFor({ class_id, from, to })) if (!holidays[h.date] || h.class_id) holidays[h.date] = h;
      const unscheduled = [...dates].filter((d) => !weekdays.includes(weekdayOfIso(d)));
      return { dates: [...dates].sort(), students, records, holidays, unscheduled };
    },
    // Marca una sola celda: present = true (presente), false (ausente) o null (sin dato, borra el registro).
    setAttendance({ class_id, student_id, date, present, unscheduled = false }) {
      if (!class_id || !student_id || !date) throw new Error('Faltan datos para registrar la asistencia');
      // Borrar (present = null) siempre se puede, para limpiar cargas viejas; marcar, solo en días con clase.
      const block = present === null ? null : api.attendanceBlock({ class_id, date, unscheduled });
      if (block) throw new Error(`No se puede cargar asistencia: ${block.charAt(0).toLowerCase()}${block.slice(1)}`);
      if (present !== null && !memberOn(student_id, class_id, date)) throw new Error('Ese alumno no estaba en esta clase ese día');
      return tx(() => {
        if (present === null) db.run('DELETE FROM attendance WHERE class_id = ? AND student_id = ? AND date = ?', [class_id, student_id, date]);
        else db.run(`INSERT INTO attendance (class_id, student_id, date, present) VALUES (?, ?, ?, ?)
          ON CONFLICT(class_id, student_id, date) DO UPDATE SET present = excluded.present`, [class_id, student_id, date, present ? 1 : 0]);
      });
    },

    // ---------- Feriados y días sin clase ----------
    // Días sin clase que afectan a una clase (los de toda la escuela y los propios de esa clase).
    holidaysFor({ class_id, from, to }) {
      return all(`SELECT h.*, c.name AS class_name FROM holidays h LEFT JOIN classes c ON c.id = h.class_id
        WHERE h.date BETWEEN ? AND ? AND (h.class_id IS NULL OR h.class_id = ?) ORDER BY h.date`, [from, to, class_id || 0]);
    },
    listHolidays({ year }) {
      return all(`SELECT h.*, c.name AS class_name FROM holidays h LEFT JOIN classes c ON c.id = h.class_id
        WHERE substr(h.date, 1, 4) = ? ORDER BY h.date, h.class_id IS NOT NULL, c.name`, [String(year)]);
    },
    // kind 'feriado' = la escuela no abre ese día (todas las clases); kind 'suspendida' = solo la clase indicada.
    saveHoliday(data) {
      required(data, ['date', 'name']);
      if (data.kind !== 'feriado' && data.kind !== 'suspendida') throw new Error('Elegí si es un feriado / día no laborable o una clase suspendida');
      const kind = data.kind;
      const classId = kind === 'suspendida' ? Number(data.class_id) || null : null;
      if (kind === 'suspendida' && !classId) throw new Error('Elegí qué clase se suspende');
      const dup = get('SELECT id FROM holidays WHERE date = ? AND IFNULL(class_id, 0) = ? AND id != ?', [data.date, classId || 0, data.id || 0]);
      if (dup) throw new Error(classId ? 'Esa clase ya figura como suspendida en esa fecha' : 'Ese día ya figura como feriado o día no laborable');
      return tx(() => {
        if (data.id) {
          db.run("UPDATE holidays SET date = ?, class_id = ?, name = ?, kind = ?, source = CASE WHEN source = 'examen' THEN 'manual' ELSE source END WHERE id = ?", [data.date, classId, data.name.trim(), kind, data.id]);
          return data.id;
        }
        return run('INSERT INTO holidays (date, class_id, name, kind, source) VALUES (?, ?, ?, ?, ?)', [data.date, classId, data.name.trim(), kind, 'manual']);
      });
    },
    deleteHoliday(id) {
      return tx(() => db.run('DELETE FROM holidays WHERE id = ?', [id]));
    },

    // ---------- Pagos ----------
    listPayments({ from, to, student_id, search = '', merch = false } = {}) {
      const where = [];
      const params = [];
      // Compras va aparte de la caja de la escuela: sus pagos solo se listan en Compras (merch: true).
      where.push(merch ? 'p.merch_order_id IS NOT NULL' : 'p.merch_order_id IS NULL');
      if (from) { where.push('p.date >= ?'); params.push(from); }
      if (to) { where.push('p.date <= ?'); params.push(to); }
      if (student_id) { where.push('p.student_id = ?'); params.push(student_id); }
      // Los pagos de externos (seminarios) no tienen alumno: se muestran con el nombre del externo.
      const rows = all(`SELECT p.*, COALESCE(s.first_name, x.first_name, te.first_name, mo.buyer_first_name) AS first_name, COALESCE(s.last_name, x.last_name, te.last_name, mo.buyer_last_name) AS last_name,
          s.student_number, s.dni,
          (p.student_id IS NULL) AS external, IFNULL(p.currency, 'ARS') AS currency,
          (SELECT t.host FROM tournaments t WHERE t.id = p.tournament_id AND t.kind = 'externo') AS for_host,
          -- equivalente en pesos (para ordenar por monto): los pagos en USD de un seminario, al cambio del seminario
          -- (costo en pesos / costo en dólares); el resto, el mismo monto
          CASE WHEN IFNULL(p.currency, 'ARS') = 'USD' THEN IFNULL((SELECT p.amount * sm.fee / sm.fee_usd FROM seminars sm
            WHERE sm.id = sr.seminar_id AND sm.fee_usd > 0), p.amount) ELSE p.amount END AS amount_ars
        FROM payments p LEFT JOIN students s ON s.id = p.student_id
        LEFT JOIN seminar_registrations sr ON sr.id = p.seminar_registration_id LEFT JOIN seminar_externals x ON x.id = sr.external_id
        LEFT JOIN merch_orders mo ON mo.id = p.merch_order_id LEFT JOIN seminar_externals te ON te.id = p.external_id
        WHERE (s.id IS NOT NULL OR x.id IS NOT NULL OR mo.id IS NOT NULL OR te.id IS NOT NULL) ${where.length ? 'AND ' + where.join(' AND ') : ''} ORDER BY p.date DESC, p.id DESC`, params);
      // búsqueda por la persona (nombre, N.º o DNI) o por el concepto, como en todos los buscadores
      const words = searchWords(search);
      return words.length ? rows.filter((r) => matchesPerson(r, words, [r.concept])) : rows;
    },
    savePayment(input) {
      if (input && input.date !== undefined) checkPayDate(input.date);
      // Solo los pagos de seminarios pueden ser en dólares; el resto, siempre en pesos.
      let data = input.seminar_registration_id ? input : { ...input, currency: 'ARS' };
      if (data.merch_order_id) {
        // Pago de un pedido de merch: el comprador (alumno o de afuera) y el concepto salen del pedido; no tiene mes.
        const o = api.getMerchOrder(data.merch_order_id);
        required(data, ['date', 'amount']);
        if (!(Number(data.amount) > 0)) throw new Error('El monto tiene que ser mayor a cero');
        return tx(() => {
          const d = { ...data, student_id: o.student_id, merch_order_id: o.id, exam_registration_id: null, seminar_registration_id: null,
            tournament_registration_id: null, tournament_id: null, period: null, concept: clean(data.concept) || `Compra: ${merchSummary(o.items)} (pedido N.º ${o.id})`,
            amount: Number(data.amount), exempt: data.exempt ? 1 : 0, currency: 'ARS' };
          if (d.exempt) d.method = null;
          if (d.id) { update('payments', PAYMENT_FIELDS, d.id, d); return d.id; }
          return insert('payments', PAYMENT_FIELDS, d);
        });
      }
      if (data.tournament_id || data.tournament_registration_id) {
        // Pago de un torneo (uno por alumno y torneo): el mes (el del torneo) y el concepto salen del torneo.
        let { tournament_id: tid, student_id: sid, external_id: xid } = data;
        if (!tid) { const r = get('SELECT tournament_id, student_id, external_id FROM tournament_registrations WHERE id = ?', [data.tournament_registration_id]); if (r) { tid = r.tournament_id; sid = r.student_id; xid = r.external_id; } }
        const t = get('SELECT date, kind, host FROM tournaments WHERE id = ?', [tid]);
        if (!t) throw new Error('El torneo no existe');
        if (sid) xid = null;
        if (!get(`SELECT 1 AS x FROM tournament_registrations WHERE tournament_id = ? AND ${xid ? 'external_id' : 'student_id'} = ?`, [tid, xid || sid])) throw new Error(xid ? 'Esa persona no está inscripta en ese torneo' : 'El alumno no está inscripto en ese torneo');
        required(data, ['date', 'amount']);
        if (!(Number(data.amount) > 0)) throw new Error('El monto tiene que ser mayor a cero');
        return tx(() => {
          const d = { ...data, student_id: xid ? null : Number(sid), external_id: xid ? Number(xid) : null, tournament_id: Number(tid), tournament_registration_id: null, exam_registration_id: null, seminar_registration_id: null,
            period: t.date.slice(0, 7), concept: clean(data.concept) || `Torneo ${t.kind}${t.host ? ' (' + t.host + ')' : ''} del ${t.date.split('-').reverse().join('/')}`,
            amount: Number(data.amount), exempt: data.exempt ? 1 : 0 };
          if (d.exempt) d.method = null;
          if (d.id) { update('payments', PAYMENT_FIELDS, d.id, d); return d.id; }
          return insert('payments', PAYMENT_FIELDS, d);
        });
      }
      if (data.seminar_registration_id) {
        // Pago de un seminario: el alumno (o ninguno, si es externo), el mes y el concepto salen de la inscripción.
        const r = get(`SELECT r.student_id, s.start_date, s.discipline, s.topic, s.fee_usd FROM seminar_registrations r JOIN seminars s ON s.id = r.seminar_id
          WHERE r.id = ?`, [data.seminar_registration_id]);
        if (!r) throw new Error('La inscripción al seminario no existe');
        const currency = data.currency === 'USD' ? 'USD' : 'ARS';
        if (currency === 'USD' && !(r.fee_usd > 0)) throw new Error('Este seminario no acepta pagos en dólares');
        required(data, ['date', 'amount']);
        if (!(Number(data.amount) > 0)) throw new Error('El monto tiene que ser mayor a cero');
        return tx(() => {
          const d = { ...data, student_id: r.student_id, exam_registration_id: null, tournament_registration_id: null, tournament_id: null, period: r.start_date.slice(0, 7),
            concept: clean(data.concept) || `Seminario ${r.discipline} – ${r.topic} (${r.start_date.split('-').reverse().join('/')})`,
            amount: Number(data.amount), exempt: data.exempt ? 1 : 0, currency };
          if (d.exempt) d.method = null;
          if (d.id) { update('payments', PAYMENT_FIELDS, d.id, d); return d.id; }
          return insert('payments', PAYMENT_FIELDS, d);
        });
      }
      required(data, ['student_id', 'date', 'amount']);
      if (get('SELECT is_teacher FROM students WHERE id = ?', [data.student_id])?.is_teacher) throw new Error('El maestro no paga cuota');
      if (!(Number(data.amount) > 0)) throw new Error('El monto tiene que ser mayor a cero');
      // Cuota con reparto automático: un pago por mes, de la deuda más vieja a la más nueva (y adelantos si sobra).
      if (data.allocate && !data.id && !data.exam_registration_id) {
        const plan = api.feeAllocation({ student_id: data.student_id, amount: data.amount });
        if (plan.leftover > 0) throw new Error('El monto supera la deuda y 12 meses de adelanto: revisalo');
        const { allocate, ...base } = data;
        return tx(() => plan.items.filter((x) => x.amount > 0).map((x) => insert('payments', PAYMENT_FIELDS, {
          ...base, seminar_registration_id: null, tournament_registration_id: null, tournament_id: null, exam_registration_id: null,
          period: x.period, concept: clean(base.concept) || 'Cuota mensual', amount: x.amount, exempt: base.exempt ? 1 : 0,
          method: base.exempt ? null : base.method,
        })));
      }
      if (data.exam_registration_id) {
        const r = get(`SELECT r.student_id, substr(e.date, 1, 7) AS period FROM exam_registrations r JOIN exams e ON e.id = r.exam_id
          WHERE r.id = ?`, [data.exam_registration_id]);
        if (!r || r.student_id !== Number(data.student_id)) throw new Error('La inscripción al examen no corresponde a ese alumno');
        data = { ...data, period: r.period }; // el mes del examen (no cuenta como cuota: se distingue por exam_registration_id)
      }
      data = { ...data, seminar_registration_id: null, tournament_registration_id: null, tournament_id: null };
      return tx(() => {
        const d = { ...data, amount: Number(data.amount), exempt: data.exempt ? 1 : 0 };
        if (d.exempt) d.method = null;
        if (d.id) { update('payments', PAYMENT_FIELDS, d.id, d); return d.id; }
        return insert('payments', PAYMENT_FIELDS, d);
      });
    },
    // Archivos de comprobantes que usa algún pago (para limpiar los que quedaron sueltos).
    receiptFiles() {
      return all('SELECT receipt FROM payments WHERE receipt IS NOT NULL').map((r) => r.receipt);
    },
    // Modo con el que se entró (para el historial de pagos): 'full' o 'limited'.
    setSessionMode(mode) { sessionAccess = mode === 'limited' ? 'limitado' : 'completo'; return true; },
    // Cambios y borrados de un pago, del más nuevo al más viejo.
    paymentHistory(payment_id) {
      return all('SELECT * FROM payment_log WHERE payment_id = ? ORDER BY id DESC', [payment_id])
        .map((r) => ({ ...r, before: JSON.parse(r.before), after: r.after ? JSON.parse(r.after) : null }));
    },
    // Últimos cambios y borrados de pagos (Reportes › Pagos registrados).
    paymentChanges({ limit = 300 } = {}) {
      return all('SELECT * FROM payment_log ORDER BY id DESC LIMIT ?', [Number(limit) || 300])
        .map((r) => ({ ...r, before: JSON.parse(r.before), after: r.after ? JSON.parse(r.after) : null }));
    },
    // Anular un pago (en lugar de borrarlo): deja de contar, queda en la lista de anulados con el motivo y se puede restaurar.
    voidPayment({ id, reason }) {
      const p = get('SELECT * FROM payments WHERE id = ?', [id]);
      if (!p) throw new Error('El pago no existe');
      const why = String(reason || '').trim();
      if (!why) throw new Error('Escribí el motivo de la anulación');
      return tx(() => {
        db.run('INSERT OR REPLACE INTO voided_payments (id, voided_at, reason, access, who, data) VALUES (?, ?, ?, ?, ?, ?)',
          [p.id, stamp(), why, sessionAccess, payerName(p), JSON.stringify(p)]);
        db.run('INSERT INTO payment_log (payment_id, at, action, access, reason, who, before) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [p.id, stamp(), 'void', sessionAccess, why, payerName(p), JSON.stringify(pick(p))]);
        db.run('DELETE FROM payments WHERE id = ?', [id]);
        return true;
      });
    },
    listVoidedPayments() {
      return all('SELECT * FROM voided_payments ORDER BY voided_at DESC, id DESC').map((r) => ({ ...r, data: JSON.parse(r.data) }));
    },
    // Vuelve a poner el pago anulado tal como estaba (si lo que pagaba todavía existe).
    restorePayment(id) {
      const v = get('SELECT * FROM voided_payments WHERE id = ?', [id]);
      if (!v) throw new Error('Ese pago no está anulado');
      const p = JSON.parse(v.data);
      const missing = (table, key) => p[key] && !get(`SELECT 1 AS x FROM ${table} WHERE id = ?`, [p[key]]);
      if (missing('students', 'student_id')) throw new Error('No se puede restaurar: el alumno ya no existe');
      if (missing('exam_registrations', 'exam_registration_id')) throw new Error('No se puede restaurar: ya no existe la inscripción al examen');
      if (missing('seminar_registrations', 'seminar_registration_id')) throw new Error('No se puede restaurar: ya no existe la inscripción al seminario');
      if (missing('tournaments', 'tournament_id')) throw new Error('No se puede restaurar: el torneo ya no existe');
      if (missing('merch_orders', 'merch_order_id')) throw new Error('No se puede restaurar: el pedido ya no existe');
      if (get('SELECT 1 AS x FROM payments WHERE id = ?', [id])) throw new Error('Ya hay un pago con ese número');
      const cols = Object.keys(p).filter((k) => columnsOf('payments').includes(k));
      return tx(() => {
        db.run(`INSERT INTO payments (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, cols.map((k) => p[k]));
        db.run('INSERT INTO payment_log (payment_id, at, action, access, who, before, after) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [id, stamp(), 'restore', sessionAccess, v.who, JSON.stringify(pick(p)), JSON.stringify(pick(p))]);
        db.run('DELETE FROM voided_payments WHERE id = ?', [id]);
        return id;
      });
    },
    deletePayment(id) {
      return tx(() => { logPaymentDeletes('id = ?', [id]); db.run('DELETE FROM payments WHERE id = ?', [id]); });
    },

    // ---------- Merch ----------
    merchSizes() { return MERCH_SIZES; },
    listMerchProducts({ includeInactive = false } = {}) {
      return all(`SELECT p.*, EXISTS (SELECT 1 FROM merch_order_items i WHERE i.product_id = p.id) AS used FROM merch_products p
        ${includeInactive ? '' : 'WHERE p.active = 1'} ORDER BY p.sort, p.id`);
    },
    saveMerchProduct(input) {
      // Tipeo, tildes y mayúscula inicial corregidos al guardar (names.product), como en Profesión.
      const name = clean(names.product(input.name ?? ''));
      if (!name) throw new Error('Falta el nombre del producto');
      const price = input.price === '' || input.price === null || input.price === undefined ? null : Number(input.price);
      if (price !== null && !(price >= 0)) throw new Error('El precio no es válido');
      const d = [name, price, input.has_sizes ? 1 : 0, input.active === undefined || input.active ? 1 : 0];
      return tx(() => {
        if (input.id) { db.run('UPDATE merch_products SET name = ?, price = ?, has_sizes = ?, active = ? WHERE id = ?', [...d, input.id]); return input.id; }
        const sort = (get('SELECT MAX(sort) AS m FROM merch_products')?.m ?? -1) + 1;
        db.run('INSERT INTO merch_products (name, price, has_sizes, active, sort) VALUES (?, ?, ?, ?, ?)', [...d, sort]);
        return get('SELECT last_insert_rowid() AS id').id;
      });
    },
    // Un producto ya pedido no se borra (queda en los pedidos viejos): se desactiva.
    deleteMerchProduct(id) {
      if (get('SELECT 1 AS x FROM merch_order_items WHERE product_id = ?', [id])) throw new Error('Ese producto ya tiene pedidos: desactivalo en lugar de eliminarlo');
      return tx(() => db.run('DELETE FROM merch_products WHERE id = ?', [id]));
    },
    // Pedidos con sus renglones, total, lo pagado y el estado de pago y de entrega.
    // payment: 'pending' (con saldo) | 'paid'; delivery: 'pending' (falta entregar algo) | 'delivered'.
    listMerchOrders({ search = '', payment, delivery, student_id } = {}) {
      const where = []; const params = [];
      if (student_id) { where.push('o.student_id = ?'); params.push(student_id); }
      const orders = all(`SELECT o.*, COALESCE(s.first_name, o.buyer_first_name) AS first_name, COALESCE(s.last_name, o.buyer_last_name) AS last_name,
          COALESCE(s.phone, o.buyer_phone) AS phone, s.student_number, s.dni, (o.student_id IS NULL AND o.internal = 0) AS external,
          (SELECT IFNULL(SUM(amount), 0) FROM payments p WHERE p.merch_order_id = o.id AND p.exempt = 0) AS paid,
          (SELECT IFNULL(SUM(amount), 0) FROM payments p WHERE p.merch_order_id = o.id AND p.exempt = 1) AS exempt
        FROM merch_orders o LEFT JOIN students s ON s.id = o.student_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY o.date DESC, o.id DESC`, params);
      const items = all('SELECT * FROM merch_order_items ORDER BY order_id, id');
      const byOrder = new Map();
      for (const it of items) { if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, []); byOrder.get(it.order_id).push(it); }
      const words = searchWords(search);
      const out = [];
      for (const o of orders) {
        o.items = byOrder.get(o.id) || [];
        merchTotals(o);
        if (payment === 'pending' && o.due <= 0) continue;
        if (payment === 'paid' && o.due > 0) continue;
        if (delivery === 'pending' && o.delivery_status === 'entregado') continue;
        if (delivery === 'delivered' && o.delivery_status !== 'entregado') continue;
        if (words.length && !matchesPerson(o, words, [o.summary, `#${o.id}`, `pedido ${o.id}`])) continue;
        out.push(o);
      }
      return out;
    },
    getMerchOrder(id) {
      const o = get(`SELECT o.*, COALESCE(s.first_name, o.buyer_first_name) AS first_name, COALESCE(s.last_name, o.buyer_last_name) AS last_name,
          COALESCE(s.phone, o.buyer_phone) AS phone, (o.student_id IS NULL AND o.internal = 0) AS external,
          (SELECT IFNULL(SUM(amount), 0) FROM payments p WHERE p.merch_order_id = o.id AND p.exempt = 0) AS paid,
          (SELECT IFNULL(SUM(amount), 0) FROM payments p WHERE p.merch_order_id = o.id AND p.exempt = 1) AS exempt
        FROM merch_orders o LEFT JOIN students s ON s.id = o.student_id WHERE o.id = ?`, [id]);
      if (!o) throw new Error('El pedido no existe');
      o.items = all('SELECT * FROM merch_order_items WHERE order_id = ? ORDER BY id', [id]);
      return merchTotals(o);
    },
    // Alta o edición de un pedido. Los renglones que ya existían conservan su estado (pedido al proveedor, entregado…).
    saveMerchOrder(input) {
      input = properNames(input);
      required(input, ['date']);
      const internal = input.internal ? 1 : 0;
      const studentId = !internal && input.student_id ? Number(input.student_id) : null;
      if (!internal && !studentId && !(clean(input.buyer_first_name) && clean(input.buyer_last_name))) throw new Error('Elegí un alumno o escribí nombre y apellido de quien compra');
      const items = (input.items || []).filter((i) => i.product_id);
      if (!items.length) throw new Error('Agregá al menos un producto');
      const products = new Map(api.listMerchProducts({ includeInactive: true }).map((p) => [p.id, p]));
      const rows = items.map((i) => {
        const p = products.get(Number(i.product_id));
        if (!p) throw new Error('Uno de los productos no existe');
        const qty = Math.round(Number(i.qty) || 0);
        if (qty < 1) throw new Error(`La cantidad de ${p.name} tiene que ser 1 o más`);
        if (p.has_sizes && !clean(i.size)) throw new Error(`Falta el talle de ${p.name}`);
        const price = internal ? 0 : i.unit_price === '' || i.unit_price === null || i.unit_price === undefined ? p.price : Number(i.unit_price);
        if (price === null || !(price >= 0)) throw new Error(`Falta el precio de ${p.name}`);
        return { id: i.id ? Number(i.id) : null, product_id: p.id, product_name: p.name, size: p.has_sizes ? clean(i.size) : null, qty, unit_price: price, use_stock: i.use_stock };
      });
      // use_stock: lo nuevo que pide un comprador sale primero de lo que hay en la escuela (queda listo para entregar);
      // solo lo que falta va a «A pedir». Si alcanza para una parte, el renglón se divide en dos.
      // Cada renglón nuevo puede decidir por su cuenta (use_stock true/false); si no dice nada, manda input.use_stock.
      const left = new Map();
      const wantsStock = (i) => (i.use_stock === undefined || i.use_stock === null ? !!input.use_stock : !!i.use_stock);
      if (!internal && items.some((i) => !i.id && wantsStock(i))) for (const r of api.merchStock()) left.set(`${r.product_id}|${r.size || ''}`, Math.max(0, r.stock));
      return tx(() => {
        const buyer = !internal && !studentId;
        const head = [input.date, studentId, buyer ? clean(input.buyer_first_name) : null, buyer ? clean(input.buyer_last_name) : null,
          buyer ? clean(input.buyer_phone) : null, clean(input.notes)];
        let id = input.id ? Number(input.id) : null;
        if (id) {
          const old = api.getMerchOrder(id);
          const total = rows.reduce((t, r) => t + r.qty * r.unit_price, 0);
          if (total < old.paid + old.exempt) throw new Error('El total del pedido no puede quedar por debajo de lo que ya se pagó');
          if (studentId !== old.student_id && (old.paid + old.exempt) > 0) throw new Error('El pedido ya tiene pagos: no se puede cambiar quién compra');
          if (internal !== (old.internal ? 1 : 0) && old.items.some((i) => i.status === 'entregado' || i.status === 'recibido' || i.from_stock)) {
            throw new Error(internal ? 'El pedido ya tiene productos en la escuela o entregados: no se puede pasar a pedido para stock'
              : 'Ya llegaron productos de este pedido para stock: no se puede pasar a un comprador');
          }
          db.run('UPDATE merch_orders SET date = ?, student_id = ?, buyer_first_name = ?, buyer_last_name = ?, buyer_phone = ?, notes = ?, internal = ? WHERE id = ?', [...head, internal, id]);
          const keep = rows.filter((r) => r.id).map((r) => r.id);
          for (const it of old.items) if (!keep.includes(it.id)) db.run('DELETE FROM merch_order_items WHERE id = ?', [it.id]);
        } else {
          db.run('INSERT INTO merch_orders (date, student_id, buyer_first_name, buyer_last_name, buyer_phone, notes, internal) VALUES (?, ?, ?, ?, ?, ?, ?)', [...head, internal]);
          id = get('SELECT last_insert_rowid() AS id').id;
        }
        for (const r of rows) {
          if (r.id) db.run('UPDATE merch_order_items SET product_id = ?, product_name = ?, size = ?, qty = ?, unit_price = ? WHERE id = ? AND order_id = ?', [r.product_id, r.product_name, r.size, r.qty, r.unit_price, r.id, id]);
          else {
            const k = `${r.product_id}|${r.size || ''}`;
            const take = wantsStock(r) ? Math.min(r.qty, left.get(k) || 0) : 0;
            if (take) {
              left.set(k, left.get(k) - take);
              db.run("INSERT INTO merch_order_items (order_id, product_id, product_name, size, qty, unit_price, status, from_stock, received_date) VALUES (?, ?, ?, ?, ?, ?, 'recibido', 1, ?)",
                [id, r.product_id, r.product_name, r.size, take, r.unit_price, today()]);
            }
            if (r.qty - take) db.run('INSERT INTO merch_order_items (order_id, product_id, product_name, size, qty, unit_price) VALUES (?, ?, ?, ?, ?, ?)', [id, r.product_id, r.product_name, r.size, r.qty - take, r.unit_price]);
          }
        }
        return id;
      });
    },
    // Un pago para la deuda total de un comprador (varios pedidos): se reparte del pedido más viejo al más nuevo.
    payMerchDebts({ order_ids, date, amount, method, notes, receipt, exempt }) {
      const orders = (order_ids || []).map((id) => api.getMerchOrder(id)).filter((o) => o.due > 0)
        .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
      if (!orders.length) throw new Error('No hay deuda para cobrar');
      if (!date) throw new Error('Falta la fecha');
      checkPayDate(date);
      let left = Math.round(Number(amount) * 100) / 100;
      if (!(left > 0)) throw new Error('El monto tiene que ser mayor a cero');
      const totalDue = orders.reduce((t, o) => t + o.due, 0);
      if (left > totalDue + 0.001) throw new Error(`El monto supera lo que debe ($ ${totalDue.toLocaleString('es-AR', { maximumFractionDigits: 2 })})`);
      return tx(() => {
        const ids = [];
        for (const o of orders) {
          if (left <= 0) break;
          const part = Math.min(left, o.due);
          left = Math.round((left - part) * 100) / 100;
          ids.push(insert('payments', PAYMENT_FIELDS, { student_id: o.student_id, merch_order_id: o.id, date, amount: part, method: exempt ? null : (method || null),
            notes: clean(notes), receipt: receipt || null, exempt: exempt ? 1 : 0, currency: 'ARS', period: null,
            concept: `Compra: ${merchSummary(o.items)} (pedido N.º ${o.id})` }));
        }
        return ids;
      });
    },
    deleteMerchOrder(id) {
      if (get('SELECT 1 AS x FROM payments WHERE merch_order_id = ?', [id])) throw new Error('El pedido tiene pagos registrados: anulalos primero en Compras › Pagos');
      return tx(() => db.run('DELETE FROM merch_orders WHERE id = ?', [id]));
    },
    // Cambia el estado de varios renglones a la vez (p. ej. todo lo que se pasó al proveedor).
    // from_stock: con 'recibido', el renglón de un comprador se saca de lo que hay en la escuela («Hay en la escuela»).
    // Entregar a un comprador algo que no llegó del proveedor también lo saca del stock; si ya estaba pedido al
    // proveedor, lo que llegue después es para la escuela: se pasa a un pedido para stock («reposición»).
    setMerchItemsStatus({ item_ids, status, date, from_stock }) {
      if (!MERCH_STATUSES.includes(status)) throw new Error('Estado no válido');
      const ids = (item_ids || []).map(Number).filter(Boolean);
      if (!ids.length) return 0;
      const d = date || today();
      return tx(() => {
        let refill = null; // pedido para stock con lo que ya estaba pedido al proveedor
        for (const id of ids) {
          const it = get('SELECT i.*, o.internal FROM merch_order_items i JOIN merch_orders o ON o.id = i.order_id WHERE i.id = ?', [id]);
          if (!it) continue;
          if (it.internal && status === 'entregado') throw new Error('Un pedido para stock no se entrega: queda en la escuela');
          if (it.internal && from_stock) throw new Error('Un pedido para stock no se puede sacar del stock');
          if (status === 'a_pedir') db.run("UPDATE merch_order_items SET status = 'a_pedir', supplier_date = NULL, delivered_date = NULL, received_date = NULL, from_stock = 0 WHERE id = ?", [id]);
          else if (status === 'pedido') db.run("UPDATE merch_order_items SET status = 'pedido', supplier_date = ?, delivered_date = NULL, received_date = NULL, from_stock = 0 WHERE id = ?", [d, id]);
          else if (status === 'recibido') {
            const fromStock = from_stock ? 1 : it.from_stock;
            db.run("UPDATE merch_order_items SET status = 'recibido', delivered_date = NULL, received_date = COALESCE(CASE WHEN status = 'recibido' OR status = 'entregado' THEN received_date END, ?), from_stock = ? WHERE id = ?", [d, fromStock, id]);
          } else {
            const early = it.status === 'a_pedir' || it.status === 'pedido';
            if (early && it.status === 'pedido') {
              if (!refill) {
                db.run('INSERT INTO merch_orders (date, internal, notes) VALUES (?, 1, ?)', [d, 'Reposición: se entregó de lo que había en la escuela algo que ya estaba pedido al proveedor']);
                refill = get('SELECT last_insert_rowid() AS id').id;
              }
              db.run("INSERT INTO merch_order_items (order_id, product_id, product_name, size, qty, unit_price, status, supplier_date) VALUES (?, ?, ?, ?, ?, 0, 'pedido', ?)",
                [refill, it.product_id, it.product_name, it.size, it.qty, it.supplier_date]);
            }
            db.run("UPDATE merch_order_items SET status = 'entregado', delivered_date = ?, received_date = COALESCE(received_date, ?), from_stock = ? WHERE id = ?",
              [d, d, early ? 1 : it.from_stock, id]);
          }
        }
        return ids.length;
      });
    },
    // Registro de entregas: cada producto entregado a un comprador, con fecha (opcionalmente entre fechas).
    listMerchDeliveries({ from, to } = {}) {
      const where = ["i.status = 'entregado'", 'o.internal = 0']; const params = [];
      if (from) { where.push('i.delivered_date >= ?'); params.push(from); }
      if (to) { where.push('i.delivered_date <= ?'); params.push(to); }
      return all(`SELECT i.id, i.order_id, i.product_name, i.size, i.qty, i.unit_price, i.delivered_date, i.from_stock, o.student_id,
          COALESCE(s.first_name, o.buyer_first_name) AS first_name, COALESCE(s.last_name, o.buyer_last_name) AS last_name,
          COALESCE(s.phone, o.buyer_phone) AS phone, s.student_number, s.dni, (o.student_id IS NULL) AS external
        FROM merch_order_items i JOIN merch_orders o ON o.id = i.order_id LEFT JOIN students s ON s.id = o.student_id
        WHERE ${where.join(' AND ')} ORDER BY i.delivered_date DESC, i.order_id DESC, i.id`, params);
    },
    // Stock por producto y talle: lo que llegó de pedidos para stock + ajustes − lo que se sacó para compradores.
    // También: lo pedido al proveedor para stock (en camino), lo cargado para stock sin pedir todavía y lo que esperan
    // los compradores (a pedir, sin sacar del stock).
    merchStock() {
      const products = api.listMerchProducts({ includeInactive: true });
      const order = new Map(products.map((p, i) => [p.id, i]));
      const byName = new Map(products.map((p) => [p.name, p]));
      const sizeRank = (z) => { const k = MERCH_SIZES.indexOf(z); return k < 0 ? 99 : k; };
      const rows = new Map();
      const row = (product_id, product_name, size) => {
        const p = products.find((x) => x.id === product_id) || byName.get(product_name);
        const key = `${p ? p.id : product_name}|${size || ''}`;
        if (!rows.has(key)) rows.set(key, { product_id: p ? p.id : product_id, product: p ? p.name : product_name, size: size || null, active: p ? !!p.active : false,
          has_sizes: p ? !!p.has_sizes : !!size, stock: 0, coming: 0, to_order: 0, waiting: 0 });
        return rows.get(key);
      };
      for (const p of products) if (p.active && !p.has_sizes) row(p.id, p.name, null);
      for (const i of all(`SELECT i.product_id, i.product_name, i.size, i.qty, i.status, i.from_stock, o.internal FROM merch_order_items i JOIN merch_orders o ON o.id = i.order_id`)) {
        const r = row(i.product_id, i.product_name, i.size);
        if (i.internal) {
          if (i.status === 'recibido') r.stock += i.qty;
          else if (i.status === 'pedido') r.coming += i.qty;
          else if (i.status === 'a_pedir') r.to_order += i.qty;
        } else if (i.from_stock && (i.status === 'recibido' || i.status === 'entregado')) r.stock -= i.qty;
        else if (i.status === 'a_pedir') r.waiting += i.qty;
      }
      for (const a of all('SELECT product_id, product_name, size, qty FROM merch_stock_adjustments')) row(a.product_id, a.product_name, a.size).stock += a.qty;
      return [...rows.values()]
        .filter((r) => r.active || r.stock || r.coming || r.to_order || r.waiting)
        .sort((a, b) => (order.get(a.product_id) ?? 99) - (order.get(b.product_id) ?? 99) || a.product.localeCompare(b.product) || sizeRank(a.size) - sizeRank(b.size));
    },
    // Conteo: «hay N» guarda la diferencia con lo que calcula la app (motivo obligatorio si no es un conteo).
    adjustMerchStock({ product_id, size, count, reason, date }) {
      const p = api.listMerchProducts({ includeInactive: true }).find((x) => x.id === Number(product_id));
      if (!p) throw new Error('Elegí un producto');
      const z = p.has_sizes ? clean(size) : null;
      if (p.has_sizes && !z) throw new Error(`Elegí el talle de ${p.name}`);
      const n = Number(count);
      if (!Number.isInteger(n) || n < 0) throw new Error('La cantidad tiene que ser un número entero, 0 o más');
      const current = api.merchStock().find((r) => r.product_id === p.id && (r.size || null) === z)?.stock || 0;
      const delta = n - current;
      if (!delta) return 0;
      return tx(() => insert('merch_stock_adjustments', ['date', 'product_id', 'product_name', 'size', 'qty', 'reason'],
        { date: date || today(), product_id: p.id, product_name: p.name, size: z, qty: delta, reason: clean(reason) || 'Conteo' }));
    },
    // Conteo de varios productos y talles a la vez (la planilla «Contar stock»): solo se guardan las diferencias.
    adjustMerchStockBulk({ counts, reason, date }) {
      const products = new Map(api.listMerchProducts({ includeInactive: true }).map((p) => [p.id, p]));
      const stock = api.merchStock();
      const d = date || today();
      if (d > today()) throw new Error('La fecha del conteo no puede ser futura');
      const changes = [];
      for (const c of counts || []) {
        const p = products.get(Number(c.product_id));
        if (!p) throw new Error('Uno de los productos no existe');
        const z = p.has_sizes ? clean(c.size) : null;
        if (p.has_sizes && !z) throw new Error(`Falta el talle de ${p.name}`);
        if (c.count === '' || c.count === null || c.count === undefined) continue;
        const n = Number(c.count);
        if (!Number.isInteger(n) || n < 0) throw new Error(`La cantidad de ${p.name}${z ? ' ' + z : ''} tiene que ser un número entero, 0 o más`);
        const current = stock.find((r) => r.product_id === p.id && (r.size || null) === z)?.stock || 0;
        if (n !== current) changes.push({ date: d, product_id: p.id, product_name: p.name, size: z, qty: n - current, reason: clean(reason) || 'Conteo' });
      }
      if (!changes.length) return 0;
      return tx(() => { for (const c of changes) insert('merch_stock_adjustments', ['date', 'product_id', 'product_name', 'size', 'qty', 'reason'], c); return changes.length; });
    },
    // Llegó del proveedor una cantidad (quizás menos que lo pedido) de un grupo de renglones del mismo producto y talle:
    // se reparte primero entre los compradores (del pedido más viejo al más nuevo) y después al stock. Si un renglón
    // queda cubierto en parte, se divide: lo que llegó pasa a «En la escuela» y el resto sigue pedido.
    receiveMerchQty({ entries, date }) {
      const d = date || today();
      return tx(() => {
        let total = 0;
        for (const e of entries || []) {
          let n = Math.round(Number(e.qty) || 0);
          if (n < 0) throw new Error('La cantidad que llegó no puede ser negativa');
          const ids = (e.item_ids || []).map(Number).filter(Boolean);
          if (!ids.length || !n) continue;
          const items = all(`SELECT i.*, o.internal, o.date AS order_date FROM merch_order_items i JOIN merch_orders o ON o.id = i.order_id
            WHERE i.id IN (${ids.map(() => '?').join(',')}) AND i.status = 'pedido'`, ids)
            .sort((a, b) => a.internal - b.internal || a.order_date.localeCompare(b.order_date) || a.order_id - b.order_id || a.id - b.id);
          const max = items.reduce((t, i) => t + i.qty, 0);
          if (n > max) throw new Error(`Llegaron más de los que estaban pedidos (${max})`);
          for (const it of items) {
            if (!n) break;
            const take = Math.min(n, it.qty);
            if (take < it.qty) {
              db.run("INSERT INTO merch_order_items (order_id, product_id, product_name, size, qty, unit_price, status, supplier_date) VALUES (?, ?, ?, ?, ?, ?, 'pedido', ?)",
                [it.order_id, it.product_id, it.product_name, it.size, it.qty - take, it.unit_price, it.supplier_date]);
              db.run('UPDATE merch_order_items SET qty = ? WHERE id = ?', [take, it.id]);
            }
            db.run("UPDATE merch_order_items SET status = 'recibido', received_date = ? WHERE id = ?", [d, it.id]);
            n -= take; total += take;
          }
        }
        return total;
      });
    },
    // Movimientos del stock de un producto y talle, del más nuevo al más viejo.
    merchStockMoves({ product_id, size }) {
      const z = size || null;
      const sameSize = 'IFNULL(i.size, \'\') = IFNULL(?, \'\')';
      const moves = [
        ...all(`SELECT i.received_date AS date, i.qty, o.id AS order_id, 'in' AS kind, o.notes FROM merch_order_items i JOIN merch_orders o ON o.id = i.order_id
          WHERE o.internal = 1 AND i.status = 'recibido' AND i.product_id = ? AND ${sameSize}`, [product_id, z])
          .map((m) => ({ date: m.date, qty: m.qty, text: `Llegó el pedido para stock N.º ${m.order_id}`, sort: m.date })),
        ...all(`SELECT COALESCE(i.delivered_date, i.received_date) AS date, i.qty, o.id AS order_id, i.status,
            COALESCE(s.last_name, o.buyer_last_name) AS last_name, COALESCE(s.first_name, o.buyer_first_name) AS first_name
          FROM merch_order_items i JOIN merch_orders o ON o.id = i.order_id LEFT JOIN students s ON s.id = o.student_id
          WHERE o.internal = 0 AND i.from_stock = 1 AND i.status IN ('recibido', 'entregado') AND i.product_id = ? AND ${sameSize}`, [product_id, z])
          .map((m) => ({ date: m.date, qty: -m.qty, text: `${m.status === 'entregado' ? 'Entregado' : 'Apartado'} para ${m.last_name}, ${m.first_name} (pedido N.º ${m.order_id})`, sort: m.date })),
        ...all(`SELECT id, date, qty, reason FROM merch_stock_adjustments i WHERE product_id = ? AND ${sameSize}`, [product_id, z])
          .map((m) => ({ date: m.date, qty: m.qty, text: m.reason || 'Ajuste', sort: m.date, adjustment_id: m.id })),
      ];
      return moves.sort((a, b) => String(b.sort || '').localeCompare(String(a.sort || '')));
    },
    // Lo que hay que pedirle al proveedor (y lo que ya se pidió y falta recibir), sumado por producto y talle.
    merchSupplierList() {
      const rows = all(`SELECT i.*, o.date AS order_date, o.internal, COALESCE(s.first_name, o.buyer_first_name) AS first_name, COALESCE(s.last_name, o.buyer_last_name) AS last_name
        FROM merch_order_items i JOIN merch_orders o ON o.id = i.order_id LEFT JOIN students s ON s.id = o.student_id
        WHERE i.status IN ('a_pedir', 'pedido') ORDER BY o.date, o.id, i.id`);
      const sizeRank = (z) => { const k = MERCH_SIZES.indexOf(z); return k < 0 ? 99 : k; };
      const group = (status) => {
        const m = new Map();
        for (const r of rows.filter((x) => x.status === status)) {
          const key = `${r.product_name}|${r.size || ''}`;
          if (!m.has(key)) m.set(key, { product: r.product_name, size: r.size, qty: 0, items: [] });
          const g = m.get(key); g.qty += r.qty; g.items.push(r);
        }
        const order = new Map(api.listMerchProducts({ includeInactive: true }).map((p, i) => [p.name, i]));
        return [...m.values()].sort((a, b) => (order.get(a.product) ?? 99) - (order.get(b.product) ?? 99) || a.product.localeCompare(b.product) || sizeRank(a.size) - sizeRank(b.size));
      };
      return { toOrder: group('a_pedir'), ordered: group('pedido') };
    },

    // ---------- Graduaciones ----------
    listGrades({ student_id } = {}) {
      return all(`SELECT g.*, s.first_name, s.last_name, s.student_number, s.dni,
          EXISTS (SELECT 1 FROM exam_registrations r WHERE r.grade_id = g.id) AS from_exam,
          (SELECT r.score FROM exam_registrations r WHERE r.grade_id = g.id) AS exam_score
        FROM grades g JOIN students s ON s.id = g.student_id
        ${student_id ? 'WHERE g.student_id = ?' : ''} ORDER BY g.date DESC, g.id DESC`, student_id ? [student_id] : []);
    },
    saveGrade(data) {
      required(data, ['student_id', 'date', 'rank', 'discipline']);
      // Solo en disciplinas que cursa el alumno (al editar, se acepta la que ya tenía aunque haya dejado de cursarla).
      // Excepción: a un alumno inactivo se le puede cargar cualquier disciplina, para registrar graduaciones del pasado.
      const prevDisc = data.id ? get('SELECT discipline FROM grades WHERE id = ?', [data.id])?.discipline : null;
      const enrolled = api.gradeDisciplines(data.student_id).list.map((d) => d.toLowerCase());
      const disc = String(data.discipline).trim().toLowerCase();
      if (!enrolled.includes(disc) && (prevDisc || '').trim().toLowerCase() !== disc) {
        throw new Error(`El alumno no cursa ${data.discipline}: solo se le pueden cargar graduaciones de las disciplinas que cursa`);
      }
      if (data.result !== undefined && !GRADE_RESULTS.includes(data.result)) throw new Error('Elegí el resultado: aprobado, desaprobado o ausente');
      if (data.date > today()) throw new Error('No se pueden cargar graduaciones con fecha futura: se cargan después del examen');
      if (data.id && get('SELECT id FROM exam_registrations WHERE grade_id = ?', [data.id])) {
        throw new Error('Esta graduación viene de un examen: se modifica desde el examen');
      }
      return tx(() => {
        if (data.id) { update('grades', GRADE_FIELDS, data.id, data); return data.id; }
        return insert('grades', GRADE_FIELDS, data);
      });
    },
    deleteGrade(id) {
      if (get('SELECT id FROM exam_registrations WHERE grade_id = ?', [id])) {
        throw new Error('Esta graduación viene de un examen aprobado: para eliminarla, cambiá el resultado del examen');
      }
      return tx(() => db.run('DELETE FROM grades WHERE id = ?', [id]));
    },
    // Datos para la ficha de inscripción y el carnet: todos los datos del alumno, sus clases con horarios y sus disciplinas.
    studentSheet(id) {
      const st = get('SELECT * FROM students WHERE id = ?', [id]);
      if (!st || st.is_teacher) throw new Error('El alumno no existe');
      const classes = all(`SELECT c.id, c.name, c.discipline FROM enrollments e JOIN classes c ON c.id = e.class_id
        WHERE e.student_id = ? AND c.active = 1 ORDER BY c.name COLLATE NOCASE`, [id]);
      const sch = all('SELECT * FROM schedules ORDER BY weekday, start_time');
      // Clases que dicta (también figuran en la ficha impresa): como instructor con este legajo y, si la misma persona
      // está cargada aparte como maestro o profesor (p. ej. «Diego González» maestro y «Diego Martin González» alumno),
      // también las de ese registro. Misma persona = mismo apellido y el nombre del maestro/profesor es el comienzo del
      // nombre del alumno (sin tildes ni mayúsculas).
      const starts = (full, part) => (plainText(full) + ' ').startsWith(plainText(part) + ' ');
      const selves = [id, ...all('SELECT id, first_name, last_name FROM students WHERE is_teacher IN (1, 2)')
        .filter((p) => plainText(p.last_name) === plainText(st.last_name) && plainText(p.first_name) && starts(st.first_name, p.first_name)).map((p) => p.id)];
      const teaches = all(`SELECT DISTINCT c.id, c.name, c.discipline FROM class_instructors ci JOIN classes c ON c.id = ci.class_id
        WHERE ci.student_id IN (${selves.map(() => '?').join(', ')}) AND c.active = 1 ORDER BY c.name COLLATE NOCASE`, selves);
      for (const c of [...classes, ...teaches]) c.schedules = sch.filter((x) => x.class_id === c.id);
      const t = api.getTeacher();
      return { ...st, classes, teaches, photo: api.studentPhoto(id), disciplines: api.studentDisciplines(id), school: api.getSettings().schoolName, teacher: t ? `${t.first_name} ${t.last_name}` : '' };
    },
    // Faja actual de cada disciplina (la última aprobada en esa disciplina), por alumno: Map<student_id, [{discipline, rank, date}]>.
    ranksByDiscipline(studentId) {
      const grades = all(`SELECT student_id, discipline, rank, date FROM grades WHERE result = 'aprobado'
        ${studentId ? 'AND student_id = ?' : ''} ORDER BY date DESC, id DESC`, studentId ? [studentId] : []);
      const out = new Map();
      for (const g of grades) {
        if (!out.has(g.student_id)) out.set(g.student_id, []);
        const list = out.get(g.student_id);
        const k = (g.discipline || '').trim().toLowerCase();
        if (!list.some((x) => (x.discipline || '').trim().toLowerCase() === k)) list.push({ discipline: g.discipline || '', rank: g.rank, date: g.date });
      }
      return out;
    },
    // La faja más alta de cada alumno según la escala de Configuración, entre las fajas actuales de sus disciplinas.
    // Las que no están en la escala cuentan por debajo de las que sí; entre ellas gana la más reciente.
    // Como cada disciplina tiene su escala, se compara la posición relativa dentro de su escala (0 = primer nivel, 1 = último).
    topRanks(studentId) {
      const plain = plainText;
      const scales = new Map();
      const level = (discipline, rank) => {
        const k = (discipline || '').toLowerCase();
        if (!scales.has(k)) scales.set(k, api.scaleFor(discipline).map((r) => plain(r.rank)));
        const sc = scales.get(k);
        const i = sc.indexOf(plain(rank));
        return i === -1 ? -1 : (sc.length > 1 ? i / (sc.length - 1) : 1);
      };
      const out = new Map();
      for (const [sid, list] of api.ranksByDiscipline(studentId)) {
        let best = null;
        let bestIdx = -2;
        for (const r of list) { // list viene de la más reciente a la más vieja
          const idx = level(r.discipline, r.rank);
          if (idx > bestIdx) { best = r.rank; bestIdx = idx; }
        }
        out.set(sid, best);
      }
      return out;
    },
    // Datos para el carnet de alumno: datos personales y, por cada disciplina que cursa o en la que tiene graduación,
    // la faja actual (o null si todavía no tiene).
    // Datos para la libreta del alumno: los de la ficha y todos los exámenes rendidos
    // (aprobados, desaprobados y ausentes; los pendientes todavía no se rindieron), más las graduaciones cargadas a mano
    // en el historial (exámenes de antes del sistema). Del más viejo al más nuevo.
    studentBooklet(id) {
      const sheet = api.studentSheet(id);
      // Graduaciones reconocidas: exámenes aprobados y graduaciones del historial (las aprobadas).
      const exams = all(`SELECT e.date, r.discipline, r.rank, r.result, r.cert_number, 'examen' AS source
          FROM exam_registrations r JOIN exams e ON e.id = r.exam_id WHERE r.student_id = ? AND r.result = 'aprobado'
        UNION ALL
        SELECT g.date, g.discipline, g.rank, g.result, NULL, 'historial' FROM grades g
          WHERE g.student_id = ? AND IFNULL(g.result, 'aprobado') = 'aprobado' AND NOT EXISTS (SELECT 1 FROM exam_registrations r WHERE r.grade_id = g.id)
        ORDER BY 1, 2, 3`, [id, id]);
      return { ...sheet, exams, cover: api.bookletCover() };
    },
    studentCard(id) {
      const st = get('SELECT id, first_name, last_name, dni, birth_date, join_date, active, is_teacher FROM students WHERE id = ?', [id]);
      if (!st || st.is_teacher) throw new Error('El alumno no existe');
      const ranks = [...(api.ranksByDiscipline(id).get(id) || [])];
      const enrolled = all(`SELECT DISTINCT TRIM(IFNULL(NULLIF(TRIM(c.discipline), ''), c.name)) AS d FROM enrollments e
        JOIN classes c ON c.id = e.class_id WHERE e.student_id = ? AND c.active = 1`, [id]).map((r) => r.d);
      for (const d of enrolled) {
        if (!ranks.some((r) => r.discipline.trim().toLowerCase() === d.toLowerCase())) ranks.push({ discipline: d, rank: null, date: null });
      }
      ranks.sort((a, b) => a.discipline.localeCompare(b.discipline, 'es'));
      const t = api.getTeacher();
      return { ...st, ranks, school: api.getSettings().schoolName, teacher: t ? `${t.first_name} ${t.last_name}` : '' };
    },

    // Graduación que le toca rendir a un alumno en una disciplina, según la escala de Configuración:
    // la siguiente a su última graduación en esa disciplina, o el primer nivel si todavía no tiene.
    // ---------- Escalas de grados por disciplina ----------
    // Cada disciplina tiene su escala (del primer nivel al último) con un % por nivel:
    //  - primer nivel: % de la cuota (100 por defecto);
    //  - niveles siguientes: % de AUMENTO sobre el valor del último examen rendido (30 por defecto).
    // Se guardan en settings.gradeScales (JSON { disciplina: [{ rank, pct }] }). Una disciplina sin escala propia usa
    // la escala general (settings.ranks) con esos valores por defecto.
    gradeScales() {
      let saved = {};
      try { saved = JSON.parse(api.getSettings().gradeScales || '{}'); } catch { saved = {}; }
      const out = {};
      const names = [...api.listDisciplines(), ...Object.keys(saved)];
      for (const d of names) {
        if (Object.keys(out).some((k) => k.toLowerCase() === d.toLowerCase())) continue;
        out[d] = api.scaleFor(d, saved);
      }
      return out;
    },
    scaleFor(discipline, saved) {
      if (!saved) { try { saved = JSON.parse(api.getSettings().gradeScales || '{}'); } catch { saved = {}; } }
      const key = Object.keys(saved).find((k) => k.trim().toLowerCase() === (discipline || '').trim().toLowerCase());
      const def = (i) => (i === 0 ? FIRST_LEVEL_PCT : STEP_PCT);
      if (key && Array.isArray(saved[key]) && saved[key].length) {
        return saved[key].map((r, i) => ({ rank: String(r.rank).trim(), pct: Number.isFinite(Number(r.pct)) && r.pct !== '' && r.pct !== null ? Number(r.pct) : def(i) }));
      }
      return (api.getSettings().ranks || DEFAULT_RANKS).split('\n').map((r) => r.trim()).filter(Boolean).map((rank, i) => ({ rank, pct: def(i) }));
    },
    saveGradeScales(scales) {
      const clean = {};
      for (const [d, list] of Object.entries(scales || {})) {
        const levels = (list || []).map((r) => ({ rank: String(r.rank || '').trim(), pct: Number(r.pct) })).filter((r) => r.rank);
        const seen = new Set();
        for (const [i, r] of levels.entries()) {
          if (i === 0 && !(r.pct > 0)) throw new Error(`${d}: el porcentaje de «${r.rank}» tiene que ser mayor a cero`);
          if (i > 0 && !(r.pct >= 0)) throw new Error(`${d}: el aumento de «${r.rank}» no puede ser negativo`);
          if (seen.has(r.rank.toLowerCase())) throw new Error(`${d}: la faja «${r.rank}» está repetida`);
          seen.add(r.rank.toLowerCase());
        }
        if (!levels.length) throw new Error(`${d}: la escala tiene que tener al menos un nivel`);
        clean[d] = levels;
      }
      return api.saveSettings({ gradeScales: JSON.stringify(clean) });
    },
    // Costo de rendir una faja de una disciplina en un mes: el % de esa faja sobre la cuota (precio por disciplina) del mes.
    // Costo de rendir una faja:
    //  - primer nivel de la escala: % de la cuota del mes del examen;
    //  - niveles siguientes: el valor del último examen aprobado del alumno en esa disciplina, más el % de aumento del nivel.
    //    Si no hay un examen anterior registrado (fajas cargadas a mano), se encadena desde la cuota: cuota × (1+a1) × (1+a2)…
    // Siempre redondeado al múltiplo de mil más cercano (38.750 → 39.000; 38.432 → 38.000).
    examFeeFor({ discipline, rank, date, student_id, exclude_registration_id }) {
      const plain = plainText;
      const round = (v) => Math.round(v / 1000) * 1000;
      const scale = api.scaleFor(discipline);
      const idx = scale.findIndex((r) => plain(r.rank) === plain(rank));
      const day = date || today();
      const price = api.priceFor(day.slice(0, 7));
      if (idx <= 0) {
        const pct = idx === 0 ? scale[0].pct : 100;
        return { price, pct, base: price, basis: 'cuota', fee: round(price * pct / 100) };
      }
      const pct = scale[idx].pct;
      const prev = student_id ? get(`SELECT IFNULL(r.fee, e.fee) AS fee, e.date FROM exam_registrations r JOIN exams e ON e.id = r.exam_id
        WHERE r.student_id = ? AND LOWER(TRIM(r.discipline)) = LOWER(TRIM(?)) AND r.result = 'aprobado' AND r.id != ? AND e.date <= ?
        ORDER BY e.date DESC, r.id DESC LIMIT 1`, [student_id, discipline || '', exclude_registration_id || 0, day]) : null;
      if (prev && prev.fee > 0) return { price, pct, base: prev.fee, basis: 'examen_anterior', fee: round(prev.fee * (1 + pct / 100)) };
      let v = price * scale[0].pct / 100;
      for (let i = 1; i <= idx; i++) v *= 1 + scale[i].pct / 100;
      return { price, pct, base: null, basis: 'cadena', fee: round(v) };
    },
    // Disciplinas en las que está inscripto un alumno (por sus clases activas).
    studentDisciplines(studentId) {
      const rows = all(`SELECT DISTINCT TRIM(IFNULL(NULLIF(TRIM(c.discipline), ''), c.name)) AS d FROM enrollments e
        JOIN classes c ON c.id = e.class_id WHERE e.student_id = ? AND c.active = 1`, [studentId]);
      const seen = new Map();
      for (const r of rows) if (!seen.has(r.d.toLowerCase())) seen.set(r.d.toLowerCase(), r.d);
      return [...seen.values()].sort((a, b) => a.localeCompare(b, 'es'));
    },

    nextRank({ student_id, discipline }) {
      const plain = plainText;
      const scale = api.scaleFor(discipline).map((r) => r.rank);
      const last = get(`SELECT rank FROM grades WHERE student_id = ? AND result = 'aprobado' AND LOWER(TRIM(IFNULL(discipline, ''))) = LOWER(TRIM(?))
        ORDER BY date DESC, id DESC LIMIT 1`, [student_id, discipline || '']);
      if (!last) return { current: null, suggested: scale[0] || '', reason: 'first' };
      const i = scale.findIndex((r) => plain(r) === plain(last.rank));
      if (i === -1) return { current: last.rank, suggested: '', reason: 'unknown' };
      if (i === scale.length - 1) return { current: last.rank, suggested: '', reason: 'max' };
      return { current: last.rank, suggested: scale[i + 1], reason: 'next' };
    },

    // Disciplinas en las que se le puede registrar una graduación: las que cursa; si está inactivo, cualquiera de la
    // escuela (clases activas o no, escalas de grados y las que ya figuran en su historial).
    gradeDisciplines(studentId) {
      const st = get('SELECT active FROM students WHERE id = ?', [studentId]);
      if (!st || st.active) return { inactive: false, list: api.studentDisciplines(studentId) };
      let scales = {};
      try { scales = JSON.parse(api.getSettings().gradeScales || '{}'); } catch { scales = {}; }
      const names = [
        ...all("SELECT DISTINCT TRIM(IFNULL(NULLIF(TRIM(discipline), ''), name)) AS d FROM classes").map((r) => r.d),
        ...Object.keys(scales),
        ...all('SELECT DISTINCT TRIM(discipline) AS d FROM grades WHERE student_id = ?', [studentId]).map((r) => r.d),
      ];
      const seen = new Map();
      for (const n of names) if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n);
      return { inactive: true, list: [...seen.values()].sort((a, b) => a.localeCompare(b, 'es')) };
    },
    // ---------- Torneos ----------
    // El costo es único por torneo: cada alumno lo paga una sola vez, aunque esté inscripto en internas y en externas.
    // Los pagos se asocian al torneo y al alumno (payments.tournament_id + student_id).
    listTournaments() {
      // host_name: la escuela anfitriona; en los internos, la propia escuela.
      const school = api.getSettings().schoolName || 'Mei Hua';
      return all(`SELECT t.*, (SELECT COUNT(DISTINCT IFNULL('a' || r.student_id, 'e' || r.external_id)) FROM tournament_registrations r WHERE r.tournament_id = t.id) AS registered
        FROM tournaments t ORDER BY t.date DESC, t.id DESC`).map((t) => ({ ...t, host_name: t.kind === 'interno' ? school : t.host }));
    },
    getTournament(id) {
      const t = get('SELECT * FROM tournaments WHERE id = ?', [id]);
      if (!t) throw new Error('El torneo no existe');
      t.host_name = t.kind === 'interno' ? (api.getSettings().schoolName || 'Mei Hua') : t.host;
      // Inscripciones de alumnos y de externos (de otras escuelas, solo en torneos internos).
      t.registrations = all(`SELECT r.id, r.tournament_id, r.student_id, r.external_id, r.age, r.weight, r.style, r.category, r.demo_short, r.demo_long, r.demo_empty, r.demo_special_weapons, r.demo_special_forms, r.compete_tui_shou, r.compete_combat,
          COALESCE(s.first_name, x.first_name) AS first_name, COALESCE(s.last_name, x.last_name) AS last_name, s.student_number, s.birth_date, s.active,
          COALESCE(s.dni, x.dni) AS dni, (r.student_id IS NULL) AS external, x.origin, x.phone, x.email,
          (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.tournament_id = r.tournament_id AND (p.student_id = r.student_id OR p.external_id = r.external_id) AND p.exempt = 0) AS paid,
          (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.tournament_id = r.tournament_id AND (p.student_id = r.student_id OR p.external_id = r.external_id) AND p.exempt = 1) AS exempt
        FROM tournament_registrations r LEFT JOIN students s ON s.id = r.student_id LEFT JOIN seminar_externals x ON x.id = r.external_id
        WHERE r.tournament_id = ? ORDER BY COALESCE(s.last_name, x.last_name) COLLATE NOCASE, COALESCE(s.first_name, x.first_name) COLLATE NOCASE, r.style`, [id]);
      const seen = new Set();
      for (const r of t.registrations) {
        r.fee = t.fee;
        r.due = Math.max(0, t.fee - r.paid - r.exempt);
        const who = r.student_id ? `a${r.student_id}` : `e${r.external_id}`;
        r.first_of_student = !seen.has(who); // el estado de pago se muestra una vez por persona
        seen.add(who);
      }
      return t;
    },
    saveTournament(data) {
      required(data, ['kind', 'date']);
      if (!TOURNAMENT_KINDS.includes(data.kind)) throw new Error('Elegí si el torneo es interno o externo');
      const host = data.kind === 'externo' ? clean(data.host) : null;
      if (data.kind === 'externo' && !host) throw new Error('Indicá qué escuela es anfitriona del torneo');
      const fee = data.fee === '' || data.fee === undefined || data.fee === null ? 0 : Number(data.fee);
      if (!(fee >= 0)) throw new Error('El costo no es válido');
      return tx(() => {
        if (data.id) {
          db.run('UPDATE tournaments SET kind = ?, date = ?, host = ?, fee = ? WHERE id = ?', [data.kind, data.date, host, fee, data.id]);
          db.run('UPDATE payments SET period = ? WHERE tournament_id = ?', [data.date.slice(0, 7), data.id]); // los pagos van al mes de la nueva fecha
          return data.id;
        }
        return run('INSERT INTO tournaments (kind, date, host, fee) VALUES (?, ?, ?, ?)', [data.kind, data.date, host, fee]);
      });
    },
    deleteTournament(id) {
      if (get('SELECT 1 AS x FROM payments WHERE tournament_id = ?', [id])) {
        throw new Error('El torneo tiene pagos registrados. Eliminá primero esas inscripciones (se eliminan sus pagos) si realmente querés eliminarlo.');
      }
      return tx(() => db.run('DELETE FROM tournaments WHERE id = ?', [id]));
    },
    // Datos para el listado imprimible de inscriptos (ordenados por categoría y apellido).
    tournamentSheet(id) {
      const t = api.getTournament(id);
      const order = TOURNAMENT_CATEGORIES;
      t.registrations.sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category)
        || a.last_name.localeCompare(b.last_name, 'es') || a.first_name.localeCompare(b.first_name, 'es'));
      return { ...t, school: api.getSettings().schoolName || 'Mei Hua' };
    },
    // Torneos de un alumno (uno por torneo, aunque tenga dos inscripciones) con lo pagado y lo adeudado.
    tournamentDebts({ student_id, onlyDue = false }) {
      return onlyDueIf(single(tournamentDebtsBy(student_id)), onlyDue);
    },
    // Lo que debe un alumno de un torneo (para el formulario de pago).
    tournamentStudentDebt({ tournament_id, student_id, external_id }) {
      const t = get('SELECT id, kind, date, host, fee FROM tournaments WHERE id = ?', [tournament_id]);
      if (!t) throw new Error('El torneo no existe');
      if (external_id) {
        const x = get('SELECT id AS external_id, first_name, last_name FROM seminar_externals WHERE id = ?', [external_id]);
        if (!x) throw new Error('La persona no existe');
        const p = get(`SELECT IFNULL(SUM(CASE WHEN exempt = 0 THEN amount END), 0) AS paid, IFNULL(SUM(CASE WHEN exempt = 1 THEN amount END), 0) AS exempt
          FROM payments WHERE tournament_id = ? AND external_id = ?`, [t.id, external_id]);
        return { ...x, external: 1, fee: t.fee, paid: p.paid, exempt: p.exempt, due: Math.max(0, t.fee - p.paid - p.exempt), tournament: t };
      }
      const st = get('SELECT id, first_name, last_name, student_number FROM students WHERE id = ?', [student_id]);
      if (!st) throw new Error('El alumno no existe');
      const d = api.tournamentDebts({ student_id }).find((x) => x.id === t.id) || { fee: t.fee, paid: 0, exempt: 0, due: t.fee };
      return { ...st, student_id: st.id, fee: t.fee, paid: d.paid, exempt: d.exempt, due: d.due, tournament: t };
    },
    // Alta o edición de la inscripción de un alumno a un torneo.
    // Un externo (data.external: nombre, apellido, DNI…) solo en torneos internos; se guarda con los externos de seminarios.
    saveTournamentRegistration(data) {
      const tour = get('SELECT kind FROM tournaments WHERE id = ?', [data.tournament_id]);
      if (!tour) throw new Error('El torneo no existe');
      const ext = !data.student_id && (data.external_id || data.external);
      if (ext) {
        if (tour.kind !== 'interno') throw new Error('Solo en los torneos internos se inscriben personas de otras escuelas');
        required(data, ['tournament_id', 'style', 'category']);
      } else {
        required(data, ['tournament_id', 'student_id', 'style', 'category']);
        const st = get('SELECT is_teacher FROM students WHERE id = ?', [data.student_id]);
        if (!st) throw new Error('El alumno no existe');
        if (st.is_teacher) throw new Error('El maestro no se inscribe a torneos');
      }
      const age = Number(data.age);
      if (!Number.isInteger(age) || age < 3 || age > 100) throw new Error('Indicá la edad (en años)');
      if (!TOURNAMENT_STYLES.includes(data.style)) throw new Error('Elegí la disciplina');
      // Tui shou solo en taiji o internas; combate solo en externas. El peso se pide (y se guarda) solo si compite en alguno.
      const tuiShou = data.compete_tui_shou && TUI_SHOU_STYLES.includes(data.style) ? 1 : 0;
      const combat = data.compete_combat && COMBAT_STYLES.includes(data.style) ? 1 : 0;
      if (data.compete_tui_shou && !tuiShou) throw new Error('Tui shou se elige solo con la disciplina taiji o internas');
      if (data.compete_combat && !combat) throw new Error('Combate se elige solo con la disciplina externas');
      const rawWeight = String(data.weight ?? '').trim().replace(',', '.');
      const needsWeight = tuiShou || combat;
      const weight = needsWeight ? Number(rawWeight) : null;
      if (needsWeight && !(rawWeight && weight >= 10 && weight <= 250)) throw new Error(`Indicá el peso en kilos (es obligatorio para ${combat ? 'combate' : 'tui shou'})`);
      if (!TOURNAMENT_CATEGORIES.includes(data.category)) throw new Error('Elegí el tiempo de práctica');
      const vals = [age, weight, data.style, data.category, ...TOURNAMENT_DEMOS.map((k) => (data[k] ? 1 : 0)), tuiShou, combat];
      return tx(() => {
        let externalId = null;
        if (ext) {
          externalId = Number(data.external_id) || null;
          if (data.external && !data.id) externalId = saveExternal(data.external, externalId);
          if (!externalId) throw new Error('Faltan los datos de la persona');
        }
        const dup = externalId
          ? get('SELECT id FROM tournament_registrations WHERE tournament_id = ? AND external_id = ? AND style = ? AND id != ?', [data.tournament_id, externalId, data.style, data.id || 0])
          : get('SELECT id FROM tournament_registrations WHERE tournament_id = ? AND student_id = ? AND style = ? AND id != ?', [data.tournament_id, data.student_id, data.style, data.id || 0]);
        if (dup) throw new Error(`${externalId ? 'Esa persona ya está inscripta' : 'Ese alumno ya está inscripto'} en ${TOURNAMENT_STYLE_LABELS[data.style]} en este torneo (puede inscribirse una vez en cada disciplina)`);
        if (data.id) {
          db.run(`UPDATE tournament_registrations SET age = ?, weight = ?, style = ?, category = ?, ${TOURNAMENT_DEMOS.map((k) => `${k} = ?`).join(', ')},
            compete_tui_shou = ?, compete_combat = ? WHERE id = ?`, [...vals, data.id]);
          return data.id;
        }
        return run(`INSERT INTO tournament_registrations (tournament_id, student_id, external_id, age, weight, style, category, ${TOURNAMENT_DEMOS.join(', ')}, compete_tui_shou, compete_combat)
          VALUES (?, ?, ?, ?, ?, ?, ?, ${TOURNAMENT_DEMOS.map(() => '?').join(', ')}, ?, ?)`, [data.tournament_id, externalId ? null : data.student_id, externalId, ...vals]);
      });
    },
    // Quitar una inscripción. Si era la única del alumno en ese torneo, se borran también sus pagos (la deuda queda anulada).
    deleteTournamentRegistration(id) {
      const r = get('SELECT tournament_id, student_id, external_id FROM tournament_registrations WHERE id = ?', [id]);
      if (!r) return null;
      const col = r.student_id ? 'student_id' : 'external_id';
      const who = r.student_id || r.external_id;
      // los pagos son del torneo (no de cada categoría): se borran solo con la última inscripción de esa persona
      const last = !get(`SELECT 1 AS x FROM tournament_registrations WHERE tournament_id = ? AND ${col} = ? AND id <> ?`, [r.tournament_id, who, id]);
      const snap = snapshot([['tournament_registrations', 'id = ?', [id]], ...(last ? [['payments', `tournament_id = ? AND ${col} = ?`, [r.tournament_id, who]]] : [])]);
      tx(() => {
        db.run('DELETE FROM tournament_registrations WHERE id = ?', [id]);
        if (last) {
          logPaymentDeletes(`tournament_id = ? AND ${col} = ?`, [r.tournament_id, who], 'se eliminó la inscripción al torneo');
          db.run(`DELETE FROM payments WHERE tournament_id = ? AND ${col} = ?`, [r.tournament_id, who]);
        }
      });
      return { undo: keepForUndo(snap) };
    },

    // ---------- Seminarios ----------
    listSeminars() {
      const rows = all(`SELECT s.*,
          (SELECT COUNT(*) FROM seminar_registrations r WHERE r.seminar_id = s.id) AS registered,
          (SELECT COUNT(*) FROM seminar_registrations r WHERE r.seminar_id = s.id AND r.external_id IS NOT NULL) AS externals
        FROM seminars s ORDER BY s.start_date DESC, s.id DESC`);
      for (const r of rows) {
        const days = seminarDays(r);
        r.days = days.length;
        r.complete = days.length && days[days.length - 1] <= today() ? get(`SELECT COUNT(*) AS n FROM seminar_registrations r WHERE r.seminar_id = ?
          AND (SELECT COUNT(*) FROM seminar_attendance a WHERE a.registration_id = r.id AND a.present = 1) = ?`, [r.id, days.length]).n : null;
      }
      return rows;
    },
    // Formas o armas ya usadas (para sugerirlas al cargar un seminario).
    seminarTopics() {
      return all('SELECT DISTINCT topic FROM seminars ORDER BY topic COLLATE NOCASE').map((r) => r.topic);
    },
    // Seminario con sus días y sus inscriptos (alumnos y externos), con el estado de pago y la asistencia de cada uno.
    // complete = estuvo presente todos los días (es quien recibe certificado).
    getSeminar(id) {
      const sem = get('SELECT * FROM seminars WHERE id = ?', [id]);
      if (!sem) throw new Error('El seminario no existe');
      sem.dates = seminarDays(sem);
      sem.registrations = all(`SELECT r.id, r.student_id, r.external_id, r.notes,
          IFNULL(st.first_name, x.first_name) AS first_name, IFNULL(st.last_name, x.last_name) AS last_name,
          IFNULL(st.dni, x.dni) AS dni, IFNULL(st.phone, x.phone) AS phone, IFNULL(st.email, x.email) AS email,
          st.student_number, st.active, x.origin,
          ${SEM_PAID_SQL('r.id')}
        FROM seminar_registrations r LEFT JOIN students st ON st.id = r.student_id LEFT JOIN seminar_externals x ON x.id = r.external_id
        WHERE r.seminar_id = ? ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE`, [id]);
      const att = all(`SELECT a.registration_id, a.date, a.present FROM seminar_attendance a
        JOIN seminar_registrations r ON r.id = a.registration_id WHERE r.seminar_id = ?`, [id]);
      for (const r of sem.registrations) {
        r.external = r.external_id ? 1 : 0;
        r.fee = sem.fee;
        seminarBalance(r, sem.fee, sem.fee_usd);
        r.attendance = {};
        for (const a of att) if (a.registration_id === r.id) r.attendance[a.date] = a.present;
        r.complete = sem.dates.length > 0 && sem.dates.every((d) => r.attendance[d] === 1);
      }
      return sem;
    },
    saveSeminar(data) {
      required(data, ['discipline', 'topic', 'start_date']);
      const d = { ...data, discipline: String(data.discipline).trim(), topic: String(data.topic).trim(),
        end_date: clean(data.end_date) || data.start_date, start_time: clean(data.start_time), end_time: clean(data.end_time) };
      d.hours = Number(String(data.hours ?? '').replace(',', '.'));
      if (!(d.hours > 0)) throw new Error('Indicá la carga horaria (en horas)');
      if (d.end_date < d.start_date) throw new Error('La fecha de fin no puede ser anterior a la de inicio');
      if (seminarDays(d).length > 31) throw new Error('Un seminario no puede durar más de 31 días');
      if (d.start_time && d.end_time && d.end_time <= d.start_time) throw new Error('La hora de fin tiene que ser posterior a la de inicio');
      d.fee = data.fee === '' || data.fee === undefined || data.fee === null ? 0 : Number(data.fee);
      if (!(d.fee >= 0)) throw new Error('El costo no es válido');
      // Equivalente en dólares (opcional): si se carga, cada inscripto puede pagar en pesos o en USD.
      const usd = data.fee_usd === '' || data.fee_usd === undefined || data.fee_usd === null ? null : Number(data.fee_usd);
      if (usd !== null && !(usd > 0)) throw new Error('Indicá el equivalente en dólares (mayor que cero) o desmarcá el pago en USD');
      if (usd !== null && !(d.fee > 0)) throw new Error('Para aceptar dólares, el seminario tiene que tener un costo en pesos');
      d.fee_usd = usd;
      if (d.id && usd === null && get(`SELECT 1 AS x FROM payments WHERE currency = 'USD' AND seminar_registration_id IN
          (SELECT id FROM seminar_registrations WHERE seminar_id = ?)`, [d.id])) {
        throw new Error('Hay pagos de este seminario registrados en dólares: no se puede quitar el equivalente en USD');
      }
      return tx(() => {
        if (d.id) {
          update('seminars', SEMINAR_FIELDS, d.id, d);
          // la asistencia de días que ya no son del seminario (o que pasaron a ser futuros) se borra; los pagos van al nuevo mes
          db.run(`DELETE FROM seminar_attendance WHERE registration_id IN (SELECT id FROM seminar_registrations WHERE seminar_id = ?)
            AND (date < ? OR date > ? OR date > ?)`, [d.id, d.start_date, d.end_date, today()]);
          db.run('UPDATE payments SET period = ? WHERE seminar_registration_id IN (SELECT id FROM seminar_registrations WHERE seminar_id = ?)', [d.start_date.slice(0, 7), d.id]);
          return d.id;
        }
        return insert('seminars', SEMINAR_FIELDS, d);
      });
    },
    deleteSeminar(id) {
      if (get('SELECT 1 AS x FROM payments WHERE seminar_registration_id IN (SELECT id FROM seminar_registrations WHERE seminar_id = ?)', [id])) {
        throw new Error('El seminario tiene pagos registrados. Eliminá primero esas inscripciones (se eliminan sus pagos) si realmente querés eliminarlo.');
      }
      return tx(() => db.run('DELETE FROM seminars WHERE id = ?', [id]));
    },
    // Inscripción de un alumno de la escuela (cualquiera, curse o no la disciplina del seminario).
    registerToSeminar({ seminar_id, student_id }) {
      const st = get('SELECT is_teacher FROM students WHERE id = ?', [student_id]);
      if (!st) throw new Error('El alumno no existe');
      if (st.is_teacher) throw new Error('El maestro no se inscribe a seminarios');
      if (!get('SELECT 1 AS x FROM seminars WHERE id = ?', [seminar_id])) throw new Error('El seminario no existe');
      if (get('SELECT 1 AS x FROM seminar_registrations WHERE seminar_id = ? AND student_id = ?', [seminar_id, student_id])) throw new Error('Ese alumno ya está inscripto en este seminario');
      return tx(() => run('INSERT INTO seminar_registrations (seminar_id, student_id) VALUES (?, ?)', [seminar_id, student_id]));
    },
    // Externos ya cargados (para volver a inscribirlos sin repetir los datos).
    listSeminarExternals() {
      return all('SELECT * FROM seminar_externals ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE');
    },
    // Inscripción de un externo: con external_id reutiliza uno ya cargado (actualizando sus datos); si no, lo crea.
    // Si el DNI coincide con un externo ya cargado, se usa ese; si coincide con un alumno de la escuela, se avisa.
    registerExternalToSeminar({ seminar_id, external }) {
      const x = external || {};
      required(x, ['first_name', 'last_name', 'dni']);
      const dni = normDni(x.dni) || '';
      if (dni.length < 6) throw new Error('El DNI no es válido');
      if (!get('SELECT 1 AS x FROM seminars WHERE id = ?', [seminar_id])) throw new Error('El seminario no existe');
      return tx(() => {
        const id = saveExternal(x, Number(x.id) || null);
        if (get('SELECT 1 AS x FROM seminar_registrations WHERE seminar_id = ? AND external_id = ?', [seminar_id, id])) throw new Error('Esa persona ya está inscripta en este seminario');
        return run('INSERT INTO seminar_registrations (seminar_id, external_id) VALUES (?, ?)', [seminar_id, id]);
      });
    },
    // Quitar una inscripción: se borran también su asistencia y sus pagos (la deuda queda anulada).
    deleteSeminarRegistration(id) {
      const snap = snapshot([['seminar_registrations', 'id = ?', [id]], ['seminar_attendance', 'registration_id = ?', [id]], ['payments', 'seminar_registration_id = ?', [id]]]);
      tx(() => {
        logPaymentDeletes('seminar_registration_id = ?', [id], 'se eliminó la inscripción al seminario');
        db.run('DELETE FROM payments WHERE seminar_registration_id = ?', [id]);
        db.run('DELETE FROM seminar_registrations WHERE id = ?', [id]);
      });
      return { undo: keepForUndo(snap) };
    },
    // present: true / false / null (sin marcar). Solo días del seminario que ya llegaron.
    setSeminarAttendance({ registration_id, date, present }) {
      const r = get(`SELECT s.start_date, s.end_date FROM seminar_registrations r JOIN seminars s ON s.id = r.seminar_id WHERE r.id = ?`, [registration_id]);
      if (!r) throw new Error('La inscripción no existe');
      if (date < r.start_date || date > r.end_date) throw new Error('Esa fecha no es un día del seminario');
      if (date > today()) throw new Error('La asistencia se toma el día del seminario');
      return tx(() => {
        if (present === null || present === undefined) db.run('DELETE FROM seminar_attendance WHERE registration_id = ? AND date = ?', [registration_id, date]);
        else db.run('INSERT OR REPLACE INTO seminar_attendance (registration_id, date, present) VALUES (?, ?, ?)', [registration_id, date, present ? 1 : 0]);
      });
    },
    // Una inscripción con su seminario y su saldo (para el formulario de pago).
    seminarRegistration(id) {
      const r = get('SELECT seminar_id FROM seminar_registrations WHERE id = ?', [id]);
      if (!r) throw new Error('La inscripción al seminario no existe');
      const sem = api.getSeminar(r.seminar_id);
      const reg = sem.registrations.find((x) => x.id === Number(id));
      return { ...reg, seminar: { id: sem.id, discipline: sem.discipline, topic: sem.topic, start_date: sem.start_date, end_date: sem.end_date, fee: sem.fee, fee_usd: sem.fee_usd } };
    },
    // Seminarios de un alumno con lo pagado y lo adeudado (onlyDue: solo los que deben).
    seminarDebts({ student_id, onlyDue = false }) {
      return onlyDueIf(single(seminarDebtsBy(student_id)), onlyDue);
    },
    // Datos para la lista impresa y los certificados.
    seminarSheet({ seminar_id, registration_id }) {
      const sem = api.getSeminar(seminar_id);
      const t = get('SELECT first_name, last_name FROM students WHERE is_teacher = 1 LIMIT 1');
      const people = registration_id ? sem.registrations.filter((r) => r.id === Number(registration_id)) : sem.registrations;
      return { ...sem, people, school: api.getSettings().schoolName || 'Mei Hua', teacher: t ? `${t.first_name} ${t.last_name}` : '' };
    },
    // ---------- Exámenes ----------
    // Disciplinas que se dictan (para elegir qué se rinde).
    listDisciplines() {
      const rows = all(`SELECT DISTINCT TRIM(IFNULL(NULLIF(TRIM(discipline), ''), name)) AS d FROM classes WHERE active = 1`);
      const seen = new Map();
      for (const r of rows) if (!seen.has(r.d.toLowerCase())) seen.set(r.d.toLowerCase(), r.d);
      return [...seen.values()].sort((a, b) => a.localeCompare(b, 'es'));
    },
    // Fechas de exámenes ya tomados en el último año (para cargar graduaciones), de la más reciente a la más vieja.
    recentExamDates() {
      const d = new Date(); d.setFullYear(d.getFullYear() - 1);
      const from = isoDate(d);
      return all('SELECT DISTINCT date FROM exams WHERE date BETWEEN ? AND ? ORDER BY date DESC', [from, today()]).map((r) => r.date);
    },
    listExams() {
      return all(`SELECT e.*,
          (SELECT COUNT(*) FROM exam_registrations r WHERE r.exam_id = e.id) AS registered,
          (SELECT COUNT(*) FROM exam_registrations r WHERE r.exam_id = e.id AND r.result = 'aprobado') AS approved,
          (SELECT COUNT(*) FROM exam_registrations r WHERE r.exam_id = e.id AND r.result = 'pendiente') AS pending
        FROM exams e ORDER BY e.date DESC`);
    },
    // Certificados de examen (se pueden generar antes del examen, para tenerlos impresos).
    // Solo para inscripciones pendientes o aprobadas. Faja negra usa su propio modelo; el resto, el de faja de color.
    // Ambos llevan un número de certificado correlativo (una sola numeración): assign = true lo asigna (al imprimir o guardar en PDF);
    // si no, se muestra el que le tocaría (vista previa), sin gastarlo.
    examCertificates({ exam_id, registration_ids, assign = false }) {
      const e = get('SELECT * FROM exams WHERE id = ?', [exam_id]);
      if (!e) throw new Error('El examen no existe');
      let regs = all(`SELECT r.id, r.student_id, r.discipline, r.rank, r.result, r.cert_number, s.first_name, s.last_name, s.dni, s.birth_date
        FROM exam_registrations r JOIN students s ON s.id = r.student_id WHERE r.exam_id = ?
        ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`, [exam_id]);
      if (Array.isArray(registration_ids) && registration_ids.length) regs = regs.filter((r) => registration_ids.map(Number).includes(r.id));
      regs = regs.filter((r) => r.result === 'pendiente' || r.result === 'aprobado');
      if (!regs.length) throw new Error('No hay certificados para generar: solo se hacen para inscripciones pendientes o aprobadas');
      const [y, m, d] = e.date.split('-').map(Number);
      let next = (get('SELECT MAX(cert_number) AS n FROM exam_registrations').n || 0) + 1;
      const out = regs.map((r) => {
        const black = isBlackBelt(r.rank);
        let number = r.cert_number;
        if (!number) number = next++;
        let age = null;
        if (r.birth_date) {
          const [by, bm, bd] = r.birth_date.split('-').map(Number);
          age = y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
        }
        return { ...r, black, number, provisional: !r.cert_number, age, exam_date: e.date };
      });
      if (assign) {
        tx(() => { for (const c of out) if (c.provisional) db.run('UPDATE exam_registrations SET cert_number = ? WHERE id = ?', [c.number, c.id]); });
        for (const c of out) c.provisional = false;
      }
      return out;
    },
    // Completa el DNI y/o la fecha de nacimiento en la ficha de un alumno (por ejemplo, desde el certificado de examen).
    updateStudentIdentity({ student_id, dni, birth_date }) {
      const st = get('SELECT id FROM students WHERE id = ?', [student_id]);
      if (!st) throw new Error('El alumno no existe');
      const sets = [];
      const params = [];
      if (dni !== undefined && dni !== null && String(dni).trim() !== '') {
        const digits = normDni(dni);
        checkDniFormat(digits);
        const other = get('SELECT first_name, last_name, student_number FROM students WHERE dni = ? AND id != ?', [digits, student_id]);
        if (other) throw new Error(`El DNI ${digits} ya es de ${other.first_name} ${other.last_name} (N.º ${fmtStudentNumber(other.student_number) || '—'}). No puede haber dos alumnos con el mismo DNI.`);
        sets.push('dni = ?'); params.push(digits);
      }
      if (birth_date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(birth_date) || birth_date > today() || birth_date < '1900-01-01') throw new Error('La fecha de nacimiento no es válida');
        sets.push('birth_date = ?'); params.push(birth_date);
      }
      if (!sets.length) throw new Error('Indicá el DNI o la fecha de nacimiento');
      return tx(() => db.run(`UPDATE students SET ${sets.join(', ')} WHERE id = ?`, [...params, student_id]));
    },
    getExam(id) {
      const e = get('SELECT * FROM exams WHERE id = ?', [id]);
      if (!e) throw new Error('El examen no existe');
      e.registrations = api.listRegistrations({ exam_id: id });
      e.evaluators = api.examEvaluators(id);
      return e;
    },
    // Inscripciones a exámenes, con su pago. exam_id filtra por examen; pending deja solo las que esperan resultado.
    listRegistrations({ exam_id, pending = false } = {}) {
      const where = [];
      const params = [];
      if (exam_id) { where.push('r.exam_id = ?'); params.push(exam_id); }
      if (pending) where.push("r.result = 'pendiente'");
      const rows = all(`SELECT r.*, e.date AS exam_date, IFNULL(r.fee, e.fee) AS fee, s.first_name, s.last_name, s.dni, s.active,
          (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.exam_registration_id = r.id AND p.exempt = 0) AS paid,
          (SELECT IFNULL(SUM(p.amount), 0) FROM payments p WHERE p.exam_registration_id = r.id AND p.exempt = 1) AS exempt
        FROM exam_registrations r JOIN exams e ON e.id = r.exam_id JOIN students s ON s.id = r.student_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY e.date DESC, s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE, r.discipline`, params);
      for (const r of rows) r.due = r.exam_date.slice(0, 7) < DEBT_START ? 0 : Math.max(0, r.fee - r.paid - r.exempt);
      return rows;
    },
    saveExam(data) {
      required(data, ['date']);
      const fee = data.fee === undefined || data.fee === '' || data.fee === null ? api.examPriceFor(data.date.slice(0, 7)) : Number(data.fee);
      if (!(fee >= 0)) throw new Error('El costo no es válido');
      // evaluadores (la pantalla siempre los manda): de 2 a 3, sin repetir, instructores o el maestro
      let evaluators = null;
      if (data.evaluator_ids !== undefined) {
        evaluators = [...new Set((data.evaluator_ids || []).map(Number).filter(Boolean))];
        if (evaluators.length < MIN_EVALUATORS || evaluators.length > MAX_EVALUATORS) throw new Error(`Elegí entre ${MIN_EVALUATORS} y ${MAX_EVALUATORS} evaluadores para la mesa del examen`);
        // además de los instructores actuales, se acepta a quien ya era evaluador de este examen (aunque ya no sea instructor)
        const prev = data.id ? api.examEvaluators(data.id).map((x) => x.id) : [];
        const ok = new Set(api.examEvaluatorCandidates({ include: prev }).map((x) => x.id));
        if (evaluators.some((id) => !ok.has(id))) throw new Error('Los evaluadores tienen que ser instructores o el maestro');
      }
      const setEvaluators = (examId) => {
        if (!evaluators) return;
        db.run('DELETE FROM exam_evaluators WHERE exam_id = ?', [examId]);
        evaluators.forEach((sid, i) => db.run('INSERT INTO exam_evaluators (exam_id, student_id, position) VALUES (?, ?, ?)', [examId, sid, i + 1]));
      };
      return tx(() => {
        if (data.id && data.date > today() && get("SELECT 1 AS x FROM exam_registrations WHERE exam_id = ? AND result != 'pendiente'", [data.id])) {
          throw new Error('Este examen ya tiene resultados cargados: no se le puede poner una fecha futura');
        }
        if (data.id) {
          const prev = get('SELECT date FROM exams WHERE id = ?', [data.id]);
          db.run('UPDATE exams SET date = ?, fee = ?, notes = ? WHERE id = ?', [data.date, fee, clean(data.notes), data.id]);
          syncExamSuspensions([prev && prev.date, data.date]);
          db.run('UPDATE grades SET date = ? WHERE id IN (SELECT grade_id FROM exam_registrations WHERE exam_id = ? AND grade_id IS NOT NULL)', [data.date, data.id]);
          // los pagos del examen van al mes de la nueva fecha
          db.run('UPDATE payments SET period = ? WHERE exam_registration_id IN (SELECT id FROM exam_registrations WHERE exam_id = ?)', [data.date.slice(0, 7), data.id]);
          setEvaluators(data.id);
          return data.id;
        }
        const id = run('INSERT INTO exams (date, fee, notes) VALUES (?, ?, ?)', [data.date, fee, clean(data.notes)]);
        syncExamSuspensions([data.date]);
        setEvaluators(id);
        return id;
      });
    },
    // Quienes pueden evaluar: instructores activos y el maestro (include: ids que se muestran igual, p. ej. un evaluador
    // ya elegido que después dejó de ser instructor).
    examEvaluatorCandidates({ include = [] } = {}) {
      const ids = include.map(Number).filter(Boolean);
      return all(`SELECT id, first_name, last_name, master_title, is_teacher FROM students
        WHERE (is_teacher = 1 OR (is_instructor = 1 AND active = 1))${ids.length ? ` OR id IN (${ids.map(() => '?').join(',')})` : ''}
        ORDER BY is_teacher DESC, master_title DESC, last_name COLLATE NOCASE, first_name COLLATE NOCASE`, ids);
    },
    examEvaluators(exam_id) {
      return all(`SELECT s.id, s.first_name, s.last_name, s.master_title FROM exam_evaluators x JOIN students s ON s.id = x.student_id
        WHERE x.exam_id = ? ORDER BY x.position`, [exam_id]);
    },
    // Datos de las planillas del examen: inscriptos ordenados por la faja que rinden y los evaluadores de la mesa.
    examSheet(exam_id) {
      const e = get('SELECT * FROM exams WHERE id = ?', [exam_id]);
      if (!e) throw new Error('El examen no existe');
      const regs = all(`SELECT r.id, r.discipline, r.rank, s.first_name, s.last_name FROM exam_registrations r
        JOIN students s ON s.id = r.student_id WHERE r.exam_id = ?`, [exam_id]);
      return { exam: { ...e, school: api.getSettings().schoolName || 'Mei Hua' }, rows: sortByRank(regs, api.gradeScales()),
        evaluators: api.examEvaluators(exam_id).map((x) => `${x.first_name} ${x.last_name}`) };
    },
    deleteExam(id) {
      if (get('SELECT 1 AS x FROM payments WHERE exam_registration_id IN (SELECT id FROM exam_registrations WHERE exam_id = ?)', [id])) {
        throw new Error('El examen tiene pagos registrados. Borrá primero esos pagos si realmente querés eliminarlo.');
      }
      if (get("SELECT 1 AS x FROM exam_registrations WHERE exam_id = ? AND result = 'aprobado'", [id])) {
        throw new Error('El examen tiene alumnos aprobados. Cambiá esos resultados antes de eliminarlo.');
      }
      const ex = get('SELECT date FROM exams WHERE id = ?', [id]);
      return tx(() => { db.run('DELETE FROM exams WHERE id = ?', [id]); syncExamSuspensions([ex && ex.date]); });
    },
    registerToExam(data) {
      required(data, ['exam_id', 'student_id', 'discipline', 'rank']);
      const st = get('SELECT active, is_teacher FROM students WHERE id = ?', [data.student_id]);
      if (!st || !st.active || st.is_teacher) throw new Error('Solo se pueden inscribir alumnos activos');
      if (!api.studentDisciplines(data.student_id).some((d) => d.toLowerCase() === data.discipline.trim().toLowerCase())) {
        throw new Error(`El alumno no está inscripto en ${data.discipline}: solo puede rendir las disciplinas que cursa`);
      }
      const examDate = get('SELECT date FROM exams WHERE id = ?', [data.exam_id])?.date;
      const fee = api.examFeeFor({ discipline: data.discipline, rank: data.rank, date: examDate, student_id: data.student_id, exclude_registration_id: data.id }).fee;
      const dup = get('SELECT id FROM exam_registrations WHERE exam_id = ? AND student_id = ? AND LOWER(discipline) = LOWER(?) AND id != ?',
        [data.exam_id, data.student_id, data.discipline.trim(), data.id || 0]);
      if (dup) throw new Error('Ese alumno ya está inscripto a este examen en esa disciplina');
      return tx(() => {
        if (data.id) {
          const r = get('SELECT result FROM exam_registrations WHERE id = ?', [data.id]);
          if (r.result === 'aprobado') throw new Error('Ya está aprobado: para cambiar la disciplina o la graduación, primero cambiá el resultado');
          db.run('UPDATE exam_registrations SET discipline = ?, rank = ?, fee = ? WHERE id = ?', [data.discipline.trim(), data.rank.trim(), fee, data.id]);
          return data.id;
        }
        return run('INSERT INTO exam_registrations (exam_id, student_id, discipline, rank, fee) VALUES (?, ?, ?, ?, ?)',
          [data.exam_id, data.student_id, data.discipline.trim(), data.rank.trim(), fee]);
      });
    },
    // Quitar una inscripción borra también lo que depende de ella: la graduación (si había aprobado)
    // y los pagos de ese examen (si quedaran sueltos contarían como pagos de cuota).
    // Devuelven { undo }: el código para deshacer la eliminación con restoreDeleted (ver keepForUndo).
    deleteRegistration(id) {
      const r = get('SELECT grade_id FROM exam_registrations WHERE id = ?', [id]);
      if (!r) return null;
      const snap = snapshot([['grades', 'id = ?', [r.grade_id ?? -1]], ['exam_registrations', 'id = ?', [id]], ['payments', 'exam_registration_id = ?', [id]]]);
      tx(() => {
        logPaymentDeletes('exam_registration_id = ?', [id], 'se eliminó la inscripción al examen');
        db.run('DELETE FROM payments WHERE exam_registration_id = ?', [id]);
        db.run('DELETE FROM exam_registrations WHERE id = ?', [id]);
        if (r.grade_id) db.run('DELETE FROM grades WHERE id = ?', [r.grade_id]);
      });
      return { undo: keepForUndo(snap) };
    },
    // Deshace una eliminación (ver keepForUndo): vuelve a cargar exactamente lo que se borró.
    restoreDeleted(token) {
      const u = undoStore.get(token);
      if (!u) throw new Error('Ya no se puede deshacer');
      tx(() => restoreSnapshot(u.snap));
      undoStore.delete(token);
      return true;
    },
    // Resultado de un examen. Con nota (score, de 1 a 10 con hasta 2 decimales): aprueba con 4 o más y si no, desaprueba.
    // Sin nota: 'pendiente' o 'ausente' (los que no tienen nota). Al aprobar se agrega la graduación al historial del
    // alumno; si se cambia a otro resultado, se quita.
    setExamResult({ id, result, score }) {
      let s = null;
      if (score !== undefined && score !== null && score !== '') {
        s = Number(String(score).replace(',', '.'));
        if (!Number.isFinite(s) || s < 1 || s > 10) throw new Error('La nota va de 1 a 10');
        if (Math.abs(Math.round(s * 100) - s * 100) > 1e-6) throw new Error('La nota admite hasta 2 decimales');
        s = Math.round(s * 100) / 100;
        result = s >= PASSING_SCORE ? 'aprobado' : 'desaprobado';
      } else if (!['pendiente', 'ausente'].includes(result)) {
        throw new Error('Cargá la nota (de 1 a 10) o marcá el resultado como ausente o pendiente');
      }
      const r = get(`SELECT r.*, e.date FROM exam_registrations r JOIN exams e ON e.id = r.exam_id WHERE r.id = ?`, [id]);
      if (!r) throw new Error('La inscripción no existe');
      if (result !== 'pendiente' && r.date > today()) throw new Error('El examen todavía no se tomó: el resultado se carga a partir del día del examen');
      return tx(() => {
        let gradeId = r.grade_id;
        if (result === 'aprobado' && !gradeId) {
          gradeId = run('INSERT INTO grades (student_id, date, discipline, rank, notes) VALUES (?, ?, ?, ?, ?)',
            [r.student_id, r.date, r.discipline, r.rank, 'Examen aprobado']);
        }
        if (result !== 'aprobado' && gradeId) {
          db.run('DELETE FROM grades WHERE id = ?', [gradeId]);
          gradeId = null;
        }
        db.run('UPDATE exam_registrations SET result = ?, score = ?, grade_id = ? WHERE id = ?', [result, s, gradeId, id]);
        return { result, score: s, grade_id: gradeId };
      });
    },

    // ---------- Cuotas ----------
    listFees() {
      return all('SELECT id, from_period, amount, IFNULL(exam_amount, amount) AS exam_amount FROM fees ORDER BY from_period DESC');
    },
    // Precio por examen vigente en un mes (misma regla que priceFor).
    examPriceFor(period) {
      const r = get('SELECT IFNULL(exam_amount, amount) AS v FROM fees WHERE from_period <= ? ORDER BY from_period DESC LIMIT 1', [period])
        || get('SELECT IFNULL(exam_amount, amount) AS v FROM fees ORDER BY from_period LIMIT 1');
      return r ? r.v : 0;
    },
    // amount = precio por disciplina; exam_amount = precio por examen (si no se indica, igual al de la disciplina).
    saveFee({ id, from_period, amount, exam_amount }) {
      if (!/^\d{4}-\d{2}$/.test(from_period || '')) throw new Error('Elegí desde qué mes rige el precio');
      if (!(Number(amount) > 0)) throw new Error('El precio por disciplina tiene que ser mayor a cero');
      const examAmount = exam_amount === undefined || exam_amount === null || exam_amount === '' ? Number(amount) : Number(exam_amount);
      if (!(examAmount > 0)) throw new Error('El precio por examen tiene que ser mayor a cero');
      const dup = get('SELECT id FROM fees WHERE from_period = ? AND id != ?', [from_period, id || 0]);
      if (dup) throw new Error('Ya hay un precio que rige desde ese mes; editalo en lugar de crear otro');
      return tx(() => {
        if (id) { db.run('UPDATE fees SET from_period = ?, amount = ?, exam_amount = ? WHERE id = ?', [from_period, Number(amount), examAmount, id]); return id; }
        return run('INSERT INTO fees (from_period, amount, exam_amount) VALUES (?, ?, ?)', [from_period, Number(amount), examAmount]);
      });
    },
    // Cuota vigente (Configuración › Escuela). Al cambiarla, el precio nuevo rige desde el mes actual:
    // los meses anteriores conservan el precio que tenían (para que no cambie lo que se debía).
    currentFee() {
      return api.priceFor(today().slice(0, 7));
    },
    setCurrentFee(amount) {
      const value = Number(amount);
      if (!(value > 0)) throw new Error('La cuota mensual tiene que ser mayor que cero');
      const now = today().slice(0, 7);
      return tx(() => {
        db.run('DELETE FROM fees WHERE from_period > ?', [now]);
        if (api.priceFor(now) === value) return;
        const prev = get('SELECT amount FROM fees WHERE from_period < ? ORDER BY from_period DESC LIMIT 1', [now]);
        if (prev && prev.amount === value) db.run('DELETE FROM fees WHERE from_period = ?', [now]); // volvió al precio anterior
        else db.run(`INSERT INTO fees (from_period, amount) VALUES (?, ?)
          ON CONFLICT(from_period) DO UPDATE SET amount = excluded.amount, exam_amount = NULL`, [now, value]);
      });
    },
    deleteFee(id) {
      if (get('SELECT COUNT(*) AS n FROM fees').n <= 1) throw new Error('Tiene que quedar al menos un precio cargado');
      return tx(() => db.run('DELETE FROM fees WHERE id = ?', [id]));
    },
    // Precio por disciplina vigente en un mes (el último que rige desde ese mes o antes; si no hay, el más antiguo).
    priceFor(period) {
      const r = get('SELECT amount FROM fees WHERE from_period <= ? ORDER BY from_period DESC LIMIT 1', [period])
        || get('SELECT amount FROM fees ORDER BY from_period LIMIT 1');
      return r ? r.amount : 0;
    },
    // Cuota de un alumno para un mes: una cuota por DISCIPLINA (no por horario) en las que está inscripto,
    // con descuento sobre el total si son dos o más. Se calcula con las inscripciones actuales.
    // Disciplinas que se le cobran ese mes: las clases actuales y las que dejó el día 10 o después
    // (quien deja una clase antes del día 10 no la paga ese mes). Ver feeData / feeOf.
    feeFor({ student_id, period }) {
      return feeOf(student_id, feeData(period, student_id));
    },
    // Estado de cuotas del mes para todos los alumnos activos (sin el maestro) que ya estaban inscriptos ese mes.
    // Exámenes de un alumno que generan deuda (todas las inscripciones salvo las de quien quedó ausente),
    // con lo pagado y lo adeudado. period (YYYY-MM) filtra por el mes del examen; onlyDue deja solo las que deben.
    examDebts({ student_id, period, onlyDue = false }) {
      return onlyDueIf(single(examDebtsBy({ studentId: student_id, period })), onlyDue);
    },
    // Estado del mes para cada alumno: la cuota (amount / paid / due) y los exámenes de ese mes (exam_*),
    // con los totales (total_*). Incluye a los alumnos activos ya inscriptos ese mes y a quienes rindieron examen ese mes.
    // shared (uso interno): datos que no dependen del mes, para reutilizarlos entre meses (ver debtsYear).
    // extras = true: suma también los seminarios (en el mes en que empiezan) y los torneos (en el mes del torneo).
    //   Pesos y dólares van por separado: lo pendiente de un seminario se cuenta en pesos (sem_due, con su
    //   equivalente informativo «o USD» en cada seminario: due_usd); lo cobrado o eximido en USD va a total_usd_*.
    //   Así, en cada moneda: a cobrar = cobrado + exento + falta cobrar. Los externos no figuran (no son alumnos).
    debts({ period, extras = false }, shared = {}) {
      if (period < DEBT_START) {
        const z = { expected: 0, paid: 0, due: 0 };
        return { period, before_start: true, price: api.priceFor(period), rows: [], totals: { ...z, exempt: 0, fees: z, exams: z,
          ...(extras ? { seminars: z, tournaments: z, usd: { expected: 0, paid: 0, exempt: 0 } } : {}) } };
      }
      const students = all(studentsForPeriodSql('s.id, s.first_name, s.last_name, s.phone, s.join_date, s.active', extras), { ':p': period });
      const feeInfo = feeData(period, undefined, shared);
      const examsBy = examDebtsBy({ period });
      // seminarios y torneos de todos los alumnos (se leen una vez y se reutilizan entre los meses de debtsYear)
      if (extras && !shared.seminarsBy) { shared.seminarsBy = seminarDebtsBy(); shared.tournamentsBy = tournamentDebtsBy(); }
      const inMonth = (map, id, dateKey) => (map.get(id) || []).filter((x) => x[dateKey].slice(0, 7) === period);
      const rows = students.map((st) => {
        const joined = (st.join_date || '0000-00') <= `${period}-31`;
        const fee = joined ? feeOf(st.id, feeInfo)
          : { period, disciplines: [], count: 0, price: 0, gross: 0, discount_pct: 0, discount: 0, amount: 0, paid: 0, exempt: 0, due: 0 };
        const exams = examsBy.get(st.id) || [];
        const sumE = (k) => exams.reduce((a, x) => a + x[k], 0);
        const exam = { exam_fee: sumE('fee'), exam_paid: sumE('paid'), exam_exempt: sumE('exempt'), exam_due: sumE('due') };
        const { join_date, ...rest } = st;
        const row = { ...rest, ...fee, exams, ...exam,
          total_amount: fee.amount + exam.exam_fee, total_paid: fee.paid + exam.exam_paid,
          total_exempt: fee.exempt + exam.exam_exempt, total_due: fee.due + exam.exam_due };
        if (!extras) return row;
        const seminars = inMonth(shared.seminarsBy, st.id, 'start_date');
        const tournaments = inMonth(shared.tournamentsBy, st.id, 'date');
        const sumS = (k) => seminars.reduce((a, x) => a + x[k], 0);
        const sumT = (k) => tournaments.reduce((a, x) => a + x[k], 0);
        const ex = {
          seminars, tournaments,
          // pesos: lo cobrado y eximido en pesos más lo que falta (que se expresa en pesos)
          sem_fee: sumS('paid') + sumS('exempt') + sumS('due'), sem_paid: sumS('paid'), sem_exempt: sumS('exempt'), sem_due: sumS('due'),
          // dólares: solo lo cobrado o eximido en USD (no se suma a los pesos)
          sem_usd_fee: sumS('paid_usd') + sumS('exempt_usd'), sem_usd_paid: sumS('paid_usd'), sem_usd_exempt: sumS('exempt_usd'),
          tour_fee: sumT('fee'), tour_paid: sumT('paid'), tour_exempt: sumT('exempt'), tour_due: sumT('due'),
        };
        return { ...row, ...ex,
          total_amount: row.total_amount + ex.sem_fee + ex.tour_fee, total_paid: row.total_paid + ex.sem_paid + ex.tour_paid,
          total_exempt: row.total_exempt + ex.sem_exempt + ex.tour_exempt, total_due: row.total_due + ex.sem_due + ex.tour_due,
          total_usd_amount: ex.sem_usd_fee, total_usd_paid: ex.sem_usd_paid, total_usd_exempt: ex.sem_usd_exempt };
      });
      const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
      return {
        period, price: api.priceFor(period), rows,
        totals: { expected: sum('total_amount'), paid: sum('total_paid'), exempt: sum('total_exempt'), due: sum('total_due'),
          fees: { expected: sum('amount'), paid: sum('paid'), due: sum('due') },
          exams: { expected: sum('exam_fee'), paid: sum('exam_paid'), due: sum('exam_due') },
          ...(extras ? {
            seminars: { expected: sum('sem_fee'), paid: sum('sem_paid'), due: sum('sem_due') },
            tournaments: { expected: sum('tour_fee'), paid: sum('tour_paid'), due: sum('tour_due') },
            usd: { expected: sum('total_usd_amount'), paid: sum('total_usd_paid'), exempt: sum('total_usd_exempt') },
          } : {}) },
      };
    },

    // Estado de pagos SIN montos (para la solapa Pagos): por alumno activo, si la cuota del mes está al día,
    // con pago parcial o pendiente, y si tiene exámenes pendientes de pago. Lo exento cuenta como al día.
    paymentStatus({ period }) {
      const students = all(studentsForPeriodSql(`s.id, s.student_number, s.dni, s.first_name, s.last_name, s.join_date, s.active,
          (SELECT MAX(p.date) FROM payments p WHERE p.student_id = s.id AND p.exempt = 0 AND p.merch_order_id IS NULL) AS last_payment`), { ':p': period });
      const feeInfo = feeData(period);
      const examsBy = examDebtsBy();
      const tournamentsBy = tournamentDebtsBy();
      const seminarsBy = seminarDebtsBy();
      const merchBy = byStudent(api.listMerchOrders({ payment: 'pending' }).filter((o) => o.student_id).map((o) => ({ ...o, owner: o.student_id })));
      const due = (map, id) => onlyDueIf(map.get(id) || [], true);
      return students.map((st) => {
        const f = feeOf(st.id, feeInfo);
        const joined = (st.join_date || '0000-00') <= `${period}-31`;
        const fee_status = !joined || f.before_start || f.count === 0 ? 'sin_cuota'
          : f.fee_exempt && f.paid === 0 ? 'exento'
          : f.due === 0 ? 'al_dia' : (f.paid + f.exempt > 0 ? 'parcial' : 'pendiente');
        const exams = due(examsBy, st.id);
        return {
          id: st.id, student_number: st.student_number, dni: st.dni, first_name: st.first_name, last_name: st.last_name, active: st.active,
          disciplines: f.disciplines, last_payment: st.last_payment, fee_status,
          exams_pending: exams.map((x) => ({ id: x.id, date: x.date, discipline: x.discipline, rank: x.rank })),
          tournaments_pending: due(tournamentsBy, st.id).map((x) => ({ id: x.id, date: x.date, kind: x.kind, host: x.host })),
          seminars_pending: due(seminarsBy, st.id).map((x) => ({ id: x.id, date: x.start_date, discipline: x.discipline, topic: x.topic })),
          merch_pending: (merchBy.get(st.id) || []).map((o) => ({ id: o.id, date: o.date, summary: o.summary })),
        };
      });
    },

    // Cuotas y deudas de todo un año: una fila por alumno con el estado de cada mes.
    // Un mes es null si el alumno todavía no había ingresado; los meses futuros se marcan como tales.
    // extras = true: con seminarios y torneos (ver debts); lo cobrado en USD va aparte (usd_paid, yearTotals.usd).
    debtsYear({ year, extras = false }) {
      const nowPeriod = today().slice(0, 7);
      const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
      const byStudent = new Map();
      const shared = {}; // clases y clases actuales: se leen una vez para los 12 meses
      const totals = months.map((period) => {
        const d = api.debts({ period, extras }, shared);
        for (const r of d.rows) {
          if (!byStudent.has(r.id)) byStudent.set(r.id, { id: r.id, first_name: r.first_name, last_name: r.last_name, active: r.active, months: {} });
          byStudent.get(r.id).months[period] = {
            amount: r.amount, paid: r.paid, due: r.due, count: r.count,
            exam_fee: r.exam_fee, exam_paid: r.exam_paid, exam_due: r.exam_due,
            total_amount: r.total_amount, total_paid: r.total_paid, total_exempt: r.total_exempt, total_due: r.total_due,
            ...(extras ? { sem_fee: r.sem_fee + r.sem_usd_fee, tour_fee: r.tour_fee, usd_paid: r.total_usd_paid } : {}),
          };
        }
        return { period, future: period > nowPeriod, before_start: !!d.before_start, ...d.totals };
      });
      const rows = [...byStudent.values()].sort((a, b) => a.last_name.localeCompare(b.last_name, 'es') || a.first_name.localeCompare(b.first_name, 'es'));
      for (const r of rows) {
        const ms = Object.entries(r.months).filter(([p]) => p <= nowPeriod).map(([, m]) => m);
        r.total = { expected: ms.reduce((a, m) => a + m.total_amount, 0), paid: ms.reduce((a, m) => a + m.total_paid, 0), due: ms.reduce((a, m) => a + m.total_due, 0) };
        if (extras) r.total.usd_paid = ms.reduce((a, m) => a + m.usd_paid, 0);
      }
      const past = totals.filter((t) => !t.future);
      return {
        year, months, rows, totals,
        yearTotals: { expected: past.reduce((a, t) => a + t.expected, 0), paid: past.reduce((a, t) => a + t.paid, 0), due: past.reduce((a, t) => a + t.due, 0),
          ...(extras ? { usd: { expected: past.reduce((a, t) => a + t.usd.expected, 0), paid: past.reduce((a, t) => a + t.usd.paid, 0) } } : {}) },
      };
    },

    // ---------- Reportes ----------
    // Clase en curso según el horario actual o, si no hay ninguna, la próxima (saltea feriados y suspensiones).
    // now: 'YYYY-MM-DDTHH:MM' opcional (para pruebas). Devuelve null si no hay clases con horario.
    currentClass({ now } = {}) {
      const d = now ? new Date(now) : new Date();
      const iso = isoDate;
      const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const sch = all(`SELECT s.class_id, s.weekday, s.start_time, s.end_time, c.name FROM schedules s
        JOIN classes c ON c.id = s.class_id WHERE c.active = 1 ORDER BY s.start_time, c.name COLLATE NOCASE`);
      if (!sch.length) return null;
      for (let i = 0; i <= 60; i++) {
        const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
        const date = iso(day);
        const wd = weekdayOf(day);
        const off = all('SELECT class_id FROM holidays WHERE date = ?', [date]);
        if (off.some((h) => h.class_id === null)) continue;
        const slots = sch.filter((x) => x.weekday === wd && !off.some((h) => h.class_id === x.class_id));
        const pick = i > 0 ? slots[0]
          : slots.find((x) => x.start_time <= hhmm && hhmm < x.end_time) || slots.find((x) => x.start_time > hhmm);
        if (!pick) continue;
        const status = i === 0 && pick.start_time <= hhmm ? 'en_curso' : 'proxima';
        const students = get(`SELECT COUNT(*) AS n FROM enrollments e JOIN students st ON st.id = e.student_id
          WHERE e.class_id = ? AND st.active = 1 AND st.is_teacher = 0`, [pick.class_id]).n;
        return { id: pick.class_id, name: pick.name, date, start_time: pick.start_time, end_time: pick.end_time, status, students, daysAhead: i };
      }
      return null;
    },
    // Clases de un día con su instructor; closed = motivo si ese día no hay clase (feriado o suspensión).
    classesOn(date) {
      const weekday = weekdayOfIso(date);
      const off = all('SELECT class_id, name FROM holidays WHERE date = ?', [date]);
      const schoolOff = off.find((h) => h.class_id === null);
      const classes = all(`SELECT c.id, c.name,
          IFNULL((SELECT GROUP_CONCAT(st.first_name || ' ' || st.last_name, ', ') FROM class_instructors ci
            JOIN students st ON st.id = ci.student_id WHERE ci.class_id = c.id), c.instructor) AS instructor,
          s.start_time, s.end_time FROM schedules s
          JOIN classes c ON c.id = s.class_id WHERE c.active = 1 AND s.weekday = ? ORDER BY s.start_time, c.name COLLATE NOCASE`, [weekday]);
      for (const c of classes) {
        const h = off.find((x) => x.class_id === c.id);
        if (h) c.closed = h.name;
      }
      return { holiday: schoolOff ? schoolOff.name : null, classes };
    },
    // now: 'YYYY-MM-DDTHH:MM' opcional (para pruebas).
    dashboard({ now } = {}) {
      const d = now ? new Date(now) : new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const isoOf = isoDate;
      const date = isoOf(d);
      const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const month = date.slice(0, 7);
      const todayInfo = api.classesOn(date);
      // Próximas clases: las de hoy que todavía no terminaron; si no queda ninguna, las del próximo día con clases.
      let upcoming = { date, daysAhead: 0, classes: todayInfo.holiday ? [] : todayInfo.classes.filter((c) => c.end_time > hhmm) };
      for (let i = 1; i <= 60 && !upcoming.classes.some((c) => !c.closed); i++) {
        const next = isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i));
        const info = api.classesOn(next);
        if (!info.holiday && info.classes.some((c) => !c.closed)) { upcoming = { date: next, daysAhead: i, classes: info.classes }; break; }
      }
      for (const c of upcoming.classes) c.in_progress = upcoming.daysAhead === 0 && c.start_time <= hhmm && hhmm < c.end_time;
      // Carga rápida de asistencia: la clase en curso o, si no hay, la que empieza dentro de los próximos 30 minutos.
      const soon = `${pad(Math.floor((d.getHours() * 60 + d.getMinutes() + 30) / 60))}:${pad((d.getMinutes() + 30) % 60)}`;
      const quick = upcoming.daysAhead === 0
        ? upcoming.classes.find((c) => !c.closed && c.in_progress) || upcoming.classes.find((c) => !c.closed && c.start_time <= soon)
        : null;
      return {
        date,
        holidayToday: todayInfo.holiday,
        activeStudents: get('SELECT COUNT(*) AS n FROM students WHERE active = 1 AND is_teacher = 0').n,
        currentClass: api.currentClass({ now }),
        attendanceClass: quick ? { ...quick, date } : null,
        monthIncome: get(`SELECT IFNULL(SUM(amount),0) AS n FROM payments WHERE exempt = 0 AND merch_order_id IS NULL AND NOT ${FOR_HOST_SQL} AND NOT ${USD_SQL} AND substr(date,1,7) = ?`, [month]).n,
        monthIncomeUsd: get(`SELECT IFNULL(SUM(amount),0) AS n FROM payments WHERE exempt = 0 AND ${USD_SQL} AND substr(date,1,7) = ?`, [month]).n,
        ...(() => { const dd = api.debts({ period: month }); return { unpaid: dd.rows.filter((r) => r.total_due > 0).length, monthDue: dd.totals.due }; })(),
        upcoming,
        birthdays: api.birthdays({ from: date, days: 7 }),
      };
    },
    // Cumpleaños de los alumnos activos (sin profesores). El 29/02 se festeja el 28/02 los años no bisiestos.
    // birthdays: los de los próximos `days` días contando desde `from` (incluido); birthdaysInMonth: los de un mes 'aaaa-mm'.
    birthdays({ from, days = 7 } = {}) {
      from = from || today();
      const [fy, fm, fd] = from.split('-').map(Number);
      const start = Date.UTC(fy, fm - 1, fd);
      const out = [];
      for (const s of birthdayStudents()) {
        const [by, bm, bd] = s.birth_date.split('-').map(Number);
        let y = fy;
        let when = Date.UTC(y, bm - 1, birthdayDay(y, bm, bd));
        if (when < start) { y++; when = Date.UTC(y, bm - 1, birthdayDay(y, bm, bd)); }
        const daysAhead = Math.round((when - start) / 86400000);
        if (daysAhead > days) continue;
        out.push({ ...s, date: new Date(when).toISOString().slice(0, 10), daysAhead, turns: y - by });
      }
      return out.sort((a, b) => a.daysAhead - b.daysAhead || a.last_name.localeCompare(b.last_name, 'es') || a.first_name.localeCompare(b.first_name, 'es'));
    },
    birthdaysInMonth({ month }) {
      const [y, m] = month.split('-').map(Number);
      const out = [];
      for (const s of birthdayStudents()) {
        const [by, bm, bd] = s.birth_date.split('-').map(Number);
        if (bm !== m) continue;
        const day = birthdayDay(y, bm, bd);
        out.push({ ...s, date: `${month}-${String(day).padStart(2, '0')}`, turns: y - by });
      }
      return out.sort((a, b) => a.date.localeCompare(b.date) || a.last_name.localeCompare(b.last_name, 'es') || a.first_name.localeCompare(b.first_name, 'es'));
    },
    incomeByMonth({ year }) {
      // total = pesos; total_usd = dólares (seminarios en USD), por separado. Sin Compras (van aparte de la caja).
      const rows = all(`SELECT substr(date,6,2) AS month,
          SUM(CASE WHEN ${USD_SQL} THEN 0 ELSE amount END) AS total, SUM(CASE WHEN ${USD_SQL} THEN amount ELSE 0 END) AS total_usd, COUNT(*) AS count
        FROM payments WHERE exempt = 0 AND merch_order_id IS NULL AND NOT ${FOR_HOST_SQL} AND substr(date,1,4) = ? GROUP BY month`, [String(year)]);
      return Array.from({ length: 12 }, (_, i) => {
        const m = String(i + 1).padStart(2, '0');
        const r = rows.find((x) => x.month === m);
        return { month: m, total: r ? r.total : 0, total_usd: r ? r.total_usd : 0, count: r ? r.count : 0 };
      });
    },
    // Clases dadas = días con horario de la clase entre las fechas (sin pasar de hoy), salvo feriados/días no
    // laborables o suspensiones de esa clase. No depende de que se haya tomado asistencia.
    attendanceByClass({ from, to }) {
      const end = to < today() ? to : today();
      const classes = all('SELECT id, name, active FROM classes ORDER BY name COLLATE NOCASE');
      const sch = all('SELECT DISTINCT class_id, weekday FROM schedules');
      const off = all('SELECT date, class_id FROM holidays WHERE date BETWEEN ? AND ?', [from, end]);
      const att = all(`SELECT class_id, SUM(CASE WHEN present = 1 THEN 1 ELSE 0 END) AS presents,
          SUM(CASE WHEN present = 0 THEN 1 ELSE 0 END) AS absents, COUNT(DISTINCT date) AS recorded
        FROM attendance WHERE date BETWEEN ? AND ? GROUP BY class_id`, [from, to]);
      const rows = [];
      for (const c of classes) {
        const wds = sch.filter((x) => x.class_id === c.id).map((x) => x.weekday);
        let sessions = 0, suspended = 0;
        if (wds.length && from <= end) {
          for (let dt = new Date(from + 'T00:00:00'); ; dt.setDate(dt.getDate() + 1)) {
            const date = isoDate(dt);
            if (date > end) break;
            if (!wds.includes(weekdayOf(dt))) continue;
            if (off.some((h) => h.date === date && (h.class_id === null || h.class_id === c.id))) suspended++;
            else sessions++;
          }
        }
        const a = att.find((x) => x.class_id === c.id) || { presents: 0, absents: 0, recorded: 0 };
        if (!c.active && !a.recorded) continue; // clases dadas de baja: solo si tienen asistencia en el período
        rows.push({ id: c.id, name: c.name, sessions, suspended, presents: a.presents, absents: a.absents, recorded: a.recorded });
      }
      return rows;
    },
  };

  // Feriados oficiales: cada año se carga una sola vez (si después se borra alguno, no vuelve).
  if (seed) {
    const loaded = (api.getSettings().holidayYears || '').split(',').filter(Boolean);
    const pendingYears = Object.keys(OFFICIAL_HOLIDAYS).filter((y) => !loaded.includes(y));
    if (pendingYears.length) {
      tx(() => {
        for (const y of pendingYears) {
          for (const [date, name] of OFFICIAL_HOLIDAYS[y]) {
            db.run(`INSERT OR IGNORE INTO holidays (date, class_id, name, kind, source) VALUES (?, NULL, ?, 'feriado', 'oficial')`, [date, name]);
          }
        }
        db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['holidayYears', [...loaded, ...pendingYears].join(',')]);
      });
    }
  }

  if (isNew && seed) {
    for (const c of SEED_CLASSES) {
      api.saveClass({
        name: c.name, discipline: c.discipline, level: c.level,
        schedules: c.days.map((weekday) => ({ weekday, start_time: c.start, end_time: addMinutes(c.start, SEED_MINUTES) })),
      });
    }
  }

  // Instructor por defecto de Mei Hua: Diego González. Se carga una sola vez (también en bases ya existentes):
  // si ya existe un alumno con ese nombre se lo marca como instructor, si no se lo crea; se lo asigna a las clases
  // activas que todavía no tienen instructor y queda como instructor por defecto para las clases nuevas.
  if (seed && !api.getSettings().defaultInstructorSeeded) {
    tx(() => {
      const plain = (x) => (x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
      const found = all('SELECT id, first_name, last_name FROM students')
        .find((st) => plain(st.first_name) === DEFAULT_INSTRUCTOR.first && plain(st.last_name) === DEFAULT_INSTRUCTOR.last);
      const diegoId = found ? found.id
        : run('INSERT INTO students (first_name, last_name, join_date, is_instructor, is_teacher) VALUES (?, ?, ?, 1, 1)', ['Diego', 'González', today()]);
      db.run('UPDATE students SET is_instructor = 1 WHERE id = ?', [diegoId]);
      db.run(`INSERT INTO class_instructors (class_id, student_id)
        SELECT c.id, ? FROM classes c WHERE c.active = 1 AND NOT EXISTS (SELECT 1 FROM class_instructors ci WHERE ci.class_id = c.id)`, [diegoId]);
      for (const [k, v] of [['defaultInstructorId', diegoId], ['defaultInstructorSeeded', '1']]) {
        db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [k, String(v)]);
      }
    });
  }

  // Diego González es el maestro, no un alumno (una sola vez, también para bases donde ya se lo había cargado como alumno).
  if (seed && !api.getSettings().teacherSeeded) {
    tx(() => {
      const id = Number(api.getSettings().defaultInstructorId) || 0;
      const t = get('SELECT id FROM students WHERE id = ?', [id]);
      if (t) {
        db.run('UPDATE students SET is_teacher = 1, is_instructor = 1, active = 1, leave_date = NULL, leave_reason = NULL WHERE id = ?', [t.id]);
        db.run('DELETE FROM enrollments WHERE student_id = ?', [t.id]); // no cursa: no genera cuota ni asistencia
      }
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('teacherSeeded', '1')");
    });
  }
  // Precio inicial de la cuota por disciplina.
  if (seed && !api.getSettings().feesSeeded) {
    tx(() => {
      if (!get('SELECT COUNT(*) AS n FROM fees').n) db.run('INSERT INTO fees (from_period, amount) VALUES (?, ?)', [INITIAL_FEE.from, INITIAL_FEE.amount]);
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('feesSeeded', '1')");
    });
  }

  // Al abrir: activo = inscripto en alguna clase activa (corrige datos cargados antes de esta regla).
  const enrolledSql = 'EXISTS (SELECT 1 FROM enrollments e JOIN classes c ON c.id = e.class_id WHERE e.student_id = s.id AND c.active = 1)';
  if (get(`SELECT COUNT(*) AS n FROM students s WHERE (s.is_teacher = 0 AND s.active != (CASE WHEN ${enrolledSql} THEN 1 ELSE 0 END))
      OR (s.is_teacher >= 1 AND s.active = 0)`).n) {
    tx(syncAllActive);
  }
  // Una sola vez: suspensiones de la tarde para los exámenes ya cargados.
  if (seed && !api.getSettings().examSuspensions) {
    tx(() => {
      syncExamSuspensions(all('SELECT date FROM exams').map((r) => r.date));
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('examSuspensions', '1')");
    });
  }

  return {
    api,
    exportTo(dest) { commitToDisk(); fs.copyFileSync(filePath, dest); },
    close() { for (const st of statements.values()) st.free(); statements.clear(); db.close(); },
  };
}

// Resumen de un archivo de base (para mostrar antes de restaurar una copia): cantidades y fechas más recientes.
// Lee una copia en memoria: no modifica el archivo.
async function summarizeFile(file) {
  const wasmBinary = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
  const SQL = await initSqlJs({ wasmBinary });
  const d = new SQL.Database(fs.readFileSync(file));
  const one = (sql) => { try { const r = d.exec(sql); return r.length ? r[0].values[0][0] : null; } catch { return null; } };
  try {
    return {
      students: one('SELECT COUNT(*) FROM students WHERE IFNULL(is_teacher, 0) = 0'),
      activeStudents: one('SELECT COUNT(*) FROM students WHERE IFNULL(is_teacher, 0) = 0 AND active = 1'),
      payments: one('SELECT COUNT(*) FROM payments'),
      lastPayment: one('SELECT MAX(date) FROM payments'),
      lastAttendance: one('SELECT MAX(date) FROM attendance'),
    };
  } finally { d.close(); }
}

module.exports = { openDatabase, today, summarizeFile };
