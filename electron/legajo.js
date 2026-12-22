// Lectura de los legajos en papel («Legajo Personal Kung Fu – Solicitud de Inscripción») a partir del texto que
// devuelve el OCR. Cada dato es lo que hay entre su rótulo y el rótulo siguiente.

const LABELS = [
  ['socio', /Socio\s*N\S{0,2}\s*:?/i],
  ['alta', /(?:Lugar\s*y\s*)?Fecha\s*de\s*Alta\s*:?/i],
  ['nombre', /Apellido\s*y\s*Nombre\S*\s*:?/i],
  ['sistema', /Sistema\s*de\s*Kung\s*-?\s*Fu\s*:?/i],
  ['doc', /Doc\S{0,2}\s*N\S{0,2}\s*:?/i],
  ['nacionalidad', /Nacionalidad\s*:?/i],
  ['nacimiento', /Fecha\s*de\s*Nacimiento\s*:?/i],
  ['profesion', /Profesi.n\s*:?/i],
  ['domicilio', /Domicilio(?:\s*Real)?\s*:?/i],
  ['email', /E\s*-?\s*Mail\s*:?/i],
  ['localidad', /Localidad\s*:?/i],
  ['cp', /C.d(?:igo)?\.?\s*Post(?:al)?\.?\s*:?/i],
  ['telefono', /Tel.fono\s*:?/i],
  ['curriculum', /Curr.cul(?:o|um)\s*Marcial\s*:?/i],
  ['aptitud', /Aptitud\s*F.sica\s*:?(?:\s*\(enfermedades[^)]*\)?)?/i],
  ['fin', /Declaro\s*bajo|Firma\s*y\s*Aclaraci/i],
];
const MULTILINE = new Set(['aptitud']);

