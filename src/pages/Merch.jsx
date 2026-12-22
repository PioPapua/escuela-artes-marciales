import React, { useState } from 'react';
import { call } from '../api.js';
import { Badge, BadgeButton, Empty, Field, Loading, Modal, PageHeader, PayStatus, rowClick, useAction, useData, useDebounced, useForm, useUi } from '../components/ui.jsx';
import { PaymentChangesModal, PaymentHistory, VoidPaymentDialog, amountWarning, confirmAmount } from '../components/PaymentHistory.jsx';
import Ellipsis from '../components/Ellipsis.jsx';
import StudentTypeahead from '../components/StudentTypeahead.jsx';
import { ReceiptField } from '../components/Receipt.jsx';
import { usePaged } from '../components/Paged.jsx';
import { ReceiptViewer } from '../components/Receipt.jsx';
import { PAYMENT_METHODS, currentPeriod, fmtDate, fmtMoney, fmtPeriod, fullName, periodOptions, today } from '../util.js';
import { matchesPerson, searchWords } from '../search.js';
import { useSpellReview } from '../components/Spelling.jsx';

// Compras (merch): pedidos de remeras, pantalones, buzos, etc. (de alumnos o de gente de afuera), su pago y su entrega, y la
// lista de lo que hay que pedirle al proveedor.
const PAY = { pendiente: ['danger', 'Pendiente'], parcial: ['warn', 'Pago parcial'], pago: ['ok', 'Pagado'], na: ['neutral', '—'] }; // = PayStatus (ui.jsx)
const DELIVERY = { pendiente: ['neutral', 'Sin entregar'], parcial: ['warn', 'Entrega parcial'], entregado: ['ok', 'Entregado'],
  // pedidos para stock: «entregado» = llegó a la escuela
  a_recibir: ['neutral', 'Falta recibir'], stock_parcial: ['warn', 'Llegó una parte'], en_stock: ['ok', 'En la escuela'] };
const ITEM_STATUS = { a_pedir: 'A pedir al proveedor', pedido: 'Pedido al proveedor', recibido: 'En la escuela', entregado: 'Entregado' };
const STOCK_BUYER = 'Stock de la escuela';
const buyerName = (o) => (o.internal ? STOCK_BUYER : fullName(o));
const itemText = (i) => `${i.product_name}${i.size ? ' ' + i.size : ''}${i.qty > 1 ? ' ×' + i.qty : ''}`;

