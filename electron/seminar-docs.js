const { fmtStudentNumber } = require('./search');
// Documentos imprimibles de un seminario (hojas A4):
//  - Lista de inscriptos: una fila por persona, con casilleros para firmar la asistencia de cada día.
//  - Certificados de asistencia: uno por hoja (A4 apaisada), para quienes estuvieron presentes todos los días.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} de ${MONTHS[m - 1]} de ${y}`; };
// Fecha de hoy en hora local (toISOString usa la hora universal: de noche daría el día siguiente).
const todayText = () => new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const hoursText = (h) => `${String(h).replace('.', ',')} ${Number(h) === 1 ? 'hora' : 'horas'}`;

// «el 5 de diciembre de 2026» o «del 5 al 6 de diciembre de 2026» / «del 30 de noviembre al 1 de diciembre de 2026».
function datesText(sem) {
  if (sem.start_date === sem.end_date) return `el ${longDate(sem.start_date)}`;
  const [y1, m1, d1] = sem.start_date.split('-').map(Number);
  const [y2, m2] = sem.end_date.split('-').map(Number);
  if (y1 === y2 && m1 === m2) return `del ${d1} al ${longDate(sem.end_date)}`;
  if (y1 === y2) return `del ${d1} de ${MONTHS[m1 - 1]} al ${longDate(sem.end_date)}`;
  return `del ${longDate(sem.start_date)} al ${longDate(sem.end_date)}`;
}

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', 'Noto Sans', Arial, sans-serif; color: #1f2328; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
`;

function seminarListHtml(sem, logo) {
  const days = sem.dates;
  const time = sem.start_time ? ` · ${sem.start_time}${sem.end_time ? '–' + sem.end_time : ''} h` : '';
  const rows = sem.people.map((p, i) => `<tr>
      <td class="n">${i + 1}</td>
      <td><b>${esc(p.last_name)}, ${esc(p.first_name)}</b>${p.external ? `<div class="ext">Externo${p.origin ? ' · ' + esc(p.origin) : ''}</div>` : (p.student_number ? `<div class="ext">Alumno N.º ${fmtStudentNumber(p.student_number)}</div>` : '')}</td>
      <td class="dni">${esc(p.dni || '')}</td>
      <td class="pay">${p.fee === 0 ? 'Sin costo' : p.due === 0 ? 'Pagado' : p.paid + p.exempt > 0 ? 'Pago parcial' : 'Pendiente'}</td>
      ${days.map(() => '<td class="sign"></td>').join('')}
    </tr>`).join('');
  const empty = Array.from({ length: Math.max(3, 18 - sem.people.length) }, () => `<tr class="blank"><td class="n"></td><td></td><td></td><td></td>${days.map(() => '<td class="sign"></td>').join('')}</tr>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Lista de inscriptos</title><style>
    @page { size: A4; margin: 12mm 12mm 14mm; }
    ${BASE_CSS}
    .top { display: flex; align-items: center; gap: 4mm; border-bottom: 0.5mm solid #cd0001; padding-bottom: 2.5mm; margin-bottom: 4mm; }
    .top img { width: 15mm; height: 15mm; }
    .top h1 { font-size: 14pt; color: #cd0001; }
    .top .sub { font-size: 9.5pt; color: #374151; margin-top: 0.8mm; }
    .top .meta { margin-left: auto; text-align: right; font-size: 8.5pt; color: #374151; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; font-size: 9pt; }
    th { text-align: left; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .2mm; color: #6b7280; border-bottom: 0.4mm solid #9ca3af; padding: 1.5mm 2mm; }
    td { border-bottom: 0.25mm solid #d1d5db; padding: 2mm; vertical-align: middle; height: 9.5mm; }
    tr { page-break-inside: avoid; }
    .n { width: 7mm; color: #6b7280; text-align: right; }
    .dni { width: 24mm; }
    .pay { width: 24mm; font-size: 8pt; color: #374151; }
    .sign { width: ${days.length > 3 ? 18 : 30}mm; border-left: 0.25mm solid #d1d5db; }
    .ext { font-size: 7.5pt; color: #6b7280; margin-top: 0.5mm; }
    thead { display: table-header-group; }
    @media screen { body { padding: 12mm; } }
    .foot { margin-top: 4mm; font-size: 8pt; color: #6b7280; }
  </style></head><body>
    <div class="top"><img src="${logo}" alt="">
      <div><h1>Seminario de ${esc(sem.discipline)} — ${esc(sem.topic)}</h1>
        <div class="sub">${esc(datesText(sem))}${esc(time)} · ${esc(hoursText(sem.hours))}</div></div>
      <div class="meta">${esc(sem.school)}<br>Lista de inscriptos<br>${sem.people.length} ${sem.people.length === 1 ? 'persona' : 'personas'}</div>
    </div>
    <table><thead><tr><th class="n">#</th><th>Nombre</th><th class="dni">DNI</th><th class="pay">Pago</th>
      ${days.map((d) => `<th class="sign">Firma ${days.length > 1 ? fmt(d).slice(0, 5) : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows}${empty}</tbody></table>
    <p class="foot">Impresa el ${todayText()}. Las filas en blanco son para quienes se inscriban en el momento (después hay que cargarlos en la app).</p>
  </body></html>`;
}

function certificatePage(sem, p, logo, firma) {
  return `<section class="cert">
    <div class="frame">
      <img class="logo" src="${logo}" alt="">
      <div class="school">${esc(sem.school)} · Escuela de Kung Fu</div>
      <h1>Certificado de asistencia</h1>
      <p class="lead">Se certifica que</p>
      <p class="name">${esc(p.first_name)} ${esc(p.last_name)}</p>
      ${p.dni ? `<p class="dni">DNI ${esc(p.dni)}</p>` : ''}
      <p class="body">asistió al seminario de <b>${esc(sem.discipline)}</b> — <b>${esc(sem.topic)}</b>,
        dictado ${esc(datesText(sem))}, con una carga horaria de <b>${esc(hoursText(sem.hours))}</b>.</p>
      <div class="sign">
        ${firma ? `<img src="${firma}" alt="">` : ''}
        <div class="line"></div>
        <div class="who">${esc(sem.teacher || '')}</div>
        <div class="role">Maestro</div>
      </div>
      <div class="date">${esc(longDate(sem.end_date))}</div>
    </div>
  </section>`;
}

function seminarCertificatesHtml(sem, logo, firma) {
  const people = sem.people.filter((p) => p.complete);
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Certificados de asistencia</title><style>
    @page { size: A4 landscape; margin: 0; }
    ${BASE_CSS}
    .cert { width: 297mm; height: 210mm; padding: 12mm; page-break-after: always; }
    .cert:last-child { page-break-after: auto; }
    .frame { height: 100%; border: 1.2mm solid #cd0001; outline: 0.4mm solid #cd0001; outline-offset: -3mm; text-align: center;
      padding: 12mm 28mm 10mm; position: relative; display: flex; flex-direction: column; align-items: center; }
    .logo { width: 26mm; height: 26mm; }
    .school { font-size: 10pt; letter-spacing: .6mm; text-transform: uppercase; color: #6b7280; margin-top: 2mm; }
    h1 { font-size: 30pt; color: #cd0001; margin: 5mm 0 6mm; font-weight: 700; letter-spacing: .3mm; }
    .lead { font-size: 13pt; color: #374151; }
    .name { font-size: 26pt; font-weight: 700; margin: 3mm 0 1mm; border-bottom: 0.4mm solid #d1d5db; padding: 0 12mm 1.5mm; }
    .dni { font-size: 10.5pt; color: #6b7280; }
    .body { font-size: 13.5pt; line-height: 1.6; margin-top: 6mm; max-width: 200mm; }
    .sign { margin-top: auto; width: 70mm; position: relative; padding-top: 16mm; }
    .sign img { position: absolute; left: 50%; bottom: 9mm; transform: translateX(-50%); height: 22mm; }
    .line { border-top: 0.35mm solid #1f2328; }
    .who { font-size: 11pt; font-weight: 600; margin-top: 1.5mm; text-transform: capitalize; }
    .role { font-size: 9pt; color: #6b7280; }
    .date { position: absolute; right: 16mm; bottom: 12mm; font-size: 9.5pt; color: #6b7280; }
  </style></head><body>
    ${people.map((p) => certificatePage(sem, p, logo, firma)).join('')}
  </body></html>`;
}

module.exports = { seminarListHtml, seminarCertificatesHtml, datesText };

// ---------- Torneos ----------
const STYLE = { internas: 'Internas', externas: 'Externas', taiji: 'Taiji' };
const CATEGORY = { inicial: 'Inicial / promocional (0–6 meses)', basico: 'Básico (6 meses–1,5 años)', intermedio: 'Intermedio (1,5–4 años)', avanzado: 'Avanzado (4+ años)', superior: 'Superior', profesores: 'Profesores' };
const CATEGORY_SHORT = { inicial: 'Inicial', basico: 'Básico', intermedio: 'Intermedio', avanzado: 'Avanzado', superior: 'Superior', profesores: 'Profesores' };
const DEMO_COLS = [['compete_tui_shou', 'Tui shou'], ['compete_combat', 'Combate'], ['demo_short', 'Arma corta'], ['demo_long', 'Arma larga'], ['demo_empty', 'Mano vacía'], ['demo_special_weapons', 'Armas especiales'], ['demo_special_forms', 'Formas especiales']];
const WEEKDAY = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

// Listado de inscriptos de un torneo (A4 apaisada), agrupado por categoría.
function tournamentListHtml(t, logo) {
  const regs = t.registrations;
  const tick = (v) => (v ? '✓' : '');
  let lastCat = null;
  const rows = regs.map((r, i) => {
    const head = r.category !== lastCat ? `<tr class="cat"><td colspan="14">${esc(CATEGORY[r.category] || r.category)} · ${regs.filter((x) => x.category === r.category).length}</td></tr>` : '';
    lastCat = r.category;
    return `${head}<tr>
      <td class="n">${i + 1}</td>
      <td><b>${esc(r.last_name)}, ${esc(r.first_name)}</b></td>
      <td>${esc(r.dni || '')}</td>
      <td class="r">${r.age}</td>
      <td class="r">${(r.compete_tui_shou || r.compete_combat) && r.weight !== null && r.weight !== undefined ? `${String(r.weight).replace('.', ',')} kg` : ''}</td>
      <td>${esc(STYLE[r.style] || r.style)}</td>
      <td>${esc(CATEGORY_SHORT[r.category] || r.category)}</td>
      ${DEMO_COLS.map(([k]) => `<td class="c">${tick(r[k])}</td>`).join('')}
    </tr>`;
  }).join('');
  const d = new Date(t.date + 'T12:00:00');
  const count = (k) => regs.filter((r) => r[k]).length;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Inscriptos al torneo</title><style>
    @page { size: A4 landscape; margin: 11mm 12mm 12mm; }
    ${BASE_CSS}
    @media screen { body { padding: 11mm 12mm; } }
    .top { display: flex; align-items: center; gap: 4mm; border-bottom: 0.5mm solid #cd0001; padding-bottom: 2.5mm; margin-bottom: 4mm; }
    .top img { width: 15mm; height: 15mm; }
    .top h1 { font-size: 14pt; color: #cd0001; }
    .top .sub { font-size: 9.5pt; color: #374151; margin-top: 0.8mm; }
    .top .meta { margin-left: auto; text-align: right; font-size: 8.5pt; color: #374151; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; font-size: 9pt; }
    thead { display: table-header-group; }
    th { text-align: left; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .2mm; color: #6b7280; border-bottom: 0.4mm solid #9ca3af; padding: 1.5mm 2mm; }
    td { border-bottom: 0.25mm solid #d1d5db; padding: 1.8mm 2mm; }
    tr { page-break-inside: avoid; }
    tr.cat td { background: #f3f4f6; font-weight: 700; font-size: 8.5pt; color: #cd0001; text-transform: uppercase; letter-spacing: .3mm; border-bottom: 0.3mm solid #d1d5db; }
    .n { width: 7mm; color: #6b7280; text-align: right; }
    .r { text-align: right; } .c { text-align: center; }
    th.c, th.r { text-align: center; } th.r { text-align: right; }
    .demo { width: 14mm; font-size: 6.5pt; }
    .foot { margin-top: 4mm; font-size: 8pt; color: #6b7280; }
    .empty { padding: 10mm; text-align: center; color: #6b7280; }
  </style></head><body>
    <div class="top"><img src="${logo}" alt="">
      <div><h1>Torneo ${esc(t.kind)} — ${esc(t.host_name || '')}</h1>
        <div class="sub">${WEEKDAY[d.getDay()]} ${esc(longDate(t.date))} · Escuela anfitriona: ${esc(t.host_name || '')}</div></div>
      <div class="meta">${esc(t.school)}<br>Listado de inscriptos<br>${(() => { const n = new Set(regs.map((r) => r.student_id)).size; return `${n} ${n === 1 ? 'competidor' : 'competidores'}${n !== regs.length ? ` · ${regs.length} inscripciones` : ''}`; })()}</div>
    </div>
    ${regs.length === 0 ? '<p class="empty">Todavía no hay inscriptos.</p>' : `<table><thead><tr>
      <th class="n">#</th><th>Apellido y nombre</th><th>DNI</th><th class="r">Edad</th><th class="r">Peso</th>
      <th>Disciplina</th><th>Tiempo de práctica</th>${DEMO_COLS.map(([, l]) => `<th class="c demo">${l}</th>`).join('')}
    </tr></thead><tbody>${rows}</tbody></table>
    <p class="foot">Tui shou, combate y demostraciones: ${DEMO_COLS.map(([k, l]) => `${l.toLowerCase()} ${count(k)}`).join(' · ')}. Peso: solo para tui shou y combate. Impreso el ${todayText()}.</p>`}
  </body></html>`;
}

module.exports.tournamentListHtml = tournamentListHtml;
