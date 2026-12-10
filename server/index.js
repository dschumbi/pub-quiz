// Startpunkt. Übergangsweise (bis zu den persönlichen Konten) meldet sich die Moderation mit
// HOST_PASSWORD an und landet im ersten Mandanten; GAME_PIN gilt nur für diesen.
import { Store } from './store.js';
import { createQuizServer, safeEqual } from './app.js';

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const HOST_PASSWORD = process.env.HOST_PASSWORD || (PROD ? '' : 'quiz');
if (!process.env.HOST_PASSWORD) {
  console.warn(PROD
    ? '[quiz] HOST_PASSWORD fehlt: die Moderation ist gesperrt, bis es gesetzt ist.'
    : '[quiz] HOST_PASSWORD fehlt: Moderation lokal mit Passwort "quiz".');
}

const store = new Store();
const firstTenant = store.bootstrap();

const authenticate = ({ password }) => {
  if (!HOST_PASSWORD) return { error: 'Auf dem Server ist kein HOST_PASSWORD gesetzt.' };
  if (!safeEqual(password || '', HOST_PASSWORD)) return { error: 'Falsches Passwort.' };
  return { tenantId: firstTenant };
};

const quiz = createQuizServer({ store, authenticate, prod: PROD, fixedPins: { [firstTenant]: process.env.GAME_PIN } });
const game = quiz.warmUp(firstTenant);
quiz.server.listen(PORT, () => console.log(`[quiz] läuft auf http://localhost:${PORT} · PIN ${game.pin}`));

const shutdown = () => { quiz.server.close(); store.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
