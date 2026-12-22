const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { parseLegajo, matchDisciplines } = require('../electron/legajo');

const DISC = ['Bagua Zhang', 'Bak Siu Lam', 'Taiji', 'Wing Chun'];

test('legajo en papel: el texto del OCR se reparte en los campos del alumno', () => {
  const r = parseLegajo(fs.readFileSync(path.join(__dirname, 'fixtures', 'legajo-ejemplo.txt'), 'utf8'));
  assert.deepEqual(r.fields, {
    student_number: '999', join_date: '2020-10-06', last_name: 'Garcia', first_name: 'Juan Carlos', dni: '30111222',
    nationality: 'Argentino', birth_date: '1985-03-15', profession: 'Empleado', address: '12 entre 50 y 51, Berisso (1900)',
    phone: '2215550199', martial_background: 'Taichichuan virtual', notes: 'Asma (a los 6 años)',
  });
  assert.deepEqual(matchDisciplines(r.system, DISC), ['Taiji']);
});

test('legajo: variantes de escritura y datos faltantes', () => {
  const r = parseLegajo(`Socio Nº: 15\nLugar y Fecha de Alta: LA PLATA 3/4/98\nApellido y Nombre/s: GÓMEZ PEREZ, ANA MARÍA\nSistema de Kung Fu: PEI SHAOLIN Y WING TSUN\nDoc. Nº: 22.333.444  Nacionalidad: \nE-Mail: ana.gomez@mail.com Localidad: LA PLATA Cod. Post: 1900\nTeléfono: 221 555-1234 Curriculo Marcial:\nAptitud Física: (enfermedades o afecciones preexistentes, operaciones, tratamientos médicos, otros)\nNINGUNA\nDeclaro bajo juramento`);
  assert.equal(r.fields.join_date, '1998-04-03');
  assert.deepEqual([r.fields.last_name, r.fields.first_name], ['Gómez Perez', 'Ana María']);
  assert.equal(r.fields.dni, '22333444');
  assert.equal(r.fields.email, 'ana.gomez@mail.com');
  assert.equal(r.fields.phone, '221 555-1234');
  assert.equal(r.fields.notes, 'Ninguna');
  assert.equal(r.fields.address, 'La Plata (1900)');
  assert.equal(r.fields.nationality, undefined);
  assert.deepEqual(matchDisciplines(r.system, DISC), ['Bak Siu Lam', 'Wing Chun']);
  assert.deepEqual(matchDisciplines('YIN BA GUA', DISC), ['Bagua Zhang']);
  assert.ok(parseLegajo('Factura B · Total $ 37.000').labels < 3); // no es un legajo
});

test('fixEmail recupera la «@» mal leída y corrige el dominio', () => {
  const { fixEmail } = require('../electron/legajo');
  const cases = {
    'carlosbenitezQhotmail.com': 'carlosbenitez@hotmail.com',
    'JPEREZ2009QHOTM': 'jperez2009@hotmail.com',
    'MARTINELLI_JPEYAHOO.CO': 'martinelli_jp@yahoo.com',
    'sofi_raEhotmacil.com': 'sofi_ra@hotmail.com',
    'laura.martinezegmailcom': 'laura.martinez@gmail.com',
    'tomgar93QOgmail.com': 'tomgar93@gmail.com',
    'Marlop7eyahoocomar': 'marlop7@yahoo.com.ar',
    'gonzalezmartinQlive.com': 'gonzalezmartin@live.com',
    'pruizQautlookcom': 'pruiz@outlook.com',
    'pedrogomez@yahoo.com.ar': 'pedrogomez@yahoo.com.ar',
    'alguien@fibertel.com.ar': 'alguien@fibertel.com.ar',
    'juanpQfacebook': '',
    'ee UN': '',
    '': '',
  };
  for (const [raw, want] of Object.entries(cases)) assert.equal(fixEmail(raw), want, raw);
});