// Basura típica del OCR alrededor de los datos (rayas de los renglones, marcas, comillas).
function clean(v) {
  return String(v || '')
    .replace(/([A-Za-zÁÉÍÓÚÑáéíóúñ])[!¡]'?(?=[A-Za-zÁÉÍÓÚÑáéíóúñ])/g, (_, l) => l + (l === l.toUpperCase() ? 'I' : 'i')) // «TA!'CHI» → «TAICHI»
    .replace(/[|_=~`"“”«»—–]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:.,;\-'*]+|[\s:,;\-'*]+$/g, '')
    .trim();
}
// Quita restos cortos al final («ARGENTINO UL» → «ARGENTINO»).
function dropTail(v) {
  const words = v.split(' ');
  while (words.length > 1 && /^([A-Za-zÁÉÍÓÚÑáéíóúñ]{1,2}|\d|-)$/.test(words[words.length - 1])) words.pop();
  return words.join(' ');
}
const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'entre', 'el']);
function titleCase(v) {
  return v.toLowerCase().split(' ').map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}
// Texto en mayúsculas → oración («CORAZON ( A LOS 6 AÑOS)» → «Corazon (a los 6 años)»).
function sentence(v) {
  if (!v) return '';
  const t = v === v.toUpperCase() ? v.toLowerCase() : v;
  return (t.charAt(0).toUpperCase() + t.slice(1)).replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
}
function isoDate(v) {
  const m = String(v || '').match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2,4})/);
  if (!m) return '';
  let [, d, mo, y] = m;
  if (y.length === 2) y = (Number(y) > 30 ? '19' : '20') + y;
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return '';
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

// Devuelve los textos crudos de cada rótulo encontrado.
function sections(text) {
  const found = [];
  for (const [key, re] of LABELS) {
    const m = re.exec(text);
    if (m) found.push({ key, start: m.index, end: m.index + m[0].length });
  }
  found.sort((a, b) => a.start - b.start);
  const out = {};
  found.forEach((f, i) => {
    if (f.key === 'fin') return;
    let v = text.slice(f.end, i + 1 < found.length ? found[i + 1].start : text.length);
    if (!MULTILINE.has(f.key)) v = v.split('\n')[0];
    out[f.key] = v;
  });
  return { raw: out, labels: found.filter((f) => f.key !== 'fin').length };
}

// Disciplinas de la escuela y cómo pueden aparecer escritas en los legajos.
const DISCIPLINE_ALIASES = [
  ['taichichuan', 'taichi', 'taiji', 'taijiquan', 'taijichuan'],
  ['baguazhang', 'baguachang', 'bagua', 'pakua'],
  ['baksiulam', 'beishaolin', 'peishaolin', 'shaolin'],
  ['wingchun', 'wingtsun', 'vingtsun'],
];
const letters = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');

// Qué disciplinas de la escuela (por nombre) menciona el texto del «Sistema de Kung Fu».
function matchDisciplines(text, disciplines) {
  const t = letters(text);
  if (!t) return [];
  return disciplines.filter((d) => {
    const nd = letters(d);
    if (!nd) return false;
    if (t.includes(nd)) return true;
    const group = DISCIPLINE_ALIASES.find((g) => g.some((a) => nd.includes(a) || a.includes(nd)));
    return !!group && group.some((a) => t.includes(a));
  });
}

// E-mail: el OCR casi nunca lee la «@» (la confunde con Q, E, G, O, 9…), saltea puntos («hotmailcom») y los propios
// legajos tienen errores de tipeo en el dominio («hotmacil», «gemail», «hayoo», «yahoo.co», «HOTM» cortado). Se busca
// el proveedor conocido, lo que está justo antes es la «@» mal leída (o falta) y el dominio se escribe bien.
const MAIL_PROVIDERS = [
  ['gmail', /g(?:e|9)?ma[il1]{0,2}l?|gmial/],
  ['hotmail', /[hn]otma?c?[il1]{0,2}l?|hotm(?![a-z])/],
  ['yahoo', /ya?hoo?|hayoo/],
  ['outlook', /[oa]ut?lo?ok/],
  ['live', /l?[i1]ve(?=[.]?co)/], // («ive»: la «l» se suele perder pegada a la «@»)
];
const AT_LOOKALIKES = /[@qeg0o9?©€&]$/;
function fixEmail(raw) {
  let t = String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\s+/g, '').replace(/[,;]/g, '.');
  t = t.replace(/^[^a-z0-9]+/, '');
  if (!t) return '';
  let best = null;
  for (const [name, re] of MAIL_PROVIDERS) {
    const g = new RegExp(`(${re.source})([.]?(?:com?n?|c0m))?([.]?ar)?`, 'g');
    let m;
    while ((m = g.exec(t))) {
      if (m.index < 2) continue; // tiene que haber algo antes (el usuario)
      // si hay una «@» de verdad, el proveedor tiene que estar justo después
      const at = t.lastIndexOf('@', m.index);
      if (at >= 0 && at !== m.index - 1) continue;
      if (!best || m.index > best.index) best = { name, index: m.index, ar: !!m[3] && name !== 'gmail' };
    }
  }
  if (best) {
    let user = t.slice(0, best.index);
    if (AT_LOOKALIKES.test(user) && user.length > 2) user = user.slice(0, -1);
    if (/q$/.test(user) && user.length > 2) user = user.slice(0, -1); // «@» leída como dos letras («QO»)
    user = user.replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+|[._-]+$/g, '');
    if (user.length < 2) return '';
    return `${user}@${best.name}.com${best.ar ? '.ar' : ''}`;
  }
  // otro proveedor: se acepta solo si la «@» se leyó
  const m = t.match(/([a-z0-9._-]{2,})@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/);
  return m ? `${m[1].replace(/^[._-]+/, '')}@${m[2].replace(/\.con$/, '.com')}` : '';
}

// Domicilio: «N”», «N*», «Nº», «Nro», «Num» → «N°»; «E/» → «e/»; «ENTRE 47 Y 49» → «entre 47 y 49».
function fixStreet(v) {
  let t = clean(v).replace(/\s*[|£$]+.*$/, '');
  if (!t || !/\d/.test(t)) return '';
  t = t.replace(/\b(?:N(?:ro|um|úm|[º°*?”"'P2]|\.)|Nº)\.?\s*(?=\d)/gi, 'N° ')
    .replace(/(\d)\s*N[º°*?”"'P]?\s*(?=\d)/g, '$1 N° ')
    .replace(/(\d)(?=[A-Za-z])/g, '$1 ').replace(/([A-Za-z])(?=\d)/g, '$1 ')
    .replace(/\bE\s*\/\s*/gi, 'e/ ').replace(/\s+/g, ' ').trim();
  t = titleCase(t).replace(/N° /g, 'N° ').replace(/\bE\/ /g, 'e/ ').replace(/\b(Dto|Dpto|Pb|Bis|S\/n)\b/gi, (m) => m.toLowerCase())
    .replace(/\bpb\b/g, 'PB').replace(/\bs\/n\b/g, 'S/N');
  return t;
}
// Localidades de la zona: el OCR las lee como «Laplata», «La Fita», «Tapata», «Brerisso», «Gonet»…
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}
// [nombre, código postal, cómo se escribe sin espacios, errores de OCR tolerados]
const LOCALITIES = [
  ['La Plata', '1900', 'laplata', 3], ['Berisso', '1923', 'berisso', 2], ['Ensenada', '1925', 'ensenada', 2],
  ['Gonnet', '1897', 'gonnet', 2], ['City Bell', '1896', 'citybell', 2], ['Villa Elisa', '1894', 'villaelisa', 2],
  ['Tolosa', '1900', 'tolosa', 1], ['Los Hornos', '1900', 'loshornos', 2], ['Ringuelet', '1901', 'ringuelet', 2],
];
function fixLocality(v) {
  const raw = dropTail(clean(v));
  const l = letters(raw);
  if (!l) return { name: '', cp: '' };
  const hit = LOCALITIES.find(([, , w, tol]) => lev(l, w) <= tol || (w === 'laplata' && /p?l[ae]ta$/.test(l) && l.length <= 9));
  return hit ? { name: hit[0], cp: hit[1] } : { name: titleCase(raw), cp: '' };
}
const KNOWN_CP = new Set(LOCALITIES.map((x) => x[1]));
function fixCp(v, loc) {
  const d = (String(v || '').match(/\d{4}/) || [''])[0];
  if (d && KNOWN_CP.has(d)) return d;
  return loc.cp || d; // «1990», «190», «19900» en La Plata → 1900
}
function buildAddress(domicilio, localidad, cp) {
  const loc = fixLocality(localidad);
  const code = loc.name ? fixCp(cp, loc) : '';
  return [fixStreet(domicilio), loc.name && `${loc.name}${code ? ` (${code})` : ''}`].filter(Boolean).join(', ');
}

// Combina la primera lectura con la segunda lectura de renglones (legajo-ocr.js): e-mail, domicilio, localidad y CP.
function mergeLines(fields, raw, lines = {}) {
  const out = { ...fields };
  const email = fixEmail(lines.email);
  if (email) out.email = email;
  const alnum = (t) => t.replace(/[^A-Za-z0-9]/g, '').length;
  const s1 = fixStreet(raw.domicilio);
  const s2 = fixStreet(lines.domicilio);
  const street = s2 && alnum(s2) >= alnum(s1) * 0.7 ? lines.domicilio : raw.domicilio;
  const known = (v) => !!fixLocality(v).cp;
  const loc = known(lines.localidad) ? lines.localidad : known(raw.localidad) ? raw.localidad : (raw.localidad || lines.localidad);
  const address = buildAddress(street, loc, /\d{4}/.test(lines.cp || '') ? lines.cp : raw.cp);
  if (address) out.address = address;
  return out;
}

function parseLegajo(text) {
  const { raw, labels } = sections(String(text || '').replace(/\r/g, ''));
  const c = (k) => clean(raw[k]);
  const name = c('nombre');
  let last_name = '';
  let first_name = '';
  if (name.includes(',')) [last_name, first_name] = name.split(',').map((x) => titleCase(clean(x)));
  else if (name) { const w = titleCase(name).split(' '); last_name = w[0]; first_name = w.slice(1).join(' '); }
  const address = buildAddress(raw.domicilio, raw.localidad, raw.cp);
  const email = fixEmail(String(raw.email || '').split(/\s[—–_-]{1,}\s|\s{3,}/)[0]);
  const fields = {
    student_number: (c('socio').match(/\d+/) || [''])[0],
    join_date: isoDate(c('alta')),
    last_name,
    first_name,
    dni: (c('doc').replace(/[.\s]/g, '').match(/\d{6,9}/) || [''])[0],
    nationality: titleCase(dropTail(c('nacionalidad'))),
    birth_date: isoDate(c('nacimiento')),
    profession: titleCase(dropTail(c('profesion'))),
    address,
    email,
    phone: (c('telefono').match(/[+\d][\d\s()-]{5,}\d/) || [''])[0].trim(),
    martial_background: sentence(dropTail(c('curriculum'))),
    notes: sentence(dropTail(c('aptitud'))),
  };
  for (const k of Object.keys(fields)) if (!fields[k]) delete fields[k];
  return { fields, raw, system: dropTail(c('sistema')).replace(/[\s-]+$/, ''), labels };
}

module.exports = { parseLegajo, matchDisciplines, isoDate, fixEmail, fixStreet, fixLocality, buildAddress, mergeLines };
