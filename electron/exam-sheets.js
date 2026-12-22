// Planillas imprimibles de un examen (hojas A4):
//  - Lista de inscriptos: ordenada por la faja que rinde (de menor a mayor según la escala de cada disciplina), con el
//    orden de inscripción, nombre, apellido, disciplina, faja y un casillero para tildar la asistencia.
//  - Planilla para los evaluadores: una hoja por evaluador (la mesa tiene de 2 a 3). Cada hoja nombra a todos los
//    evaluadores de la mesa con un casillero para marcar de quién es; abajo, las mismas personas que la lista, en el
//    mismo orden, con casilleros vacíos para completar a mano (básicos, forma 1, forma 2, armas, aplicaciones, combate y
//    puntaje), el resumen: inscriptos (completo), presentes y aprobados (a mano), y una firma por evaluador.
//  - blanks: renglones vacíos al final de las dos planillas, para quienes rinden sin estar inscriptos en el sistema
//    (se completan a mano). Con blanks se pueden imprimir aunque el examen no tenga inscriptos.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const longDate = (iso) => { const d = new Date(iso + 'T00:00:00'); return `${WEEKDAYS[d.getDay()]} ${d.getDate()} de ${MONTHS[d.getMonth()]} de ${d.getFullYear()}`; };
const todayText = () => new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

