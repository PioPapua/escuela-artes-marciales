// Hoja A4 con el pedido al proveedor (Compras): lo que falta pedir, sumado por producto y talle.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayText = () => new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });

function merchSupplierHtml(list, school, logo) {
  const units = list.reduce((t, g) => t + g.qty, 0);
  const rows = list.map((g) => `<tr><td>${esc(g.product)}</td><td>${g.size ? esc(g.size) : '—'}</td><td class="n">${g.qty}</td></tr>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Pedido al proveedor</title><style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Segoe UI', 'Noto Sans', Arial, sans-serif; color: #1f2328; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { width: 210mm; min-height: 297mm; padding: 16mm 18mm; }
  header { display: flex; align-items: center; gap: 5mm; border-bottom: 0.6mm solid #cd0001; padding-bottom: 4mm; margin-bottom: 7mm; }
  header img { width: 18mm; height: 18mm; }
  h1 { font-size: 17pt; } .sub { color: #6b7280; font-size: 10pt; margin-top: 1mm; }
  table { width: 100%; border-collapse: collapse; font-size: 11pt; }
  th { text-align: left; font-size: 8.5pt; text-transform: uppercase; letter-spacing: .3mm; color: #6b7280; border-bottom: 0.4mm solid #1f2328; padding: 2mm; }
  td { padding: 2.6mm 2mm; border-bottom: 0.25mm solid #d1d5db; }
  .n { text-align: right; width: 30mm; font-weight: 600; }
  tfoot td { border-bottom: 0; font-weight: 700; border-top: 0.4mm solid #1f2328; }
  </style></head><body><div class="page">
  <header><img src="${logo}" alt=""><div><h1>Pedido al proveedor · ${esc(school)}</h1><div class="sub">${todayText()}</div></div></header>
  <table><thead><tr><th>Producto</th><th>Talle</th><th class="n">Cantidad</th></tr></thead><tbody>${rows}</tbody>
  <tfoot><tr><td colspan="2">Total</td><td class="n">${units}</td></tr></tfoot></table>
  </div></body></html>`;
}

module.exports = { merchSupplierHtml };
