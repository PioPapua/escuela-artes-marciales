const { fmtStudentNumber } = require('./search');
// Documentos imprimibles del alumno (todo en hojas A4, a tamaño real):
//  - Carnet de alumno: tarjeta de doble largo (171,2 × 54 mm) para plegar al medio. Izquierda: datos y disciplinas
//    (sin graduaciones, porque se imprime una vez por año). Derecha: grilla de 4 × 3 meses para sellar las cuotas del año.
//  - Ficha de inscripción: en la mitad de arriba de la hoja, todos los datos del alumno, la aptitud física y la declaración
//    jurada; en la mitad de abajo, solo el carnet (se corta la hoja al medio y se recorta el carnet).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const WEEKDAYS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function age(birth) {
  if (!birth) return null;
  const b = new Date(birth + 'T00:00:00');
  const n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a;
}

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', 'Noto Sans', Arial, sans-serif; color: #1f2328; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
`;

const CARD_CSS = `
  .cut { border: 0.3mm dashed #9ca3af; display: inline-block; position: relative; }
  .cut-label { position: absolute; top: -3.6mm; left: 0; font-size: 6pt; color: #9ca3af; }
  .carnet { width: 171.2mm; height: 54mm; display: flex; background: #fff; }
  .half { width: 85.6mm; height: 54mm; position: relative; overflow: hidden; }
  .fold { width: 0; border-left: 0.3mm dashed #c0c4cc; position: relative; }
  .fold span { position: absolute; top: 50%; left: -1.6mm; transform: rotate(-90deg) translateX(-50%); transform-origin: left top; font-size: 5pt; color: #9ca3af; white-space: nowrap; }
  .front { padding: 3mm 4mm 2.6mm 5.2mm; display: flex; flex-direction: column; }
  .band { position: absolute; left: 0; top: 0; bottom: 0; width: 2.2mm; background: #cd0001; }
  .head { display: flex; align-items: center; gap: 2.5mm; border-bottom: 0.3mm solid #cd0001; padding-bottom: 1.4mm; }
  .head img { width: 10mm; height: 10mm; }
  .school { font-size: 9pt; font-weight: 700; color: #cd0001; letter-spacing: .2mm; }
  .kind { font-size: 5.6pt; text-transform: uppercase; letter-spacing: .35mm; color: #6b7280; margin-top: .3mm; }
  .no { margin-left: auto; text-align: right; font-size: 5pt; color: #6b7280; text-transform: uppercase; letter-spacing: .2mm; }
  .no b { display: block; font-size: 8pt; color: #1f2328; letter-spacing: 0; }
  .body { flex: 1; padding-top: 1.4mm; display: flex; gap: 2.5mm; min-height: 0; }
  .info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1.1mm; }
  /* foto carnet (si está cargada): cuadrada (proporción 4×4), a la derecha debajo del encabezado; la firma va a la izquierda */
  .photo { position: absolute; right: 4mm; top: 15.2mm; width: 24mm; height: 24mm; border: 0.25mm solid #d1d5db; overflow: hidden; background: #f3f4f6; }
  .photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .with-photo .info { padding-right: 26mm; }
  .name { font-size: 10pt; font-weight: 700; line-height: 1.1; }
  .name.sm { font-size: 8.4pt; } .name.xs { font-size: 7pt; }
  .row { display: flex; gap: 4mm; font-size: 6.4pt; }
  .lbl { display: block; font-size: 4.8pt; text-transform: uppercase; letter-spacing: .25mm; color: #6b7280; font-weight: 600; }
  .discs { font-size: 6.4pt; line-height: 1.35; }
  .foot { display: flex; justify-content: flex-start; font-size: 5.2pt; color: #6b7280; }
  .sign { text-align: center; min-width: 30mm; }
  .sign .line { border-bottom: 0.25mm solid #1f2328; margin-bottom: .5mm; height: 4.5mm; position: relative; }
  /* firma: apenas superpuesta con la línea y el nombre (el nombre queda por encima para que se lea); de este tamaño
     no pisa las disciplinas que están arriba */
  .sign .line img { position: absolute; left: 50%; bottom: -2mm; transform: translateX(-50%); height: 13mm; z-index: 0; }
  .sign span, .sign .role { position: relative; z-index: 1; }
  .sign .role { color: #6b7280; font-size: 5.2pt; }
  .sign span { color: #1f2328; font-size: 5.8pt; }
  /* sello de la escuela a la derecha de la firma, un poco por debajo de ella (como sellado a mano antes de firmar) */
  .sign { position: relative; isolation: isolate; } /* el sello queda detrás de la firma */
  .sign .seal { position: absolute; left: calc(100% - 10mm); bottom: 3.8mm; width: 12mm; height: auto; z-index: -1; opacity: .7; transform: rotate(-6deg); }
  .back { padding: 3mm 4mm; display: flex; flex-direction: column; }
  .back-title { display: flex; justify-content: space-between; align-items: baseline; font-size: 7pt; font-weight: 700; color: #cd0001; margin-bottom: 1.4mm; }
  .back-title small { font-size: 5.4pt; color: #6b7280; font-weight: 400; }
  .grid { flex: 1; position: relative; display: grid; grid-template-columns: repeat(4, 1fr); grid-template-rows: repeat(3, 1fr); gap: 0; border-top: 0.25mm solid #9ca3af; border-left: 0.25mm solid #9ca3af; }
  /* logo de la escuela como sello de agua detrás de los meses */
  .grid .wm { position: absolute; left: 50%; top: 50%; height: 82%; transform: translate(-50%, -50%); opacity: .13; pointer-events: none; }
  .grid .cell { position: relative; }
  .cell { border-right: 0.25mm solid #9ca3af; border-bottom: 0.25mm solid #9ca3af; padding: .6mm 1mm; font-size: 5.4pt; color: #6b7280; text-transform: uppercase; letter-spacing: .15mm; }
`;

// Nombres largos: letra más chica para que no ocupen dos renglones y empujen las disciplinas debajo de la firma.
// Con foto, la columna de los datos es más angosta (unos 47 mm); sin foto, ocupa todo el ancho (unos 73 mm).
function nameSize(st) {
  const n = `${st.first_name || ''} ${st.last_name || ''}`.trim().length;
  const room = st.photo ? 50 : 76;   // mm disponibles para el nombre
  const mmPerChar = 0.3528 * 0.6;    // ancho medio de una letra en negrita, por punto de letra
  if (n * 10 * mmPerChar <= room) return '';
  if (n * 8.4 * mmPerChar <= room) return ' sm';
  return ' xs';                      // muy largo: 7 pt (puede ocupar dos renglones sin llegar a la firma)
}

// Tarjeta del carnet (las dos mitades), como fragmento HTML.
// Sello de la escuela (impresión real escaneada, con fondo transparente): va a la derecha de la firma del maestro.
let sealUri = null;
const seal = () => (sealUri ||= 'data:image/png;base64,' + require('fs').readFileSync(require('path').join(__dirname, 'sello.png')).toString('base64'));

function carnetCard(st, logo, year, firma) {
  const discs = st.disciplines && st.disciplines.length ? st.disciplines.map(esc).join(' · ') : 'Sin disciplinas asignadas';
  return `
  <div class="carnet">
    <div class="half front${st.photo ? ' with-photo' : ''}">
      <div class="band"></div>
      <div class="head">
        <img src="${logo}" alt="">
        <div><div class="school">${esc(st.school)}</div><div class="kind">Carnet de alumno ${year}</div></div>
        <div class="no">Alumno N.º<b>${esc(fmtStudentNumber(st.student_number ?? st.id))}</b></div>
      </div>
      <div class="body">
        <div class="info">
          <div class="name${nameSize(st)}">${esc(st.first_name)} ${esc(st.last_name)}</div>
          <div class="row">
            ${st.dni ? `<div><span class="lbl">DNI</span>${esc(st.dni)}</div>` : ''}
            ${st.join_date ? `<div><span class="lbl">Alumno desde</span>${fmt(st.join_date)}</div>` : ''}
          </div>
          <div><span class="lbl">Disciplinas</span><div class="discs">${discs}</div></div>
        </div>
        ${st.photo ? `<div class="photo"><img src="${st.photo}" alt=""></div>` : ''}
      </div>
      <div class="foot"><div class="sign"><div class="line">${firma ? `<img src="${firma}" alt="">` : ''}</div><span>${esc(st.teacher)}</span><br><span class="role">Maestro</span><img class="seal" src="${seal()}" alt="Sello de la escuela"></div></div>
    </div>
    <div class="fold"><span>doblar</span></div>
    <div class="half back">
      <div class="back-title">Cuotas ${year}<small>Sello de pago</small></div>
      <div class="grid"><img class="wm" src="${logo}" alt="">${MONTHS.map((m) => `<div class="cell">${m.slice(0, 3)}</div>`).join('')}</div>
    </div>
  </div>`;
}

// Solo la tarjeta (para la vista previa en la app).
function carnetPreviewHtml(st, logo, year, firma) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>${BASE_CSS}${CARD_CSS}
    html, body { width: 171.8mm; height: 54.6mm; } .cut { margin: 0; }</style></head>
    <body><div class="cut">${carnetCard(st, logo, year, firma)}</div></body></html>`;
}

// Hoja A4 con el carnet a tamaño real arriba, con líneas de corte y de doblez.
function carnetPageHtml(st, logo, year, firma) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Carnet</title><style>
    @page { size: A4; margin: 0; }
    ${BASE_CSS}${CARD_CSS}
    html, body { width: 210mm; }
    .page { padding: 16mm 19.4mm; }
    .hint { font-size: 7.5pt; color: #6b7280; margin-top: 3mm; }
  </style></head><body><div class="page">
    <div class="cut"><span class="cut-label">✂ cortar por la línea punteada</span>${carnetCard(st, logo, year, firma)}</div>
    <p class="hint">Recortá por la línea punteada exterior y doblá al medio. Al dorso, los meses de ${year} para sellar cada cuota pagada.</p>
  </div></body></html>`;
}

// Alto estimado (mm) de la columna derecha de la ficha con una letra dada, y la combinación de letra y foto más grande que
// entra en el espacio disponible (la columna de la derecha es la que más crece cuando hay mucho texto).
const RIGHT_MAX_MM = 98;      // alto disponible para la columna derecha (medido: termina 2,5 mm antes de la línea de corte)
const BOX_TEXT_MM = 53.4;     // ancho útil del texto dentro de los cuadros (58 mm menos bordes y relleno)
function rightColumnHeight(texts, font, photo) {
  const pt = 0.3528; // mm por punto tipográfico
  const charW = font * pt * 0.53; const lineH = font * pt * 1.3; // ancho medio de letra (incluye lo que se pierde al cortar renglones), medido
  const box = (t) => {
    const lines = String(t || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil((l.length * charW) / BOX_TEXT_MM)), 0);
    return Math.max(11, lines * lineH + 2.4) + 0.8;
  };
  const labels = 2 * 6.9; // dos títulos de dos renglones (medido)
  return (photo ? photo + 2.4 : 0) + labels + texts.reduce((h, t) => h + box(t), 0);
}
function fitRightColumn(texts, hasPhoto) {
  for (const photo of hasPhoto ? [40, 34, 28] : [0]) {
    for (const font of [8, 7.2, 6.5, 5.8, 5.2]) if (rightColumnHeight(texts, font, photo) <= RIGHT_MAX_MM) return { font, photo };
  }
  return { font: 5.2, photo: hasPhoto ? 28 : 0 };
}

// Ficha de inscripción (A4): la ficha ocupa la mitad de arriba (A5) y el carnet queda solo en la mitad de abajo; una línea de
// corte en el medio separa las dos. Ficha en dos columnas: a la izquierda datos, emergencia y clases; a la derecha la foto
// (4 × 4 cm, tamaño real) y los cuadros de currículum y aptitud física; abajo, la declaración jurada y las firmas.
// La ficha ocupa SIEMPRE la media hoja entera (no menos): los cuadros de currículum y aptitud física se estiran y la
// declaración y las firmas quedan al pie de la mitad. withCard false: sin el carnet, pero con la línea de corte igual.
function fichaHtml(st, logo, year, firma, withCard = true) {
  const a = age(st.birth_date);
  const field = (label, value, wide) => `<div class="f ${wide ? 'w' : ''}"><span class="fl">${label}</span><span class="fv">${value ? esc(value) : '&nbsp;'}</span></div>`;
  // Clases: las que cursa (con días y horarios) y, si es instructor, las disciplinas que dicta (sin horarios, una vez cada
  // una, marcadas «Instructor», o «Maestro» si tiene título de maestro, como en la app).
  const classItem = (c) => `<li><b>${esc(c.name)}</b>${c.schedules.length ? ' — ' + c.schedules.map((s) => `${WEEKDAYS[s.weekday]} ${s.start_time}–${s.end_time}`).join(', ') : ''}</li>`;
  const taught = [...new Map((st.teaches || []).map((c) => { const d = String(c.discipline || c.name).trim(); return [d.toLowerCase(), d]; })).values()];
  const items = [...(st.classes || []).map(classItem), ...taught.map((d) => `<li><b>${esc(d)}</b> <span class="tag">${st.master_title ? 'Maestro' : 'Instructor'}</span></li>`)];
  const classes = items.length ? items.join('') : '<li>Sin clases asignadas</li>';
  const minor = a !== null && a < 18;
  // Los cuadros de currículum y aptitud física achican la letra (y, si hace falta, la foto) para que la ficha no pase de la
  // mitad de la hoja. Los documentos se generan sin JavaScript: el alto se estima según la cantidad de texto.
  const fit = fitRightColumn([st.martial_background, st.notes], !!st.photo);
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Ficha de inscripción</title><style>
    @page { size: A4; margin: 0; }
    ${BASE_CSS}${CARD_CSS}
    html, body { width: 210mm; height: 297mm; }
    .sheet { width: 210mm; height: 297mm; position: relative; }
    .half-top { position: absolute; left: 0; top: 0; width: 210mm; height: 148.5mm; padding: 8mm 13mm 6mm; display: flex; flex-direction: column; } /* sin overflow oculto: un texto enorme pasa la línea de corte (no tapa el carnet) en vez de cortarse */
    .half-bottom { position: absolute; left: 0; top: 148.5mm; width: 210mm; height: 148.5mm; border-top: 0.3mm dashed #9ca3af; display: flex; align-items: center; justify-content: center; }
    .half-bottom .lbl-cut { position: absolute; top: 2mm; left: 50%; transform: translateX(-50%); font-size: 6.5pt; color: #9ca3af; white-space: nowrap; }
    .top { display: flex; align-items: center; gap: 3mm; border-bottom: 0.45mm solid #cd0001; padding-bottom: 1.6mm; }
    .top img { width: 11mm; height: 11mm; }
    .top h1 { font-size: 12.5pt; color: #cd0001; line-height: 1; }
    .top .sub { font-size: 7pt; color: #6b7280; text-transform: uppercase; letter-spacing: .35mm; margin-top: .6mm; }
    .top .meta { margin-left: auto; text-align: right; font-size: 7.5pt; color: #374151; line-height: 1.45; }
    h2 { font-size: 7pt; text-transform: uppercase; letter-spacing: .3mm; color: #cd0001; margin: 2.4mm 0 1mm; }
    .cols { display: flex; gap: 6mm; flex: 1 0 auto; }
    .left { flex: 1; min-width: 0; }
    .right { width: 58mm; flex: none; display: flex; flex-direction: column; }
    .g2 { display: grid; grid-template-columns: 1fr 1fr; gap: 1.1mm 4mm; }
    .f { display: flex; flex-direction: column; border-bottom: 0.25mm solid #9ca3af; padding-bottom: .4mm; min-height: 7mm; min-width: 0; }
    .f.w { grid-column: 1 / -1; }
    .fl { font-size: 5.6pt; color: #6b7280; text-transform: uppercase; letter-spacing: .2mm; }
    .fv { font-size: 9pt; overflow-wrap: anywhere; }
    /* foto carnet a tamaño real (4 × 4 cm) */
    .fphoto { width: ${fit.photo}mm; height: ${fit.photo}mm; border: 0.3mm solid #9ca3af; overflow: hidden; align-self: center; margin-top: 2.4mm; }
    .fphoto img { width: 100%; height: 100%; object-fit: cover; display: block; }
    ul { margin-left: 4mm; font-size: 8pt; line-height: 1.4; }
    .tag { display: inline-block; font-size: 6pt; font-weight: 600; text-transform: uppercase; letter-spacing: .2mm; color: #374151; border: 0.25mm solid #9ca3af; border-radius: 0.8mm; padding: 0 .8mm; vertical-align: .2mm; }
    .box-l { font-size: 7pt; font-weight: 600; margin-top: 2mm; }
    .box { border: 0.3mm solid #9ca3af; border-radius: 1mm; padding: 1.2mm 2mm; font-size: ${fit.font}pt; line-height: 1.3; margin-top: .8mm; white-space: pre-wrap; min-height: 11mm; overflow-wrap: anywhere; flex: 1 0 auto; } /* se estiran para llenar la media hoja */
    .decl { font-size: 7pt; line-height: 1.35; margin-top: 2mm; }
    .decl i { color: #374151; }
    .signs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8mm; margin-top: 9mm; }
    .signs div { border-top: 0.3mm solid #1f2328; text-align: center; font-size: 6.8pt; color: #374151; padding-top: .8mm; }
  </style></head><body><div class="sheet">
    <div class="half-top">
      <div class="top">
        <img src="${logo}" alt="">
        <div><h1>${esc(st.school)}</h1><div class="sub">Ficha de inscripción</div></div>
        <div class="meta">Alumno N.º <b>${esc(fmtStudentNumber(st.student_number ?? st.id))}</b><br>Fecha de ingreso: <b>${fmt(st.join_date) || '—'}</b></div>
      </div>
      <div class="cols">
        <div class="left">
          <h2>Datos personales</h2>
          <div class="g2">
            ${field('Apellido', st.last_name)}
            ${field('Nombre', st.first_name)}
            ${field('DNI', st.dni)}
            ${field('Fecha de nacimiento', st.birth_date ? `${fmt(st.birth_date)}${a !== null ? ` (${a} años)` : ''}` : '')}
            ${field('Nacionalidad', st.nationality)}
            ${field('Profesión', st.profession)}
            ${field('Dirección', st.address, true)}
            ${field('Teléfono', st.phone)}
            ${field('Email', st.email)}
          </div>
          <h2>Contacto de emergencia</h2>
          <div class="g2">
            ${field('Nombre y vínculo', st.emergency_contact)}
            ${field('Teléfono', st.emergency_phone)}
          </div>
          <h2>Clases</h2>
          <ul>${classes}</ul>
        </div>
        <div class="right">
          ${st.photo ? `<div class="fphoto"><img src="${st.photo}" alt=""></div>` : ''}
          <div class="box-l">Currículum marcial (disciplinas, escuelas, años, graduaciones):</div>
          <div class="box">${esc(st.martial_background || '')}</div>
          <div class="box-l">Aptitud física (enfermedades, operaciones, tratamientos, otros):</div>
          <div class="box">${esc(st.notes || '')}</div>
        </div>
      </div>
      <p class="decl">Declaro bajo juramento que los datos consignados en la presente son reales y exactos.- <i>(En caso de ser el solicitante menor de edad, firma del PADRE - MADRE - TUTOR LEGAL)</i></p>
      <div class="signs">
        <div>Firma${minor ? ' (padre, madre o tutor legal)' : ''}</div>
        <div>Aclaración</div>
        <div>DNI</div>
      </div>
    </div>
    ${withCard ? `<div class="half-bottom"><span class="lbl-cut">✂ cortar por esta línea · carnet de alumno: recortar por la línea punteada y doblar al medio</span>
      <div class="cut">${carnetCard(st, logo, year, firma)}</div>
    </div>` : '<div class="half-bottom"><span class="lbl-cut">✂ cortar por esta línea</span></div>'}
  </div></body></html>`;
}

module.exports = { carnetPreviewHtml, carnetPageHtml, fichaHtml };
