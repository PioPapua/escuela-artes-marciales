// Orden por columna para todas las tablas de la app (class="table"): un clic en la cabecera ordena de forma
// ascendente y otro clic, descendente. Funciona sobre el DOM, así que alcanza también a las tablas nuevas.
//  - Se reordenan solo las filas del <tbody> (los totales del <tfoot> quedan abajo).
//  - Si los datos cambian (se agrega, borra o edita una fila), la tabla se vuelve a ordenar sola.
//  - No se ordenan: las cabeceras vacías o con botones (p. ej. los días de la planilla de asistencia) ni las
//    tablas con data-nosort (p. ej. la escala de grados, donde el orden de las filas es el orden de las fajas).
//  - Una celda puede indicar su valor de orden con data-sort; si no, se usa su texto (fechas dd/mm/aaaa, meses
//    «Noviembre 2026», montos «$ 1.500», números y porcentajes se ordenan por su valor).
//  - Fechas con horario: data-sort «aaaa-mm-dd», «aaaa-mm-dd hh:mm» y/o «#id» al final. Si dos filas tienen la misma
//    fecha, desempata el horario y, si no hay o también coincide, el orden en que se registraron (el id).
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const state = new WeakMap(); // table → { col, dir, observer }

function cellText(td) {
  if (!td) return '';
  if (td.dataset.sort !== undefined) return td.dataset.sort;
  const field = td.querySelector('input:not([type=checkbox]), select, textarea');
  if (field) return field.value;
  return td.textContent;
}

// Valor de orden: { n } numérico o { s } texto; null = vacío (siempre al final).
export function sortKey(raw) {
  const t = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!t || /^[—–-]$/.test(t)) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?(?:#(\d+))?$/);
  if (m) return { n: Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]), t: (Number(m[4] || 0) * 3600 + Number(m[5] || 0) * 60 + Number(m[6] || 0)) * 1e9 + Number(m[7] || 0) };
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return { n: Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]) };
  m = t.toLowerCase().match(/^([a-záéíóú]+) (\d{4})$/);
  if (m && MONTHS.includes(m[1])) return { n: Number(m[2]) * 100 + MONTHS.indexOf(m[1]) + 1 };
  m = t.match(/^(\d+) bis$/i); // número de alumno con «bis»: va justo después del número
  if (m) return { n: Number(m[1]) + 0.5 };
  m = t.match(/^(?:USD|\$)? ?(-?\d{1,3}(?:\.\d{3})+|-?\d+)(?:,(\d+))? ?%?$/);
  if (m) return { n: Number(`${m[1].replace(/\./g, '')}.${m[2] || 0}`) };
  return { s: t };
}

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
// Compara dos valores de sortKey (para tablas que se ordenan en React, p. ej. las paginadas).
export function compare(a, b) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  if (a.n !== undefined && b.n !== undefined) return a.n - b.n || (a.t ?? 0) - (b.t ?? 0); // misma fecha: el horario
  if (a.n !== undefined) return -1;
  if (b.n !== undefined) return 1;
  return collator.compare(a.s, b.s);
}

const headCells = (table) => [...(table.tHead?.rows[0]?.cells || [])];

function applySort(table) {
  const st = state.get(table);
  const body = table.tBodies[0];
  if (!st || !body) return;
  const rows = [...body.rows];
  // filas tipo «no hay datos» (una sola celda que ocupa todo el ancho): no se ordena
  if (rows.length < 2 || rows.some((r) => r.cells.length === 1 && r.cells[0].colSpan > 1)) return;
  const keyed = rows.map((r) => ({ r, k: sortKey(cellText(r.cells[st.col])) }));
  keyed.sort((x, y) => {
    if (x.k === null || y.k === null) return compare(x.k, y.k); // los vacíos siempre al final
    return st.dir === 'asc' ? compare(x.k, y.k) : compare(y.k, x.k);
  });
  if (keyed.every((x, i) => x.r === rows[i])) return; // ya estaba en orden: no se toca (no se pierde el foco)
  keyed.forEach((x) => body.appendChild(x.r));
  st.observer.takeRecords(); // los movimientos propios no disparan otro ordenamiento
}

function paintHeaders(table) {
  const st = state.get(table);
  headCells(table).forEach((th, i) => {
    th.classList.toggle('sort-asc', !!st && st.col === i && st.dir === 'asc');
    th.classList.toggle('sort-desc', !!st && st.col === i && st.dir === 'desc');
    if (th.classList.contains('sortable')) th.setAttribute('aria-sort', st && st.col === i ? (st.dir === 'asc' ? 'ascending' : 'descending') : 'none');
  });
}

const isSortable = (th) => {
  const table = th.closest('table');
  return table && table.classList.contains('table') && !table.hasAttribute('data-nosort')
    && th.parentElement?.parentElement === table.tHead && th.textContent.trim() !== ''
    && !th.querySelector('button, input, select, a');
};

function onClick(e) {
  if (e.target.closest('button, input, select, a')) return;
  const th = e.target.closest('th');
  if (!th || !isSortable(th)) return;
  const table = th.closest('table');
  const col = headCells(table).indexOf(th);
  let st = state.get(table);
  if (!st) {
    const observer = new MutationObserver(() => {
      if (!table.isConnected) { observer.disconnect(); return; }
      applySort(table);
    });
    st = { col, dir: 'asc', observer };
    state.set(table, st);
    if (table.tBodies[0]) observer.observe(table.tBodies[0], { childList: true, subtree: true, characterData: true });
  } else if (st.col === col) {
    st.dir = st.dir === 'asc' ? 'desc' : 'asc';
  } else {
    st.col = col; st.dir = 'asc';
  }
  paintHeaders(table);
  applySort(table);
}

// Marca las cabeceras ordenables (cursor e indicador) a medida que aparecen tablas en pantalla.
function markHeaders(root = document) {
  root.querySelectorAll?.('table.table thead th:not(.sortable)').forEach((th) => {
    if (isSortable(th)) {
      th.classList.add('sortable');
      th.title = th.title || 'Ordenar por esta columna';
      th.setAttribute('aria-sort', 'none');
    }
  });
  // si React reescribió las clases de una cabecera, se vuelve a pintar la flecha de la columna ordenada
  root.querySelectorAll?.('table.table').forEach((t) => { if (state.has(t)) paintHeaders(t); });
}

export function installTableSort() {
  document.addEventListener('click', onClick);
  markHeaders();
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; markHeaders(); });
  }).observe(document.body, { childList: true, subtree: true });
}
