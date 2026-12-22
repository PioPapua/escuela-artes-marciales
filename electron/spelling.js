'use strict';
// Detección de errores de tipeo.
// - Gentilicios (palabras comunes): se corrigen solos al guardar (names.nationality usa fixGentilicio).
// - Nombres propios (nombres, apellidos, ciudades, provincias, países): solo se SUGIERE la corrección;
//   la interfaz pregunta en un modal y la persona decide (check devuelve las sugerencias).
const L = require('./lexicon');

const strip = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const lower = (s) => String(s).toLocaleLowerCase('es');
// Acentos (agudo, grave, circunflejo); la ñ y la ü se conservan porque son letras distintas.
const noAccents = (s) => String(s).normalize('NFD').replace(/[\u0300-\u0302]/g, '').normalize('NFC');
const hasAccent = (s) => /[\u0300-\u0302]/.test(String(s).normalize('NFD'));

// Distancia de edición con transposiciones (Damerau, versión OSA): «Agrentino» → «Argentino» = 1.
function distance(a, b, max = Infinity) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

// Errores tolerados según el largo (sin contar tildes): palabras cortas no se corrigen.
const tolerance = (len) => (len <= 4 ? 0 : len <= 7 ? 1 : 2);

// Diccionario: clave sin tildes → { form, weight }. weight alto = forma del diccionario fijo.
function dictionary(forms, extra = new Map()) {
  const dict = new Map();
  for (const f of forms) dict.set(strip(f), { form: f, weight: 1e6 });
  for (const [k, v] of extra) if (!dict.has(k)) dict.set(k, v);
  return dict;
}

// Mejor candidato a distancia tolerada; null si no hay o si hay empate entre dos claves distintas igual de cercanas.
function closest(key, dict) {
  const max = tolerance(key.replace(/[^a-zñ]/g, '').length);
  if (!max) return null;
  let best = null;
  let bestD = max + 1;
  let tie = false;
  for (const [k, v] of dict) {
    const d = distance(key, k, max);
    if (d > max) continue;
    if (d < bestD) { best = v; bestD = d; tie = false; } else if (d === bestD && v.weight === best.weight) tie = true;
    else if (d === bestD && v.weight > best.weight) best = v;
  }
  return best && !tie ? best : null;
}

// Sugerencia para una palabra o frase: tildes que faltan o sobran según el diccionario fijo, o error de tipeo.
function suggest(text, dict) {
  const key = strip(text);
  const hit = dict.get(key);
  if (hit) return hit.weight >= 1e6 && lower(hit.form) !== lower(text) ? hit.form : null;
  const near = closest(key, dict);
  return near && lower(near.form) !== lower(text) ? near.form : null;
}

// ---------- Gentilicios (corrección automática) ----------
const GENT = dictionary(L.GENTILICIOS);
const COUNTRY = dictionary(L.COUNTRIES);

/** Gentilicio corregido (en minúscula, con tildes) o null si no parece un gentilicio. Si está más cerca de un país, null. */
function fixGentilicio(part) {
  const key = strip(part);
  if (GENT.has(key)) return GENT.get(key).form;
  if (COUNTRY.has(key)) return null;
  const g = closest(key, GENT);
  if (!g) return null;
  const c = closest(key, COUNTRY);
  if (c && distance(key, strip(c.form)) <= distance(key, strip(g.form))) return null;
  return g.form;
}

// ---------- Profesiones (corrección automática) ----------
const PROF = dictionary([...L.PROFESSION_WORDS, 'CONICET']);
// Las profesiones son largas y el diccionario chico: se tolera un error más en palabras de 11 letras o más.
const profTolerance = (len) => (len >= 11 ? 3 : tolerance(len));

/** Palabra de una profesión corregida (con tildes) o null si no se reconoce. */
function fixProfessionWord(word) {
  const key = strip(word);
  if (PROF.has(key)) return PROF.get(key).form;
  const max = profTolerance(key.length);
  if (!max) return null;
  let best = null; let bestD = max + 1; let tie = false;
  for (const [k, v] of PROF) {
    const d = distance(key, k, max);
    if (d < bestD) { best = v; bestD = d; tie = false; } else if (d === bestD) tie = true;
  }
  return best && !tie ? best.form : null;
}

// ---------- Productos de Compras (corrección automática) ----------
const PRODUCT = dictionary(L.PRODUCT_WORDS);

/** Palabra de un producto corregida (en minúscula, con tildes) o null si no se reconoce. Empates → null. */
function fixProductWord(word) {
  const key = strip(word);
  if (PRODUCT.has(key)) return PRODUCT.get(key).form;
  const max = tolerance(key.length);
  if (!max) return null;
  let best = null; let bestD = max + 1; let tie = false;
  for (const [k, v] of PRODUCT) {
    const d = distance(key, k, max);
    if (d < bestD) { best = v; bestD = d; tie = false; } else if (d === bestD) tie = true;
  }
  return best && !tie ? best.form : null;
}

