// Der Spielablauf. Der Server ist die einzige Wahrheit: er führt die Timer,
// zählt Antworten und Punkte und schickt jedem Gerät nur, was es sehen darf.
import crypto from 'node:crypto';

const COUNT_MS = 4000; // Countdown 3, 2, 1, 0: je eine Sekunde
const LIVE = ['count', 'question', 'reveal', 'board'];

export class Game {
  /**
   * @param {object} opts
   * @param {string} opts.pin    systemweit eindeutige Spiel-PIN (vergibt der GameManager)
   * @param {string} opts.room   Socket.IO-Raum für Handys, Beamer und Moderation dieses Spiels
   * @param {string} opts.hostRoom Raum der angemeldeten Moderation des Mandanten
   */
  constructor(io, quiz, { pin, room, hostRoom, maxPlayers = 300 } = {}) {
    this.maxPlayers = maxPlayers;
    this.touched = Date.now(); // letzte Aktivität, für das Aufräumen ungenutzter Spiele
    this.io = io;
    this.quiz = quiz;
    this.players = new Map(); // token -> Spieler:in
    this.pin = pin;
    this.room = room;
    this.hostRoom = hostRoom;
    this.timer = null;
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
    if (known) { known.sockets.add(socketId); this.emit(); return { ok: true, token: known.token, name: known.name }; }
    if (String(pin || '').replace(/\D/g, '') !== this.pin) return { ok: false, error: 'Die PIN stimmt nicht.' };
    let base = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!base) return { ok: false, error: 'Bitte gib einen Namen ein.' };
    if (this.players.size >= this.maxPlayers) return { ok: false, error: 'Das Quiz ist voll.' };
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    let nick = base, k = 2;
    while (taken.has(nick.toLowerCase())) nick = `${base} ${k++}`;
    const p = { token: crypto.randomUUID(), name: nick, score: 0, answers: {}, rankBefore: 0, sockets: new Set([socketId]) };
    this.players.set(p.token, p);
    this.emit();
    return { ok: true, token: p.token, name: p.name };
  }
  disconnect(socketId) {
    for (const p of this.players.values()) if (p.sockets.delete(socketId)) { this.emit(); return; }
  }
  /** Läuft gerade eine Runde (zwischen Start und Siegerehrung)? */
  get running() { return !['lobby', 'final'].includes(this.phase); }
  /** Timer anhalten, z. B. wenn das Spiel aus dem Speicher entfernt wird. */
  close() { this.stopTimer(); this.players.clear(); }
  kick(token) {
    const p = this.players.get(token);
    if (!p) return;
    for (const id of p.sockets) { this.io.to(id).emit('kicked'); this.io.in(id).socketsLeave(this.room); }
    this.players.delete(token);
    this.emit();
  }
  answer(token, idx, choice) {
    const p = this.players.get(token);
    if (!p || this.phase !== 'question' || idx !== this.idx || p.answers[idx] || ![0, 1, 2, 3].includes(choice)) return false;
    const q = this.questions[this.idx];
    const left = Math.max(0, this.endsAt - Date.now()) / (this.quiz.settings.answerSec * 1000);
    p.answers[idx] = { choice, pts: choice === q.correct ? Math.round(500 + 500 * left) : 0 };
    const online = [...this.players.values()].filter((x) => x.sockets.size);
    if (online.length && online.every((x) => x.answers[idx])) this.toReveal();
    else this.emit();
    return true;
  }

  // ---- Zustand für die Geräte --------------------------------------------------
  ranked() { return [...this.players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de')); }
  ranks() { return new Map(this.ranked().map((p, i) => [p.token, i + 1])); }

  publicState() {
    const q = this.questions[this.idx];
    const live = LIVE.includes(this.phase) && q;
    const shown = this.phase === 'reveal' || this.phase === 'board';
    const all = [...this.players.values()];
    const votes = [0, 0, 0, 0];
    let answered = 0;
    for (const p of all) { const a = p.answers[this.idx]; if (a) { answered++; votes[a.choice]++; } }
    const ranked = this.ranked();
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
      names: this.phase === 'lobby' ? all.map((p) => p.name) : [],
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
      rank: ranks.get(p.token) || 0,
      rankBefore: p.rankBefore,
      of: this.players.size,
      pick: a ? a.choice : null,
      result: shown && q ? { right: !!a && a.choice === q.correct, pts: a ? a.pts : 0, answered: !!a } : null
    };
  }

  hostState() {
    return { pin: this.pin, players: this.ranked().map((p) => ({ token: p.token, name: p.name, score: p.score, online: p.sockets.size > 0, answered: !!p.answers[this.idx] })) };
  }

  emit() {
    this.touched = Date.now();
    if (!this.io) return;
    this.io.to(this.room).emit('state', this.publicState());
    const ranks = this.ranks();
    for (const p of this.players.values()) for (const id of p.sockets) this.io.to(id).emit('me', this.meState(p, ranks));
    this.io.to(this.hostRoom).emit('host', this.hostState());
  }
}
