// Der Spielablauf. Der Server ist die einzige Wahrheit: er führt die Timer,
// zählt Antworten und Punkte und schickt jedem Gerät nur, was es sehen darf.
import crypto from 'node:crypto';

const COUNT_MS = 4000; // Countdown 3, 2, 1, 0: je eine Sekunde
const LIVE = ['count', 'question', 'reveal', 'board'];
// Anmeldungen, Antworten und Abbrüche werden gebündelt und höchstens so oft verschickt.
// Phasenwechsel gehen sofort raus. Ohne Bündelung wächst die Last mit dem Quadrat der Spielerzahl.
const FLUSH_MS = 250;
const RECENT_NAMES = 60; // so viele zuletzt beigetretene Namen zeigt der Beamer in der Lobby

const byName = new Intl.Collator('de').compare; // schneller als localeCompare bei jedem Vergleich

export class Game {
  /**
   * @param {object} opts
   * @param {string} opts.pin    systemweit eindeutige Spiel-PIN (vergibt der GameManager)
   * @param {string} opts.room   Socket.IO-Raum für Handys, Beamer und Moderation dieses Spiels
   * @param {string} opts.hostRoom Raum der angemeldeten Moderation des Mandanten
   */
  constructor(io, quiz, { pin, room, hostRoom, beamerRoom, maxPlayers = 1000 } = {}) {
    this.maxPlayers = maxPlayers;
    this.touched = Date.now(); // letzte Aktivität, für das Aufräumen ungenutzter Spiele
    this.io = io;
    this.quiz = quiz;
    this.players = new Map(); // token -> Spieler:in
    this.pin = pin;
    this.room = room;
    this.hostRoom = hostRoom;
    this.beamerRoom = beamerRoom;
    this.timer = null;
    this.flushTimer = null;
    this.lastRanks = new Map();
    this.run = 0; // zählt Spieldurchläufe, damit Handys alte Antworten nicht weiterverwenden
    this.toLobby();
  }

  /** Alle Fragen mit Text, in Spielreihenfolge, mit Thema und Position in der Runde. */
  flat() {
    return this.quiz.topics
      .map((t) => ({ t, qs: t.questions.filter((q) => q.text.trim()) }))
      .filter((x) => x.qs.length)
      .flatMap(({ t, qs }, ti, all) => qs.map((q, qi) => ({ ...q, topic: t.name, ti, topics: all.length, qi, n: qs.length })));
  }

  // ---- Timer ----------------------------------------------------------------
  schedule(ms, fn) {
    clearTimeout(this.timer);
    this.duration = ms;
    this.endsAt = Date.now() + ms;
    this.onEnd = fn;
    this.paused = false;
    this.timer = setTimeout(() => { this.timer = null; fn.call(this); }, ms);
    this.emit();
  }
  stopTimer() { clearTimeout(this.timer); this.timer = null; this.endsAt = 0; this.duration = 0; this.paused = false; }
  pause() {
    if (!this.timer || this.paused) return;
    clearTimeout(this.timer); this.timer = null;
    this.pausedLeft = Math.max(0, this.endsAt - Date.now());
    this.paused = true;
    this.emit();
  }
  resume() {
    if (!this.paused) return;
    const d = this.duration;
    this.schedule(this.pausedLeft, this.onEnd);
    this.duration = d; // Fortschrittsbalken bleibt auf der ganzen Phase
    this.emit();
  }

  // ---- Phasen -----------------------------------------------------------------
  toLobby() {
    this.stopTimer();
    this.phase = 'lobby';
    this.idx = 0;
    this.questions = this.flat();
    for (const p of this.players.values()) { p.score = 0; p.answers = {}; p.rankBefore = 0; }
    this.emit();
  }
  start() {
    this.questions = this.flat();
    if (!this.questions.length) return 'Es gibt noch keine Fragen.';
    for (const p of this.players.values()) { p.score = 0; p.answers = {}; p.rankBefore = 0; }
    this.run++;
    this.toCount(0);
    return null;
  }
  toCount(i) { this.idx = i; this.phase = 'count'; this.schedule(COUNT_MS, this.toQuestion); }
  toQuestion() {
    const ranks = this.ranks();
    for (const p of this.players.values()) p.rankBefore = this.idx > 0 ? ranks.get(p.token) || 0 : 0;
    this.phase = 'question';
    this.schedule(this.quiz.settings.answerSec * 1000, this.toReveal);
  }
  toReveal() {
    for (const p of this.players.values()) { const a = p.answers[this.idx]; if (a) p.score += a.pts; }
    this.phase = 'reveal';
    this.schedule(this.quiz.settings.revealSec * 1000, this.toBoard);
  }
  toBoard() { this.phase = 'board'; this.schedule(this.quiz.settings.boardSec * 1000, this.next); }
  next() { if (this.idx + 1 < this.questions.length) this.toCount(this.idx + 1); else this.toFinal(); }
  toFinal() { this.stopTimer(); this.phase = 'final'; this.emit(); }

