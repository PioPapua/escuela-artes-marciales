// Certificados de examen sobre los modelos de la escuela (imágenes en electron/certs), en A4 apaisada.
//  - Faja de color: el modelo está limpio (se le borraron los datos de ejemplo con assets-src/certificados/
//    limpiar-faja-color.py) y se escriben el nombre, la faja, el estilo, la fecha del examen y el número de certificado.
//  - Faja negra: se escriben los datos sobre las líneas de puntos (en chino y en castellano) y el N° de certificado
//    debajo del recuadro de la foto. El modelo se editó con assets-src/certificados/limpiar-faja-negra.py
//    (sin el maestro del centro: ese lugar queda para un sello; a la derecha: Prof. Santiago Assad).
// Las posiciones están en píxeles de los modelos originales (w × h; se convierten a % de la hoja). Las imágenes de
// electron/certs están ampliadas a 300 ppp (assets-src/certificados/ampliar-300dpi.py): faja de color para A4 y faja
// negra para A3. Si se reemplazan por otras con el mismo diseño, no hace falta cambiar nada (solo importa la proporción).
const fs = require('fs');
const path = require('path');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
// Modelos como data URL. Se leen y convierten una sola vez (pesan 1,5–2,2 MB y no cambian mientras la app está abierta).
const images = new Map();
const img = (file) => {
  if (!images.has(file)) images.set(file, `data:image/jpeg;base64,${fs.readFileSync(path.join(__dirname, 'certs', file)).toString('base64')}`);
  return images.get(file);
};

// paper: tamaño de hoja al imprimir (apaisada). En la vista previa todas las hojas se muestran en A4 (misma proporción).
const COLOR = { file: 'faja-color.jpg', w: 1577, h: 1116, paper: 'A4' };
const BLACK = { file: 'faja-negra.jpg', w: 960, h: 679, paper: 'A3' };
const PAPER_MM = { A4: [297, 210], A3: [420, 297] };

// Texto centrado en x0..x1 con la base en y (px de la imagen). size = alto de letra en px de la imagen.
// cover = [x0, y0, x1, y1]: recuadro blanco que tapa el dato de ejemplo del modelo.
let curPageH = 210; // alto de la hoja que se está armando (mm)
function field(tpl, { x0, x1, y, size, cover, white = true }, text, pageH = curPageH) {
  const pct = (v, total) => `${(v / total) * 100}%`;
  const width = x1 - x0;
  const len = String(text || '').length;
  // si no entra en el espacio, se achica la letra
  const fit = len ? Math.min(1, width / (len * size * 0.56)) : 1;
  const fontMm = (size * fit / tpl.h) * pageH;
  const parts = [];
  if (cover) {
    const [cx0, cy0, cx1, cy1] = cover;
    parts.push(`<div class="cover" style="left:${pct(cx0, tpl.w)};top:${pct(cy0, tpl.h)};width:${pct(cx1 - cx0, tpl.w)};height:${pct(cy1 - cy0, tpl.h)}"></div>`);
  }
  if (text !== undefined && text !== null && text !== '') {
    parts.push(`<div class="val${white ? ' white' : ''}" style="left:${pct((x0 + x1) / 2, tpl.w)};bottom:${pct(tpl.h - y, tpl.h)};font-size:${fontMm.toFixed(2)}mm">${esc(text)}</div>`);
  }
  return parts.join('');
}

const name = (c) => `${c.last_name} ${c.first_name}`; // como en el modelo: «Bonatto Sabina»

// Abre la hoja con el tamaño que corresponde (A4 o A3; en la vista previa, siempre A4).
function pageOpen(t, bg, preview) {
  const paper = preview ? 'A4' : t.paper;
  curPageH = PAPER_MM[paper][1];
  return `<section class="page ${paper.toLowerCase()}"><img class="bg" src="${bg}" alt="">`;
}

function colorPage(c, bg, preview) {
  const [y, m, d] = c.exam_date.split('-').map(Number);
  const t = COLOR;
  // El modelo ya viene limpio (sin los datos de ejemplo): solo se escribe la letra, apoyada sobre las líneas de puntos.
  // (y = borde inferior de la caja de texto; la base de la letra queda ~0,2 em más arriba, justo sobre los puntos)
  return `${pageOpen(t, bg, preview)}
    ${field(t, { x0: 700, x1: 1150, y: 581, size: 34, white: false }, name(c))}
    ${field(t, { x0: 530, x1: 800, y: 660, size: 34, white: false }, c.rank)}
    ${field(t, { x0: 965, x1: 1235, y: 660, size: 34, white: false }, c.discipline)}
    ${field(t, { x0: 512, x1: 584, y: 699, size: 32, white: false }, String(d))}
    ${field(t, { x0: 808, x1: 952, y: 699, size: 32, white: false }, MONTHS[m - 1])}
    ${field(t, { x0: 1055, x1: 1160, y: 699, size: 32, white: false }, String(y))}
    ${field(t, { x0: 845, x1: 975, y: 769, size: 28, white: false }, c.number ? String(c.number) : '')}
  </section>`;
}

