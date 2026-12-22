'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { personName, placeName, nationality, address, profession, product } = require('../electron/names');

test('nombres y apellidos', () => {
  assert.equal(personName('juan carlos'), 'Juan Carlos');
  assert.equal(personName('  PÉREZ   gómez '), 'Pérez Gómez');
  assert.equal(personName('maría de los ángeles'), 'María de los Ángeles');
  assert.equal(personName('María De Los Ángeles'), 'María de los Ángeles');
  assert.equal(personName('de angelis'), 'De Angelis');
  assert.equal(personName('de la fuente'), 'De la Fuente');
  assert.equal(personName('garcía-lópez'), 'García-López');
  assert.equal(personName("o'brien"), "O'Brien");
  assert.equal(personName('McDonald'), 'McDonald');
  assert.equal(personName('j.l.'), 'J.L.');
  assert.equal(personName('ñandú'), 'Ñandú');
  assert.equal(personName(''), '');
  assert.equal(personName(null), null);
});

test('lugares', () => {
  assert.equal(placeName('la plata'), 'La Plata');
  assert.equal(placeName('santiago del estero'), 'Santiago del Estero');
  assert.equal(placeName('villa la angostura'), 'Villa La Angostura');
  assert.equal(placeName('BUENOS AIRES'), 'Buenos Aires');
  assert.equal(placeName('ciudad de buenos aires (CABA)'), 'Ciudad de Buenos Aires (CABA)');
  assert.equal(placeName('escuela del sur'), 'Escuela del Sur');
});

test('nacionalidad: mayúscula inicial, gentilicio corregido, país con mayúsculas y tildes', () => {
  assert.equal(nationality('argentino'), 'Argentino');
  assert.equal(nationality('ARGENTINA'), 'Argentina');
  assert.equal(nationality('Argentino-Chileno'), 'Argentino-chileno');
  assert.equal(nationality('Argentina/Peruana'), 'Argentina/peruana');
  assert.equal(nationality('Agentino'), 'Argentino');
  assert.equal(nationality('Argentyia'), 'Argentina');
  assert.equal(nationality('agrentino'), 'Argentino');
  assert.equal(nationality('Frances'), 'Francés');
  assert.equal(nationality('costa rica'), 'Costa Rica');
  assert.equal(nationality('Peru'), 'Perú'); // país conocido: las tildes se corrigen solas, sin preguntar
  assert.equal(nationality('mexico'), 'México');
  assert.equal(nationality('Argentino-peru'), 'Argentino-Perú');
  // la revisión de tipeo ya no pregunta por un país al que solo le faltan las tildes
  const { check } = require('../electron/spelling');
  const db = { firstNames: [], lastNames: [], localities: [] };
  assert.deepEqual(check({ nationality: 'Peru' }, {}, db, new Set()).filter((x) => x.field === 'nationality'), []);
  assert.equal(nationality('Arg'), 'Argentino');
  assert.equal(nationality('arg.'), 'Argentino');
  assert.equal(nationality(' ARG '), 'Argentino');
  assert.equal(nationality('Arg/peruana'), 'Argentino/peruana');
});

test('dirección: solo la localidad', () => {
  assert.equal(address('11 N° 1560 dto 6 entre 64 y 65, la plata (1900)'), '11 N° 1560 dto 6 entre 64 y 65, La Plata (1900)');
  assert.equal(address('7 y 72 N° 1971, LOS HORNOS'), '7 y 72 N° 1971, Los Hornos');
  assert.equal(address('calle 73 entre 117 y 118'), 'calle 73 entre 117 y 118');
});

test('al guardar en la base: alumno, profesor, externo y comprador', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { openDatabase } = require('../electron/db');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 'n.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  try {
    const id = api.saveStudent({ dni: '30999111', first_name: 'maría de los ángeles', last_name: 'DE LA FUENTE', nationality: 'Argentina', address: '7 N° 100, city bell (1896)' });
    let s = api.getStudent(id);
    assert.deepEqual([s.first_name, s.last_name, s.nationality, s.address], ['María de los Ángeles', 'De la Fuente', 'Argentina', '7 N° 100, City Bell (1896)']);
    api.saveStudent({ ...s, first_name: 'ana', class_ids: undefined });
    assert.equal(api.getStudent(id).first_name, 'Ana');
    const pid = api.saveProfessor({ first_name: 'santiago', last_name: 'assad' });
    assert.ok(api.listProfessors().some((p) => p.id === pid && p.first_name === 'Santiago' && p.last_name === 'Assad'));
  } finally { close(); }
});

