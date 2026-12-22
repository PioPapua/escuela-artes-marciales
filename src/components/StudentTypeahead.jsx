import React, { useMemo, useState } from 'react';
import { fmtStudentNumber, fullName } from '../util.js';
import { matchesPerson, normText, searchWords } from '../search.js';

const MIN_CHARS = 3;
const MAX_RESULTS = 12;

// Buscador de alumnos: muestra coincidencias a partir de 3 letras, o de 1 cifra (N.º de alumno). Busca como todos
// los buscadores de la app (src/search.js): sin tildes, palabras en cualquier orden, por nombre, apellido, N.º o DNI.
// value = id del alumno elegido ('' si ninguno); onChange(id).
// Si la lista incluye inactivos (ex alumnos que vuelven, p. ej. a un seminario), van al final, bajo el título
// «Inactivos» y en gris: lo habitual es inscribir activos, que quedan arriba.
// locked: el alumno viene elegido (se abrió desde su ficha) y no se puede cambiar.
export default function StudentTypeahead({ students, value, onChange, autoFocus, required, locked = false, emptyText = 'No hay alumnos que coincidan.' }) {
  const selected = (students || []).find((s) => String(s.id) === String(value)) || null;
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const q = normText(text);
  const matches = useMemo(() => {
    if (q.length < MIN_CHARS && !/^\d+$/.test(q)) return [];
    const words = searchWords(q);
    const found = (students || []).filter((s) => matchesPerson(s, words));
    const active = found.filter((s) => s.active !== 0);
    return [...active, ...found.filter((s) => s.active === 0)].slice(0, Math.max(MAX_RESULTS, Math.min(active.length, MAX_RESULTS) + 5));
  }, [q, students]);

  const pick = (s) => { onChange(String(s.id)); setText(''); setOpen(false); };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, matches.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    else if (e.key === 'Enter' && open && matches[hi]) { e.preventDefault(); pick(matches[hi]); }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
  };

  if (locked && !selected) return <div className="typeahead-selected muted">Cargando…</div>;
  if (selected) {
    return (
      <div className="typeahead-selected">
        <strong>{fullName(selected)}</strong>{selected.active === 0 && <span className="badge badge-neutral">Inactivo</span>}
        {selected.student_number && <span className="muted small">N.º {fmtStudentNumber(selected.student_number)}</span>}
        {!locked && <button type="button" className="btn btn-sm" onClick={() => onChange('')}>Cambiar</button>}
      </div>
    );
  }
  return (
    <div className="typeahead">
      <input value={text} autoFocus={autoFocus} placeholder="Nombre, apellido, DNI o N.º…"
        aria-label="Buscar alumno" role="combobox" aria-expanded={open && q.length >= MIN_CHARS} aria-autocomplete="list"
        onChange={(e) => { setText(e.target.value); setOpen(true); setHi(0); }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown}
        required={required} />
      {open && q.length >= MIN_CHARS && (
        <ul className="typeahead-list" role="listbox">
          {matches.length === 0 ? <li className="typeahead-empty muted">{emptyText}</li>
            : matches.map((s, i) => (
              <React.Fragment key={s.id}>
                {s.active === 0 && (i === 0 || matches[i - 1].active !== 0) && <li className="typeahead-group" role="presentation">Inactivos</li>}
                <li role="option" aria-selected={i === hi} className={`${i === hi ? 'active' : ''} ${s.active === 0 ? 'is-inactive' : ''}`}
                  onMouseDown={(e) => { e.preventDefault(); pick(s); }} onMouseEnter={() => setHi(i)}>
                  <span>{fullName(s)}{s.active === 0 && <span className="small"> (inactivo)</span>}</span>{s.student_number && <span className="muted small">N.º {fmtStudentNumber(s.student_number)}</span>}
                </li>
              </React.Fragment>
            ))}
        </ul>
      )}
    </div>
  );
}
