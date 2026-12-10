// Startpunkt: Konfiguration aus der Umgebung, Datenbank, Mailversand, Server.
import { Store } from './store.js';
import { Accounts, normEmail } from './accounts.js';
import { createMailer } from './mail.js';
import { createQuizServer } from './app.js';
import { scheduleBackups } from './backup.js';

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const APP_URL = (process.env.APP_URL || `http://localhost:${PROD ? PORT : 5173}`).replace(/\/+$/, '');
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : d);
const LIMITS = { maxGames: num(process.env.MAX_GAMES, 50), maxPlayers: num(process.env.MAX_PLAYERS, 1000), maxTenants: num(process.env.MAX_TENANTS, 1000), idleMinutes: 30 };
const ADMINS = String(process.env.ADMIN_EMAILS || '').split(',').map(normEmail).filter(Boolean);
// Impressum und Datenschutz: Pflicht, sobald sich Fremde registrieren können
const LEGAL = {
  name: (process.env.OPERATOR_NAME || '').trim(),
  address: (process.env.OPERATOR_ADDRESS || '').split('|').map((x) => x.trim()).filter(Boolean),
  email: (process.env.OPERATOR_EMAIL || '').trim(),
  phone: (process.env.OPERATOR_PHONE || '').trim(),
  representative: (process.env.OPERATOR_REPRESENTATIVE || '').trim(),
  register: (process.env.OPERATOR_REGISTER || '').trim(),
  vatId: (process.env.OPERATOR_VAT_ID || '').trim()
};
LEGAL.ready = !!(LEGAL.name && LEGAL.address.length && LEGAL.email);
let SIGNUP = process.env.SIGNUP === 'closed' ? 'closed' : 'open';
if (PROD && SIGNUP === 'open' && !LEGAL.ready) {
  SIGNUP = 'closed';
  console.warn('[quiz] OPERATOR_NAME/OPERATOR_ADDRESS/OPERATOR_EMAIL fehlen: ohne Impressum bleibt die Registrierung geschlossen (nur Einladungen).');
}
if (!ADMINS.length) console.warn('[quiz] ADMIN_EMAILS fehlt: die Betreiber-Seite /admin ist für niemanden offen.');
const MAIL_FROM = process.env.MAIL_FROM || 'Pub-Quiz <quiz@localhost>';
const SMTP_URL = process.env.SMTP_URL || (PROD ? '' : 'smtp://localhost:1025'); // lokal: Mailpit

if (PROD && !process.env.APP_URL) console.warn('[quiz] APP_URL fehlt: Links in Mails zeigen auf localhost.');
if (PROD && !SMTP_URL) console.warn('[quiz] SMTP_URL fehlt: Mails werden nur ins Log geschrieben.');

const store = new Store();
const accounts = new Accounts(store, LIMITS);
const firstTenant = store.bootstrap();

// Übergang vom gemeinsamen Passwort: OWNER_EMAIL wird Owner des ersten Mandanten, solange der niemanden hat
const ownerEmail = normEmail(process.env.OWNER_EMAIL);
if (ownerEmail && !accounts.members(firstTenant).length) {
  const { user } = accounts.ensureUser(ownerEmail);
  accounts.addMember(firstTenant, user.id, 'owner');
  console.log(`[quiz] ${ownerEmail} ist Owner von „${store.tenant(firstTenant).name}“`);
}

const quiz = createQuizServer({
  store, accounts, prod: PROD, appUrl: APP_URL, signup: SIGNUP, limits: LIMITS, admins: ADMINS, legal: LEGAL,
  mailer: createMailer({ smtpUrl: SMTP_URL, from: MAIL_FROM }),
  fixedPins: { [firstTenant]: process.env.GAME_PIN }
});
const game = quiz.warmUp(firstTenant);
quiz.server.listen(PORT, () => console.log(`[quiz] läuft auf http://localhost:${PORT} · Links auf ${APP_URL} · Registrierung ${SIGNUP} · PIN ${game.pin}`));

scheduleBackups(store);
const cleanup = setInterval(() => accounts.cleanup(), 60 * 60 * 1000);
cleanup.unref();
const shutdown = () => { quiz.server.close(); store.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
