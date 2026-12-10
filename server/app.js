// HTTP- und Socket.IO-Server. Mandantenfähig: jede Moderation sieht nur die Bibliothek und das Spiel
// ihres Mandanten, Handys landen über die PIN im richtigen Spiel.
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { Server } from 'socket.io';
import { GameManager } from './games.js';
import { sanitizeQuiz, newId } from './store.js';
import { createApi, parseCookies, COOKIE, rateLimiter } from './api.js';

const str = (v, n) => String(v ?? '').slice(0, n);
const reply = (ack, v) => { if (typeof ack === 'function') ack(v); };

export const safeEqual = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

const DEV_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
/** Herkunft gehört zum selben Host, über den die Anfrage kam (fremde Seiten haben einen anderen Host). */
export const sameHost = (o, host) => { try { return !!host && new URL(o).host === host; } catch { return false; } };

/**
 * @param {object} opts
 * @param {import('./store.js').Store} opts.store
 * @param {import('./accounts.js').Accounts} opts.accounts
 * @param {{send: Function}} opts.mailer
 * @param {string} opts.appUrl öffentliche Adresse (für Links in Mails und die Origin-Prüfung)
 * @param {'open'|'closed'} [opts.signup]
 * @param {Record<string,string>} [opts.fixedPins] feste PINs je Mandant (GAME_PIN, nur Altbestand)
 * @param {boolean} [opts.prod]
 * @param {string} [opts.dist] Ordner mit dem gebauten Client
 * @param {{maxGames?: number, maxPlayers?: number, idleMinutes?: number}} [opts.limits]
 * @param {string[]} [opts.admins] E-Mail-Adressen der Betreiber (Superadmin)
 * @param {object} [opts.legal] Angaben für Impressum und Datenschutz
 */
