import test from 'node:test';
import assert from 'node:assert/strict';
import { sortKey } from '../src/tableSort.js';

test('sortKey interpreta fechas, meses, montos, números y vacíos', () => {
  assert.equal(sortKey('16/11/2026').n, 20261116);
  assert.ok(sortKey('01/12/2025').n < sortKey('16/11/2026').n);
  assert.equal(sortKey('Noviembre 2026').n, 202611);
  assert.equal(sortKey('$ 1.500').n, 1500);
  assert.equal(sortKey('USD 120,5').n, 120.5);
  assert.equal(sortKey('85 %').n, 85);
  assert.equal(sortKey('896').n, 896);
  assert.equal(sortKey('253 bis').n, 253.5);
  assert.equal(sortKey('—'), null);
  assert.equal(sortKey('  '), null);
  assert.equal(sortKey('Occhiuzzi, Juan Cruz').s, 'Occhiuzzi, Juan Cruz');
});

test('fechas con horario: si la fecha coincide, desempata el horario y después el orden de registro', async () => {
  const { compare } = await import('../src/tableSort.js');
  assert.equal(sortKey('2026-11-18').n, 20261118);
  assert.ok(compare(sortKey('2026-11-18 09:30'), sortKey('2026-11-18 18:00')) < 0);
  assert.ok(compare(sortKey('2026-11-18#12'), sortKey('2026-11-18#7')) > 0);
  assert.ok(compare(sortKey('2026-11-17 23:00#99'), sortKey('2026-11-18#1')) < 0);
  assert.equal(compare(sortKey('16/11/2026'), sortKey('2026-11-16')), 0);
});
