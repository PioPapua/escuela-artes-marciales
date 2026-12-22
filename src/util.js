// Primer mes con deuda registrada (cuotas y exámenes). Debe coincidir con DEBT_START en electron/db.js.
export { fmtStudentNumber } from './search.js';
export const DEBT_START = '2026-11';
export const WEEKDAYS = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const PAYMENT_METHODS = ['Efectivo', 'Transferencia', 'Débito', 'Crédito', 'Mercado Pago', 'Otro'];

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const currentPeriod = () => today().slice(0, 7);
export function firstOfMonth() { return today().slice(0, 8) + '01'; }

export function fmtDate(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}
export function fmtPeriod(p) {
  if (!p) return '—';
  const [y, m] = p.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}
// Todo es en pesos ($), salvo los seminarios que cuestan en dólares (currency = 'USD' → «USD»).
export const currencySymbol = (currency) => (currency === 'USD' ? 'USD' : '$');
export function fmtMoney(n, currency) {
  return `${currencySymbol(currency)} ${Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
export function age(birth) {
  if (!birth) return null;
  const b = new Date(birth + 'T00:00:00');
  const n = new Date();
  let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a;
}
export const fullName = (s) => `${s.last_name}, ${s.first_name}`;
// ¿Cumple años en esa fecha (aaaa-mm-dd)? El 29/02 se festeja el 28/02 los años no bisiestos.
export function isBirthday(birth, date) {
  if (!birth || !date || !/^\d{4}-\d{2}-\d{2}/.test(birth)) return false;
  const [y, m, d] = date.split('-').map(Number);
  const [, bm, bd] = birth.split('-').map(Number);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  return bm === m && (bd === d || (bm === 2 && bd === 29 && !leap && d === 28));
}
// Últimos 12 períodos (mes actual primero) y los 2 siguientes, para elegir a qué mes corresponde una cuota.
export function periodOptions() {
  const out = [];
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + 2);
  for (let i = 0; i < 15; i++) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    d.setMonth(d.getMonth() - 1);
  }
  return out;
}
