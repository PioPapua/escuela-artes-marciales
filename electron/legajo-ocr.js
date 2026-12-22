// Segunda lectura de renglones puntuales del legajo (e-mail, domicilio, localidad y código postal): con las
// posiciones de las palabras de la primera lectura se recorta el espacio entre el rótulo y el rótulo siguiente
// (o el borde del papel) y se lee como una sola línea. Lee mucho mejor que el texto de la página entera
// (no pierde la primera letra, no mezcla la raya del renglón ni el texto del rótulo).
const EMAIL_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-';

const FIELDS = {
  email: { label: /mail/i, stop: /cal.?dad|^Loc/i, chars: EMAIL_CHARS },
  // «Domicilio Real:»: se toma «Real:» solo si está en el mismo renglón que «Domicilio» (no el «reales» del final)
  domicilio: { label: /Domic/i, then: /^Real/i, stop: null },
  localidad: { label: /cal.?dad/i, stop: /^C.?[oa0]d|Post/i },
  cp: { label: /Post/i, stop: null, chars: '0123456789' },
};

// Recortes candidatos para un renglón: del rótulo hacia la derecha con varios anchos (el renglón vacío que sobra
// a la derecha confunde al OCR, y un recorte corto corta el dato): después se elige la mejor lectura.
function rectsFor(words, { label, then, stop }) {
  let lab = words.find((w) => label.test(w.text));
  if (!lab) return [];
  const h = Math.max(8, lab.bbox.y1 - lab.bbox.y0);
  const sameLine = (w) => Math.abs((w.bbox.y0 + w.bbox.y1) / 2 - (lab.bbox.y0 + lab.bbox.y1) / 2) < h * 1.2;
  if (then) {
    const next = words.find((w) => then.test(w.text) && w.bbox.x0 > lab.bbox.x1 && w.bbox.x0 - lab.bbox.x1 < h * 3 && sameLine(w));
    if (next) lab = next;
  }
  const end = stop && words.filter((w) => stop.test(w.text) && w.bbox.x0 > lab.bbox.x1 && sameLine(w)).sort((a, b) => a.bbox.x0 - b.bbox.x0)[0];
  const maxX = Math.max(...words.map((w) => w.bbox.x1));
  const left = lab.bbox.x1 + 2;
  const limit = end ? end.bbox.x0 - 6 : maxX;
  const top = Math.max(0, lab.bbox.y0 - Math.round(h * 0.5));
  const height = Math.round(h * 2);
  if (end) return limit - left >= h * 1.5 ? [{ left, top, width: limit - left, height }] : []; // entre dos rótulos: un solo recorte
  const widths = [...new Set([6, 10, 14, 19, 25].map((k) => Math.min(Math.round(k * h), limit - left)))].filter((wd) => wd >= h * 1.5);
  return widths.map((width) => ({ left, top, width, height }));
}

const score = (t) => t.replace(/[^A-Za-z0-9@]/g, '').length;

async function readLines(worker, image, words) {
  const out = {};
  if (!words || !words.length) return out;
  const img = Buffer.isBuffer(image) ? image : Buffer.from(image);
  try {
    for (const [key, f] of Object.entries(FIELDS)) {
      const rects = rectsFor(words, f);
      if (!rects.length) continue;
      await worker.setParameters({ tessedit_char_whitelist: f.chars || '', tessedit_pageseg_mode: '7' });
      const reads = [];
      for (const rectangle of rects) {
        try {
          const { data } = await worker.recognize(img, { rectangle });
          const text = data.text.replace(/\s+/g, ' ').trim();
          if (score(text)) reads.push({ text, conf: data.confidence });
        } catch { /* recorte ilegible */ }
      }
      if (!reads.length) continue;
      // entre las lecturas confiables (cerca de la mejor confianza) gana la más larga: la corta suele estar cortada
      const top = Math.max(...reads.map((r) => r.conf));
      const ok = reads.filter((r) => r.conf >= Math.max(40, top - 12));
      const pick = (ok.length ? ok : reads).sort((a, b) => score(b.text) - score(a.text) || b.conf - a.conf)[0];
      out[key] = pick.text;
    }
  } finally {
    await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '6' });
  }
  return out;
}

module.exports = { readLines };