export default function Merch() {
  const [tab, setTab] = useState('pedidos');
  const [editing, setEditing] = useState(null); // {} = nuevo; { internal: true } = nuevo para stock; pedido = edición
  const [products, setProducts] = useState(false);
  return (
    <>
      <PageHeader title="Compras" subtitle="Pedidos de ropa y accesorios de la escuela: quién pide, pago, entrega, proveedor y stock.">
        <button className="btn" onClick={() => setProducts(true)}>Productos y precios</button>
        <button className="btn btn-primary" onClick={() => setEditing({})}>+ Nuevo pedido</button>
      </PageHeader>
      <div className="tabs tabs-page">
        {[['pedidos', 'Pedidos'], ['proveedor', 'Proveedor'], ['stock', 'Stock'], ['pagos', 'Pagos']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'pedidos' && <Orders onEdit={setEditing} />}
      {tab === 'pagos' && <Payments />}
      {tab === 'proveedor' && <Supplier />}
      {tab === 'stock' && <Stock onNewOrder={() => setEditing({ internal: true })} />}
      {products && <Modal title="Productos y precios" onClose={() => setProducts(false)} width={720} guard={false}><Products /></Modal>}
      {editing && <OrderForm order={editing.id ? editing : null} forStock={!editing.id && !!editing.internal} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
    </>
  );
}

// ---------- Pedidos ----------
const COLUMNS = [
  { value: (o) => o.id }, { value: (o) => `${o.date}#${o.id}` }, { value: (o) => buyerName(o) },
  { value: (o) => o.summary }, { value: (o) => o.total }, { value: (o) => PAY[o.pay_status][1] }, { value: (o) => DELIVERY[o.delivery_status][1] }, null,
];
// Filtros rápidos de la pestaña Pedidos (con cuántos hay). «Entregados» muestra el registro de entregas.
const ORDER_FILTERS = [
  ['todos', 'Todos', null],
  ['entregar', 'Para entregar', (o) => !o.internal && o.items.some((i) => i.status === 'recibido')],
  ['pagar', 'Sin pagar', (o) => o.due > 0],
  ['proveedor', 'Esperan proveedor', (o) => o.items.some((i) => i.status === 'a_pedir' || i.status === 'pedido')],
  ['entregados', 'Entregados', null],
];
// Renglones para entregar con un clic: todo lo que falta entregar ya está en la escuela.
const readyToDeliver = (o) => {
  const pend = o.items.filter((i) => i.status !== 'entregado');
  return !o.internal && pend.length && pend.every((i) => i.status === 'recibido') ? pend.map((i) => i.id) : null;
};
function Orders({ onEdit }) {
  const act = useAction();
  const { confirm, notify } = useUi();
  const [orders, , error] = useData(() => call('listMerchOrders', {}));
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('todos');
  const [paying, setPaying] = useState(null);
  const [delivering, setDelivering] = useState(null);
  const words = searchWords(search);
  const test = ORDER_FILTERS.find(([k]) => k === filter)?.[2];
  const list = (orders || []).filter((o) => matchesPerson(o, words, [o.summary, `#${o.id} pedido ${o.id}`, o.internal ? 'stock escuela interno' : ''])
    && (!test || test(o)));
  const { visible, sortProps, pager } = usePaged(list, { columns: COLUMNS, storageKey: 'merch.pageSize', resetOn: [search, filter] });
  const toCollect = list.reduce((t, o) => t + o.due, 0);
  const remove = async (o) => {
    const stockNote = o.internal && o.delivery_status !== 'a_recibir' ? '\n\nLo que ya llegó de este pedido se descuenta del stock.' : '';
    if (!(await confirm(`¿Eliminar el pedido N.º ${o.id} de ${buyerName(o)}?${stockNote}\n\nEs definitivo: no se puede deshacer.`, { okLabel: 'Eliminar', danger: true }))) return;
    await act(() => call('deleteMerchOrder', o.id), 'Pedido eliminado');
  };
  const quickDeliver = async (o, ids) => {
    if (!(await act(() => call('setMerchItemsStatus', { item_ids: ids, status: 'entregado' })))) return;
    notify(`Pedido N.º ${o.id} entregado a ${fullName(o)}`, 'ok', { action: { label: 'Deshacer',
      onClick: () => act(() => call('setMerchItemsStatus', { item_ids: ids, status: 'recibido' }), 'Se deshizo la entrega') } });
  };
  const chips = (
    <div className="filter-chips" role="radiogroup" aria-label="Mostrar">
      {ORDER_FILTERS.map(([k, l, f]) => {
        const n = f && orders ? orders.filter(f).length : 0;
        return (
          <button key={k} type="button" role="radio" aria-checked={filter === k} className={`chip ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>
            {l}{n > 0 && <span className="chip-count">{n}</span>}
          </button>
        );
      })}
    </div>
  );
  if (filter === 'entregados') return <>{chips}<Deliveries /></>;
  return (
    <>
      {chips}
      <div className="toolbar">
        <input className="search" placeholder="Buscar por comprador, DNI, N.º, producto o pedido…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {!orders ? <Loading error={error} /> : list.length === 0 ? (
        <Empty>{orders.length ? 'No hay pedidos que coincidan.' : 'Todavía no hay pedidos. Cargá el primero con «+ Nuevo pedido».'}</Empty>
      ) : (
        <>
          <p className="muted small">{list.length} {list.length === 1 ? 'pedido' : 'pedidos'}{toCollect > 0 && <> · falta cobrar <strong className="text-warn">{fmtMoney(toCollect)}</strong></>}
            {filter === 'entregar' && <> · «Entregar» marca todo el pedido como entregado; si es una parte, tocá el estado de la entrega.</>}</p>
          <div className="card card-flush table-scroll">
            <table className="table table-hover" data-nosort>
              <thead><tr>
                <th {...sortProps(0, 'right')}>N.º</th><th {...sortProps(1)}>Fecha</th><th {...sortProps(2)}>Comprador</th><th {...sortProps(3)}>Productos</th>
                <th {...sortProps(4, 'right')}>Total</th><th {...sortProps(5)}>Pago</th><th {...sortProps(6)}>Entrega</th><th />
              </tr></thead>
              <tbody>
                {visible.map((o) => {
                  const [pt, pl] = PAY[o.pay_status]; const [dt, dl] = DELIVERY[o.delivery_status];
                  const ready = readyToDeliver(o);
                  return (
                    <tr key={o.id} onClick={() => onEdit(o)} title="Editar el pedido">
                      <td className="right muted">{o.id}</td>
                      <td className="nowrap">{fmtDate(o.date)}</td>
                      <td>{o.internal
                        ? <><strong>{STOCK_BUYER}</strong> <Badge tone="neutral">Para stock</Badge>{o.notes && <div className="muted small"><Ellipsis text={o.notes} /></div>}</>
                        : <><strong className="student-name">{fullName(o)}</strong>{o.external ? <> <Badge tone="info">Externo</Badge></> : null}
                          {o.phone && <div className="muted small">{o.phone}</div>}</>}</td>
                      <td className="merch-items"><Ellipsis text={o.summary} tip={o.items.map((i) => `${itemText(i)}: ${ITEM_STATUS[i.status].toLowerCase()}`).join(' · ')} /></td>
                      <td className="right nowrap">{o.internal ? <span className="muted">—</span> : fmtMoney(o.total)}</td>
                      <td onClick={(e) => e.stopPropagation()}>{o.internal ? <span className="muted">—</span> : o.due > 0
                        ? <BadgeButton tone={pt} onClick={() => setPaying(o)} label={`Registrar pago del pedido ${o.id}`}>{pl}</BadgeButton>
                        : <Badge tone={pt}>{pl}</Badge>}</td>
                      <td className="nowrap" onClick={(e) => e.stopPropagation()}>{o.internal
                        ? <span title="Se marca en «Proveedor» cuando llega"><Badge tone={dt}>{dl}</Badge></span>
                        : ready
                          ? <button className="btn btn-sm btn-primary" title="Todo está en la escuela: un clic lo marca entregado" onClick={() => quickDeliver(o, ready)}>Entregar</button>
                          : <BadgeButton tone={dt} onClick={() => setDelivering(o)} label={`Entrega del pedido ${o.id}`}>{dl}</BadgeButton>}</td>
                      <td className="right" onClick={(e) => e.stopPropagation()}>
                        <button className="icon-btn" title="Eliminar el pedido" aria-label={`Eliminar el pedido ${o.id}`} onClick={() => remove(o)}>🗑</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {pager}
          </div>
        </>
      )}
      {paying && <MerchPaymentForm orderId={paying.id} onClose={() => setPaying(null)} onSaved={() => setPaying(null)} />}
      {delivering && <DeliveryForm orderId={delivering.id} onClose={() => setDelivering(null)} />}
    </>
  );
}

// Talles en dos filas (niños y adultos) para las grillas de cantidades.
const isKidSize = (z) => /^\d+$/.test(z);
const sizeGroups = (sizes) => [['Niños', sizes.filter(isKidSize)], ['Adultos', sizes.filter((z) => !isKidSize(z))]].filter(([, l]) => l.length);
// Enter en una cantidad pasa a la siguiente (como Tab), sin guardar; en la última, va al botón de guardar.
const enterNext = (e) => {
  if (e.key !== 'Enter' || !e.target.matches?.('input.grid-qty')) return;
  e.preventDefault();
  const list = [...e.currentTarget.querySelectorAll('input.grid-qty:not(:disabled)')];
  const next = list[list.indexOf(e.target) + 1];
  (next || e.currentTarget.querySelector('.modal-actions .btn-primary'))?.focus();
};
let blockSeq = 0;
const newBlock = (p) => ({ key: ++blockSeq, product_id: p.id, unit_price: p.price ?? '', qty: p.has_sizes ? {} : { '': '1' }, skip: {} });

// Alta / edición de un pedido: quién compra (alumno, de afuera o la escuela) y los productos. Cada producto se agrega
// con un clic y, si tiene talle, se escribe cuántos de cada talle en una grilla. Si la escuela tiene stock, se avisa en
// el mismo renglón y sale del stock (se puede elegir pedirlo igual al proveedor).
function OrderForm({ order, forStock, onClose, onSaved }) {
  const act = useAction();
  const { notify } = useUi();
  const [products] = useData(() => call('listMerchProducts', { includeInactive: true }));
  const [sizes] = useData(() => call('merchSizes'));
  const [stock] = useData(() => call('merchStock'));
  const [students] = useData(() => call('listStudents', { status: 'all' })); // los inactivos aparecen aparte, al final del buscador
  // quién compra: 'alumno' | 'afuera' | 'stock' (pedido interno de la escuela, sin precio ni pago)
  const [kind, setKind] = useState(order ? (order.internal ? 'stock' : order.external ? 'afuera' : 'alumno') : forStock ? 'stock' : 'alumno');
  const external = kind === 'afuera';
  const internal = kind === 'stock';
  const lockedStock = !!order && order.items.some((i) => i.status === 'recibido' || i.status === 'entregado' || i.from_stock);
  const [values, setValues, bind] = useForm(order
    ? { date: order.date, student_id: order.student_id || '', buyer_first_name: order.buyer_first_name || '', buyer_last_name: order.buyer_last_name || '', buyer_phone: order.buyer_phone || '', notes: order.notes || '' }
    : { date: today(), student_id: '', buyer_first_name: '', buyer_last_name: '', buyer_phone: '', notes: '' });
  const review = useSpellReview();
  const [existing, setExisting] = useState(order ? order.items.map((i) => ({ ...i })) : []); // renglones ya guardados (al editar)
  const [blocks, setBlocks] = useState([]); // lo nuevo: un bloque por producto con la cantidad de cada talle
  const formRef = React.useRef(null);
  const prod = (id) => (products || []).find((p) => p.id === Number(id));
  const have = (pid, z) => Math.max(0, (stock || []).find((r) => r.product_id === pid && (r.size || '') === (z || ''))?.stock || 0);
  const setEx = (k, patch) => setExisting((l) => l.map((x, j) => (j === k ? { ...x, ...patch } : x)));
  const setBlock = (key, fn) => setBlocks((l) => l.map((b) => (b.key === key ? fn(b) : b)));
  const focusBlock = (key) => setTimeout(() => formRef.current?.querySelector(`[data-block="${key}"] input.grid-qty`)?.focus(), 0);
  const addProduct = (p) => {
    const found = blocks.find((b) => b.product_id === p.id);
    if (found) { focusBlock(found.key); return; }
    const b = newBlock(p);
    setBlocks((l) => [...l, b]);
    focusBlock(b.key);
  };
  const blockQty = (b) => Object.values(b.qty).reduce((t, q) => t + (Math.max(0, Number(q)) || 0), 0);
  const sizeRank = (z) => (sizes || []).indexOf(z);
  // por talle: cuánto se pide, cuánto hay en la escuela y si se eligió pedirlo igual al proveedor (solo compradores)
  const stockPlan = (b) => (internal ? [] : Object.entries(b.qty)
    .map(([z, q]) => ({ z, q: Number(q) || 0, have: have(b.product_id, z), skip: !!b.skip[z] }))
    .filter((x) => x.q > 0 && x.have > 0).sort((a, c) => sizeRank(a.z) - sizeRank(c.z)));
  const total = existing.reduce((t, i) => t + (Number(i.qty) || 0) * (Number(i.unit_price) || 0), 0)
    + blocks.reduce((t, b) => t + blockQty(b) * (Number(b.unit_price) || 0), 0);
  const repeatLast = async () => {
    const all = await call('listMerchOrders', {}).catch(() => []);
    const last = all.filter((o) => o.internal).sort((a, c) => c.id - a.id)[0];
    if (!last) { notify('Todavía no hay pedidos para stock para repetir', 'error'); return; }
    const m = new Map();
    for (const i of last.items) {
      const p = prod(i.product_id);
      if (!p || !p.active) continue;
      if (!m.has(p.id)) m.set(p.id, { ...newBlock(p), qty: {} });
      const z = p.has_sizes ? i.size || '' : '';
      const b = m.get(p.id); b.qty[z] = String((Number(b.qty[z]) || 0) + i.qty);
    }
    setBlocks([...m.values()]);
    notify(`Se copió el pedido para stock N.º ${last.id}: ajustá las cantidades y guardá`);
  };
  const submit = async (e) => {
    e.preventDefault();
    const empty = blocks.find((b) => blockQty(b) === 0);
    if (empty) { notify(`Escribí cuántos van de ${prod(empty.product_id)?.name} (o quitalo con ✕)`, 'error'); focusBlock(empty.key); return; }
    const newItems = blocks.flatMap((b) => Object.entries(b.qty).filter(([, q]) => Number(q) > 0).sort(([a], [c]) => sizeRank(a) - sizeRank(c))
      .map(([z, q]) => ({ product_id: b.product_id, size: z, qty: Number(q), unit_price: b.unit_price, use_stock: !internal && !b.skip[z] })));
    const items = [...existing, ...newItems];
    if (!items.length) { notify('Tocá un producto para agregarlo al pedido', 'error'); return; }
    let data = { ...values, id: order?.id, internal, student_id: external || internal ? null : values.student_id || null, items };
    if (internal) { data.buyer_first_name = ''; data.buyer_last_name = ''; data.buyer_phone = ''; }
    else if (external) {
      data.student_id = null;
      data = await review(data, order || {});
      if (!data) return;
      setValues((v) => ({ ...v, buyer_first_name: data.buyer_first_name, buyer_last_name: data.buyer_last_name }));
    } else { data.buyer_first_name = ''; data.buyer_last_name = ''; data.buyer_phone = ''; }
    const fromStock = blocks.reduce((t, b) => t + stockPlan(b).filter((x) => !x.skip).reduce((u, x) => u + Math.min(x.q, x.have), 0), 0);
    const okMsg = order ? 'Pedido actualizado' : 'Pedido cargado';
    if (await act(() => call('saveMerchOrder', data), fromStock ? `${okMsg}: ${fromStock} ${fromStock === 1 ? 'unidad sale' : 'unidades salen'} del stock, listas para entregar` : okMsg)) onSaved();
  };
  const paid = order ? order.paid + order.exempt : 0;
  const qtyInput = (b, p, z, label) => (
    <input type="number" min="0" step="1" className="grid-qty" value={b.qty[z] ?? ''} aria-label={label}
      onChange={(e) => setBlock(b.key, (x) => ({ ...x, qty: { ...x.qty, [z]: e.target.value } }))} />
  );
  return (
    <Modal title={order ? `Pedido N.º ${order.id}` : internal ? 'Nuevo pedido para stock' : 'Nuevo pedido'} onClose={onClose} width={800}>
      {!products || !sizes || !stock ? <Loading /> : (
        <form ref={formRef} className="form-grid" onSubmit={submit} onKeyDown={enterNext}>
          <div className="field field-full">
            <span className="field-label">Quién compra</span>
            <div className="segmented" role="radiogroup" aria-label="Quién compra">
              {[['alumno', 'Alumno'], ['afuera', 'De afuera'], ['stock', 'Para la escuela (stock)']].map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'active' : ''} onClick={() => setKind(k)}
                  disabled={paid > 0 || (lockedStock && (k === 'stock') !== internal)}>{l}</button>
              ))}
            </div>
          </div>
          {internal ? (
            <p className="field-full muted small stock-hint">Pedido para tener en la escuela: no tiene precio ni pago. Se pide al proveedor desde «Proveedor» y, cuando llega, suma al stock.</p>
          ) : !external ? (
            <Field label="Alumno *" full>
              <StudentTypeahead students={students || []} value={values.student_id} onChange={(id) => setValues((v) => ({ ...v, student_id: id }))} autoFocus={!order} required />
            </Field>
          ) : (
            <>
              <Field label="Nombre *"><input {...bind('buyer_first_name')} required autoFocus={!order} /></Field>
              <Field label="Apellido *"><input {...bind('buyer_last_name')} required /></Field>
              <Field label="Teléfono"><input {...bind('buyer_phone')} /></Field>
            </>
          )}
          <Field label="Fecha del pedido *"><input type="date" {...bind('date')} required /></Field>
          <div className="field field-full">
            <span className="field-label">Productos
              {internal && !order && <> · <button type="button" className="btn-link" onClick={repeatLast}>Repetir el último pedido para stock</button></>}</span>
            {existing.length > 0 && (
              <table className="table merch-lines" data-nosort>
                <thead><tr><th>Ya cargado</th><th>Talle</th><th className="right">Cantidad</th>{!internal && <><th className="right">Precio c/u ($)</th><th className="right">Subtotal</th></>}<th /></tr></thead>
                <tbody>{existing.map((it, k) => (
                  <tr key={it.id ?? k}>
                    <td><strong>{it.product_name}</strong>{it.status && <div className="muted small">{ITEM_STATUS[it.status]}{it.from_stock && it.status !== 'entregado' ? ' (del stock)' : ''}</div>}</td>
                    <td>{it.size || <span className="muted">—</span>}</td>
                    <td className="right"><input type="number" min="1" step="1" value={it.qty} onChange={(e) => setEx(k, { qty: e.target.value })} required className="input-qty" aria-label={`Cantidad de ${it.product_name}`} /></td>
                    {!internal && <>
                      <td className="right"><input type="number" min="0" step="1" value={it.unit_price} onChange={(e) => setEx(k, { unit_price: e.target.value })} required className="input-price" aria-label={`Precio de ${it.product_name}`} /></td>
                      <td className="right nowrap">{fmtMoney((Number(it.qty) || 0) * (Number(it.unit_price) || 0))}</td>
                    </>}
                    <td className="right"><button type="button" className="icon-btn" title="Quitar" aria-label={`Quitar ${it.product_name}`} onClick={() => setExisting((l) => l.filter((_, j) => j !== k))}>✕</button></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            <div className="product-chips" aria-label={order ? 'Agregar productos' : 'Productos'}>
              {order && <span className="muted small">Agregar:</span>}
              {products.filter((p) => p.active).map((p) => {
                const on = blocks.some((b) => b.product_id === p.id);
                return <button key={p.id} type="button" className={`chip ${on ? 'active' : ''}`} onClick={() => addProduct(p)}>{on ? '✓' : '+'} {p.name}{!internal && p.price === null ? <span className="muted"> (sin precio)</span> : null}</button>;
              })}
            </div>
            {blocks.length === 0 && existing.length === 0 && <p className="muted small">Tocá un producto para agregarlo. En los que tienen talle, escribí cuántos van de cada talle (Enter pasa al siguiente).</p>}
            {blocks.map((b) => {
              const p = prod(b.product_id); const n = blockQty(b); const plan = stockPlan(b);
              return (
                <div key={b.key} className="merch-block" data-block={b.key}>
                  <div className="merch-block-head">
                    <strong>{p.name}</strong>
                    {!internal && <label className="inline small">c/u $ <input type="number" min="0" step="1" className="input-price" value={b.unit_price} required
                      onChange={(e) => setBlock(b.key, (x) => ({ ...x, unit_price: e.target.value }))} aria-label={`Precio de ${p.name}`} /></label>}
                    <span className="muted small merch-block-sum">{n} {n === 1 ? 'unidad' : 'unidades'}{!internal && n > 0 ? ` · ${fmtMoney(n * (Number(b.unit_price) || 0))}` : ''}</span>
                    <button type="button" className="icon-btn" title="Quitar" aria-label={`Quitar ${p.name}`} onClick={() => setBlocks((l) => l.filter((x) => x.key !== b.key))}>✕</button>
                  </div>
                  {p.has_sizes ? (
                    <div className="size-grid">{sizeGroups(sizes).map(([g, list]) => (
                      <div key={g} className="size-row"><span className="size-group">{g}</span>
                        {list.map((z) => (
                          <label key={z} className={`size-cell ${Number(b.qty[z]) > 0 ? 'is-set' : ''}`}>
                            <span className="size-label">{z}</span>
                            {qtyInput(b, p, z, `${p.name} talle ${z}`)}
                            <span className="size-have" title="En la escuela">{have(p.id, z) ? `hay ${have(p.id, z)}` : ' '}</span>
                          </label>
                        ))}
                      </div>
                    ))}</div>
                  ) : (
                    <div className="size-grid"><div className="size-row">
                      <label className={`size-cell size-cell-wide ${Number(b.qty['']) > 0 ? 'is-set' : ''}`}>
                        <span className="size-label">Cantidad</span>
                        {qtyInput(b, p, '', `Cantidad de ${p.name}`)}
                        <span className="size-have" title="En la escuela">{have(p.id, '') ? `hay ${have(p.id, '')}` : ' '}</span>
                      </label>
                    </div></div>
                  )}
                  {plan.length > 0 && (
                    <ul className="stock-plan">{plan.map((x) => {
                      const name = p.has_sizes ? `Talle ${x.z}` : p.name;
                      return (
                        <li key={x.z} className={x.skip ? '' : 'is-stock'}>
                          <span>{x.skip ? `${name} ×${x.q}: se pide al proveedor (hay ${x.have} en la escuela)`
                            : x.have >= x.q ? `✓ ${name} ×${x.q}: hay ${x.have} en la escuela, sale${x.q === 1 ? '' : 'n'} del stock`
                              : `✓ ${name} ×${x.q}: sale${x.have === 1 ? '' : 'n'} ${x.have} del stock y ${x.q - x.have} se pide${x.q - x.have === 1 ? '' : 'n'} al proveedor`}</span>
                          <button type="button" className="btn-link small" onClick={() => setBlock(b.key, (y) => ({ ...y, skip: { ...y.skip, [x.z]: !x.skip } }))}>
                            {x.skip ? 'Sacar del stock' : 'Pedir igual al proveedor'}</button>
                        </li>
                      );
                    })}</ul>
                  )}
                </div>
              );
            })}
            {!internal && (existing.length > 0 || blocks.length > 0) && <div className="merch-total">Total <strong>{fmtMoney(total)}</strong></div>}
          </div>
          <Field label="Notas" full><input {...bind('notes')} placeholder={internal ? 'Opcional (proveedor, para qué evento, etc.)' : 'Opcional (color, nombre bordado, etc.)'} /></Field>
          {order && paid > 0 && <p className="field-full muted small">Ya pagó {fmtMoney(paid)}: el total no puede quedar por debajo de eso.</p>}
          <div className="modal-actions field-full">
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button className="btn btn-primary">{order ? 'Guardar' : internal ? 'Cargar pedido para stock' : 'Cargar pedido'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// Pago de un pedido (como los demás pagos: medio, comprobante, exento; puede ser una seña).
export function MerchPaymentForm({ orderId, payment, onClose, onSaved }) {
  const id = orderId || payment?.merch_order_id;
  const [order] = useData(() => call('getMerchOrder', id), [id]);
  const title = payment ? 'Editar pago' : 'Registrar pago del pedido';
  if (!order) return <Modal title={title} onClose={onClose}><Loading /></Modal>;
  return <MerchPaymentInner order={order} payment={payment} title={title} onClose={onClose} onSaved={onSaved} />;
}
function MerchPaymentInner({ order, payment, title, onClose, onSaved }) {
  const act = useAction();
  const { confirm } = useUi();
  const [values, setValues, bind] = useForm(payment || { date: today(), amount: order.due || '', method: 'Efectivo', exempt: false, notes: '', receipt: null });
  const submit = async (e) => {
    e.preventDefault();
    const { first_name, last_name, external, for_host, amount_ars, ...data } = values;
    const allowed = order.due + (payment ? Number(payment.amount) || 0 : 0);
    if (!(await confirmAmount(confirm, amountWarning({ amount: data.amount, allowed, reference: order.total, what: `el pedido N.º ${order.id}` })))) return;
    if (await act(() => call('savePayment', { ...data, merch_order_id: order.id }), data.exempt ? 'Registrado como exento (no suma ingresos)' : 'Pago del pedido registrado')) onSaved();
  };
  return (
    <Modal title={title} onClose={onClose} width={560}>
      <form onSubmit={submit} className="form-grid">
        <div className="field-full fee-box">
          <div><strong>{fullName(order)}</strong>{order.external ? <span className="muted"> · de afuera</span> : null}</div>
          <div>Pedido N.º {order.id} del {fmtDate(order.date)}: {order.summary} <span className="muted">· total {fmtMoney(order.total)}</span></div>
          <div className="muted">
            {order.paid + order.exempt > 0 ? <>Ya registrado: {fmtMoney(order.paid + order.exempt)}{payment ? ' (incluye este pago)' : ''}. </> : 'Todavía no pagó nada de este pedido. '}
            {order.due > 0 ? <strong className="text-warn">Falta {fmtMoney(order.due)}.</strong> : <strong className="text-ok">Pedido pago.</strong>}
          </div>
        </div>
        <Field label="Monto ($) *"><input type="number" min="0.01" step="0.01" {...bind('amount')} required autoFocus /></Field>
        <Field label="Fecha de pago *"><input type="date" {...bind('date')} max={today()} required /></Field>
        {!values.exempt && (
          <Field label="Medio de pago"><select {...bind('method')}>{PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
        )}
        <Field label="Notas"><input {...bind('notes')} placeholder={values.exempt ? 'Motivo de la exención' : 'Por ejemplo: seña'} /></Field>
        {!values.exempt && (
          <div className="field field-full">
            <span className="field-label">Comprobante</span>
            <ReceiptField value={values.receipt || null} onChange={(r) => setValues((v) => ({ ...v, receipt: r }))} />
          </div>
        )}
        <label className="check field-full exempt-check">
          <input type="checkbox" checked={!!values.exempt} onChange={(e) => setValues((v) => ({ ...v, exempt: e.target.checked }))} />
          <span><strong>Exento</strong> <span className="muted small">— cancela la deuda sin cobrar: no se registra como ingreso.</span></span>
        </label>
        {payment && <PaymentHistory id={payment.id} />}
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

// Entrega: cada producto del pedido con su estado; se marcan los que se entregan.
function DeliveryForm({ orderId, onClose }) {
  const act = useAction();
  const [order, reload] = useData(() => call('getMerchOrder', orderId), [orderId]);
  const [sel, setSel] = useState(null);
  if (!order) return <Modal title="Entrega" onClose={onClose}><Loading /></Modal>;
  const pending = order.items.filter((i) => i.status !== 'entregado');
  const chosen = sel ?? new Set(pending.filter((i) => i.status === 'recibido').map((i) => i.id));
  const toggle = (id) => { const s = new Set(chosen); if (s.has(id)) s.delete(id); else s.add(id); setSel(s); };
  const deliver = async () => { if (await act(() => call('setMerchItemsStatus', { item_ids: [...chosen], status: 'entregado' }), 'Entrega registrada')) onClose(); };
  const undo = async (i) => { if (await act(() => call('setMerchItemsStatus', { item_ids: [i.id], status: 'recibido' }), 'Entrega deshecha')) { setSel(null); reload(); } };
  return (
    <Modal title={`Entrega · pedido N.º ${order.id}`} onClose={onClose} width={560}>
      <p className="muted small">{fullName(order)}. Marcá lo que se entrega ahora. Lo que todavía no llegó del proveedor también se puede entregar si hay en la escuela: se descuenta del stock (y, si ya estaba pedido al proveedor, cuando llegue queda para el stock).</p>
      <div className="delivery-list">
        {order.items.map((i) => (
          <div key={i.id} className="delivery-item">
            {i.status === 'entregado'
              ? <span className="delivery-done">✓</span>
              : <input type="checkbox" checked={chosen.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Entregar ${itemText(i)}`} />}
            <span className="delivery-name">{itemText(i)}</span>
            <span className="muted small">{i.status === 'entregado' ? `Entregado el ${fmtDate(i.delivered_date)}` : ITEM_STATUS[i.status]}{i.status === 'pedido' && i.supplier_date ? ` (${fmtDate(i.supplier_date)})` : ''}</span>
            {i.status === 'entregado' && <button className="btn btn-sm" onClick={() => undo(i)}>Deshacer</button>}
          </div>
        ))}
      </div>
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        {pending.length > 0 && <button className="btn btn-primary" disabled={!chosen.size} onClick={deliver}>Marcar como entregado</button>}
      </div>
    </Modal>
  );
}

// ---------- Pagos ----------
// Deudas (pedidos con saldo) y todos los pagos recibidos por pedidos (opcionalmente entre fechas).
const PAY_COLUMNS = [
  { value: (p) => `${p.date}#${p.id}` }, { value: (p) => `${p.last_name}, ${p.first_name}` }, { value: (p) => p.merch_order_id },
  { value: (p) => (p.exempt ? 'Exento' : p.method || '—') }, { value: (p) => p.amount }, { value: (p) => (p.receipt ? 'Ver' : '—') }, null,
];
function Payments() {
  const act = useAction();
  const { confirm } = useUi();
  // Pagos por mes, como en la sección Pagos ('' = todos los meses). Las deudas se ven siempre todas.
  const [period, setPeriod] = useState(currentPeriod());
  const [search, setSearch] = useState('');
  const from = period ? `${period}-01` : undefined;
  const to = period ? `${period}-31` : undefined;
  const q = useDebounced(search, 200);
  const [payments, reload, error] = useData(() => call('listPayments', { merch: true, from, to, search: q }), [period, q]);
  const [orders, reloadOrders] = useData(() => call('listMerchOrders', {}));
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [paying, setPaying] = useState(null);
  const refresh = () => { reload(); reloadOrders(); };
  const { visible, sortProps, pager } = usePaged(payments, { columns: PAY_COLUMNS, storageKey: 'merchPagos.pageSize', resetOn: [period, search] });
  const income = (payments || []).filter((p) => !p.exempt);
  const total = income.reduce((t, p) => t + p.amount, 0);
  const exemptTotal = (payments || []).filter((p) => p.exempt).reduce((t, p) => t + p.amount, 0);
  const byMethod = Object.entries(income.reduce((acc, p) => ({ ...acc, [p.method || 'Sin dato']: (acc[p.method || 'Sin dato'] || 0) + p.amount }), {})).sort(([a], [b]) => a.localeCompare(b, 'es'));
  const count = (st) => (orders || []).filter((o) => o.pay_status === st).length;
  const due = (orders || []).reduce((t, o) => t + o.due, 0);
  const [voiding, setVoiding] = useState(null); // pago que se está anulando
  const [showChanges, setShowChanges] = useState(false);
  const remove = (p) => setVoiding(p);
  return (
    <>
      <div className="toolbar">
        <label className="inline">Mes
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="">Todos los meses</option>
            {periodOptions().map((p) => <option key={p} value={p}>{fmtPeriod(p)}</option>)}
          </select>
        </label>
        <input className="search" placeholder="Buscar por comprador, DNI, N.º, producto o pedido…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn actions-right" onClick={() => setShowChanges(true)} title="Pagos anulados (se pueden restaurar) e historial de cambios">Anulados y cambios</button>
      </div>
      {showChanges && <PaymentChangesModal onClose={() => { setShowChanges(false); refresh(); }} />}
      {voiding && <VoidPaymentDialog payment={voiding} onClose={() => setVoiding(null)} onDone={() => { setVoiding(null); refresh(); }} />}
      {!payments || !orders ? <Loading error={error} /> : (
        <>
          <div className="stats">
            <div className="stat"><span className="stat-label">Cobrado{period ? ` en ${fmtPeriod(period).toLowerCase()}` : ''}</span><span className="stat-value">{fmtMoney(total)}</span>
              <span className="muted small">{income.length} {income.length === 1 ? 'pago' : 'pagos'}{exemptTotal > 0 ? ` · además, ${fmtMoney(exemptTotal)} exentos (no suman)` : ''}</span></div>
            <div className="stat"><span className="stat-label">Falta cobrar (todos los pedidos)</span><span className={`stat-value ${due ? 'text-warn' : ''}`}>{fmtMoney(due)}</span>
              <span className="muted small">{count('pago')} pagos · {count('parcial')} con pago parcial · {count('pendiente')} sin pagar</span></div>
            <div className="stat"><span className="stat-label">Por medio de pago</span>
              <span className="small">{byMethod.length ? byMethod.map(([m, v]) => <div key={m}>{m}: <strong>{fmtMoney(v)}</strong></div>) : '—'}</span></div>
          </div>
          <Debts orders={orders} search={search} onPay={setPaying} />
          <h2 className="section-title">Pagos recibidos</h2>
          {payments.length === 0 ? <Empty>{search ? 'No hay pagos que coincidan.' : period ? `No hay pagos de compras en ${fmtPeriod(period).toLowerCase()}.` : 'Todavía no hay pagos de pedidos.'}</Empty> : (
            <div className="card card-flush">
              <table className="table table-hover" data-nosort>
                <thead><tr><th {...sortProps(0)}>Fecha</th><th {...sortProps(1)}>Comprador</th><th {...sortProps(2)}>Pedido</th><th {...sortProps(3)}>Medio</th>
                  <th {...sortProps(4, 'right')}>Monto</th><th {...sortProps(5)}>Comprobante</th><th /></tr></thead>
                <tbody>
                  {visible.map((p) => (
                    <tr key={p.id} onClick={() => setEditing(p)} title="Editar el pago">
                      <td className="nowrap">{fmtDate(p.date)}</td>
                      <td><strong className="student-name">{fullName(p)}</strong>{!!p.external && <span className="muted small"> (de afuera)</span>}</td>
                      <td className="merch-items"><span className="muted small">N.º {p.merch_order_id} · </span><Ellipsis text={(p.concept || '').replace(/^Compra: /, '').replace(/ \(pedido N\.º \d+\)$/, '')} />
                        {p.notes && <div className="muted small">{p.notes}</div>}</td>
                      <td>{p.exempt ? <Badge tone="exempt">Exento</Badge> : (p.method || '—')}</td>
                      <td className={`right nowrap ${p.exempt ? 'exempt-amount' : ''}`}>{fmtMoney(p.amount)}</td>
                      <td>{p.receipt ? <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setViewing(p); }}>📎 Ver</button> : <span className="muted">—</span>}</td>
                      <td className="right"><button className="btn btn-sm" title="Anular el pago (no se borra: se puede restaurar)" aria-label="Anular el pago" onClick={(e) => { e.stopPropagation(); remove(p); }}>Anular</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pager}
            </div>
          )}
        </>
      )}
      {viewing && <ReceiptViewer name={viewing.receipt} title={`Comprobante · ${fullName(viewing)} · ${fmtDate(viewing.date)}`} onClose={() => setViewing(null)} />}
      {editing && <MerchPaymentForm payment={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      {paying && (paying.orders.length === 1
        ? <MerchPaymentForm orderId={paying.orders[0].id} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); refresh(); }} />
        : <BuyerPaymentForm debt={paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); refresh(); }} />)}
    </>
  );
}