function blackPage(c, bg, preview) {
  const [y, m, d] = c.exam_date.split('-').map(Number);
  const t = BLACK;
  const s = 15; // alto de letra (px de la imagen); y = puntos del renglón + 2 (la letra queda apoyada sobre los puntos)
  const age = c.age === null || c.age === undefined ? '' : String(c.age);
  return `${pageOpen(t, bg, preview)}
    ${field(t, { x0: 307, x1: 542, y: 352, size: s, white: false }, name(c))}
    ${field(t, { x0: 655, x1: 800, y: 352, size: s, white: false }, c.dni || '')}
    ${field(t, { x0: 173, x1: 258, y: 373, size: s, white: false }, age)}
    ${field(t, { x0: 134, x1: 195, y: 394, size: s, white: false }, String(y))}
    ${field(t, { x0: 258, x1: 349, y: 394, size: s, white: false }, String(m))}
    ${field(t, { x0: 404, x1: 452, y: 394, size: s, white: false }, String(d))}
    ${field(t, { x0: 147, x1: 429, y: 438, size: s, white: false }, name(c))}
    ${field(t, { x0: 518, x1: 702, y: 438, size: s, white: false }, c.dni || '')}
    ${field(t, { x0: 744, x1: 788, y: 438, size: s, white: false }, age)}
    ${field(t, { x0: 231, x1: 413, y: 459, size: s, white: false }, c.birth_city || '')}
    ${field(t, { x0: 516, x1: 689, y: 459, size: s, white: false }, c.birth_province || '')}
    ${field(t, { x0: 169, x1: 227, y: 501, size: s, white: false }, String(d))}
    ${field(t, { x0: 309, x1: 409, y: 501, size: s, white: false }, MONTHS[m - 1])}
    ${field(t, { x0: 467, x1: 524, y: 501, size: s, white: false }, String(y))}
    ${field(t, { x0: 110, x1: 236, y: 316, size: 12, white: false }, c.number ? `N° cert.: ${c.number}` : 'N° cert.:')}
  </section>`;
}

// Al imprimir, cada hoja va en su tamaño (página con nombre a4 / a3); conviene no mezclar ambos en un mismo envío.
function examCertificatesHtml(certs, { preview = false } = {}) {
  const colorBg = certs.some((c) => !c.black) ? img(COLOR.file) : '';
  const blackBg = certs.some((c) => c.black) ? img(BLACK.file) : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Certificados de examen</title><style>
    @page { size: A4 landscape; margin: 0; }
    @page a4 { size: A4 landscape; margin: 0; }
    @page a3 { size: A3 landscape; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { position: relative; overflow: hidden; page-break-after: always; }
    .page.a4 { width: 297mm; height: 210mm; page: a4; }
    .page.a3 { width: 420mm; height: 297mm; page: a3; }
    .page:last-child { page-break-after: auto; }
    .bg { position: absolute; inset: 0; width: 100%; height: 100%; }
    .cover { position: absolute; background: #fff; }
    /* Misma familia que el texto de los modelos (serif tipo Palatino): Palatino Linotype viene con Windows. */
    .val { position: absolute; transform: translateX(-50%); white-space: nowrap; line-height: 1; padding: 0 0.6mm;
      font-family: 'Palatino Linotype', 'Book Antiqua', Palatino, P052, 'URW Palladio L', serif; font-weight: 400; color: #262626; }
    .val.white { background: #fff; }
  </style></head><body>
    ${certs.map((c) => (c.black ? blackPage(c, blackBg, preview) : colorPage(c, colorBg, preview))).join('')}
  </body></html>`;
}

// Tamaño de hoja para imprimir un grupo de certificados (todos de faja negra → A3).
const certPaper = (certs) => (certs.length && certs.every((c) => c.black) ? BLACK.paper : COLOR.paper);

module.exports = { examCertificatesHtml, certPaper };
