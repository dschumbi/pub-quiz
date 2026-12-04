import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { Server } from 'socket.io';
import { Game } from './game.js';
import { loadQuiz, saveQuiz, sanitizeQuiz } from './store.js';

const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === 'production';
const HOST_PASSWORD = process.env.HOST_PASSWORD || (PROD ? '' : 'quiz');
if (!process.env.HOST_PASSWORD) {
  console.warn(PROD
    ? '[quiz] HOST_PASSWORD fehlt: die Moderation ist gesperrt, bis es gesetzt ist.'
    : '[quiz] HOST_PASSWORD fehlt: Moderation lokal mit Passwort "quiz".');
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 256 * 1024, cors: PROD ? undefined : { origin: true } });
const game = new Game(io, await loadQuiz());

const dist = path.resolve('dist');
app.get('/healthz', (_req, res) => res.json({ ok: true, phase: game.phase, players: game.players.size }));
app.use(express.static(dist, { index: false, maxAge: '1h' }));
app.use((_req, res) => res.sendFile(path.join(dist, 'index.html')));

const safeEqual = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
// Handy-Vorschau für die Moderation: geheimer Schlüssel pro Serverstart
const PREVIEW_KEY = crypto.randomBytes(12).toString('base64url');
let preview = null;
const str = (v, n) => String(v ?? '').slice(0, n);
const reply = (ack, v) => { if (typeof ack === 'function') ack(v); };

io.on('connection', (socket) => {
  socket.emit('state', game.publicState());

  socket.on('player:join', (data, ack) => {
    const res = game.join(socket.id, data || {});
    if (res.ok) socket.data.token = res.token;
    reply(ack, res);
  });
  socket.on('player:answer', (data, ack) => {
    reply(ack, { ok: game.answer(socket.data.token, Number(data && data.i), Number(data && data.choice)) });
  });

  socket.on('host:auth', (data, ack) => {
    if (!HOST_PASSWORD) return reply(ack, { ok: false, error: 'Auf dem Server ist kein HOST_PASSWORD gesetzt.' });
    if (!safeEqual((data && data.password) || '', HOST_PASSWORD)) return reply(ack, { ok: false, error: 'Falsches Passwort.' });
    socket.data.host = true;
    socket.join('host');
    socket.emit('host', game.hostState());
    reply(ack, { ok: true, quiz: game.quiz, previewKey: PREVIEW_KEY });
  });

  const hostOnly = (fn) => (data, ack) => {
    if (!socket.data.host) return reply(ack, { ok: false, error: 'Nicht angemeldet.' });
    Promise.resolve(fn(data || {})).then((error) => reply(ack, error ? { ok: false, error } : { ok: true }))
      .catch((e) => { console.error(e); reply(ack, { ok: false, error: 'Serverfehler.' }); });
  };
  socket.on('host:save', hostOnly(async ({ quiz }) => {
    if (!['lobby', 'final'].includes(game.phase)) return 'Speichern geht nur vor oder nach dem Spiel.';
    game.quiz = sanitizeQuiz(quiz);
    await saveQuiz(game.quiz);
    game.toLobby();
    io.to('host').emit('quiz', game.quiz);
    return null;
  }));
  socket.on('host:preview', hostOnly(({ q }) => {
    if (!q || !Array.isArray(q.answers)) return 'Keine Frage.';
    preview = { topic: str(q.topic, 60), qi: Number(q.qi) || 0, n: Number(q.n) || 1, text: str(q.text, 200),
      answers: [0, 1, 2, 3].map((k) => str(q.answers[k], 80)), secs: Number(q.secs) || 20 };
    io.to('preview').emit('preview', preview);
    return null;
  }));
  socket.on('preview:watch', (data, ack) => {
    if (!safeEqual((data && data.k) || '', PREVIEW_KEY)) return reply(ack, { ok: false });
    socket.join('preview');
    reply(ack, { ok: true, preview });
  });
  socket.on('host:advance', hostOnly(() => game.advance()));
  socket.on('host:pause', hostOnly(() => { game.paused ? game.resume() : game.pause(); }));
  socket.on('host:reset', hostOnly(() => { game.toLobby(); }));
  socket.on('host:kick', hostOnly(({ token }) => { game.kick(String(token)); }));

  socket.on('disconnect', () => game.disconnect(socket.id));
});

server.listen(PORT, () => console.log(`[quiz] läuft auf http://localhost:${PORT} · PIN ${game.pin}`));
