const test = require('node:test');
const assert = require('node:assert/strict');
const { examListHtml, evaluatorSheetHtml, evalPages } = require('../electron/exam-sheets');

const exam = { date: '2026-12-04', school: 'Mei Hua', notes: '' };
const rows = [1, 2, 3, 4].map((i) => ({ id: i, order: i, level: 0, first_name: `N${i}`, last_name: `A${i}`, discipline: 'Taiji', rank: 'Blanco' }));
const bodyRows = (html) => (html.match(/<tbody>([\s\S]*?)<\/tbody>/g) || []).join('').split('<tr').length - 1;

test('lista de inscriptos con espacios para completar a mano', () => {
  const html = examListHtml(exam, rows, '', 3);
  assert.equal(bodyRows(html), 7);
  assert.match(html, /<div class="meta">Mei Hua<\/div>/);
  assert.match(examListHtml(exam, rows, '', 0), /<div class="meta">Mei Hua<br>4 inscriptos<\/div>/);
  assert.equal(bodyRows(examListHtml(exam, rows, '')), 4);
});
test('sin inscriptos: planilla solo de espacios', () => {
  const html = examListHtml(exam, [], '', 20);
  assert.equal(bodyRows(html), 20);
  assert.match(html, /<div class="sub">Lista de inscriptos</);
  assert.doesNotMatch(html, /0 inscriptos/);
  assert.match(evaluatorSheetHtml(exam, [], '', ['Ana', 'Beto'], 0, 20), /Cantidad de inscriptos: <i><\/i>/);
});
test('planillas de evaluación con espacios: renglones vacíos, resumen y una hoja por evaluador', () => {
  const html = evaluatorSheetHtml(exam, rows, '', ['Ana', 'Beto'], 0, 3);
  assert.equal(bodyRows(html), 7);
  assert.match(html, /Cantidad de inscriptos: <i><\/i>/);
  assert.doesNotMatch(html, /Cantidad de inscriptos: <b>/);
  const all = evaluatorSheetHtml(exam, [], '', ['Ana', 'Beto', 'Caro'], null, 20);
  assert.equal(bodyRows(all), 60);
  assert.match(evaluatorSheetHtml(exam, rows, '', ['Ana', 'Beto'], 0, 0), /Cantidad de inscriptos: <b>4<\/b>/);
});
test('muchos espacios se reparten en varias hojas y se limitan a 200', () => {
  assert.ok(evalPages(Array(60).fill({})).length > 1);
  assert.equal(bodyRows(examListHtml(exam, [], '', 5000)), 200);
});