// ---------- Nombres propios (sugerencias) ----------
const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'di', 'da', 'van', 'von']);

// Frecuencias de la base: clave sin tildes → forma más usada, solo si aparece al menos 2 veces.
function fromCounts(values) {
  const counts = new Map();
  for (const v of values) {
    if (!v) continue;
    const k = strip(v);
    const m = counts.get(k) || new Map();
    m.set(v, (m.get(v) || 0) + 1);
    counts.set(k, m);
  }
  const out = new Map();
  for (const [k, m] of counts) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    if (total < 2) continue;
    const form = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
    out.set(k, { form, weight: total });
  }
  return out;
}

// Palabras de un texto con su posición (para reemplazar solo esa palabra).
function words(text) {
  const out = [];
  const re = /[\p{L}'’.-]+/gu;
  let m;
  while ((m = re.exec(text))) out.push({ word: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}

// Localidad de una dirección «calle N° …, Localidad (CP)».
function localityOf(address) {
  const i = String(address || '').lastIndexOf(',');
  if (i < 0) return null;
  const rest = address.slice(i + 1);
  const m = /^\s*([^()]*?)\s*(\(|$)/.exec(rest);
  if (!m || !m[1]) return null;
  const start = i + 1 + rest.indexOf(m[1]);
  return { word: m[1], start, end: start + m[1].length };
}

/**
 * Revisa los campos cambiados y devuelve las sugerencias para preguntar.
 * db: { firstNames: [], lastNames: [], localities: [] } con lo que ya hay cargado (para aprender nombres de la escuela).
 * accepted: Set de textos que la persona ya dijo que están bien (en minúscula).
 */
function check(data, original, db, accepted) {
  const people = {
    first: dictionary(L.FIRST_NAMES, fromCounts(db.firstNames.flatMap((n) => words(n || '').map((w) => w.word)))),
    last: dictionary(L.SURNAMES, fromCounts(db.lastNames.flatMap((n) => words(n || '').map((w) => w.word)))),
  };
  const cities = dictionary([...L.CITIES, ...L.PROVINCES], fromCounts(db.localities));
  const provinces = dictionary(L.PROVINCES);
  const out = [];
  const changed = (f) => typeof data[f] === 'string' && data[f].trim() && strip(data[f].trim()) !== strip(String(original?.[f] ?? '').trim());
  const ok = (w) => accepted.has(lower(w));
  const push = (field, w, suggestion) => out.push({ field, word: w.word, start: w.start, end: w.end, suggestion });

  // Nombres y apellidos: no se corrigen por acentos (cada persona escribe su nombre como lo tiene en el documento).
  // Solo se avisan errores de letras, y la sugerencia respeta los acentos tal como se escribieron.
  for (const [field, dict] of [['first_name', people.first], ['buyer_first_name', people.first], ['last_name', people.last], ['buyer_last_name', people.last]]) {
    if (!changed(field)) continue;
    for (const w of words(data[field])) {
      if (PARTICLES.has(lower(w.word)) || ok(w.word) || /[.'’-]/.test(w.word)) continue;
      const s = suggest(w.word, dict);
      if (!s || lower(noAccents(s)) === lower(noAccents(w.word))) continue; // solo cambiaban acentos
      const fixed = hasAccent(w.word) ? s : noAccents(s);
      if (lower(fixed) !== lower(w.word)) push(field, w, fixed);
    }
  }
  for (const [field, dict] of [['birth_city', cities], ['birth_province', provinces]]) {
    if (!changed(field)) continue;
    const text = data[field];
    const start = text.length - text.trimStart().length;
    const w = { word: text.trim(), start, end: start + text.trim().length };
    if (ok(w.word)) continue;
    const s = suggest(w.word, dict);
    if (s) push(field, w, s);
  }
  if (changed('address')) {
    const w = localityOf(data.address);
    const before = localityOf(original?.address);
    if (w && !ok(w.word) && (!before || strip(before.word) !== strip(w.word))) {
      const s = suggest(w.word, cities);
      if (s) push('address', w, s);
    }
  }
  if (changed('nationality')) {
    // Gentilicios y países conocidos se corrigen solos; acá solo se pregunta por países mal tipeados («Prú» → «Perú»).
    const re = /[^-/,]+/g;
    let m;
    while ((m = re.exec(data.nationality))) {
      const text = m[0].trim();
      if (!text || ok(text) || fixGentilicio(text)) continue;
      if (COUNTRY.has(strip(text))) continue; // país con tildes de menos: se corrige solo al guardar (names.nationality)
      const start = m.index + m[0].indexOf(text);
      const s = suggest(text, COUNTRY);
      if (s) push('nationality', { word: text, start, end: start + text.length }, s);
    }
  }
  return out;
}

module.exports = { distance, fixGentilicio, fixProfessionWord, fixProductWord, check, localityOf, strip };
