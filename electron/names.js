'use strict';
// Mayúsculas de nombres propios, como se escriben en español.
// Se aplica al guardar: nombres y apellidos de personas, ciudades, provincias y países.
// Los gentilicios (nacionalidad: «argentino», «peruana») van en minúscula.

// Partículas que van en minúscula salvo al comienzo del campo («María de los Ángeles», «De la Fuente»).
const PERSON_PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);
// En lugares los artículos son parte del nombre («Villa La Angostura»): solo de/del/y/e van en minúscula.
const PLACE_PARTICLES = new Set(['de', 'del', 'y', 'e']);

const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const hasLower = (s) => s !== s.toUpperCase();
const hasUpper = (s) => s !== s.toLowerCase();

// Primera letra en mayúscula también después de guion, apóstrofo o punto («García-López», «O'Brien», «J.L.»).
function capitalize(w) {
  return w.toLocaleLowerCase('es').replace(/(^|[-'’.])(\p{L})/gu, (m, sep, ch) => sep + ch.toLocaleUpperCase('es'));
}

function caseWords(value, { particles, keepAcronyms }) {
  if (typeof value !== 'string') return value;
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) return value;
  const allUpper = !hasLower(text);
  let first = true;
  return text.split(' ').map((w) => {
    const isFirst = first;
    if (/\p{L}/u.test(w)) first = false;
    if (!/\p{L}/u.test(w)) return w; // números, «(1900)», signos
    // Mayúsculas internas escritas a propósito («McDonald», «DiMaría»): se respetan.
    if (/\p{Ll}/u.test(w) && /\p{Lu}/u.test(w.slice(1))) return w.charAt(0).toLocaleUpperCase('es') + w.slice(1);
    // Siglas en un texto que no está todo en mayúsculas («CABA», «UTN»).
    if (keepAcronyms && !allUpper && !hasLower(w) && w.replace(/[^\p{L}]/gu, '').length <= 4) return w;
    const lower = w.toLocaleLowerCase('es');
    if (!isFirst && particles.has(lower)) return lower;
    return capitalize(w);
  }).join(' ');
}

/** Nombre o apellido de una persona. */
function personName(v) {
  return caseWords(v, { particles: PERSON_PARTICLES, keepAcronyms: false });
}

/** Ciudad, provincia, país o nombre de una escuela. */
function placeName(v) {
  return caseWords(v, { particles: PLACE_PARTICLES, keepAcronyms: true });
}

// «Nacionalidad»: gentilicio («argentino»), corregido si tiene un error de tipeo («Agentino» → «argentino»);
// la primera letra del campo va en mayúscula por ser lo primero que se escribe («Argentino», «Argentino-chileno»).
// Un país conocido se escribe con sus tildes y mayúsculas, sin preguntar («peru» → «Perú», «costa rica» → «Costa Rica»).
const { fixGentilicio } = require('./spelling');
// Países conocidos, por su forma sin tildes: se escriben con su forma correcta («Peru» → «Perú»).
const COUNTRY_FORMS = new Map(require('./lexicon').COUNTRIES.map((c) => [strip(c), c]));
// Abreviaturas que se completan solas («Arg» → «Argentino»).
const ABBREVIATIONS = { arg: 'argentino', 'arg.': 'argentino' };

/** Nacionalidad: gentilicio en minúscula (corregido si estaba mal tipeado) y mayúscula inicial del campo. */
function nationality(v) {
  if (typeof v !== 'string') return v;
  const text = v.trim().replace(/\s+/g, ' ');
  if (!text) return v;
  const joined = text.split(/(\s*[-/,]\s*)/).map((part, i) => {
    if (i % 2) return part.trim() === ',' ? ', ' : part.trim(); // separador
    if (ABBREVIATIONS[strip(part)]) return ABBREVIATIONS[strip(part)];
    const g = fixGentilicio(part);
    if (g) return g;
    if (COUNTRY_FORMS.has(strip(part))) return COUNTRY_FORMS.get(strip(part));
    return part.toLocaleLowerCase('es');
  }).join('');
  return joined.charAt(0).toLocaleUpperCase('es') + joined.slice(1);
}

// «Profesión»: sustantivos comunes → minúscula salvo la primera letra del campo, con errores de tipeo y tildes
// corregidos según el diccionario («Estdiante» → «Estudiante», «Profesora de Ingles» → «Profesora de inglés»).
// Las palabras que no se reconocen quedan en minúscula; las de una letra y las siglas conocidas, como se escribieron.
const { fixProfessionWord } = require('./spelling');
const KEEP = require('./lexicon').PROFESSION_KEEP;

/** Profesión: mayúscula inicial del campo, resto en minúscula, tipeo y tildes corregidos. */
function profession(v) {
  if (typeof v !== 'string') return v;
  let text = v.trim().replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\s+[.,;:-]+$/, '');
  if (!text) return v;
  text = text.replace(/\p{L}+/gu, (w) => {
    if (w.length === 1) return w;
    const fixed = fixProfessionWord(w);
    return fixed || w.toLocaleLowerCase('es');
  });
  for (const k of KEEP) text = text.replace(new RegExp(`(^|[^\\p{L}])${k}(?=$|[^\\p{L}])`, 'giu'), (m, pre) => pre + k);
  return text.charAt(0).toLocaleUpperCase('es') + text.slice(1);
}

// Nombre de un producto de Compras: las palabras comunes se corrigen (tipeo y tildes) y van en minúscula
// («remra Negra» → «Remera negra»); las que no se reconocen (marcas, nombres) y las siglas quedan como se
// escribieron; «Mei Hua», «Kung Fu», etc. con sus mayúsculas; la primera letra del campo, en mayúscula.
const { fixProductWord } = require('./spelling');
const PRODUCT_KEEP = require('./lexicon').PRODUCT_KEEP;

/** Producto: mayúscula inicial, palabras comunes corregidas y en minúscula, el resto como se escribió. */
function product(v) {
  if (typeof v !== 'string') return v;
  let text = v.trim().replace(/\s+/g, ' ');
  if (!text) return v;
  // Todo en mayúsculas (Bloq Mayús): solo se conservan las siglas cortas («REMERA XL» → «Remera XL»).
  const allUpper = !hasLower(text);
  text = text.replace(/\p{L}+/gu, (w) => {
    const upper = w.length > 1 && !hasLower(w);
    if (upper && (!allUpper || w.length <= 3)) return w; // sigla («DVD», «XL») o mayúsculas a propósito
    return fixProductWord(w) || (allUpper ? w.toLocaleLowerCase('es') : w);
  });
  for (const k of PRODUCT_KEEP) text = text.replace(new RegExp(`(^|[^\\p{L}])${k}(?=$|[^\\p{L}])`, 'giu'), (m, pre) => pre + k);
  return text.charAt(0).toLocaleUpperCase('es') + text.slice(1);
}

/** Dirección «calle N° …, Localidad (CP)»: solo se corrige la localidad (lo que va después de la última coma). */
function address(v) {
  if (typeof v !== 'string') return v;
  const i = v.lastIndexOf(',');
  if (i < 0) return v.trim();
  const m = /^(\s*)([^()]*?)(\s*\(.*)?$/.exec(v.slice(i + 1));
  if (!m || !m[2].trim()) return v.trim();
  return `${v.slice(0, i).trim()}, ${placeName(m[2])}${m[3] || ''}`.trim();
}

module.exports = { personName, placeName, nationality, address, profession, product };
