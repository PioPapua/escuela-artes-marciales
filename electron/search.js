// COPIA de src/search.js (el backend es CommonJS): cualquier cambio, en los dos. test/search.test.mjs verifica que coincidan.
// Búsqueda de personas, igual en todos los buscadores de la app (y en electron/search.js, que debe ser idéntico):
//  - Sin importar tildes ni mayúsculas: «martin» encuentra a «Martín».
//  - Cada palabra se busca por separado y en cualquier orden: «Perez Juan» y «Juan Pérez» encuentran a Juan Pérez.
//  - Por nombre, apellido, N.º de alumno o DNI (con o sin puntos). Un número busca el N.º de alumno exacto, con o sin
//    ceros adelante («1» y «0001» son el mismo); desde 4 cifras también busca dentro del DNI.
//  - extra: otros textos del renglón en los que también se busca (p. ej. el concepto de un pago o el grado).
// N.º de alumno siempre con 4 cifras: 1 → «0001»; «253 bis» → «0253 bis». En la base se guarda sin ceros.
function fmtStudentNumber(n) {
  if (n === null || n === undefined || n === '') return '';
  const m = /^(\d+)(.*)$/.exec(String(n).trim());
  return m ? m[1].padStart(4, '0') + m[2] : String(n);
}
const normText = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const digits = (t) => String(t ?? '').replace(/\D/g, '');

function searchWords(query) {
  return normText(query).split(' ').filter(Boolean).map((w) => (/^[\d.]+$/.test(w) ? w.replace(/\./g, '') : w)).filter(Boolean);
}

function matchesPerson(p, query, extra = []) {
  const words = Array.isArray(query) ? query : searchWords(query);
  if (!words.length) return true;
  const text = normText([p.first_name, p.last_name, ...extra].join(' '));
  const number = normText(p.student_number);
  const head = (/^\d+/.exec(number) || [''])[0]; // la parte numérica del N.º («253» de «253 bis»)
  const dni = digits(p.dni);
  return words.every((w) => text.includes(w)
    || (/^\d+$/.test(w) && ((head !== '' && Number(head) === Number(w)) || (w.length >= 4 && dni.includes(w))))
    || (!/^\d+$/.test(w) && number.includes(w))); // «bis» del N.º
}

module.exports = { normText, searchWords, matchesPerson, fmtStudentNumber };