export function createQuizServer({ store, accounts, mailer, appUrl, signup = 'open', fixedPins = {}, prod = false, dist = path.resolve('dist'),
  limits = {}, admins = [], legal = {} }) {
  const origin = new URL(appUrl).origin;
  const devOrigin = (o) => !prod && DEV_ORIGINS.has(o);
  const app = express();
  if (prod) app.set('trust proxy', 1); // hinter dem Proxy von Coolify: echte IP für die Rate-Limits
  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: 256 * 1024,
    cors: prod ? undefined : { origin: true, credentials: true },
    // Fremde Seiten dürfen keine Verbindung mit unserem Cookie aufbauen
    allowRequest: (req, cb) => { const o = req.headers.origin; cb(null, !o || o === origin || devOrigin(o) || sameHost(o, req.headers.host)); }
  });
  const games = new GameManager(io, limits);
  const FULL = 'Auf dem Server laufen gerade zu viele Spiele. Bitte versuch es in ein paar Minuten noch mal.';
  const BLOCKED = 'Dieser Mandant ist gesperrt. Bitte wende dich an den Betreiber.';
  // Gegen das Durchprobieren von PINs: falsche PINs je IP begrenzen
  const wrongPin = rateLimiter(20, 5 * 60 * 1000);
  const ipOf = (socket) => (prod && String(socket.handshake.headers['x-forwarded-for'] || '').split(',')[0].trim()) || socket.handshake.address;
  const sweep = setInterval(() => games.sweep((limits.idleMinutes || 30) * 60 * 1000), 5 * 60 * 1000);
  sweep.unref();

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

  // Moderation abmelden, ohne die Verbindung zu trennen; der Client meldet sich mit 'auth:changed' neu an
  const deauth = (pred) => {
    for (const socket of io.of('/').sockets.values()) {
      if (!socket.data.tenantId || !pred(socket.data)) continue;
      socket.leave(`h:${socket.data.tenantId}`);
      if (socket.data.game) { socket.leave(socket.data.game.room); socket.data.game = null; }
      socket.data.tenantId = null;
      socket.emit('auth:changed');
    }
  };
  // Beamer, die über den geheimen Link zuschauen, abmelden (Link neu erzeugt oder Mandant gelöscht)
  const dropBeamers = (tenantId) => {
    for (const socket of io.of('/').sockets.values()) {
      if (socket.data.beamerTenant !== tenantId) continue;
      if (socket.data.game) { socket.leave(socket.data.game.room); socket.data.game = null; }
      socket.leave(`b:${tenantId}`);
      socket.data.beamerTenant = null;
      socket.emit('auth:changed');
    }
  };
  const hooks = {
    sameHost,
    beamerKeyChanged: dropBeamers,
    devOrigin,
    sessionEnded: (h) => deauth((d) => d.session === h),
    sessionChanged: (h) => deauth((d) => d.session === h),
    userChanged: (id) => deauth((d) => d.userId === id),
    tenantDeleted: (id) => { deauth((d) => d.tenantId === id); dropBeamers(id); games.remove(id, { kick: true }); tenants.delete(id); },
    // Gesperrt: wie gelöscht, nur bleiben die Daten erhalten
    tenantBlocked: (id) => { deauth((d) => d.tenantId === id); dropBeamers(id); games.remove(id, { kick: true }); tenants.delete(id); },
    live: () => games.live(),
    stats: () => games.stats(),
    isAdmin: (user) => !!user && admins.includes(String(user.email).toLowerCase()),
    legal,
    gameRunning: (id) => { const g = games.get(id); return !!g && g.running; }
  };

  app.get('/healthz', (_req, res) => res.json({ ok: true, ...games.stats() }));
  app.use('/api', createApi({ accounts, store, mailer, appUrl, signup, hooks }));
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
      const known = games.findByToken(d.token);
      if (!known && d.pin && !wrongPin(ipOf(socket), 0)) return reply(ack, { ok: false, error: 'Zu viele falsche PINs. Bitte warte ein paar Minuten.' });
      const game = known || games.findByPin(d.pin);
      if (!game) {
        if (d.pin) wrongPin(ipOf(socket));
        return reply(ack, d.pin ? { ok: false, error: 'Die PIN stimmt nicht.' } : { ok: false, error: 'Dieses Spiel gibt es nicht mehr.' });
      }
      attach(game);
      const res = game.join(socket.id, d);
      if (res.ok) socket.data.token = res.token;
      reply(ack, res);
    });
    // Beamer über den geheimen Link: Spielstand und PIN, aber keine Spieler-Tokens und keine Steuerung
    socket.on('beamer:watch', (data, ack) => {
      const t = store.tenantByBeamerKey(data && data.k);
      if (!t) return reply(ack, { ok: false, error: 'Dieser Beamer-Link gilt nicht mehr. Hol dir in der Moderation einen neuen.' });
      if (store.isBlocked(t.id)) return reply(ack, { ok: false, error: BLOCKED });
      const game = gameOf(ctx(t.id));
      if (!game) return reply(ack, { ok: false, error: FULL });
      attach(game);
      if (socket.data.beamerTenant && socket.data.beamerTenant !== t.id) socket.leave(`b:${socket.data.beamerTenant}`);
      socket.data.beamerTenant = t.id;
      socket.join(`b:${t.id}`);
      socket.emit('state', game.publicState());
      socket.emit('host', game.beamerState());
      reply(ack, { ok: true, tenant: t.name });
    });
    socket.on('player:answer', (data, ack) => {
      const game = socket.data.game;
      reply(ack, { ok: !!game && game.answer(socket.data.token, Number(data && data.i), Number(data && data.choice)) });
    });

    // Moderation und Beamer: Sitzung aus dem Cookie beim Verbindungsaufbau, bei jedem Aufruf frisch aus der Datenbank
    socket.on('host:auth', (_data, ack) => {
      const s = accounts.session(parseCookies(socket.handshake.headers.cookie)[COOKIE]);
      if (!s) return reply(ack, { ok: false, error: 'Bitte melde dich an.', login: true });
      if (!s.tenantId) return reply(ack, { ok: false, error: 'Bitte wähle einen Mandanten.', tenant: true });
      if (store.isBlocked(s.tenantId)) return reply(ack, { ok: false, error: BLOCKED, tenant: true, blocked: true });
      const game = gameOf(ctx(s.tenantId));
      if (!game) return reply(ack, { ok: false, error: FULL });
      if (socket.data.tenantId && socket.data.tenantId !== s.tenantId) socket.leave(`h:${socket.data.tenantId}`);
      const c = ctx(s.tenantId);
      socket.data.tenantId = c.id;
      socket.data.session = s.hash;
      socket.data.userId = s.user.id;
      socket.join(`h:${c.id}`);
      attach(game);
      socket.emit('state', game.publicState());
      socket.emit('host', game.hostState());
      reply(ack, { ok: true, library: c.lib, previewKey: c.previewKey, user: s.user, role: s.role, tenant: store.tenant(c.id) });
    });

    // Für Moderationsbefehle: Mandant, Bibliothek und Spiel dieses Sockets
    const hostOnly = (fn) => (data, ack) => {
      if (!socket.data.tenantId) return reply(ack, { ok: false, error: 'Nicht angemeldet.' });
      const c = ctx(socket.data.tenantId);
      const game = gameOf(c);
      if (!game) return reply(ack, { ok: false, error: FULL });
      // fn gibt einen Fehlertext zurück, ein Objekt mit Zusatzdaten oder nichts
      Promise.resolve(fn(data || {}, c, game)).then((r) => reply(ack, typeof r === 'string' ? { ok: false, error: r } : { ok: true, ...(r || {}) }))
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
    close: () => new Promise((resolve) => { clearInterval(sweep); for (const t of [...games.byTenant.keys()]) games.remove(t); io.close(() => resolve()); })
  };
}