// Deudas: una fila por comprador (alumno o alguien de afuera), con todos sus pedidos impagos juntos y una única deuda.
const DEBT_COLUMNS = [
  { value: (d) => `${d.last_name}, ${d.first_name}` }, { value: (d) => d.summary },
  { value: (d) => d.total }, { value: (d) => d.paid }, { value: (d) => d.due }, { value: (d) => (d.paid > 0 ? 'Pago parcial' : 'Pendiente') },
];
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const buyerKey = (o) => (o.student_id ? `a${o.student_id}` : `e${norm(o.first_name)}|${norm(o.last_name)}|${norm(o.phone)}`);
function Debts({ orders, search, onPay }) {
  const words = searchWords(search);
  const q = words.length > 0;
  const groups = new Map();
  for (const o of orders.filter((x) => x.due > 0).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const k = buyerKey(o);
    if (!groups.has(k)) groups.set(k, { key: k, first_name: o.first_name, last_name: o.last_name, student_number: o.student_number, dni: o.dni, phone: o.phone, external: o.external, orders: [] });
    groups.get(k).orders.push(o);
  }
  const list = [...groups.values()].map((d) => ({
    ...d, total: d.orders.reduce((t, o) => t + o.total, 0), paid: d.orders.reduce((t, o) => t + o.paid + o.exempt, 0),
    due: d.orders.reduce((t, o) => t + o.due, 0), summary: d.orders.map((o) => o.summary).join(', '),
  })).filter((d) => matchesPerson(d, words, [d.summary, ...d.orders.map((o) => `#${o.id} pedido ${o.id}`)]))
    .sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`, 'es'));
  const { visible, sortProps, pager } = usePaged(list, { columns: DEBT_COLUMNS, storageKey: 'merchDeudas.pageSize', resetOn: [search] });
  return (
    <>
      <h2 className="section-title">Deudas {list.length > 0 && <span className="muted">· {list.length} {list.length === 1 ? 'comprador' : 'compradores'} · {fmtMoney(list.reduce((t, d) => t + d.due, 0))}</span>}</h2>
      {list.length === 0 ? <Empty>{q ? 'Nadie que coincida debe nada.' : 'No hay deudas: todos los pedidos están pagos. 🎉'}</Empty> : (
        <div className="card card-flush">
          <table className="table" data-nosort>
            <thead><tr><th {...sortProps(0)}>Comprador</th><th {...sortProps(1)}>Productos</th>
              <th {...sortProps(2, 'right')}>Total</th><th {...sortProps(3, 'right')}>Pagado</th><th {...sortProps(4, 'right')}>Debe</th><th {...sortProps(5)}>Estado</th></tr></thead>
            <tbody>
              {visible.map((d) => (
                <tr key={d.key} className="row-click" onClick={rowClick(() => onPay(d))} title="Registrar pago">
                  <td><strong className="student-name">{fullName(d)}</strong>{d.external ? <span className="muted small"> (de afuera)</span> : null}
                    {d.phone && <div className="muted small">{d.phone}</div>}</td>
                  <td className="merch-items"><Ellipsis text={d.summary} tip={d.orders.map((o) => `N.º ${o.id} (${fmtDate(o.date)}): ${o.summary} · debe ${fmtMoney(o.due)}`).join('\n')} />
                    <div className="muted small">{d.orders.length === 1 ? `Pedido N.º ${d.orders[0].id}` : `Pedidos N.º ${d.orders.map((o) => o.id).join(', ')}`}</div></td>
                  <td className="right nowrap">{fmtMoney(d.total)}</td>
                  <td className="right nowrap">{d.paid > 0 ? fmtMoney(d.paid) : <span className="muted">—</span>}</td>
                  <td className="right nowrap"><strong>{fmtMoney(d.due)}</strong></td>
                  <td><PayStatus due={d.due} paid={d.paid} onPay={() => onPay(d)} label={`Registrar pago de ${fullName(d)}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {pager}
        </div>
      )}
    </>
  );
}

