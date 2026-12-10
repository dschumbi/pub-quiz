// Alle Spiele im Speicher: höchstens eines pro Mandant, jedes mit einer systemweit eindeutigen PIN.
// Handys finden ihr Spiel nur über die PIN (neu) oder über ihr Token (Wiederverbinden).
import crypto from 'node:crypto';
import { Game } from './game.js';

export class GameManager {
  /** @param {{maxGames?: number, maxPlayers?: number}} [limits] */
  constructor(io, { maxGames = 50, maxPlayers = 1000 } = {}) {
    this.io = io;
    this.maxGames = maxGames;
    this.maxPlayers = maxPlayers;
    this.byTenant = new Map(); // tenantId -> Game
    this.byPin = new Map(); // pin -> Game
  }

  newPin() {
    for (;;) {
      const pin = String(crypto.randomInt(100000, 1000000));
      if (!this.byPin.has(pin)) return pin;
    }
  }

  /** Das Spiel des Mandanten; entsteht beim ersten Aufruf mit dem aktiven Quiz. null, wenn der Server voll ist. */
  forTenant(tenantId, quiz, { pin } = {}) {
    let game = this.byTenant.get(tenantId);
    if (game) return game;
    if (this.byTenant.size >= this.maxGames) return null;
    const p = pin && /^\d{4,8}$/.test(pin) && !this.byPin.has(pin) ? pin : this.newPin();
    game = new Game(this.io, quiz, { pin: p, room: `g:${tenantId}`, hostRoom: `h:${tenantId}`, beamerRoom: `b:${tenantId}`, maxPlayers: this.maxPlayers });
    game.tenantId = tenantId;
    this.byTenant.set(tenantId, game);
    this.byPin.set(p, game);
    return game;
  }

  get(tenantId) { return this.byTenant.get(tenantId) || null; }

  findByPin(pin) { return this.byPin.get(String(pin || '').replace(/\D/g, '')) || null; }

  findByToken(token) {
    if (!token) return null;
    for (const g of this.byTenant.values()) if (g.players.has(token)) return g;
    return null;
  }

  /**
   * Spiele ohne Leben aus dem Speicher nehmen: nicht mitten in einer Runde, niemand verbunden
   * (weder Handys noch Moderation noch Beamer) und seit idleMs keine Aktivität. Gibt die PIN frei.
   */
  sweep(idleMs = 30 * 60 * 1000, now = Date.now()) {
    const removed = [];
    for (const [tenantId, g] of this.byTenant) {
      const connected = (this.io.of('/').adapter.rooms.get(g.room) || new Set()).size;
      if (!g.running && !connected && now - g.touched > idleMs) { this.remove(tenantId); removed.push(tenantId); }
    }
    return removed;
  }

  /** Spiel aus dem Speicher nehmen (Mandant gelöscht, gesperrt oder lange nicht benutzt). */
  remove(tenantId, { kick = false } = {}) {
    const game = this.byTenant.get(tenantId);
    if (!game) return;
    if (kick) for (const p of game.players.values()) for (const id of p.sockets) this.io.to(id).emit('kicked');
    game.close();
    this.io.in(game.room).socketsLeave(game.room);
    this.byTenant.delete(tenantId);
    this.byPin.delete(game.pin);
  }

  stats() {
    let players = 0, running = 0;
    for (const g of this.byTenant.values()) { players += g.players.size; if (g.running) running++; }
    return { games: this.byTenant.size, running, players };
  }

  /** Je Mandant: läuft ein Spiel, wie viele sind dabei (für die Betreiber-Übersicht). */
  live() {
    const out = {};
    for (const [t, g] of this.byTenant) out[t] = { phase: g.phase, players: g.players.size, online: [...g.players.values()].filter((p) => p.sockets.size).length };
    return out;
  }
}
