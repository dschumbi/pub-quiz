// Startpunkt: Konfiguration aus der Umgebung, Datenbank, Mailversand, Server.
import { Store } from './store.js';
import { Accounts, normEmail } from './accounts.js';
import { createMailer } from './mail.js';
import { createQuizServer } from './app.js';

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const APP_URL = (process.env.APP_URL || `http://localhost:${PROD ? PORT : 5173}`).replace(/\/+$/, '');
const SIGNUP = process.env.SIGNUP === 'closed' ? 'closed' : 'open';
const MAIL_FROM = process.env.MAIL_FROM || 'Pub-Quiz <quiz@localhost>';
const SMTP_URL = process.env.SMTP_URL || (PROD ? '' : 'smtp://localhost:1025'); // lokal: Mailpit

if (PROD && !process.env.APP_URL) console.warn('[quiz] APP_URL fehlt: Links in Mails zeigen auf localhost.');
if (PROD && !SMTP_URL) console.warn('[quiz] SMTP_URL fehlt: Mails werden nur ins Log geschrieben.');

const store = new Store();
const accounts = new Accounts(store);
const firstTenant = store.bootstrap();

// Übergang vom gemeinsamen Passwort: OWNER_EMAIL wird Owner des ersten Mandanten, solange der niemanden hat
const ownerEmail = normEmail(process.env.OWNER_EMAIL);
if (ownerEmail && !accounts.members(firstTenant).length) {
  const { user } = accounts.ensureUser(ownerEmail);
  accounts.addMember(firstTenant, user.id, 'owner');
  console.log(`[quiz] ${ownerEmail} ist Owner von „${store.tenant(firstTenant).name}“`);
}

const quiz = createQuizServer({
  store, accounts, prod: PROD, appUrl: APP_URL, signup: SIGNUP,
  mailer: createMailer({ smtpUrl: SMTP_URL, from: MAIL_FROM }),
  fixedPins: { [firstTenant]: process.env.GAME_PIN }
});
const game = quiz.warmUp(firstTenant);
quiz.server.listen(PORT, () => console.log(`[quiz] läuft auf http://localhost:${PORT} · Links auf ${APP_URL} · Registrierung ${SIGNUP} · PIN ${game.pin}`));

const cleanup = setInterval(() => accounts.cleanup(), 60 * 60 * 1000);
cleanup.unref();
const shutdown = () => { quiz.server.close(); store.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
