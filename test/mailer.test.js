const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');
const { sendBackupMail, autoBackupDue, initialLastSent, isLastDayOfMonth, backupFileName } = require('../electron/mailer');

const d = (s) => new Date(s + 'T10:00:00');

test('cuándo corresponde el envío mensual', () => {
  assert.equal(isLastDayOfMonth(d('2026-11-30')), true);
  assert.equal(isLastDayOfMonth(d('2026-11-29')), false);
  assert.equal(isLastDayOfMonth(d('2028-02-29')), true); // bisiesto
  assert.equal(initialLastSent(d('2026-11-11')), '2026-10');
  // a mitad de mes, con octubre ya enviado: nada
  assert.equal(autoBackupDue(d('2026-11-11'), '2026-10'), null);
  // el último día: noviembre
  assert.equal(autoBackupDue(d('2026-11-30'), '2026-10'), '2026-11');
  assert.equal(autoBackupDue(d('2026-11-30'), '2026-11'), null); // ya enviado ese día
  // no se abrió el 30/11: se envía noviembre al abrir en diciembre, y una sola vez
  assert.equal(autoBackupDue(d('2026-12-03'), '2026-10'), '2026-11');
  assert.equal(autoBackupDue(d('2026-12-03'), '2026-11'), null);
  // cambio de año
  assert.equal(autoBackupDue(d('2027-01-05'), '2026-11'), '2026-12');
  assert.equal(backupFileName(d('2026-11-30')), 'Mei Hua - copia de seguridad 2026-11-30.sqlite');
});

test('envía el mail con la copia adjunta (servidor SMTP de prueba)', async () => {
  const received = [];
  const server = new SMTPServer({
    secure: false, authOptional: false, disabledCommands: ['STARTTLS'],
    onAuth(auth, _s, cb) { cb(auth.username === 'escuela@ejemplo.com' && auth.password === 'clave' ? null : new Error('auth'), { user: auth.username }); },
    onData(stream, _s, cb) { simpleParser(stream).then((m) => { received.push(m); cb(); }); },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.server.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-'));
  const file = path.join(dir, 'Mei Hua - copia de seguridad 2026-11-30.sqlite');
  fs.writeFileSync(file, Buffer.from('SQLite format 3\0datos'));
  const smtp = { host: '127.0.0.1', port, secure: false, user: 'escuela@ejemplo.com', pass: 'clave', ignoreTLS: true };
  await sendBackupMail({ smtp, to: 'destino@ejemplo.com', filePath: file, reason: 'mensual', period: '2026-11' });
  await assert.rejects(sendBackupMail({ smtp: { ...smtp, pass: 'mal' }, to: 'a@b.com', filePath: file }), /auth|Invalid login|535/i);
  await assert.rejects(sendBackupMail({ smtp, to: 'no-es-un-mail', filePath: file }), /no es válida/);
  await assert.rejects(sendBackupMail({ smtp: { host: 'x' }, to: 'a@b.com', filePath: file }), /Falta configurar/);
  server.close();
  assert.equal(received.length, 1);
  const m = received[0];
  assert.equal(m.to.text, 'destino@ejemplo.com');
  assert.equal(m.subject, 'Mei Hua · copia de seguridad de noviembre 2026');
  assert.equal(m.attachments[0].filename, 'Mei Hua - copia de seguridad 2026-11-30.sqlite');
  assert.ok(m.attachments[0].content.toString().startsWith('SQLite format 3'));
});