test('errores de tipeo en nombres propios: se sugieren, no se corrigen solos', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { openDatabase } = require('../electron/db');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esc-')), 's.sqlite');
  const { api, close } = await openDatabase(file, { seed: false });
  try {
    const pick = (data, original) => api.spellCheck({ data, original }).map((x) => [x.field, x.word, x.suggestion]);
    // nombres y apellidos: no se corrigen por acentos (ni para agregarlos ni para sacarlos); sí por letras
    assert.deepEqual(pick({ first_name: 'Agustn', last_name: 'Gonzalez' }), [['first_name', 'Agustn', 'Agustin']]);
    assert.deepEqual(pick({ first_name: 'Agustín', last_name: 'Gónzalez' }), []);
    assert.deepEqual(pick({ last_name: 'Fernadez' }), [['last_name', 'Fernadez', 'Fernandez']]);
    assert.deepEqual(pick({ last_name: 'Fernádez' }), [['last_name', 'Fernádez', 'Fernández']]);
    assert.deepEqual(pick({ last_name: 'Muñoz' }), []); // la ñ es una letra, no un acento
    assert.deepEqual(pick({ address: '7 N° 100, La Palta (1900)' }), [['address', 'La Palta', 'La Plata']]);
    assert.deepEqual(pick({ nationality: 'Peru' }), []); // país sin tildes: se corrige solo al guardar, no se pregunta
    assert.deepEqual(pick({ nationality: 'Venzuela' }), [['nationality', 'Venzuela', 'Venezuela']]); // mal tipeado: se pregunta
    assert.deepEqual(pick({ nationality: 'Agentino' }), []); // gentilicio: se corrige solo al guardar
    assert.deepEqual(pick({ birth_province: 'santiago del esteroo' }), [['birth_province', 'santiago del esteroo', 'Santiago del Estero']]);
    assert.deepEqual(pick({ first_name: 'Ana', last_name: 'Bo' }), []); // palabras cortas no se revisan
    // Campos que no cambiaron no se revisan.
    assert.deepEqual(pick({ first_name: 'Agustn' }, { first_name: 'Agustn' }), []);
    // «Dejar como está»: no se vuelve a preguntar.
    api.acceptSpelling({ word: 'Agustn' });
    assert.deepEqual(pick({ first_name: 'Agustn' }), []);
    // Nombres que ya están en la escuela (2 o más veces) se aprenden.
    api.saveStudent({ first_name: 'Lihuel', last_name: 'Uno', dni: '30999222' });
    api.saveStudent({ first_name: 'Lihuel', last_name: 'Dos', dni: '30999333' });
    assert.deepEqual(pick({ first_name: 'Lihuell' }), [['first_name', 'Lihuell', 'Lihuel']]);
  } finally { close(); }
});

test('profesión: mayúscula inicial, resto en minúscula, tipeo y tildes corregidos', () => {
  assert.equal(profession('estudiante'), 'Estudiante');
  assert.equal(profession('Estdiante'), 'Estudiante');
  assert.equal(profession('Eeestudiane'), 'Estudiante');
  assert.equal(profession('Policia'), 'Policía');
  assert.equal(profession('Ama de Casa'), 'Ama de casa');
  assert.equal(profession('Profesora de Ingles'), 'Profesora de inglés');
  assert.equal(profession('Juvilado ( Docente)'), 'Jubilado (docente)');
  assert.equal(profession('Vecaria Cionicef'), 'Becaria CONICET');
  assert.equal(profession('Estudiante ;'), 'Estudiante');
  assert.equal(profession('Prof. Chi Kung'), 'Prof. Chi Kung');
  assert.equal(profession('Maestro M de Obras'), 'Maestro M de obras');
  assert.equal(profession('Tesorero Administrat'), 'Tesorero administrat'); // cortada: no se adivina
});

test('producto de Compras: tipeo, tildes y mayúscula inicial', () => {
  assert.equal(product('remra negra'), 'Remera negra');
  assert.equal(product('Remera Negra'), 'Remera negra');
  assert.equal(product('pantalon'), 'Pantalón');
  assert.equal(product('set mtero'), 'Set matero');
  assert.equal(product('cuelito'), 'Cuellito');
  assert.equal(product('botela'), 'Botella');
  assert.equal(product('  remera   blanca  '), 'Remera blanca');
  // nombres y marcas como se escribieron; los del estilo con sus mayúsculas
  assert.equal(product('campera Mei Hua'), 'Campera Mei Hua');
  assert.equal(product('buzo kung fu'), 'Buzo Kung Fu');
  assert.equal(product('Chaqueta Shaolin'), 'Chaqueta Shaolin');
  assert.equal(product('libro de taiji'), 'Libro de Taiji');
  // siglas; todo en mayúsculas solo conserva las cortas
  assert.equal(product('Remera DVD XL'), 'Remera DVD XL');
  assert.equal(product('REMERA XL'), 'Remera XL');
  assert.equal(product('BUZO POLAR'), 'Buzo polar');
  // palabras cortas no se tocan (no hay corrección segura)
  assert.equal(product('Buzo polar talle 12'), 'Buzo polar talle 12');
});
