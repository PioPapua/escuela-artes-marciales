import { useCallback } from 'react';
import { call } from '../api.js';
import { useUi } from './ui.jsx';

const LABELS = {
  first_name: 'Nombre', last_name: 'Apellido', buyer_first_name: 'Nombre', buyer_last_name: 'Apellido',
  nationality: 'Nacionalidad', address: 'Dirección', birth_city: 'Ciudad de nacimiento', birth_province: 'Provincia de nacimiento',
};

// Antes de guardar: revisa los nombres propios que cambiaron y, por cada posible error de tipeo, pregunta en un
// modal si se corrige o se deja. Devuelve los datos (con las correcciones elegidas) o null si se cerró el modal
// (la persona vuelve al formulario sin guardar). Lo que se deja como está no se vuelve a preguntar.
// data/original usan los nombres de campo estándar (first_name, last_name, nationality, address, birth_city…).
export function useSpellReview() {
  const { askSpelling } = useUi();
  return useCallback(async (data, original = {}) => {
    let items;
    try { items = await call('spellCheck', { data, original }); } catch { return data; } // si falla, no frena el guardado
    if (!items.length) return data;
    const fixes = [];
    for (const it of items) {
      const text = data[it.field];
      const choice = await askSpelling({
        ...it, label: LABELS[it.field] || it.field, before: text.slice(0, it.start), after: text.slice(it.end),
      });
      if (choice === null) return null;
      if (choice === 'fix') fixes.push(it);
      else await call('acceptSpelling', { word: it.word }).catch(() => {});
    }
    const out = { ...data };
    // De atrás para adelante, así las posiciones de las otras palabras del mismo campo siguen valiendo.
    for (const it of fixes.sort((a, b) => b.start - a.start)) {
      out[it.field] = out[it.field].slice(0, it.start) + it.suggestion + out[it.field].slice(it.end);
    }
    return out;
  }, [askSpelling]);
}
