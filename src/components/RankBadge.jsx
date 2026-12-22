import React from 'react';

// Colores reconocidos en el nombre del grado (masculino, femenino y sinónimos).
// Orden: primero las palabras más específicas, para que "celeste" no se tome como otra cosa.
const COLORS = [
  // bg: fondo claro · fg: texto (el mismo color, oscuro) · mid: tono medio (borde y franja de la punta)
  { words: ['blanco', 'blanca'], bg: '#ffffff', fg: '#374151', mid: '#cbd0d8' },
  { words: ['amarillo', 'amarilla'], bg: '#fef08a', fg: '#713f12', mid: '#eab308' },
  { words: ['naranja', 'anaranjado', 'anaranjada'], bg: '#fed7aa', fg: '#9a3412', mid: '#f97316' },
  { words: ['verde'], bg: '#bbf7d0', fg: '#166534', mid: '#22c55e' },
  { words: ['celeste'], bg: '#bae6fd', fg: '#075985', mid: '#38bdf8' },
  { words: ['azul'], bg: '#c7d7fe', fg: '#1e3a8a', mid: '#3b6ef0' },
  { words: ['violeta', 'morado', 'morada', 'purpura', 'lila'], bg: '#ddd6fe', fg: '#5b21b6', mid: '#8b5cf6' },
  { words: ['rosa', 'rosado', 'rosada'], bg: '#fbcfe8', fg: '#9d174d', mid: '#ec4899' },
  { words: ['rojo', 'roja', 'bordo', 'bordó'], bg: '#fecaca', fg: '#991b1b', mid: '#e5484d' },
  { words: ['marron', 'cafe'], bg: '#ead7c3', fg: '#5c3a1a', mid: '#a16a3a' },
  { words: ['gris', 'plateado', 'plateada', 'plata'], bg: '#e5e7eb', fg: '#374151', mid: '#9ca3af' },
  { words: ['dorado', 'dorada', 'oro'], bg: '#f6e7b0', fg: '#6b5200', mid: '#c9a227' },
  { words: ['negro', 'negra'], bg: '#d1d5db', fg: '#111827', mid: '#4b5563' },
];

const normalize = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Devuelve los colores que aparecen en el texto, en el orden en que aparecen (máximo dos).
export function rankColors(rank) {
  const words = normalize(rank || '').split(/[^a-z]+/).filter(Boolean);
  const found = [];
  for (const w of words) {
    const c = COLORS.find((x) => x.words.some((k) => normalize(k) === w));
    if (c && !found.includes(c)) found.push(c);
    if (found.length === 2) break;
  }
  return found;
}

export default function RankBadge({ rank }) {
  if (!rank) return null;
  const [a, b] = rankColors(rank);
  if (!a) return <span className="badge badge-neutral rank-badge">{rank}</span>;
  // Dos colores (p. ej. "Amarillo punta verde"): fondo del primero y una franja del segundo al final,
  // como la punta del cinturón; el texto queda siempre sobre el color principal.
  const style = {
    background: b ? `linear-gradient(90deg, ${a.bg} 0 calc(100% - 12px), ${b.mid} calc(100% - 12px) 100%)` : a.bg,
    color: a.fg,
    border: `1px solid ${a.mid}`,
    paddingRight: b ? 20 : undefined,
    backgroundOrigin: 'border-box', // si no, el degradé se repite debajo del borde izquierdo
  };
  return <span className="badge rank-badge" style={style}>{rank}</span>;
}

// Faja como chip chico sin texto (solo el color; si tiene dos, la punta del segundo al final), para listados.
// El nombre de la faja se ve en la ficha del alumno.
export function RankDot({ rank }) {
  if (!rank) return null;
  const [a, b] = rankColors(rank);
  const white = (c) => c.words.includes('blanco');
  const fill = (c) => (white(c) ? '#ffffff' : c.mid);
  const style = a ? {
    background: b ? `linear-gradient(90deg, ${fill(a)} 0 calc(100% - 6px), ${fill(b)} calc(100% - 6px) 100%)` : fill(a),
    borderColor: white(a) ? '#b8bec8' : a.mid,
  } : { background: '#e5e7eb', borderColor: '#c5c9d1' }; // faja sin color reconocible
  return <span className="rank-dot" style={style} role="img" aria-label={`Faja: ${rank}`} title={rank} />;
}