// Cobro de las compras pendientes de un alumno (desde Pagos): el mismo modal que en Compras › Pagos
// (un pedido: su pago; varios: la deuda total, con el detalle de cada pedido).
export function StudentMerchPayment({ studentId, onClose, onSaved }) {
  const [orders] = useData(() => call('listMerchOrders', { student_id: studentId, payment: 'pending' }), [studentId]);
  if (!orders) return <Modal title="Registrar pago" onClose={onClose}><Loading /></Modal>;
  if (!orders.length) return <Modal title="Registrar pago" onClose={onClose}><Empty>No tiene compras pendientes de pago.</Empty></Modal>;
  if (orders.length === 1) return <MerchPaymentForm orderId={orders[0].id} onClose={onClose} onSaved={onSaved} />;
  const sorted = [...orders].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const debt = { first_name: sorted[0].first_name, last_name: sorted[0].last_name, external: 0, orders: sorted, due: sorted.reduce((t, o) => t + o.due, 0) };
  return <BuyerPaymentForm debt={debt} onClose={onClose} onSaved={onSaved} />;
}

// Pago de la deuda de un comprador con varios pedidos: el monto se reparte del pedido más viejo al más nuevo.
function BuyerPaymentForm({ debt, onClose, onSaved }) {
  const act = useAction();
  const [values, setValues, bind] = useForm({ date: today(), amount: debt.due, method: 'Efectivo', exempt: false, notes: '', receipt: null });
  const submit = async (e) => {
    e.preventDefault();
    const r = await act(() => call('payMerchDebts', { ...values, order_ids: debt.orders.map((o) => o.id) }), values.exempt ? 'Registrado como exento (no suma ingresos)' : 'Pago registrado');
    if (r) onSaved();
  };
  return (
    <Modal title="Registrar pago" onClose={onClose} width={560}>
      <form onSubmit={submit} className="form-grid">
        <div className="field-full fee-box">
          <div><strong>{fullName(debt)}</strong>{debt.external ? <span className="muted"> · de afuera</span> : null}</div>
          {debt.orders.map((o) => <div key={o.id} className="small">Pedido N.º {o.id} del {fmtDate(o.date)}: {o.summary} <span className="muted">· debe {fmtMoney(o.due)}</span></div>)}
          <div><strong className="text-warn">Debe en total {fmtMoney(debt.due)}.</strong> <span className="muted small">Un pago parcial se aplica primero al pedido más viejo.</span></div>
        </div>
        <Field label="Monto ($) *"><input type="number" min="0.01" max={debt.due} step="0.01" {...bind('amount')} required autoFocus /></Field>
        <Field label="Fecha de pago *"><input type="date" {...bind('date')} max={today()} required /></Field>
        {!values.exempt && (
          <Field label="Medio de pago"><select {...bind('method')}>{PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>
        )}
        <Field label="Notas"><input {...bind('notes')} placeholder={values.exempt ? 'Motivo de la exención' : 'Por ejemplo: seña'} /></Field>
        {!values.exempt && (
          <div className="field field-full">
            <span className="field-label">Comprobante</span>
            <ReceiptField value={values.receipt || null} onChange={(r) => setValues((v) => ({ ...v, receipt: r }))} />
          </div>
        )}
        <label className="check field-full exempt-check">
          <input type="checkbox" checked={!!values.exempt} onChange={(e) => setValues((v) => ({ ...v, exempt: e.target.checked }))} />
          <span><strong>Exento</strong> <span className="muted small">— cancela la deuda sin cobrar: no se registra como ingreso.</span></span>
        </label>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Para el proveedor ----------
// «Para»: cada persona una sola vez, con la cantidad total si pidió más de uno (aunque sea en pedidos distintos).
function whoText(items) {
  const m = new Map();
  for (const i of items) { const n = i.internal ? STOCK_BUYER : `${i.last_name}, ${i.first_name}`; m.set(n, (m.get(n) || 0) + i.qty); }
  return [...m].map(([n, q]) => `${n}${q > 1 ? ' ×' + q : ''}`).join(' · ');
}

// «A pedir»: cada fila (producto y talle) se elige con su casilla, porque los productos van a distintos proveedores
// (se copia, imprime o marca solo lo elegido). «Falta recibir»: agrupado por el día en que se pidió; «Llegó todo»
// recibe la tanda entera y, si llegó una parte, se escribe cuántos llegaron por renglón.
function Supplier() {
  const act = useAction();
  const { notify, confirm } = useUi();
  const [data, reload, error] = useData(() => call('merchSupplierList'));
  const [stock, reloadStock] = useData(() => call('merchStock'));
  const [doc, setDoc] = useState(null); // item_ids a imprimir
  const [selA, setSelA] = useState(new Set()); // filas elegidas en «A pedir» (clave producto|talle)
  const [got, setGot] = useState({}); // cuántos llegaron, por tanda|producto|talle
  if (!data || !stock) return <Loading error={error} />;
  const key = (g) => `${g.product}|${g.size || ''}`;
  const inStock = (g) => stock.find((r) => r.product === g.product && (r.size || '') === (g.size || ''))?.stock ?? 0;
  const buyerIds = (groups) => groups.flatMap((g) => g.items.filter((i) => !i.internal).map((i) => i.id));
  const buyerUnits = (groups) => groups.reduce((t, g) => t + g.items.filter((i) => !i.internal).reduce((u, i) => u + i.qty, 0), 0);
  const ids = (groups) => groups.flatMap((g) => g.items.map((i) => i.id));
  const units = (groups) => groups.reduce((t, g) => t + g.qty, 0);
  const pickedA = data.toOrder.filter((g) => selA.has(key(g)));
  const plural = (n) => `${n} ${n === 1 ? 'producto' : 'productos'}`;
  const done = () => { setSelA(new Set()); setGot({}); reload(); reloadStock(); };
  const copy = async () => {
    const text = pickedA.map((g) => `${g.qty} × ${g.product}${g.size ? ` talle ${g.size}` : ''}`).join('\n');
    try { await navigator.clipboard.writeText(text); notify('Lista copiada: pegala en el mensaje al proveedor'); } catch { notify('No se pudo copiar', 'error'); }
  };
  const markOrdered = async () => {
    const list = ids(pickedA);
    if (!(await act(() => call('setMerchItemsStatus', { item_ids: list, status: 'pedido' })))) return;
    done();
    notify(`${plural(units(pickedA))} marcados como pedidos al proveedor`, 'ok', { action: { label: 'Deshacer',
      onClick: async () => { if (await act(() => call('setMerchItemsStatus', { item_ids: list, status: 'a_pedir' }), 'Vuelven a «A pedir»')) done(); } } });
  };
  const fromStock = async () => {
    const n = buyerUnits(pickedA);
    const short = pickedA.filter((g) => g.items.some((i) => !i.internal))
      .filter((g) => inStock(g) < g.items.filter((i) => !i.internal).reduce((u, i) => u + i.qty, 0))
      .map((g) => `${g.product}${g.size ? ' ' + g.size : ''} (hay ${inStock(g)})`);
    const skip = units(pickedA) - n;
    const msg = `¿Hay ${plural(n)} en la escuela? Se descuentan del stock y quedan listos para entregar; no se piden al proveedor.`
      + (skip ? `\n\nLo elegido para el stock de la escuela (${plural(skip)}) no se toca: eso hay que pedirlo.` : '')
      + (short.length ? `\n\nOjo: según la app no alcanza el stock de ${short.join(', ')}. Si igual hay, después corregí el stock con «Contar stock».` : '');
    if (!(await confirm(msg, { okLabel: 'Sí, hay en la escuela' }))) return;
    if (await act(() => call('setMerchItemsStatus', { item_ids: buyerIds(pickedA), status: 'recibido', from_stock: true }), 'Descontado del stock: listos para entregar')) done();
  };
  // tandas: lo pedido al proveedor, agrupado por día de pedido y, dentro, por producto y talle
  const tandas = (() => {
    const m = new Map();
    for (const g of data.ordered) for (const i of g.items) {
      const d = i.supplier_date || '';
      if (!m.has(d)) m.set(d, new Map());
      const gm = m.get(d);
      if (!gm.has(key(g))) gm.set(key(g), { product: g.product, size: g.size, qty: 0, items: [] });
      const x = gm.get(key(g)); x.qty += i.qty; x.items.push(i);
    }
    return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([date, gm]) => ({ date, groups: [...gm.values()] }));
  })();
  const gotKey = (t, g) => `${t.date}|${key(g)}`;
  const arrivedText = (groups) => {
    const forStock = groups.reduce((t, g) => t + g.items.filter((i) => i.internal).reduce((u, i) => u + i.qty, 0), 0);
    const all = units(groups);
    return forStock === all ? 'se suman al stock' : forStock ? `lo de compradores queda listo para entregar y ${forStock} al stock` : 'quedan listos para entregar';
  };
  const receiveAll = async (t) => {
    const list = ids(t.groups);
    if (!(await act(() => call('setMerchItemsStatus', { item_ids: list, status: 'recibido' })))) return;
    done();
    notify(`Llegaron ${plural(units(t.groups))}: ${arrivedText(t.groups)}`, 'ok', { action: { label: 'Deshacer',
      onClick: async () => { if (await act(() => call('setMerchItemsStatus', { item_ids: list, status: 'pedido', date: t.date || undefined }), 'Se deshizo')) done(); } } });
  };
  const entries = tandas.flatMap((t) => t.groups.map((g) => ({ item_ids: g.items.map((i) => i.id), qty: Number(got[gotKey(t, g)]) || 0 }))).filter((e) => e.qty > 0);
  const gotUnits = entries.reduce((s, e) => s + e.qty, 0);
  const receivePartial = async () => {
    if (await act(() => call('receiveMerchQty', { entries }), `Registrado: llegaron ${plural(gotUnits)}`)) done();
  };
  const back = async (g) => {
    if (await act(() => call('setMerchItemsStatus', { item_ids: g.items.map((i) => i.id), status: 'a_pedir' }), 'Vuelve a «A pedir»')) done();
  };
  const all = data.toOrder.length > 0 && data.toOrder.every((g) => selA.has(key(g)));
  const toggle = (g) => { const s = new Set(selA); if (s.has(key(g))) s.delete(key(g)); else s.add(key(g)); setSelA(s); };
  return (
    <>
      <section className="card">
        <div className="section-head">
          <h2>A pedir al proveedor {data.toOrder.length > 0 && <span className="muted">· {plural(units(data.toOrder))}</span>}</h2>
          {data.toOrder.length > 0 && (
            <div className="page-actions">
              <span className="muted small">{pickedA.length ? `${plural(units(pickedA))} elegidos` : 'Elegí lo que va a un proveedor'}</span>
              <button className="btn" disabled={!pickedA.length} onClick={copy}>Copiar lista</button>
              <button className="btn" disabled={!pickedA.length} onClick={() => setDoc(ids(pickedA))}>Imprimir / PDF</button>
              <button className="btn" disabled={!buyerUnits(pickedA)} onClick={fromStock} title="Para los pedidos de alumnos o de afuera: se descuenta del stock">Hay en la escuela</button>
              <button className="btn btn-primary" disabled={!pickedA.length} onClick={markOrdered}>Marcar como pedidos</button>
            </div>
          )}
        </div>
        {data.toOrder.length === 0 ? <Empty>No hay nada pendiente de pedir.</Empty> : (
          <table className="table table-hover">
            <thead><tr>
              <th className="check-col"><input type="checkbox" checked={all} onChange={() => setSelA(all ? new Set() : new Set(data.toOrder.map(key)))} aria-label="Elegir todos" /></th>
              <th>Producto</th><th>Talle</th><th className="right">Cantidad</th><th>Para</th><th className="right" title="Lo que hay en la escuela según la pestaña Stock">En la escuela</th>
            </tr></thead>
            <tbody>{data.toOrder.map((g) => (
              <tr key={key(g)} className={selA.has(key(g)) ? 'is-selected' : ''} onClick={() => toggle(g)}>
                <td className="check-col"><input type="checkbox" checked={selA.has(key(g))} onChange={() => toggle(g)} onClick={(e) => e.stopPropagation()} aria-label={`Elegir ${g.product} ${g.size || ''}`} /></td>
                <td><strong>{g.product}</strong></td><td>{g.size || <span className="muted">—</span>}</td><td className="right"><strong>{g.qty}</strong></td>
                <td className="small merch-who"><Ellipsis text={whoText(g.items)} /></td>
                <td className="right">{(() => { const n = inStock(g); return <span className={n < 0 ? 'text-danger' : n > 0 ? 'text-ok' : 'muted'}>{n}</span>; })()}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
      <section className="card">
        <div className="section-head">
          <h2>Pedido al proveedor, falta recibir</h2>
          {gotUnits > 0 && (
            <div className="page-actions">
              <button className="btn" onClick={() => setGot({})}>Borrar cantidades</button>
              <button className="btn btn-primary" onClick={receivePartial}>Registrar lo que llegó ({plural(gotUnits)})</button>
            </div>
          )}
        </div>
        {tandas.length === 0 ? <Empty>No hay pedidos al proveedor en camino.</Empty> : (
          <>
            {tandas.map((t) => (
              <div key={t.date} className="supplier-batch">
                <div className="supplier-batch-head">
                  <strong>Pedido el {t.date ? fmtDate(t.date) : '—'}</strong><span className="muted">· {plural(units(t.groups))}</span>
                  <button className="btn btn-sm btn-primary" onClick={() => receiveAll(t)}>Llegó todo</button>
                </div>
                <table className="table" data-nosort>
                  <thead><tr><th>Producto</th><th>Talle</th><th className="right">Pedidos</th><th>Para</th><th className="right" title="Si llegó una parte, escribí cuántos llegaron">Llegaron</th><th /></tr></thead>
                  <tbody>{t.groups.map((g) => (
                    <tr key={key(g)}>
                      <td><strong>{g.product}</strong></td><td>{g.size || <span className="muted">—</span>}</td><td className="right"><strong>{g.qty}</strong></td>
                      <td className="small merch-who"><Ellipsis text={whoText(g.items)} /></td>
                      <td className="right"><input type="number" min="0" max={g.qty} step="1" className="input-qty" placeholder="0" value={got[gotKey(t, g)] ?? ''}
                        onChange={(e) => setGot((v) => ({ ...v, [gotKey(t, g)]: e.target.value }))} aria-label={`Cuántos llegaron de ${g.product} ${g.size || ''}`} /></td>
                      <td className="right"><button className="icon-btn" title="Volver a «A pedir» (si se marcó por error)" aria-label={`Volver a «A pedir» ${g.product} ${g.size || ''}`} onClick={() => back(g)}>↩</button></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ))}
            <p className="muted small">«Llegó todo» recibe la tanda completa. Si llegó una parte, escribí cuántos llegaron y tocá «Registrar lo que llegó»: se cubren primero los pedidos de alumnos y de afuera (del más viejo al más nuevo) y después el stock; lo que falta sigue pedido.</p>
          </>
        )}
      </section>
      {doc && <SupplierDoc itemIds={doc} onClose={() => setDoc(null)} />}
    </>
  );
}

function SupplierDoc({ itemIds, onClose }) {
  const { notify } = useUi();
  const [html, setHtml] = useState(null);
  const [busy, setBusy] = useState(false);
  const args = { kind: 'merch-supplier', item_ids: itemIds };
  React.useEffect(() => { window.backend.docHtml(args).then((r) => (r.error ? notify(r.error, 'error') : setHtml(r.data))); }, []);
  const run = async (fn, okMsg) => {
    setBusy(true); const r = await fn(args); setBusy(false);
    if (r.error) notify(r.error, 'error'); else if (!r.canceled) notify(okMsg);
  };
  return (
    <Modal title="Pedido para el proveedor" onClose={onClose} width={760}>
      {!html ? <Loading /> : <div className="doc-stage doc-a4"><iframe className="doc-frame" title="Vista previa" srcDoc={html} sandbox="" /></div>}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        <button className="btn" onClick={() => run(window.backend.docPdf, 'PDF guardado')} disabled={!html || busy}>Guardar PDF</button>
        <button className="btn btn-primary" onClick={() => run(window.backend.docPrint, 'Enviado a imprimir')} disabled={!html || busy}>Imprimir</button>
      </div>
    </Modal>
  );
}

// ---------- Productos ----------
function Products() {
  const act = useAction();
  const { confirm, notify } = useUi();
  const [list, reload, error] = useData(() => call('listMerchProducts', { includeInactive: true }));
  const [edit, setEdit] = useState(null); // {} nuevo | producto
  if (!list) return <Loading error={error} />;
  // Un producto que ya está en algún pedido no se puede borrar (se perdería en ese pedido): se ofrece desactivarlo.
  const remove = async (p) => {
    if (p.used) {
      if (!p.active) { notify(`«${p.name}» ya está en pedidos, así que no se puede eliminar. Ya está desactivado.`); return; }
      if (!(await confirm(`«${p.name}» ya está en algún pedido, así que no se puede eliminar.\n\n¿Desactivarlo? Deja de aparecer al cargar pedidos nuevos; los pedidos viejos lo conservan.`, { okLabel: 'Desactivar' }))) return;
      if (await act(() => call('saveMerchProduct', { ...p, active: false }), 'Producto desactivado')) reload();
      return;
    }
    if (!(await confirm(`¿Eliminar «${p.name}»?\n\nEs definitivo: no se puede deshacer.`, { okLabel: 'Eliminar', danger: true }))) return;
    if (await act(() => call('deleteMerchProduct', p.id), 'Producto eliminado')) reload();
  };
  return (
    <>
      <div className="toolbar"><div className="actions-right"><button className="btn" onClick={() => setEdit({})}>+ Agregar producto</button></div></div>
      <div className="card card-flush">
        <table className="table table-hover">
          <thead><tr><th>Producto</th><th className="right">Precio</th><th>Talles</th><th>Estado</th><th /></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} onClick={() => setEdit(p)} title="Editar">
                <td><strong>{p.name}</strong></td>
                <td className="right nowrap">{p.price === null ? <Badge tone="warn">Sin precio</Badge> : fmtMoney(p.price)}</td>
                <td>{p.has_sizes ? 'Sí' : <span className="muted">No</span>}</td>
                <td>{p.active ? <Badge tone="ok">A la venta</Badge> : <Badge tone="neutral">Desactivado</Badge>}</td>
                <td className="right" onClick={(e) => e.stopPropagation()}><button className="icon-btn" title={p.used ? 'Ya está en pedidos: se puede desactivar' : 'Eliminar'} aria-label={`Eliminar ${p.name}`} onClick={() => remove(p)}>🗑</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Un cambio de precio rige para los pedidos nuevos; los ya cargados conservan su precio. Un producto que ya está en algún pedido no se puede eliminar: con el tacho se desactiva.</p>
      {edit && <ProductForm product={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}
function ProductForm({ product, onClose, onSaved }) {
  const act = useAction();
  const [values, setValues, bind] = useForm(product ? { ...product, price: product.price ?? '' } : { name: '', price: '', has_sizes: false, active: true });
  const submit = async (e) => { e.preventDefault(); if (await act(() => call('saveMerchProduct', values), 'Producto guardado')) onSaved(); };
  return (
    <Modal title={product ? product.name : 'Nuevo producto'} onClose={onClose} width={480}>
      <form className="form-grid" onSubmit={submit}>
        <Field label="Nombre *" full><input {...bind('name')} required autoFocus /></Field>
        <Field label="Precio ($)" hint="Vacío si todavía no tiene"><input type="number" min="0" step="1" {...bind('price')} /></Field>
        <div />
        <label className="check field-full"><input type="checkbox" checked={!!values.has_sizes} onChange={(e) => setValues((v) => ({ ...v, has_sizes: e.target.checked }))} /> Se pide por talle</label>
        <label className="check field-full"><input type="checkbox" checked={!!values.active} onChange={(e) => setValues((v) => ({ ...v, active: e.target.checked }))} /> A la venta (aparece al cargar pedidos)</label>
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Stock ----------
// Lo que hay en la escuela por producto y talle. Suma lo que llega de los pedidos para stock y los conteos; resta lo que
// se saca para alumnos o gente de afuera («Hay en la escuela» o una entrega antes de que llegue del proveedor).
function Stock({ onNewOrder }) {
  const [rows, reload, error] = useData(() => call('merchStock'));
  const [products] = useData(() => call('listMerchProducts', { includeInactive: true }));
  const [sizes] = useData(() => call('merchSizes'));
  const [search, setSearch] = useState('');
  const [counting, setCounting] = useState(false);
  const [adjust, setAdjust] = useState(null);
  const [moves, setMoves] = useState(null);
  if (!rows || !products || !sizes) return <Loading error={error} />;
  // una fila por producto (los activos y los desactivados que todavía tienen algo) y una columna por talle usado
  const byProduct = new Map();
  for (const p of products) if (p.active) byProduct.set(p.id, { id: p.id, name: p.name, active: true, has_sizes: !!p.has_sizes, cells: new Map() });
  for (const r of rows) {
    if (!byProduct.has(r.product_id)) byProduct.set(r.product_id, { id: r.product_id, name: r.product, active: r.active, has_sizes: r.has_sizes, cells: new Map() });
    byProduct.get(r.product_id).cells.set(r.size || '', r);
  }
  const used = sizes.filter((z) => rows.some((r) => r.size === z));
  const words = searchWords(search);
  const list = [...byProduct.values()].filter((p) => !words.length || words.every((w) => norm(p.name).includes(w)));
  const total = rows.reduce((t, r) => t + Math.max(0, r.stock), 0);
  const cell = (r) => (
    <button className="stock-cell" onClick={() => setMoves(r)} title={`Ver movimientos de ${r.product}${r.size ? ' ' + r.size : ''}`}>
      <strong className={r.stock < 0 ? 'text-danger' : r.stock > 0 ? '' : 'muted'}>{r.stock}</strong>
      {r.coming > 0 && <span className="stock-sub text-info" title="Pedido al proveedor para stock">+{r.coming} en camino</span>}
      {r.to_order > 0 && <span className="stock-sub muted" title="Cargado para stock, todavía sin pedir al proveedor">{r.to_order} por pedir</span>}
      {r.waiting > 0 && <span className={`stock-sub ${r.waiting > Math.max(0, r.stock) ? 'text-warn' : 'muted'}`} title="Pedidos de alumnos o de afuera que esperan al proveedor">{r.waiting} {r.waiting === 1 ? 'espera' : 'esperan'}</span>}
    </button>
  );
  const blank = (p) => ({ product_id: p.id, product: p.name, size: null, active: p.active, has_sizes: false, stock: 0, coming: 0, to_order: 0, waiting: 0 });
  return (
    <>
      <div className="toolbar">
        <input className="search" placeholder="Buscar producto…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="actions-right">
          <button className="btn" onClick={() => setCounting(true)}>Contar stock</button>
          <button className="btn btn-primary" onClick={onNewOrder}>+ Pedido para stock</button>
        </div>
      </div>
      <p className="muted small">{total} {total === 1 ? 'unidad' : 'unidades'} en la escuela. El número grande es lo que hay; debajo, lo que está en camino, lo cargado para stock sin pedir y los pedidos de compradores que esperan. Tocá un número para ver sus movimientos.</p>
      {list.length === 0 ? <Empty>{byProduct.size ? 'No hay productos que coincidan.' : 'Todavía no hay productos. Cargalos en «Productos y precios».'}</Empty> : (
        <div className="card card-flush table-scroll">
          <table className="table stock-matrix" data-nosort>
            <thead><tr><th>Producto</th>{used.map((z) => <th key={z} className="center">{z}</th>)}<th className="right">Total</th></tr></thead>
            <tbody>
              {list.map((p) => {
                const sum = [...p.cells.values()].reduce((t, r) => t + r.stock, 0);
                return (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong>{!p.active && <> <Badge tone="neutral">Desactivado</Badge></>}</td>
                    {used.map((z) => <td key={z} className="center">{p.has_sizes && p.cells.get(z) ? cell(p.cells.get(z)) : <span className="muted">{p.has_sizes ? '—' : ''}</span>}</td>)}
                    <td className="right">{p.has_sizes ? <strong className={sum < 0 ? 'text-danger' : sum > 0 ? '' : 'muted'}>{sum}</strong> : cell(p.cells.get('') || blank(p))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">Un número negativo quiere decir que se sacó más de lo que la app tenía registrado: contá lo que hay con «Contar stock» y corregilo.</p>
      {counting && <StockCount onClose={() => setCounting(false)} onSaved={() => { setCounting(false); reload(); }} />}
      {adjust && <StockAdjustForm row={adjust} onClose={() => setAdjust(null)} onSaved={() => { setAdjust(null); reload(); }} />}
      {moves && <StockMoves row={moves} onClose={() => setMoves(null)} onAdjust={() => { setAdjust(moves); setMoves(null); }} />}
    </>
  );
}

// Planilla de conteo: todos los productos con sus talles, cargada con lo que hay según la app. Se corrigen los números
// que no coinciden y se guarda una sola vez (la app registra solo las diferencias).
function StockCount({ onClose, onSaved }) {
  const act = useAction();
  const [rows] = useData(() => call('merchStock'));
  const [products] = useData(() => call('listMerchProducts', { includeInactive: true }));
  const [sizes] = useData(() => call('merchSizes'));
  const [vals, setVals] = useState({}); // producto|talle → lo escrito (solo lo que se tocó)
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState('Conteo');
  if (!rows || !products || !sizes) return <Modal title="Contar stock" onClose={onClose}><Loading /></Modal>;
  const cur = (pid, z) => rows.find((r) => r.product_id === pid && (r.size || '') === z)?.stock ?? 0;
  const list = products.filter((p) => p.active || rows.some((r) => r.product_id === p.id && r.stock));
  const k = (p, z) => `${p.id}|${z}`;
  const val = (p, z) => vals[k(p, z)] ?? String(cur(p.id, z));
  const changes = list.flatMap((p) => (p.has_sizes ? sizes : ['']).map((z) => ({ p, z, from: cur(p.id, z), to: val(p, z) })))
    .filter((c) => c.to !== '' && Number(c.to) !== c.from);
  const groups = sizeGroups(sizes);
  const anyPlain = list.some((p) => !p.has_sizes);
  const input = (p, z) => {
    const changed = vals[k(p, z)] !== undefined && vals[k(p, z)] !== '' && Number(vals[k(p, z)]) !== cur(p.id, z);
    return <input type="number" min="0" step="1" className={`grid-qty ${changed ? 'is-changed' : ''}`} value={val(p, z)} onFocus={(e) => e.target.select()}
      onChange={(e) => setVals((v) => ({ ...v, [k(p, z)]: e.target.value }))} aria-label={`${p.name}${z ? ' talle ' + z : ''}`} title={`Según la app: ${cur(p.id, z)}`} />;
  };
  const submit = async (e) => {
    e.preventDefault();
    const counts = changes.map((c) => ({ product_id: c.p.id, size: c.z, count: c.to }));
    if (!counts.length) { onClose(); return; }
    if (await act(() => call('adjustMerchStockBulk', { counts, reason, date }), `Stock corregido: ${counts.length} ${counts.length === 1 ? 'cambio' : 'cambios'}`)) onSaved();
  };
  const name = (c) => `${c.p.name}${c.z ? ' ' + c.z : ''}`;
  return (
    <Modal title="Contar stock" onClose={onClose} width={1080}>
      <form onSubmit={submit} onKeyDown={enterNext}>
        <p className="muted small">Cada casillero tiene lo que hay según la app. Escribí lo que contaste solo donde no coincide (Tab o Enter pasan al siguiente) y guardá una vez.</p>
        <div className="table-scroll">
          <table className="table count-sheet" data-nosort>
            <thead>
              <tr><th />{anyPlain && <th />}{groups.map(([g, l]) => <th key={g} colSpan={l.length} className="size-group-head">{g}</th>)}</tr>
              <tr><th>Producto</th>{anyPlain && <th>Sin talle</th>}{groups.flatMap(([, l]) => l).map((z) => <th key={z}>{z}</th>)}</tr>
            </thead>
            <tbody>{list.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.name}</strong></td>
                {anyPlain && <td>{p.has_sizes ? '' : input(p, '')}</td>}
                {groups.flatMap(([, l]) => l).map((z) => <td key={z}>{p.has_sizes ? input(p, z) : ''}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="form-grid count-foot">
          <Field label="Fecha"><input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></Field>
          <Field label="Motivo"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Conteo, se perdió, se regaló, estaba fallado…" /></Field>
        </div>
        <p className="small">{changes.length === 0 ? <span className="muted">Todavía no hay cambios.</span>
          : <>Cambian <strong>{changes.length}</strong>: {changes.slice(0, 10).map((c) => `${name(c)} ${c.from} → ${c.to}`).join(' · ')}{changes.length > 10 ? ' · …' : ''}</>}</p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={!changes.length}>Guardar conteo</button>
        </div>
      </form>
    </Modal>
  );
}

// Conteo: se escribe cuántos hay de verdad y la app guarda la diferencia (con el motivo).
function StockAdjustForm({ row, onClose, onSaved }) {
  const act = useAction();
  const [products] = useData(() => call('listMerchProducts', { includeInactive: true }));
  const [sizes] = useData(() => call('merchSizes'));
  const [stock] = useData(() => call('merchStock'));
  const [values, setValues, bind] = useForm({ product_id: row?.product_id || '', size: row?.size || '', count: '', reason: 'Conteo', date: today() });
  if (!products || !sizes || !stock) return <Modal title="Contar stock" onClose={onClose}><Loading /></Modal>;
  const p = products.find((x) => x.id === Number(values.product_id));
  const current = p ? stock.find((r) => r.product_id === p.id && (r.size || '') === (p.has_sizes ? values.size : ''))?.stock ?? 0 : null;
  const delta = values.count === '' || current === null ? null : Number(values.count) - current;
  const submit = async (e) => {
    e.preventDefault();
    if (await act(() => call('adjustMerchStock', values), delta ? 'Stock corregido' : 'El stock ya coincidía')) onSaved();
  };
  return (
    <Modal title={row ? `Contar · ${row.product}${row.size ? ' ' + row.size : ''}` : 'Contar / ajustar stock'} onClose={onClose} width={520}>
      <form className="form-grid" onSubmit={submit}>
        {!row && <>
          <Field label="Producto *"><select {...bind('product_id')} required autoFocus>
            <option value="">Elegí…</option>{products.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select></Field>
          <Field label="Talle">{p?.has_sizes
            ? <select {...bind('size')} required><option value="">—</option>{sizes.map((z) => <option key={z}>{z}</option>)}</select>
            : <input value="—" disabled />}</Field>
        </>}
        {current !== null && <p className="field-full fee-box">Según la app hay <strong>{current}</strong>.</p>}
        <Field label="¿Cuántos hay? *"><input type="number" min="0" step="1" {...bind('count')} required autoFocus={!!row} /></Field>
        <Field label="Fecha"><input type="date" {...bind('date')} max={today()} required /></Field>
        <Field label="Motivo" full><input {...bind('reason')} placeholder="Conteo, se perdió, se regaló, estaba fallado…" /></Field>
        {delta !== null && delta !== 0 && <p className="field-full muted small">Se va a {delta > 0 ? 'sumar' : 'restar'} <strong>{Math.abs(delta)}</strong> para que quede en {values.count}.</p>}
        <div className="modal-actions field-full">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function StockMoves({ row, onClose, onAdjust }) {
  const [moves, , error] = useData(() => call('merchStockMoves', { product_id: row.product_id, size: row.size }), [row.product_id, row.size]);
  return (
    <Modal title={`Movimientos · ${row.product}${row.size ? ' ' + row.size : ''}`} onClose={onClose} width={620}>
      <p className="muted small">Hay <strong>{row.stock}</strong> en la escuela.{row.coming ? ` En camino: ${row.coming}.` : ''}</p>
      {!moves ? <Loading error={error} /> : moves.length === 0 ? <Empty>Todavía no tiene movimientos.</Empty> : (
        <div className="card card-flush table-scroll">
          <table className="table" data-nosort>
            <thead><tr><th>Fecha</th><th>Movimiento</th><th className="right">Cantidad</th></tr></thead>
            <tbody>{moves.map((m, k) => (
              <tr key={k}><td className="nowrap">{m.date ? fmtDate(m.date) : '—'}</td><td>{m.text}</td>
                <td className={`right nowrap ${m.qty > 0 ? 'text-ok' : 'text-danger'}`}><strong>{m.qty > 0 ? '+' : ''}{m.qty}</strong></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={onClose}>Cerrar</button>
        <button className="btn btn-primary" onClick={onAdjust}>Contar</button>
      </div>
    </Modal>
  );
}

// ---------- Entregas ----------
// Registro de lo entregado: qué, a quién, cuándo y de dónde salió (stock de la escuela o pedido al proveedor).
const DELIV_COLUMNS = [
  { value: (d) => `${d.delivered_date}#${d.order_id}#${d.id}` }, { value: (d) => `${d.last_name}, ${d.first_name}` },
  { value: (d) => `${d.product_name} ${d.size || ''}` }, { value: (d) => d.qty }, { value: (d) => (d.from_stock ? 'Stock' : 'Proveedor') }, { value: (d) => d.order_id },
];
function Deliveries() {
  const [period, setPeriod] = useState(currentPeriod());
  const [search, setSearch] = useState('');
  const from = period ? `${period}-01` : undefined;
  const to = period ? `${period}-31` : undefined;
  const [rows, reload, error] = useData(() => call('listMerchDeliveries', { from, to }), [period]);
  const [delivering, setDelivering] = useState(null);
  const words = searchWords(search);
  const list = (rows || []).filter((d) => matchesPerson(d, words, [d.product_name, d.size, `#${d.order_id} pedido ${d.order_id}`]));
  const { visible, sortProps, pager } = usePaged(list, { columns: DELIV_COLUMNS, storageKey: 'merchEntregas.pageSize', resetOn: [period, search] });
  const units = list.reduce((t, d) => t + d.qty, 0);
  const people = new Set(list.map((d) => (d.student_id ? `a${d.student_id}` : `e${d.last_name}|${d.first_name}`))).size;
  return (
    <>
      <div className="toolbar">
        <label className="inline">Mes
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="">Todos los meses</option>
            {periodOptions().map((p) => <option key={p} value={p}>{fmtPeriod(p)}</option>)}
          </select>
        </label>
        <input className="search" placeholder="Buscar por comprador, DNI, N.º, producto o pedido…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {!rows ? <Loading error={error} /> : list.length === 0 ? (
        <Empty>{search ? 'No hay entregas que coincidan.' : period ? `No hubo entregas en ${fmtPeriod(period).toLowerCase()}.` : 'Todavía no se entregó nada.'}</Empty>
      ) : (
        <>
          <p className="muted small">{units} {units === 1 ? 'unidad entregada' : 'unidades entregadas'} a {people} {people === 1 ? 'persona' : 'personas'}{period ? ` en ${fmtPeriod(period).toLowerCase()}` : ''}. Tocá una fila para ver el pedido (desde ahí se puede deshacer una entrega).</p>
          <div className="card card-flush table-scroll">
            <table className="table table-hover" data-nosort>
              <thead><tr>
                <th {...sortProps(0)}>Fecha</th><th {...sortProps(1)}>Comprador</th><th {...sortProps(2)}>Producto</th>
                <th {...sortProps(3, 'right')}>Cantidad</th><th {...sortProps(4)}>Salió de</th><th {...sortProps(5, 'right')}>Pedido</th>
              </tr></thead>
              <tbody>
                {visible.map((d) => (
                  <tr key={d.id} onClick={() => setDelivering(d.order_id)} title="Ver la entrega del pedido">
                    <td className="nowrap">{fmtDate(d.delivered_date)}</td>
                    <td><strong className="student-name">{fullName(d)}</strong>{d.external ? <> <Badge tone="info">Externo</Badge></> : null}</td>
                    <td>{d.product_name}{d.size ? <span className="muted"> · talle {d.size}</span> : null}</td>
                    <td className="right">{d.qty}</td>
                    <td>{d.from_stock ? <Badge tone="neutral">Stock de la escuela</Badge> : <span className="muted small">Pedido al proveedor</span>}</td>
                    <td className="right muted">N.º {d.order_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pager}
          </div>
        </>
      )}
      {delivering && <DeliveryForm orderId={delivering} onClose={() => { setDelivering(null); reload(); }} />}
    </>
  );
}