  /** Moderationsknopf „Weiter“: springt in die nächste Phase. */
  advance() {
    switch (this.phase) {
      case 'lobby': return this.start();
      case 'count': this.toQuestion(); break;
      case 'question': this.toReveal(); break;
      case 'reveal': this.toBoard(); break;
      case 'board': this.next(); break;
      default: this.toLobby();
    }
    return null;
  }

  // ---- Spieler:innen ------------------------------------------------------------
  join(socketId, { pin, name, token }) {
    const known = token && this.players.get(token);
    if (known) { known.sockets.add(socketId); this.sendMe(known, socketId); this.touch(); return { ok: true, token: known.token, name: known.name }; }
    if (String(pin || '').replace(/\D/g, '') !== this.pin) return { ok: false, error: 'Die PIN stimmt nicht.' };
    let base = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!base) return { ok: false, error: 'Bitte gib einen Namen ein.' };
    if (this.players.size >= this.maxPlayers) return { ok: false, error: 'Das Quiz ist voll.' };
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    let nick = base, k = 2;
    while (taken.has(nick.toLowerCase())) nick = `${base} ${k++}`;
    const p = { token: crypto.randomUUID(), name: nick, score: 0, answers: {}, rankBefore: 0, sockets: new Set([socketId]), sent: '' };
    this.players.set(p.token, p);
    this.sendMe(p, socketId);
    this.touch();
    return { ok: true, token: p.token, name: p.name };
  }
  disconnect(socketId) {
    for (const p of this.players.values()) if (p.sockets.delete(socketId)) { this.touch(); return; }
  }
  /** Läuft gerade eine Runde (zwischen Start und Siegerehrung)? */
  get running() { return !['lobby', 'final'].includes(this.phase); }
  /** Timer anhalten, z. B. wenn das Spiel aus dem Speicher entfernt wird. */
  close() { this.stopTimer(); clearTimeout(this.flushTimer); this.flushTimer = null; this.players.clear(); }
  kick(token) {
    const p = this.players.get(token);
    if (!p) return;
    for (const id of p.sockets) { this.io.to(id).emit('kicked'); this.io.in(id).socketsLeave(this.room); }
    this.players.delete(token);
    this.touch();
  }
  answer(token, idx, choice) {
    const p = this.players.get(token);
    if (!p || this.phase !== 'question' || idx !== this.idx || p.answers[idx] || ![0, 1, 2, 3].includes(choice)) return false;
    const q = this.questions[this.idx];
    const left = Math.max(0, this.endsAt - Date.now()) / (this.quiz.settings.answerSec * 1000);
    p.answers[idx] = { choice, pts: choice === q.correct ? Math.round(500 + 500 * left) : 0 };
    const online = [...this.players.values()].filter((x) => x.sockets.size);
    if (online.length && online.every((x) => x.answers[idx])) this.toReveal();
    else { this.sendMe(p); this.touch(); }
    return true;
  }

  // ---- Zustand für die Geräte --------------------------------------------------
  ranked() { return [...this.players.values()].sort((a, b) => b.score - a.score || byName(a.name, b.name)); }
  ranks() { return new Map(this.ranked().map((p, i) => [p.token, i + 1])); }

  publicState(ranked = this.ranked()) {
    const q = this.questions[this.idx];
    const live = LIVE.includes(this.phase) && q;
    const shown = this.phase === 'reveal' || this.phase === 'board';
    const all = [...this.players.values()];
    const votes = [0, 0, 0, 0];
    let answered = 0;
    for (const p of all) { const a = p.answers[this.idx]; if (a) { answered++; votes[a.choice]++; } }
    const row = (p, i) => ({ rank: i + 1, name: p.name, score: p.score, delta: p.rankBefore ? p.rankBefore - (i + 1) : 0 });
    return {
      phase: this.phase,
      run: this.run,
      paused: this.paused,
      remaining: this.paused ? this.pausedLeft : Math.max(0, this.endsAt - Date.now()),
      duration: this.duration,
      serverNow: Date.now(),
      endsAt: this.endsAt,
      playerCount: all.filter((p) => p.sockets.size).length,
      total: this.questions.length,
      topicCount: this.questions.length ? this.questions[0].topics : 0,
      q: live ? {
        i: this.idx, topic: q.topic, ti: q.ti, qi: q.qi, n: q.n,
        text: this.phase === 'count' ? '' : q.text,
        answers: this.phase === 'count' ? [] : q.answers,
        correct: shown ? q.correct : null,
        votes: shown ? votes : null
      } : null,
      answered,
      board: this.phase === 'board' ? ranked.slice(0, 5).map(row) : null,
      podium: this.phase === 'final' ? ranked.slice(0, 3).map(row) : null,
      settings: this.quiz.settings,
      title: this.quiz.name
    };
  }

  meState(p, ranks) {
    const a = p.answers[this.idx];
    const shown = this.phase === 'reveal' || this.phase === 'board';
    const q = this.questions[this.idx];
    return {
      name: p.name,
      score: p.score,
      rank: this.phase === 'lobby' ? 0 : ranks.get(p.token) || 0, // in der Lobby gibt es noch keine Plätze
      rankBefore: p.rankBefore,
      pick: a ? a.choice : null,
      result: shown && q ? { right: !!a && a.choice === q.correct, pts: a ? a.pts : 0, answered: !!a } : null
    };
  }

  hostState(ranked = this.ranked()) {
    const lobby = this.phase === 'lobby';
    return {
      pin: this.pin,
      players: ranked.map((p) => ({ token: p.token, name: p.name, score: p.score, online: p.sockets.size > 0, answered: !!p.answers[this.idx] })),
      // nur für den Beamer: die zuletzt Beigetretenen, in Beitrittsreihenfolge
      recent: lobby ? [...this.players.values()].slice(-RECENT_NAMES).map((p) => p.name) : []
    };
  }

  /** Was ein Beamer ohne Anmeldung sehen darf. */
  beamerState(hs = this.hostState()) { return { pin: hs.pin, players: [], recent: hs.recent }; }

  /** Eigenen Stand an ein Handy schicken: nur wenn er sich geändert hat, oder an ein neu verbundenes Gerät. */
  sendMe(p, socketId) {
    if (!this.io) return;
    const me = this.meState(p, this.lastRanks);
    const json = JSON.stringify(me);
    if (socketId) this.io.to(socketId).emit('me', me);
    if (json === p.sent) return;
    p.sent = json;
    for (const id of p.sockets) if (id !== socketId) this.io.to(id).emit('me', me);
  }

  /** Änderung vormerken: wird mit allen anderen innerhalb von FLUSH_MS gemeinsam verschickt. */
  touch() {
    if (!this.io || this.flushTimer) return;
    this.flushTimer = setTimeout(() => this.emit(), FLUSH_MS);
  }

  /** Sofort an alle verschicken (Phasenwechsel und gebündelte Änderungen). */
  emit() {
    clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.touched = Date.now();
    if (!this.io) return;
    const ranked = this.ranked();
    this.lastRanks = new Map(ranked.map((p, i) => [p.token, i + 1]));
    this.io.to(this.room).emit('state', this.publicState(ranked));
    for (const p of this.players.values()) {
      const me = this.meState(p, this.lastRanks);
      const json = JSON.stringify(me);
      if (json === p.sent) continue;
      p.sent = json;
      for (const id of p.sockets) this.io.to(id).emit('me', me);
    }
    const hs = this.hostState(ranked);
    this.io.to(this.hostRoom).emit('host', hs);
    // Beamer über den geheimen Link: PIN und Lobby-Namen, aber keine Spieler-Tokens
    if (this.beamerRoom) this.io.to(this.beamerRoom).emit('host', this.beamerState(hs));
  }
}
