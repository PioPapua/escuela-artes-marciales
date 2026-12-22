const { fmtStudentNumber } = require('./search');
// Libreta del alumno, tamaño A6 de bolsillo (105 × 148 mm), como la libreta en papel de la escuela. Dos partes, porque la
// tapa va en papel más grueso:
//  - Tapa y contratapa (part 'tapa'): una media hoja A4 (contratapa a la izquierda, tapa a la derecha) para imprimir de un
//    solo lado, cortar y doblar al medio. Reproducen el diseño impreso de la escuela (sin fondo: se imprimen sobre una
//    hoja de color): tapa con «MEI HUA / Núcleo Central» (centrado entre el marco y la línea de abajo, sin el recuadro del original), «Artes Marciales Chinas Tradicionales», el logo y
//    «ESCUELA DE KUNG FU»; contratapa con «功夫» en rojo y los datos de la escuela. Por dentro quedan en blanco.
//  - Hojas interiores (part 'interior', papel común): siempre 8 páginas, una sola hoja A4 en doble faz.
//    Página 1 = datos del alumno (foto, documento, nacimiento, nacionalidad, dirección, ingreso) y, abajo, el lugar para
//    la firma del maestro (a mano), con «Shifu Diego Martín González» debajo.
//    Páginas 2 y 3 = «Graduaciones reconocidas»: faja y fecha (las aprobadas, ya impresas, y renglones en blanco).
//    Páginas 4 a 8 = «Curriculum de formas»: forma y fecha, renglones en blanco para completar a mano.
//    Cada alumno tiene una sola libreta para siempre: no lleva datos que cambian (faja actual, disciplinas, edad), ni
//    teléfono, email o contacto de emergencia.
// Vista previa (preview): la libreta armada, en orden de lectura (con el interior de la tapa en blanco).
// Para imprimir las hojas interiores: cada cara de una hoja A4 tiene dos «medias hojas» (arriba y abajo, de 210 × 148,5 mm)
//  con dos páginas A6 cada una. Se imprime en doble faz (girando por el borde largo), se corta cada hoja al medio, se
//  encastran las medias hojas (cada una dentro de la anterior), se ponen dentro de la tapa doblada y se abrocha. Ver impose().

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const ROWS_PER_PAGE = 12; // renglones por página (graduaciones y formas)
const PAGES = 8; // una sola hoja A4 en doble faz
const GRAD_PAGES = 2; // páginas 2 y 3
const MASTER_SIGN = 'Shifu Diego Martín González';

// Siempre 8 páginas (una hoja). Se mantiene la función por compatibilidad con el armado.
function pageCount() { return PAGES; }

// Armado para imprimir: para cada hoja A4, qué página va en cada lugar (números de página desde 1).
// Media hoja k (k = 0 es la de afuera): frente [izq, der] = [N − 2k, 1 + 2k]; dorso [izq, der] = [2 + 2k, N − 1 − 2k].
// La hoja A4 j lleva las medias hojas 2j (arriba) y 2j + 1 (abajo), en el frente y en el dorso.
function impose(n) {
  if (n % 8) throw new Error('La cantidad de páginas tiene que ser múltiplo de 8');
  const half = (k) => ({ front: [n - 2 * k, 1 + 2 * k], back: [2 + 2 * k, n - 1 - 2 * k] });
  const sheets = [];
  for (let j = 0; j < n / 8; j++) {
    const top = half(2 * j); const bottom = half(2 * j + 1);
    sheets.push({ front: [top.front, bottom.front], back: [top.back, bottom.back] });
  }
  return sheets;
}

const CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', 'Noto Sans', Arial, sans-serif; color: #1f2328; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .a6 { width: 105mm; height: 148.5mm; padding: 7mm 7mm 6mm; position: relative; display: flex; flex-direction: column; overflow: hidden; background: #fff; }
  .pno { position: absolute; bottom: 3mm; left: 0; right: 0; text-align: center; font-size: 6pt; color: #9ca3af; }
  /* tapa */
  .school { font-size: 11pt; font-weight: 700; color: #cd0001; letter-spacing: .2mm; }
  .kind { font-size: 6.2pt; text-transform: uppercase; letter-spacing: .4mm; color: #6b7280; margin-top: .4mm; }
  .who { display: flex; gap: 3mm; margin-top: 3.2mm; align-items: flex-start; }
  .who-text { flex: 1; min-width: 0; }
  .name { font-size: 11.5pt; font-weight: 700; line-height: 1.15; }
  .num { font-size: 7pt; color: #6b7280; margin-top: .8mm; }
  .num b { color: #1f2328; font-size: 8pt; }
  .photo { width: 22mm; height: 22mm; flex: none; border: 0.25mm solid #9ca3af; overflow: hidden; background: #f3f4f6; }
  .photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .photo.empty { display: flex; align-items: center; justify-content: center; font-size: 5.5pt; color: #9ca3af; text-align: center; }
  h3 { font-size: 6.3pt; text-transform: uppercase; letter-spacing: .3mm; color: #cd0001; margin: 3mm 0 1mm; }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 1mm 3mm; }
  .f { border-bottom: 0.2mm solid #d1d5db; padding-bottom: .4mm; min-width: 0; }
  .f.wide { grid-column: 1 / -1; }
  .fl { display: block; font-size: 5pt; text-transform: uppercase; letter-spacing: .2mm; color: #6b7280; }
  .fv { display: block; font-size: 7.2pt; min-height: 3mm; overflow-wrap: anywhere; }
  /* firmas (al pie de la página de datos): la del maestro va impresa, apenas superpuesta con la línea */
  .signs { margin-top: auto; margin-bottom: 6mm; display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; }
  .sg { text-align: center; font-size: 5.6pt; color: #6b7280; display: flex; flex-direction: column; }
  .sl { height: 12mm; border-bottom: 0.25mm solid #1f2328; margin-bottom: .8mm; position: relative; }
  .sl img { position: absolute; left: 50%; bottom: -2.5mm; transform: translateX(-50%); height: 15mm; }
  .sg .role { font-size: 5pt; }
  /* página de datos: letra más grande para que los datos ocupen la página (las firmas quedan al pie) */
  .data .who { margin-top: 4mm; gap: 4mm; }
  .data .name { font-size: 14pt; }
  .data .given { font-size: 12.5pt; line-height: 1.2; margin-top: .6mm; }
  .data .num { font-size: 8.5pt; margin-top: 1.2mm; }
  .data .num b { font-size: 10pt; }
  .data .photo { width: 28mm; height: 28mm; }
  .data .photo.empty { font-size: 7pt; }
  .data h3 { font-size: 7.5pt; margin: 6mm 0 2.5mm; }
  .data .fields { gap: 3.5mm 4mm; }
  .data .f { padding-bottom: .8mm; }
  .data .fl { font-size: 6.2pt; margin-bottom: .6mm; }
  .data .fv { font-size: 10pt; min-height: 4.5mm; line-height: 1.3; }
  /* páginas de exámenes */
  .ex-title { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 0.4mm solid #cd0001; padding-bottom: 1.2mm; margin-bottom: 1.2mm; }
  .ex-title b { font-size: 8.5pt; color: #cd0001; text-transform: uppercase; letter-spacing: .3mm; }
  .ex-title span { font-size: 6pt; color: #6b7280; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th { font-size: 5pt; text-transform: uppercase; letter-spacing: .2mm; color: #6b7280; font-weight: 600; text-align: left; padding: 0 .8mm 1mm; }
  td { height: 13.8mm; border-top: 0.25mm solid #9ca3af; padding: .8mm; vertical-align: top; font-size: 7pt; line-height: 1.25; }
  tr:last-child td { border-bottom: 0.25mm solid #9ca3af; }
  /* líneas divisorias entre todas las columnas de la tabla */
  td + td, th + th { border-left: 0.25mm solid #9ca3af; }
  .c-date { width: 17mm; } .c-res { width: 17mm; } .c-sign { width: 25mm; }
  .record .c-date { width: 24mm; }
  .record td { height: var(--row, 9.2mm); vertical-align: middle; font-size: 7.5pt; }
  .record td .muted { font-size: 6pt; }
  /* una sola firma (la del maestro, a mano), centrada */
  .signs-one { grid-template-columns: 1fr; justify-items: center; }
  .signs-one .sg { width: 55mm; }
  .sg-name { font-size: 6.4pt; color: #1f2328; }
  .disc { font-weight: 600; }
  .muted { color: #6b7280; font-size: 5.6pt; }
  .res-desaprobado, .res-ausente { color: #6b7280; }
  /* tapa y contratapa: el diseño impreso de la escuela, sin fondo (se imprimen sobre una hoja de color; no se pinta
     ningún fondo ni relleno blanco). Medidas tomadas del original. Marco doble alrededor de las dos caras y una línea
     roja en el doblez. */
  .a6.cover, .a6.back { padding: 0; background: transparent; color: #000; font-family: 'Times New Roman', Times, 'Liberation Serif', serif; }
  .frame { position: absolute; inset: 3.5mm; border: 0.3mm solid #000; }
  .frame::after { content: ''; position: absolute; inset: 0.6mm; border: 0.3mm solid #000; }
  .cover .frame { left: 0; border-left: 0; } .cover .frame::after { left: 0; border-left: 0; }
  .back .frame { right: 0; border-right: 0; } .back .frame::after { right: 0; border-right: 0; }
  .fold { position: absolute; left: 0; top: 3.5mm; bottom: 3.5mm; border-left: 0.3mm solid #cd0001; }
  .cv { position: absolute; left: 0; right: 0; text-align: center; white-space: nowrap; }
  .cover .cv { right: 3.8mm; } /* centrados entre el doblez y el marco, como en el original */
  .bookman { font-family: 'Mei Hua Bookman', 'Bookman Old Style', Georgia, serif; font-weight: 700; -webkit-text-stroke: 0.25mm #000; letter-spacing: .15mm; }
  .c-title { top: 14mm; font-size: 28.6pt; line-height: 1; }
  .c-style { top: 25.9mm; font: 700 16.5pt Arial, 'Liberation Sans', sans-serif; }
  .c-arts { top: 41.8mm; font-size: 17.5pt; text-shadow: 0.2mm 0.2mm 0 #9a9a9a; }
  .c-logo { position: absolute; left: 50%; top: 59.3mm; width: 64mm; height: 64mm; transform: translateX(-50%); }
  .c-school { top: 133.2mm; font-size: 19.2pt; }
  .b-kungfu { position: absolute; left: 50%; top: 12.7mm; width: 51mm; height: 95.5mm; transform: translateX(-50%); }
  .b-name { top: 114.6mm; font-size: 12.5pt; font-weight: 700; }
  .b-data { top: 121.8mm; font-size: 11pt; line-height: 4.7mm; }
  .b-mail { font-size: 12.6pt; }
`;

// Página 1: datos de la ficha y faja actual por disciplina.
// Tapa y contratapa: iguales para todos los alumnos (sin nombre ni número), con el diseño de la escuela.
const fs = require('fs');
const path = require('path');
const asset = (f) => fs.readFileSync(path.join(__dirname, 'booklet', f));
let assets = null;
const coverAssets = () => (assets ||= {
  kungfu: 'data:image/svg+xml;base64,' + asset('kungfu.svg').toString('base64'),
  font: `@font-face { font-family: 'Mei Hua Bookman'; font-weight: 700; src: url(data:font/otf;base64,${asset('URWBookman-Demi.otf').toString('base64')}) format('opentype'); }`,
});

function coverPage(st, logo) {
  return `<section class="a6 cover"><div class="frame"></div><div class="fold"></div>
    <div class="cv bookman c-title">MEI HUA</div>
    <div class="cv c-style">Núcleo Central</div>
    <div class="cv c-arts">Artes Marciales Chinas Tradicionales</div>
    <img class="c-logo" src="${logo}" alt="">
    <div class="cv bookman c-school">ESCUELA DE KUNG FU</div>
  </section>`;
}

function backPage(st, logo) {
  return `<section class="a6 back"><div class="frame"></div>
    <img class="b-kungfu" src="${coverAssets().kungfu}" alt="功夫">
    <div class="cv b-name">Escuela MEI HUA de Kung Fu Tradicional.</div>
    <div class="cv b-data">Calle 11 nº1413&nbsp; entre 61 y 62 - La Plata - CP: 1900 - Bs As<br>ARGENTINA<br>Tel:(54) 221 15 6097027<br><span class="b-mail">Mail: diegokungfu2009@hotmail.com</span></div>
  </section>`;
}


// Página 1 de las hojas (la primera al abrir la libreta): datos del alumno y firmas.
function dataPage(st, n, firma) {
  const f = (label, value, wide) => `<div class="f${wide ? ' wide' : ''}"><span class="fl">${label}</span><span class="fv">${value ? esc(value) : ''}</span></div>`;
  return `<section class="a6 data">
    <div class="ex-title"><b>Datos del alumno</b></div>
    <div class="who">
      <div class="who-text"><div class="name">${esc(st.last_name)}</div><div class="given">${esc(st.first_name)}</div><div class="num">Alumno N.º <b>${esc(fmtStudentNumber(st.student_number ?? st.id))}</b></div></div>
      ${st.photo ? `<div class="photo"><img src="${st.photo}" alt=""></div>` : '<div class="photo empty">Foto<br>4 × 4</div>'}
    </div>
    <h3>Datos personales</h3>
    <div class="fields">
      ${f('DNI', st.dni)}
      ${f('Fecha de nacimiento', fmt(st.birth_date))}
      ${f('Nacionalidad', st.nationality)}
      ${f('Fecha de ingreso', fmt(st.join_date))}
      ${f('Dirección', st.address, true)}
    </div>
    <div class="signs signs-one">
      <div class="sg"><div class="sl"></div><span class="sg-name">${MASTER_SIGN}</span></div>
    </div>
    <div class="pno">1 / ${n}</div>
  </section>`;
}

// Página de registro (graduaciones o formas): tabla de dos columnas con renglones; los que no tienen dato quedan en
// blanco para completar a mano. Si hubiera más graduaciones que renglones, los renglones se achican para que entren.
function recordPage({ title, first, rows, rowsPerPage, pageNo, n, logo }) {
  const cells = Array.from({ length: rowsPerPage }, (_, i) => rows[i]
    ? `<tr><td><b>${esc(rows[i].rank)}</b>${rows[i].discipline ? ` <span class="muted">${esc(rows[i].discipline)}</span>` : ''}</td><td>${fmt(rows[i].date)}</td></tr>`
    : '<tr><td></td><td></td></tr>');
  const h = Math.min(9.2, 110 / rowsPerPage).toFixed(2);
  return `<section class="a6 exams">
    <div class="ex-title"><b>${title}</b></div>
    <table class="record"><colgroup><col><col class="c-date"></colgroup>
      <thead><tr><th>${first}</th><th>Fecha</th></tr></thead>
      <tbody style="--row:${h}mm">${cells.join('')}</tbody></table>
    <div class="pno">${pageNo} / ${n}</div>
  </section>`;
}


// Todas las páginas, en orden (índice 0 = página 1).
// Páginas interiores, en orden (índice 0 = página 1).
function interiorPages(st, logo, firma) {
  const grads = st.exams || []; // graduaciones reconocidas (aprobadas), de la más vieja a la más nueva
  const n = PAGES;
  const per = Math.max(ROWS_PER_PAGE, Math.ceil(grads.length / GRAD_PAGES));
  const pages = [dataPage(st, n, firma)];
  for (let k = 0; k < GRAD_PAGES; k++) {
    pages.push(recordPage({ title: 'Graduaciones reconocidas', first: 'Faja', rows: grads.slice(k * per, (k + 1) * per), rowsPerPage: per, pageNo: k + 2, n, logo }));
  }
  for (let p = GRAD_PAGES + 2; p <= n; p++) pages.push(recordPage({ title: 'Curriculum de formas', first: 'Formas', rows: [], rowsPerPage: ROWS_PER_PAGE, pageNo: p, n, logo }));
  return pages;
}

const SHEET_CSS = `
    @page { size: A4; margin: 0; }
    .sheet { width: 210mm; height: 297mm; display: flex; flex-direction: column; position: relative; page-break-after: always; }
    .sheet:last-child { page-break-after: auto; }
    .half { width: 210mm; height: 148.5mm; display: flex; position: relative; }
    /* marcas: línea de corte (al medio de la hoja) y de doblez (al medio de cada media hoja), solo en los bordes */
    .cut { position: absolute; left: 0; right: 0; top: 148.5mm; border-top: 0.2mm dashed #c0c4cc; }
    .half::before, .half::after { content: ''; position: absolute; left: 105mm; width: 0; height: 3mm; border-left: 0.2mm solid #c0c4cc; }
    .half::before { top: 0; } .half::after { bottom: 0; }
    .half.empty::before, .half.empty::after { display: none; }
`;

// part: 'interior' (hojas interiores, doble faz) o 'tapa' (tapa y contratapa, papel grueso, de un solo lado).
// firma: ya no se usa (la libreta se firma a mano); se acepta por compatibilidad.
function bookletHtml(st, logo, { preview = false, part = 'interior', firma = null } = {}) {
  const pages = interiorPages(st, logo, firma);
  const n = pages.length;
  const cover = coverPage(st, logo); const back = backPage(st, logo);
  const title = `<title>Libreta - ${esc(st.last_name)} ${esc(st.first_name)}</title>`;
  if (preview) {
    // En la pantalla, la libreta armada: tapa sola; al abrirla, el interior de la tapa (en blanco) y la página 1; las
    // páginas de a dos; la última junto al interior de la contratapa; y la contratapa sola.
    // La app muestra una doble página por vez (DocPreview elige cuál con un estilo agregado: no hay scripts en el marco).
    const inside = '<section class="a6 inside-cover"></section>';
    const spreads = [[cover], [inside, pages[0]]];
    for (let i = 1; i < n - 1; i += 2) spreads.push([pages[i], pages[i + 1]]);
    spreads.push([pages[n - 1], inside], [back]);
    return `<!doctype html><html lang="es"><head><meta charset="utf-8">${title}<style>${coverAssets().font}${CSS}
      html, body { height: 100%; }
      body { background: #e5e7eb; display: flex; align-items: center; justify-content: center; overflow: hidden; }
      .spread { display: flex; justify-content: center; gap: 0; }
      .spread .a6 { box-shadow: 0 1mm 4mm rgba(0,0,0,.18); }
      .spread .a6 + .a6 { border-left: 0.3mm solid #e5e7eb; }
      .inside-cover { background: #f4f2ee; } /* interior de la tapa (papel grueso, sin imprimir) */
      .spread .a6.cover, .spread .a6.back { background: #fff; } /* en pantalla, como papel; impresas no llevan fondo */
    </style></head><body>${spreads.map((s) => `<div class="spread">${s.join('')}</div>`).join('')}</body></html>`;
  }
  if (part === 'tapa') {
    // Una sola cara: arriba, contratapa y tapa juntas (al doblar, la tapa queda adelante); abajo, nada.
    return `<!doctype html><html lang="es"><head><meta charset="utf-8">${title}<style>${coverAssets().font}${CSS}${SHEET_CSS}</style></head><body>
      <div class="sheet"><div class="half">${back}${cover}</div><div class="cut"></div><div class="half empty"></div></div></body></html>`;
  }
  const sheets = impose(n);
  const half = ([l, r]) => `<div class="half">${pages[l - 1]}${pages[r - 1]}</div>`;
  const side = (halves, isBack) => `<div class="sheet${isBack ? ' sheet-back' : ''}">${half(halves[0])}<div class="cut"></div>${half(halves[1])}</div>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">${title}<style>${CSS}${SHEET_CSS}</style></head><body>${sheets.map((s) => side(s.front) + side(s.back, true)).join('')}</body></html>`;
}

module.exports = { bookletHtml, impose, pageCount, ROWS_PER_PAGE };