// Ordena las inscripciones por la faja que rinden: el nivel (posición en la escala de su disciplina, de menor a mayor);
// a igual nivel, por disciplina y después por orden de inscripción. Una faja que no está en la escala va al final.
// regs: [{ id, discipline, rank, ... }] (id = orden de inscripción); scales: { disciplina: [{ rank }] }.
function sortByRank(regs, scales) {
  const order = [...regs].sort((a, b) => a.id - b.id);
  const inscription = new Map(order.map((r, i) => [r.id, i + 1]));
  const level = (r) => {
    const key = Object.keys(scales).find((k) => norm(k) === norm(r.discipline));
    const i = key ? scales[key].findIndex((x) => norm(x.rank) === norm(r.rank)) : -1;
    return i === -1 ? Infinity : i;
  };
  return order.map((r) => ({ ...r, order: inscription.get(r.id), level: level(r) }))
    .sort((a, b) => a.level - b.level || norm(a.discipline).localeCompare(norm(b.discipline)) || a.order - b.order);
}

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', 'Noto Sans', Arial, sans-serif; color: #1f2328; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .top { display: flex; align-items: center; gap: 4mm; border-bottom: 0.5mm solid #cd0001; padding-bottom: 2.5mm; margin-bottom: 4mm; }
  .top img { width: 15mm; height: 15mm; }
  .top h1 { font-size: 14pt; color: #cd0001; }
  .top .sub { font-size: 9.5pt; color: #374151; margin-top: 0.8mm; }
  .top .meta { margin-left: auto; text-align: right; font-size: 8.5pt; color: #374151; line-height: 1.5; white-space: nowrap; flex-shrink: 0; } /* el nombre de la escuela nunca se parte, aunque el subtítulo sea largo */
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  th { text-align: left; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .2mm; color: #6b7280; border-bottom: 0.4mm solid #9ca3af; padding: 1.5mm 2mm; }
  td { border-bottom: 0.25mm solid #d1d5db; padding: 2mm; vertical-align: middle; }
  tr { page-break-inside: avoid; }
  thead { display: table-header-group; }
  .foot { margin-top: 4mm; font-size: 8pt; color: #6b7280; }
  @media screen { body { padding: 12mm; } }
`;

// Renglones vacíos para completar a mano (como mucho 200).
const blankRows = (n) => Array.from({ length: Math.max(0, Math.min(200, Math.floor(Number(n) || 0))) }, () => ({ blank: true }));
// Con espacios para completar a mano no se imprime ninguna cantidad arriba a la derecha: cuántos rinden se sabe recién
// el día del examen. Sin espacios, va la cantidad de inscriptos.
const countText = (count, blanks) => (blanks ? '' : `<br>${count} ${count === 1 ? 'inscripto' : 'inscriptos'}`);

function header(exam, title, logo, count, blanks = 0) {
  return `<div class="top"><img src="${logo}" alt="">
      <div><h1>Examen del ${esc(longDate(exam.date))}</h1>
        <div class="sub">${esc(title)}${exam.notes ? ' · ' + esc(exam.notes) : ''}</div></div>
      <div class="meta">${esc(exam.school)}${countText(count, blanks)}</div>
    </div>`;
}

// rows: salida de sortByRank (con first_name, last_name, discipline, rank, order).
function examListHtml(exam, rows, logo, blanks = 0) {
  let lastLevel = null;
  const extra = blankRows(blanks);
  const body = rows.map((r) => {
    const sep = lastLevel !== null && r.level !== lastLevel ? ' class="new-level"' : ''; // línea más marcada al cambiar de nivel
    lastLevel = r.level;
    return `<tr${sep}><td class="n">${r.order}</td><td><b>${esc(r.first_name)}</b></td><td><b>${esc(r.last_name)}</b></td>
      <td>${esc(r.discipline)}</td><td>${esc(r.rank)}</td><td class="att"><span class="chk"></span></td></tr>`;
  }).join('') + extra.map((_, i) => `<tr${i === 0 && rows.length ? ' class="new-level"' : ''}><td class="n"></td><td></td><td></td><td></td><td></td>
      <td class="att"><span class="chk"></span></td></tr>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Inscriptos al examen</title><style>
    @page { size: A4; margin: 12mm 12mm 14mm; }
    ${BASE_CSS}
    td { height: 8.5mm; }
    .n { width: 16mm; text-align: center; color: #374151; }
    tr.new-level td { border-top: 0.5mm solid #6b7280; }
    .att { width: 22mm; text-align: center; }
    .chk { display: inline-block; width: 5mm; height: 5mm; border: 0.35mm solid #374151; border-radius: 0.6mm; vertical-align: middle; }
  </style></head><body>
    ${header(exam, 'Lista de inscriptos', logo, rows.length, extra.length)}
    <table><thead><tr><th class="n">Orden de<br>inscripción</th><th>Nombre</th><th>Apellido</th><th>Disciplina</th><th>Faja que rinde</th><th class="att">Asistencia</th></tr></thead>
      <tbody>${body}</tbody></table>
    <p class="foot">Impresa el ${todayText()}.</p>
  </body></html>`;
}

const SCORE_COLS = ['Básicos', 'Forma 1', 'Forma 2', 'Armas', 'Aplicaciones', 'Combate'];
// Cada planilla entra entera en su hoja A4 apaisada (nunca se corta entre dos hojas) y cada evaluador tiene su propia
// hoja aunque dos planillas cortas entraran juntas. Los renglones miden 9,5 mm y, si hace falta, se achican hasta 8 mm
// (nunca menos, para poder escribir a mano); si aun así no entran, la planilla sigue en otra hoja del mismo evaluador.
// Medidas en mm (medidas con el navegador, con 2 mm de resguardo): alto útil de la hoja (210 − márgenes 10 y 12) y lo
// que ocupa lo que no son renglones. Los evaluadores firman todas las hojas; el resumen (inscriptos, presentes y
// aprobados) va solo en la última.
const EVAL_PAGE = { usable: 188, fixedLast: 73, fixedMid: 63, rowMax: 9.5, rowMin: 8 };
const evalCapacity = (last) => Math.floor((EVAL_PAGE.usable - (last ? EVAL_PAGE.fixedLast : EVAL_PAGE.fixedMid)) / EVAL_PAGE.rowMin);
// Alto de renglón para n renglones en una hoja (la última lleva resumen y firmas).
function evalRow(n, last = true) {
  const { usable, fixedLast, fixedMid, rowMax, rowMin } = EVAL_PAGE;
  const room = usable - (last ? fixedLast : fixedMid);
  return Number(Math.min(rowMax, Math.max(rowMin, room / Math.max(n, 1))).toFixed(2));
}
// Reparte los inscriptos en la menor cantidad de hojas, parejas: la última (con firmas) entra menos que las anteriores.
function evalPages(rows) {
  const capLast = evalCapacity(true); const capMid = evalCapacity(false);
  let k = 1;
  while (rows.length > capMid * (k - 1) + capLast) k++;
  if (k === 1) return [rows];
  const last = Math.min(capLast, Math.ceil(rows.length / k));
  const rest = rows.length - last;
  const out = [];
  for (let i = 0, from = 0; i < k - 1; i++) { const m = Math.ceil((rest - from) / (k - 1 - i)); out.push(rows.slice(from, from + m)); from += m; }
  out.push(rows.slice(rest));
  return out;
}

// evaluators: los 2 o 3 evaluadores de la mesa (nombres). Se emite una hoja por evaluador; en cada una figuran todos y
// queda marcado el casillero del evaluador al que le corresponde esa hoja. only: índice de un evaluador para imprimir
// solo su hoja (sin only, todas juntas).
function evaluatorSheetHtml(exam, rows, logo, evaluators, only = null, blanks = 0) {
  const extra = blankRows(blanks);
  const parts = evalPages([...rows, ...extra]);
  const row = (r) => `<tr><td class="name">${r.blank ? '' : esc(r.first_name)}</td><td class="name">${r.blank ? '' : esc(r.last_name)}</td>
      ${SCORE_COLS.map(() => '<td class="box"></td>').join('')}<td class="box total"></td></tr>`;
  const page = (mine, part, k) => {
    const last = k === parts.length - 1;
    return `<section class="sheet" style="--row:${evalRow(part.length, last)}mm">
    ${header(exam, `Planilla de evaluación${parts.length > 1 ? ` · hoja ${k + 1} de ${parts.length}` : ''}`, logo, rows.length, extra.length)}
    <div class="evals"><span class="evals-label">Evaluadores de la mesa</span>
      ${evaluators.map((e, i) => `<span class="ev"><span class="chk${i === mine ? ' on' : ''}">${i === mine ? '✓' : ''}</span>${esc(e)}</span>`).join('')}
    </div>
    <table><thead><tr><th class="nm">Nombre</th><th class="nm">Apellido</th>${SCORE_COLS.map((c) => `<th class="c">${c}</th>`).join('')}<th class="c">Puntaje</th></tr></thead>
      <tbody>${part.map(row).join('')}</tbody></table>
    ${last ? `<div class="summary">
      <span>Cantidad de inscriptos: ${extra.length ? '<i></i>' : `<b>${rows.length}</b>`}</span>
      <!-- con espacios a mano, cuántos rinden se sabe recién el día del examen: se completa a mano -->
      <span>Cantidad de presentes: <i></i></span>
      <span>Cantidad de aprobados: <i></i></span>
    </div>` : ''}
    <div class="signs">${evaluators.map((e) => `<div class="sign"><div class="line"></div><b>${esc(e)}</b><span>Firma del evaluador</span></div>`).join('')}</div>
  </section>`;
  };
  const who = only === null || only === undefined ? evaluators.map((_, i) => i) : [Number(only)];
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Planillas de evaluación</title><style>
    @page { size: A4 landscape; margin: 10mm 10mm 12mm; }
    ${BASE_CSS}
    /* cada planilla en su hoja, entera: nunca dos planillas en la misma hoja ni una planilla partida en dos */
    .sheet { break-inside: avoid; page-break-inside: avoid; }
    .sheet + .sheet { page-break-before: always; break-before: page; }
    /* en pantalla, cada hoja A4 apaisada se ve como un papel aparte (igual que impresa) */
    @media screen {
      body { padding: 8mm 0; background: #e5e7eb; }
      .sheet { width: 297mm; min-height: 210mm; margin: 0 auto 8mm; padding: 10mm 10mm 12mm; background: #fff; box-shadow: 0 1mm 4mm rgba(0,0,0,.18); }
    }
    .evals { display: flex; align-items: center; gap: 8mm; font-size: 10pt; margin: -1mm 0 4mm; }
    .evals-label { font-size: 7.5pt; text-transform: uppercase; letter-spacing: .2mm; color: #6b7280; font-weight: 600; }
    .ev { display: inline-flex; align-items: center; gap: 2mm; }
    .chk { display: inline-flex; align-items: center; justify-content: center; width: 4.5mm; height: 4.5mm; border: 0.35mm solid #374151; border-radius: 0.6mm; font-size: 9pt; font-weight: 700; line-height: 1; }
    .chk.on { background: #1f2328; color: #fff; }
    table { table-layout: fixed; }
    td { height: var(--row, 9.5mm); padding-top: 0; padding-bottom: 0; }
    th.nm { width: 36mm; }
    .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    th.c { text-align: center; letter-spacing: 0; padding-left: .5mm; padding-right: .5mm; } /* «Aplicaciones» entra sin pisar a «Combate» */
    .box { border-left: 0.25mm solid #d1d5db; }
    .total { border-left: 0.5mm solid #6b7280; background: #f9fafb; }
    .summary { display: flex; gap: 14mm; margin-top: 5mm; font-size: 10pt; }
    .summary i { display: inline-block; width: 20mm; border-bottom: 0.3mm solid #374151; vertical-align: bottom; }
    .signs { display: flex; gap: 16mm; margin-top: 14mm; }
    .sign { flex: 1; max-width: 80mm; text-align: center; font-size: 9.5pt; }
    .sign .line { border-top: 0.3mm solid #1f2328; margin-bottom: 1.5mm; }
    .sign span { display: block; font-size: 7.5pt; color: #6b7280; margin-top: 0.5mm; }
  </style></head><body>
    ${who.flatMap((i) => parts.map((part, k) => page(i, part, k))).join('')}
  </body></html>`;
}

module.exports = { sortByRank, examListHtml, evaluatorSheetHtml, evalRow, evalPages, evalCapacity, EVAL_PAGE };
