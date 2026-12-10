// Alle Spiele im Speicher: höchstens eines pro Mandant, jedes mit einer systemweit eindeutigen PIN.
// Handys finden ihr Spiel nur über die PIN (neu) oder über ihr Token (Wiederverbinden).
import crypto from 'node:crypto';
import { Game } from './game.js';

export class GameManager {
  constructor(io) {
    this.io = io;
    this.byTenant = new Map(); // tenantId -> Game
    this.byPin = new Map(); // pin -> Game
  }

  newPin() {
    for (;;) {
      const pin = String(crypto.randomInt(100000, 1000000));
      if (!this.byPin.has(pin)) return pin;
    }
  }

  /** Das Spiel des Mandanten; entsteht beim ersten Aufruf mit dem aktiven Quiz. */
  forTenant(tenantId, quiz, { pin } = {}) {
    let game = this.byTenant.get(tenantId);
    if (game) return game;
    const p = pin && /^\d{4,8}$/.test(pin) && !this.byPin.has(pin) ? pin : this.newPin();
    game = new Game(this.io, quiz, { pin: p, room: `g:${tenantId}`, hostRoom: `h:${tenantId}` });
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

  /** Spiel aus dem Speicher nehmen (Mandant gelöscht oder lange nicht benutzt). */
  remove(tenantId) {
    const game = this.byTenant.get(tenantId);
    if (!game) return;
    game.close();
    this.io.in(game.room).socketsLeave(game.room);
    this.byTenant.delete(tenantId);
    this.byPin.delete(game.pin);
  }

  stats() {
    let players = 0;
    for (const g of this.byTenant.values()) players += g.players.size;
    return { games: this.byTenant.size, players };
  }
}
