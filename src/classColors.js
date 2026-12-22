// Color de cada clase según su disciplina, y tonalidad según el nivel (adultos más oscuro, niños más claro).
// Todos los tonos son claros o medios para que el texto oscuro se lea bien.
//   bg: fondo del bloque · edge: franja izquierda · text: color de la hora
const PALETTES = {
  bakSiuLam: { // rojos
    adultos: { bg: '#f4a7a7', edge: '#d64545', text: '#9b1c1c' },
    jovenes: { bg: '#f9cccc', edge: '#e57b7b', text: '#a83232' },
    ninos: { bg: '#fde6e6', edge: '#f0a8a8', text: '#b54747' },
  },
  taiji: { bg: '#c3dbf7', edge: '#4a8de0', text: '#1e4f91' }, // azul
  bagua: { bg: '#c6e8cf', edge: '#3fae5e', text: '#1d6b35' }, // verde
  wingChun: { bg: '#dfe2e7', edge: '#8c95a3', text: '#4b5563' }, // gris
  otra: { bg: '#f3e8ff', edge: '#a37be0', text: '#5b3a9b' }, // disciplinas no previstas
};

const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function disciplineKey(cls) {
  const t = norm(`${cls.discipline || ''} ${cls.name || ''}`);
  if (t.includes('bak siu lam') || t.includes('baksiulam')) return 'bakSiuLam';
  if (t.includes('taiji') || t.includes('tai chi') || t.includes('taichi')) return 'taiji';
  if (t.includes('bagua')) return 'bagua';
  if (t.includes('wing chun') || t.includes('wingchun')) return 'wingChun';
  return 'otra';
}

function levelKey(cls) {
  const t = norm(`${cls.level || ''} ${cls.name || ''}`);
  if (t.includes('nino') || t.includes('infantil')) return 'ninos';
  if (t.includes('joven') || t.includes('adolescente') || t.includes('juvenil')) return 'jovenes';
  return 'adultos';
}

export function classColor(cls) {
  const p = PALETTES[disciplineKey(cls)];
  return p.bg ? p : p[levelKey(cls)];
}

// Para la leyenda: un ejemplo de cada color en uso, en orden de aparición.
export function legendFor(classes) {
  const seen = new Map();
  for (const c of classes) {
    const d = disciplineKey(c);
    const key = d === 'bakSiuLam' ? `${d}-${levelKey(c)}` : d;
    if (seen.has(key)) continue;
    const label = d === 'bakSiuLam'
      ? `Bak Siu Lam ${{ adultos: 'Adultos', jovenes: 'Jóvenes', ninos: 'Niños' }[levelKey(c)]}`
      : d === 'otra' ? 'Otras' : (c.discipline || c.name);
    seen.set(key, { key, label, color: classColor(c) });
  }
  const order = ['bakSiuLam-adultos', 'bakSiuLam-jovenes', 'bakSiuLam-ninos', 'taiji', 'bagua', 'wingChun', 'otra'];
  return [...seen.values()].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
}
