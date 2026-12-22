import React, { useEffect, useState } from 'react';
import { compare, sortKey } from '../tableSort.js';

// Paginado y orden por columna para las tablas largas (Alumnos, Pagos, Reportes).
// Como la tabla solo tiene en pantalla la página visible, el orden se hace acá sobre TODAS las filas (no en el DOM,
// que ordenaría solo la página): la tabla lleva data-nosort y cada cabecera ordenable usa sortProps(i).
//  - columns: una entrada por cabecera; null = no ordenable; { value: (fila) => valor } = ordenable por ese valor
//    (número, o texto como se ve en pantalla: fechas dd/mm/aaaa, meses «Noviembre 2026», etc.). Vacío/null va al final.
//  - storageKey: dónde se recuerda el tamaño de página elegido (25/50/100/Todos; por defecto 50).
//  - resetOn: al cambiar alguno de estos valores (búsqueda, filtros, mes…) se vuelve a la primera página.
// La búsqueda, los filtros y los totales se siguen calculando sobre la lista completa (afuera de este hook).
const PAGE_SIZES = [25, 50, 100];

const readSize = (storageKey) => {
  try { const v = localStorage.getItem(storageKey); const n = Number(v); return v !== null && (PAGE_SIZES.includes(n) || n === 0) ? n : 50; } catch { return 50; }
};
const keyOf = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? { n: v } : null) : sortKey(v ?? ''));

export function usePaged(rows, { columns, storageKey, resetOn = [] }) {
  const [sort, setSort] = useState(null); // { col, dir } — sin orden: el que viene de la base
  const [page, setPage] = useState(1);
  const [size, setSizeState] = useState(() => readSize(storageKey));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(1); }, [...resetOn, sort, size]);
  // si cambian las columnas (p. ej. se agrega una), el orden elegido ya no corresponde: vuelve al de la base
  useEffect(() => { setSort(null); }, [columns]);

  let sorted = rows || [];
  if (sort && columns[sort.col]) {
    const get = columns[sort.col].value;
    const keyed = sorted.map((r) => ({ r, k: keyOf(get(r)) }));
    keyed.sort((x, y) => (x.k === null || y.k === null ? compare(x.k, y.k) : sort.dir === 'asc' ? compare(x.k, y.k) : compare(y.k, x.k)));
    sorted = keyed.map((x) => x.r);
  }
  const pages = size ? Math.max(1, Math.ceil(sorted.length / size)) : 1;
  const current = Math.min(page, pages);
  const visible = size ? sorted.slice((current - 1) * size, current * size) : sorted;

  const setSize = (n) => { setSizeState(n); try { localStorage.setItem(storageKey, String(n)); } catch { /* sin almacenamiento */ } };
  // Atributos de una cabecera: clase (ordenable / flecha), aria-sort y clic. extra = clases propias de la cabecera.
  const sortProps = (i, extra = '') => {
    if (!columns[i]) return { className: extra || undefined };
    const on = sort?.col === i;
    return {
      className: `sortable ${extra} ${on ? `sort-${sort.dir}` : ''}`.trim(),
      title: 'Ordenar por esta columna',
      'aria-sort': on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none',
      onClick: () => setSort((st) => (st && st.col === i ? { col: i, dir: st.dir === 'asc' ? 'desc' : 'asc' } : { col: i, dir: 'asc' })),
    };
  };
  const pager = <Pager page={current} pages={pages} total={sorted.length} size={size} onPage={setPage} onSize={setSize} />;
  return { visible, total: sorted.length, sortProps, pager };
}

// Números de página a mostrar: la primera, la última y las cercanas a la actual (… en los saltos).
function pageList(page, pages) {
  const set = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const out = [];
  [...set].sort((a, b) => a - b).forEach((p, i, arr) => { if (i && p - arr[i - 1] > 1) out.push('…' + p); out.push(p); });
  return out;
}

export function Pager({ page, pages, total, size, onPage, onSize }) {
  const from = total ? (page - 1) * (size || total) + 1 : 0;
  const to = size ? Math.min(total, page * size) : total;
  return (
    <div className="pager">
      <span className="muted small">Mostrando {from}–{to} de {total}</span>
      {pages > 1 && (
        <div className="pager-pages">
          <button className="btn btn-sm" disabled={page === 1} onClick={() => onPage(page - 1)} aria-label="Página anterior">‹ Anterior</button>
          {pageList(page, pages).map((p) => (typeof p === 'string'
            ? <span key={p} className="muted">…</span>
            : <button key={p} className={`btn btn-sm ${p === page ? 'is-current' : ''}`} onClick={() => onPage(p)} aria-current={p === page ? 'page' : undefined}>{p}</button>))}
          <button className="btn btn-sm" disabled={page === pages} onClick={() => onPage(page + 1)} aria-label="Página siguiente">Siguiente ›</button>
        </div>
      )}
      <label className="muted small pager-size">Por página{' '}
        <select value={size} onChange={(e) => onSize(Number(e.target.value))}>
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          <option value={0}>Todos</option>
        </select>
      </label>
    </div>
  );
}
