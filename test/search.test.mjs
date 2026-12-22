import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as front from '../src/search.js';
const back = createRequire(import.meta.url)('../electron/search.js');

const juan = { first_name: 'Juan', last_name: 'Pérez', student_number: '12', dni: '30123456' };
const martin = { first_name: 'Martín', last_name: 'Gómez Ruiz', student_number: '1203 bis', dni: null };
const cases = [
  [juan, 'Perez Juan', true], [juan, 'juan pérez', true], [juan, 'JUAN', true], [juan, 'pe ju', true],
  [juan, '12', true], [juan, '1', false], [juan, '30.123.456', true], [juan, '3012', true], [juan, '123', false],
  [juan, 'Juan Gomez', false], [martin, 'martin', true], [martin, 'ruiz martin', true], [martin, '1203', true],
  [martin, '1203 bis', true], [martin, 'gomez martín 1203', true], [juan, '', true], [juan, '  ', true],
  [juan, '0012', true], [juan, '012', true], [martin, '01203 bis', true], [{ ...juan, student_number: 7 }, '0007', true],
];
for (const [p, q, want] of cases) {
  test(`«${q}» ${want ? 'encuentra' : 'no encuentra'} a ${p.first_name}`, () => {
    assert.equal(front.matchesPerson(p, q), want);
    assert.equal(back.matchesPerson(p, q), want);
  });
}
test('busca también en los textos extra (concepto, grado…)', () => {
  assert.ok(front.matchesPerson(juan, 'cuota juan', ['Cuota mensual']));
  assert.ok(back.matchesPerson(juan, 'cuota juan', ['Cuota mensual']));
});
test('el backend es la misma función que el frontend', async () => {
  const fs = await import('node:fs');
  const body = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^\/\/ COPIA.*\n/, '').replace(/\nmodule\.exports.*\n?$/, '').replace(/export /g, '').trim();
  assert.equal(body('../electron/search.js'), body('../src/search.js'));
});
test('N.º de alumno siempre con 4 cifras', () => {
  for (const m of [front, back]) {
    assert.equal(m.fmtStudentNumber(1), '0001');
    assert.equal(m.fmtStudentNumber('894'), '0894');
    assert.equal(m.fmtStudentNumber(12345), '12345');
    assert.equal(m.fmtStudentNumber('253 bis'), '0253 bis');
    assert.equal(m.fmtStudentNumber(null), '');
  }
});
