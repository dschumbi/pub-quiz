// HTTP- und Socket.IO-Server. Mandantenfähig: jede Moderation sieht nur die Bibliothek und das Spiel
// ihres Mandanten, Handys landen über die PIN im richtigen Spiel.
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { Server } from 'socket.io';
import { GameManager } from './games.js';
import { sanitizeQuiz, newId } from './store.js';

const str = (v, n) => String(v ?? '').slice(0, n);
const reply = (ack, v) => { if (typeof ack === 'function') ack(v); };

export const safeEqual = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

/**
 * @param {object} opts
 * @param {import('./store.js').Store} opts.store
 * @param {(data: object) => Promise<{tenantId?: string, error?: string}>|{tenantId?: string, error?: string}} opts.authenticate
 *        prüft die Anmeldung der Moderation und nennt den Mandanten
 * @param {Record<string,string>} [opts.fixedPins] feste PINs je Mandant (GAME_PIN, nur Altbestand)
 * @param {boolean} [opts.prod]
 * @param {string} [opts.dist] Ordner mit dem gebauten Client
 */
export function createQuizServer({ store, authenticate, fixedPins = {}, prod = false, dist = path.resolve('dist') }) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 256 * 1024, cors: prod ? undefined : { origin: true } });
  const games = new GameManager(io);

  // Pro Mandant im Speicher: Bibliothek, Vorschau-Schlüssel (pro Serverstart) und die gezeigte Vorschau-Frage
  const tenants = new Map();
  const ctx = (tenantId) => {
    let c = tenants.get(tenantId);
    if (!c) {
      c = { id: tenantId, lib: store.loadLibrary(tenantId), previewKey: crypto.randomBytes(12).toString('base64url'), preview: null };
      tenants.set(tenantId, c);
    }
    return c;
  };
  const activeQuiz = (c) => c.lib.quizzes.find((q) => q.id === c.lib.active);
  const gameOf = (c) => games.forTenant(c.id, activeQuiz(c), { pin: fixedPins[c.id] });
  const byPreviewKey = (k) => [...tenants.values()].find((c) => safeEqual(k, c.previewKey)) || null;

  app.get('/healthz', (_req, res) => res.json({ ok: true, ...games.stats() }));
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.use((_req, res) => res.sendFile(path.join(dist, 'index.html')));

  io.on('connection', (socket) => {
    // Ein Socket gehört höchstens zu einem Spiel (als Handy oder als Moderation/Beamer)
    const attach = (game) => {
      const old = socket.data.game;
      if (old === game) return;
      if (old) { old.disconnect(socket.id); socket.leave(old.room); }
      socket.data.game = game;
      socket.join(game.room);
    };

    socket.on('player:join', (data, ack) => {
      const d = data || {};
      const game = games.findByToken(d.token) || games.findByPin(d.pin);
      if (!game) return reply(ack, d.pin ? { ok: false, error: 'Die PIN stimmt nicht.' } : { ok: false, error: 'Dieses Spiel gibt es nicht mehr.' });
      attach(game);
      const res = game.join(socket.id, d);
      if (res.ok) socket.data.token = res.token;
      reply(ack, res);
    });
    socket.on('player:answer', (data, ack) => {
      const game = socket.data.game;
      reply(ack, { ok: !!game && game.answer(socket.data.token, Number(data && data.i), Number(data && data.choice)) });
    });

    socket.on('host:auth', async (data, ack) => {
      let r;
      try { r = await authenticate(data || {}); } catch (e) { console.error(e); r = { error: 'Serverfehler.' }; }
      if (!r || !r.tenantId) return reply(ack, { ok: false, error: (r && r.error) || 'Anmeldung fehlgeschlagen.' });
      if (socket.data.tenantId && socket.data.tenantId !== r.tenantId) socket.leave(`h:${socket.data.tenantId}`);
      const c = ctx(r.tenantId);
      socket.data.tenantId = c.id;
      socket.join(`h:${c.id}`);
      const game = gameOf(c);
      attach(game);
      socket.emit('state', game.publicState());
      socket.emit('host', game.hostState());
      reply(ack, { ok: true, library: c.lib, previewKey: c.previewKey });
    });

    // Für Moderationsbefehle: Mandant, Bibliothek und Spiel dieses Sockets
    const hostOnly = (fn) => (data, ack) => {
      if (!socket.data.tenantId) return reply(ack, { ok: false, error: 'Nicht angemeldet.' });
      const c = ctx(socket.data.tenantId);
      // fn gibt einen Fehlertext zurück, ein Objekt mit Zusatzdaten oder nichts
      Promise.resolve(fn(data || {}, c, gameOf(c))).then((r) => reply(ack, typeof r === 'string' ? { ok: false, error: r } : { ok: true, ...(r || {}) }))
        .catch((e) => { console.error(e); reply(ack, { ok: false, error: 'Serverfehler.' }); });
    };
    const commit = (c) => { store.saveLibrary(c.id, c.lib); io.to(`h:${c.id}`).emit('library', c.lib); };

    socket.on('host:save', hostOnly(({ quiz }, c, game) => {
      const q = sanitizeQuiz(quiz);
      const i = c.lib.quizzes.findIndex((x) => x.id === q.id);
      if (q.id === c.lib.active && game.phase !== 'lobby') return 'Dieses Quiz wird gerade gespielt. Bearbeiten geht erst wieder, wenn das Spiel zurück in der Lobby ist.';
      if (i < 0) return 'Dieses Quiz gibt es nicht mehr.';
      c.lib.quizzes[i] = q;
      if (q.id === c.lib.active) { game.quiz = q; game.toLobby(); }
      commit(c);
      return null;
    }));
    socket.on('host:create', hostOnly(({ from, quiz }, c) => {
      if (c.lib.quizzes.length >= 100) return 'Mehr als 100 Quizze gehen nicht.';
      // quiz: ungespeicherter Entwurf, der als Kopie gesichert werden soll
      const src = quiz && typeof quiz === 'object' ? sanitizeQuiz(quiz) : typeof from === 'string' && c.lib.quizzes.find((x) => x.id === from);
      const q = sanitizeQuiz(src
        ? { ...structuredClone(src), id: newId(), name: `${src.name} (Kopie)`.slice(0, 60) }
        : { id: newId(), name: 'Neues Quiz', settings: activeQuiz(c).settings, topics: [{ name: 'Erste Runde', questions: [{ text: '', answers: ['', '', '', ''], correct: 0 }] }] });
      c.lib.quizzes.push(q);
      commit(c); // vergibt eine neue ID, falls sie zufällig schon einem anderen Mandanten gehört
      return { id: q.id };
    }));
    socket.on('host:delete', hostOnly(({ id }, c) => {
      if (id === c.lib.active) return 'Das Quiz, das gespielt wird, kann nicht gelöscht werden.';
      const i = c.lib.quizzes.findIndex((x) => x.id === id);
      if (i < 0) return 'Dieses Quiz gibt es nicht mehr.';
      c.lib.quizzes.splice(i, 1);
      commit(c);
      return null;
    }));
    socket.on('host:activate', hostOnly(({ id }, c, game) => {
      if (game.running) return 'Das Quiz kann nur vor oder nach dem Spiel gewechselt werden.';
      if (!c.lib.quizzes.some((x) => x.id === id)) return 'Dieses Quiz gibt es nicht mehr.';
      c.lib.active = id;
      game.quiz = activeQuiz(c);
      game.toLobby();
      commit(c);
      return null;
    }));
    socket.on('host:preview', hostOnly(({ q }, c) => {
      if (!q || !Array.isArray(q.answers)) return 'Keine Frage.';
      c.preview = { topic: str(q.topic, 60), qi: Number(q.qi) || 0, n: Number(q.n) || 1, text: str(q.text, 200),
        answers: [0, 1, 2, 3].map((k) => str(q.answers[k], 80)), secs: Number(q.secs) || 20 };
      io.to(`p:${c.id}`).emit('preview', c.preview);
      return null;
    }));
    socket.on('preview:watch', (data, ack) => {
      const c = byPreviewKey((data && data.k) || '');
      if (!c) return reply(ack, { ok: false });
      socket.join(`p:${c.id}`);
      reply(ack, { ok: true, preview: c.preview });
    });
    socket.on('host:advance', hostOnly((_d, _c, game) => game.advance()));
    socket.on('host:pause', hostOnly((_d, _c, game) => { game.paused ? game.resume() : game.pause(); }));
    socket.on('host:reset', hostOnly((_d, _c, game) => { game.toLobby(); }));
    socket.on('host:kick', hostOnly(({ token }, _c, game) => { game.kick(String(token)); }));

    socket.on('disconnect', () => { if (socket.data.game) socket.data.game.disconnect(socket.id); });
  });

  return {
    app, server, io, games,
    /** Spiel eines Mandanten anlegen, damit die PIN gleich beim Start feststeht. */
    warmUp: (tenantId) => gameOf(ctx(tenantId)),
    close: () => new Promise((resolve) => { for (const t of tenants.keys()) games.remove(t); io.close(() => resolve()); })
  };
}
