// Persönliche Konten: Login per E-Mail-Link (Magic Link), Sitzungen, Mitgliedschaften und Einladungen.
// Rohe Tokens verlassen den Server nur per Mail bzw. als Cookie; gespeichert wird nur ihr SHA-256.
import crypto from 'node:crypto';
import { newId } from './store.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
export const LOGIN_TTL = 15 * MIN;
export const SESSION_TTL = 30 * DAY;
export const INVITE_TTL = 7 * DAY;
export const ROLES = ['owner', 'editor'];

export const hash = (raw) => crypto.createHash('sha256').update(String(raw)).digest('base64url');
const token = () => crypto.randomBytes(32).toString('base64url');

/** Kleinschreibung, Leerraum weg; null, wenn es keine plausible Adresse ist. */
export function normEmail(v) {
  const e = String(v || '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

export class AccountError extends Error {}

export class Accounts {
  /** @param {import('./store.js').Store} store */
  /** @param {{maxTenants?: number}} [limits] */
  constructor(store, { maxTenants = 1000 } = {}) {
    this.store = store;
    this.maxTenants = maxTenants;
    this.db = store.db;
  }

  q(sql) { return this.db.prepare(sql); }

  // ---- Nutzer:innen -------------------------------------------------------------
  user(id) { return this.q('SELECT id, email, name FROM users WHERE id = ?').get(id) || null; }
  userByEmail(email) { return this.q('SELECT id, email, name FROM users WHERE email = ?').get(email) || null; }

  ensureUser(email) {
    const e = normEmail(email);
    if (!e) throw new AccountError('Ungültige E-Mail-Adresse.');
    const found = this.userByEmail(e);
    if (found) return { user: found, created: false };
    const id = newId();
    this.q('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').run(id, e, Date.now());
    return { user: this.user(id), created: true };
  }

  rename(userId, name) {
    const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    this.q('UPDATE users SET name = ? WHERE id = ?').run(n, userId);
    return this.user(userId);
  }

  // ---- Login-Links --------------------------------------------------------------
  issueLoginToken(email) {
    const e = normEmail(email);
    if (!e) throw new AccountError('Ungültige E-Mail-Adresse.');
    const raw = token();
    const now = Date.now();
    this.q('INSERT INTO login_tokens (hash, email, expires_at, created_at) VALUES (?, ?, ?, ?)').run(hash(raw), e, now + LOGIN_TTL, now);
    return raw;
  }

  /** Löst einen Login-Link ein (genau einmal). Legt das Konto bei der ersten Anmeldung an. */
  consumeLoginToken(raw) {
    return this.store.tx(() => {
      const row = this.q('SELECT email, expires_at, used_at FROM login_tokens WHERE hash = ?').get(hash(raw));
      if (!row || row.used_at || row.expires_at < Date.now()) return null;
      this.q('UPDATE login_tokens SET used_at = ? WHERE hash = ?').run(Date.now(), hash(raw));
      const r = this.ensureUser(row.email);
      this.q('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), r.user.id);
      return r;
    });
  }

  // ---- Sitzungen ------------------------------------------------------------------
  createSession(userId, tenantId = null) {
    const raw = token();
    const now = Date.now();
    const t = tenantId || (this.tenantsOf(userId)[0] || {}).id || null;
    this.q('INSERT INTO sessions (hash, user_id, tenant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(hash(raw), userId, t, now, now + SESSION_TTL);
    return raw;
  }

  /** Sitzung zum rohen Cookie-Wert, mit Nutzer:in und aktuellem Mandanten samt Rolle. */
  session(raw) {
    if (!raw) return null;
    const h = hash(raw);
    const s = this.q('SELECT user_id, tenant_id, expires_at FROM sessions WHERE hash = ?').get(h);
    if (!s) return null;
    if (s.expires_at < Date.now()) { this.q('DELETE FROM sessions WHERE hash = ?').run(h); return null; }
    const user = this.user(s.user_id);
    const role = s.tenant_id ? this.role(s.user_id, s.tenant_id) : null;
    return { hash: h, user, tenantId: role ? s.tenant_id : null, role };
  }

  setSessionTenant(h, tenantId) { this.q('UPDATE sessions SET tenant_id = ? WHERE hash = ?').run(tenantId, h); }
  deleteSession(h) { this.q('DELETE FROM sessions WHERE hash = ?').run(h); }

  // ---- Mandanten und Rollen -------------------------------------------------------
  role(userId, tenantId) {
    const r = this.q('SELECT role FROM memberships WHERE user_id = ? AND tenant_id = ?').get(userId, tenantId);
    return r ? r.role : null;
  }

  tenantsOf(userId) {
    return this.q(`SELECT t.id, t.name, m.role FROM memberships m JOIN tenants t ON t.id = m.tenant_id
                   WHERE m.user_id = ? ORDER BY t.name COLLATE NOCASE, t.id`).all(userId);
  }

  addMember(tenantId, userId, role) {
    if (!ROLES.includes(role)) throw new AccountError('Unbekannte Rolle.');
    const had = this.role(userId, tenantId);
    if (had === 'owner') return; // wer schon Owner ist, wird durch eine Einladung nicht herabgestuft
    if (had) this.q('UPDATE memberships SET role = ? WHERE user_id = ? AND tenant_id = ?').run(role, userId, tenantId);
    else this.q('INSERT INTO memberships (user_id, tenant_id, role, created_at) VALUES (?, ?, ?, ?)').run(userId, tenantId, role, Date.now());
  }

  /** Neuer Mandant, die anlegende Person ist Owner. */
  createTenantFor(userId, name) {
    const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!n) throw new AccountError('Bitte gib einen Namen ein.');
    if (this.tenantsOf(userId).filter((t) => t.role === 'owner').length >= 10) throw new AccountError('Mehr als 10 eigene Mandanten gehen nicht.');
    if (this.store.countTenants() >= this.maxTenants) throw new AccountError('Gerade können keine neuen Mandanten angelegt werden. Bitte versuch es später noch mal.');
    const id = this.store.createTenant(n);
    this.addMember(id, userId, 'owner');
    return id;
  }

  members(tenantId) {
    return this.q(`SELECT u.id, u.email, u.name, m.role FROM memberships m JOIN users u ON u.id = m.user_id
                   WHERE m.tenant_id = ? ORDER BY m.role DESC, u.email`).all(tenantId);
  }

  owners(tenantId) { return this.members(tenantId).filter((m) => m.role === 'owner'); }

  setRole(tenantId, userId, role) {
    if (!ROLES.includes(role)) throw new AccountError('Unbekannte Rolle.');
    const had = this.role(userId, tenantId);
    if (!had) throw new AccountError('Diese Person gehört nicht zum Mandanten.');
    if (had === 'owner' && role !== 'owner' && this.owners(tenantId).length < 2) throw new AccountError('Es muss mindestens einen Owner geben.');
    this.q('UPDATE memberships SET role = ? WHERE user_id = ? AND tenant_id = ?').run(role, userId, tenantId);
  }

  removeMember(tenantId, userId) {
    const had = this.role(userId, tenantId);
    if (!had) throw new AccountError('Diese Person gehört nicht zum Mandanten.');
    if (had === 'owner' && this.owners(tenantId).length < 2) throw new AccountError('Es muss mindestens einen Owner geben.');
    this.q('DELETE FROM memberships WHERE user_id = ? AND tenant_id = ?').run(userId, tenantId);
    this.q('UPDATE sessions SET tenant_id = NULL WHERE user_id = ? AND tenant_id = ?').run(userId, tenantId);
  }

  // ---- Einladungen ----------------------------------------------------------------
  invite(tenantId, email, role, invitedBy) {
    const e = normEmail(email);
    if (!e) throw new AccountError('Ungültige E-Mail-Adresse.');
    if (!ROLES.includes(role)) throw new AccountError('Unbekannte Rolle.');
    const u = this.userByEmail(e);
    if (u && this.role(u.id, tenantId)) throw new AccountError('Diese Person ist schon dabei.');
    if (this.members(tenantId).length >= 50) throw new AccountError('Mehr als 50 Leute pro Mandant gehen nicht.');
    if (this.q('SELECT COUNT(*) AS n FROM invites WHERE tenant_id = ? AND accepted_at IS NULL AND expires_at > ?').get(tenantId, Date.now()).n >= 50) {
      throw new AccountError('Zu viele offene Einladungen.');
    }
    const raw = token();
    const now = Date.now();
    this.store.tx(() => {
      // pro Adresse nur eine offene Einladung: eine neue ersetzt die alte
      this.q('DELETE FROM invites WHERE tenant_id = ? AND email = ? AND accepted_at IS NULL').run(tenantId, e);
      this.q('INSERT INTO invites (hash, tenant_id, email, role, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(hash(raw), tenantId, e, role, invitedBy, now, now + INVITE_TTL);
    });
    return raw;
  }

  invites(tenantId) {
    return this.q(`SELECT hash AS id, email, role, expires_at AS expiresAt FROM invites
                   WHERE tenant_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at`).all(tenantId, Date.now());
  }

  revokeInvite(tenantId, id) {
    return this.q('DELETE FROM invites WHERE tenant_id = ? AND hash = ? AND accepted_at IS NULL').run(tenantId, String(id)).changes > 0;
  }

  /** Einladung ansehen, ohne sie einzulösen (für die Bestätigungsseite). */
  peekInvite(raw) {
    const r = this.q(`SELECT i.email, i.role, i.expires_at, i.accepted_at, t.id AS tenantId, t.name AS tenantName FROM invites i
                      JOIN tenants t ON t.id = i.tenant_id WHERE i.hash = ?`).get(hash(raw));
    if (!r || r.accepted_at || r.expires_at < Date.now()) return null;
    return { email: r.email, role: r.role, tenantId: r.tenantId, tenantName: r.tenantName };
  }

  /** Einladung einlösen: Wer den Link aus der Mail hat, hat die Adresse bestätigt. */
  acceptInvite(raw) {
    return this.store.tx(() => {
      const inv = this.peekInvite(raw);
      if (!inv) return null;
      this.q('UPDATE invites SET accepted_at = ? WHERE hash = ?').run(Date.now(), hash(raw));
      const { user, created } = this.ensureUser(inv.email);
      this.addMember(inv.tenantId, user.id, inv.role);
      this.q('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), user.id);
      return { user, created, tenantId: inv.tenantId };
    });
  }

  // ---- Löschen und Aufräumen -------------------------------------------------------
  /**
   * Konto löschen. Mandanten, in denen die Person allein ist, werden mitgelöscht.
   * Ist sie einziger Owner eines Mandanten mit weiteren Mitgliedern, geht es erst nach Übergabe.
   * @returns {string[]} IDs der gelöschten Mandanten
   */
  deleteUser(userId) {
    return this.store.tx(() => {
      const gone = [];
      for (const t of this.tenantsOf(userId)) {
        const members = this.members(t.id);
        if (members.length === 1) { gone.push(t.id); continue; }
        if (t.role === 'owner' && members.filter((m) => m.role === 'owner').length === 1) {
          throw new AccountError(`Du bist einziger Owner von „${t.name}“. Mach vorher jemand anderen zum Owner.`);
        }
      }
      for (const id of gone) this.store.deleteTenant(id);
      this.q('DELETE FROM users WHERE id = ?').run(userId);
      return gone;
    });
  }

  cleanup(now = Date.now()) {
    this.q('DELETE FROM login_tokens WHERE expires_at < ?').run(now - DAY);
    this.q('DELETE FROM sessions WHERE expires_at < ?').run(now);
    this.q('DELETE FROM invites WHERE expires_at < ? OR accepted_at < ?').run(now, now - 30 * DAY);
  }
}
