// Envío de copias de seguridad por mail (SMTP) y reglas del envío automático mensual.
const nodemailer = require('nodemailer');
const path = require('path');

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const periodOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const periodLabel = (p) => `${MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;

function backupFileName(d = new Date()) {
  return `Mei Hua - copia de seguridad ${isoDate(d)}.sqlite`;
}

function isLastDayOfMonth(d) {
  const next = new Date(d);
  next.setDate(d.getDate() + 1);
  return next.getMonth() !== d.getMonth();
}

// ¿Qué mes corresponde enviar hoy? El último día de cada mes se envía la copia de ese mes. Si ese día la app no
// estuvo abierta, se envía la del mes anterior apenas se abra. Devuelve el período (YYYY-MM) o null si no toca.
function autoBackupDue(today, lastSentPeriod) {
  const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const target = isLastDayOfMonth(today) ? periodOf(today) : periodOf(prev);
  if (lastSentPeriod && lastSentPeriod >= target) return null;
  return target;
}

// Período desde el que se empieza a contar al usar la app por primera vez (para no mandar meses anteriores).
function initialLastSent(today) {
  return periodOf(new Date(today.getFullYear(), today.getMonth() - 1, 1));
}

function transport(smtp) {
  if (!smtp || !smtp.host || !smtp.user || !smtp.pass) {
    throw new Error('Falta configurar la cuenta de envío de mails (Configuración › Cuenta para enviar mails)');
  }
  const port = Number(smtp.port) || 465;
  return nodemailer.createTransport({
    host: smtp.host,
    port,
    secure: smtp.secure === undefined ? port === 465 : !!smtp.secure,
    auth: { user: smtp.user, pass: smtp.pass },
    tls: smtp.tls, // solo para pruebas
    connectionTimeout: 20000,
  });
}

// Envía la copia de seguridad adjunta. reason: 'manual' | 'mensual' | 'prueba'.
async function sendBackupMail({ smtp, to, filePath, school = 'Mei Hua', reason = 'manual', period }) {
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new Error('La dirección de mail no es válida');
  const t = transport(smtp);
  const when = new Date().toLocaleString('es-AR');
  const subject = reason === 'mensual' ? `${school} · copia de seguridad de ${periodLabel(period)}`
    : reason === 'prueba' ? `${school} · mail de prueba` : `${school} · copia de seguridad`;
  const text = reason === 'prueba'
    ? `Este es un mail de prueba enviado desde la app de ${school} (${when}). Si te llegó, el envío de copias de seguridad está bien configurado.`
    : `Copia de seguridad de los datos de ${school}, generada el ${when}.\n\nPara restaurarla: abrir la app › Configuración › Copias de seguridad › «Restaurar una copia…» y elegir el archivo adjunto.`;
  const info = await t.sendMail({
    from: { name: smtp.fromName || school, address: smtp.from || smtp.user },
    to,
    subject,
    text,
    attachments: filePath ? [{ filename: path.basename(filePath), path: filePath }] : [],
  });
  return { messageId: info.messageId, accepted: info.accepted };
}

// Configuraciones conocidas, para completar el servidor según la cuenta.
const PRESETS = {
  gmail: { host: 'smtp.gmail.com', port: 465, secure: true },
  outlook: { host: 'smtp-mail.outlook.com', port: 587, secure: false },
};

module.exports = { sendBackupMail, backupFileName, autoBackupDue, initialLastSent, isLastDayOfMonth, periodLabel, PRESETS };
