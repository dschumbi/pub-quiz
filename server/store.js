// Mandanten und ihre Quizze in einer SQLite-Datei im Datenordner (in Coolify ein persistentes Volume).
// Ein Mandant hat eine Bibliothek: { active, quizzes }. Ältere JSON-Dateien werden beim ersten Start übernommen.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const newId = () => crypto.randomBytes(6).toString('base64url');

export const DEFAULT_QUIZ = {
  name: 'Beispiel-Quiz',
  settings: { answerSec: 20, revealSec: 30, boardSec: 30 },
  topics: [
    { name: 'Allgemeinwissen', questions: [
      { text: 'In welchem Jahr fiel die Berliner Mauer?', answers: ['1987', '1989', '1990', '1991'], correct: 1 },
      { text: 'Wie viele Spieler:innen pro Team stehen beim Fußball auf dem Feld?', answers: ['9', '10', '11', '12'], correct: 2 }
    ] },
    { name: 'Bier & Kneipe', questions: [
      { text: 'Wie viel Bier passt in eine Maß?', answers: ['0,5 Liter', '0,75 Liter', '1 Liter', '1,5 Liter'], correct: 2 },
      { text: 'Wo wurde das Pub-Quiz erfunden?', answers: ['Irland', 'Großbritannien', 'USA', 'Australien'], correct: 1 }
    ] },
    { name: 'Geografie', questions: [
      { text: 'Welches Land hat die meisten Zeitzonen?', answers: ['Frankreich', 'USA', 'Russland', 'China'], correct: 0 },
      { text: 'Was ist die Hauptstadt von Australien?', answers: ['Sydney', 'Melbourne', 'Canberra', 'Perth'], correct: 2 }
    ] }
  ]
};

const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);
const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** Bringt beliebige Eingaben in eine gültige Quiz-Form. */
export function sanitizeQuiz(q) {
  const s = (q && q.settings) || {};
  const topics = Array.isArray(q && q.topics) ? q.topics.slice(0, 30) : [];
  return {
    id: q && typeof q.id === 'string' && /^[\w-]{4,24}$/.test(q.id) ? q.id : newId(),
    name: str(q && q.name, 60).trim() || 'Ohne Namen',
    settings: {
      answerSec: int(s.answerSec, 5, 120, 20),
      revealSec: int(s.revealSec, 3, 120, 30),
      boardSec: int(s.boardSec, 3, 120, 30)
    },
    topics: topics.map((t) => ({
      name: str(t && t.name, 60) || 'Ohne Thema',
      questions: (Array.isArray(t && t.questions) ? t.questions.slice(0, 50) : []).map((x) => ({
        text: str(x && x.text, 200),
        answers: [0, 1, 2, 3].map((k) => str(x && Array.isArray(x.answers) ? x.answers[k] : '', 80)),
        correct: int(x && x.correct, 0, 3, 0)
      }))
    }))
  };
}

/** Bringt die Bibliothek in Form: mindestens ein Quiz, eindeutige IDs, gültiges aktives Quiz. */
export function sanitizeLibrary(lib) {
  const seen = new Set();
  const quizzes = (Array.isArray(lib && lib.quizzes) ? lib.quizzes.slice(0, 100) : []).map(sanitizeQuiz)
    .map((q) => { while (seen.has(q.id)) q.id = newId(); seen.add(q.id); return q; });
  if (!quizzes.length) quizzes.push(sanitizeQuiz(DEFAULT_QUIZ));
  const active = quizzes.some((q) => q.id === (lib && lib.active)) ? lib.active : quizzes[0].id;
  return { active, quizzes };
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

// Jede Änderung am Schema bekommt hier eine neue Stufe; PRAGMA user_version merkt sich den Stand.
const MIGRATIONS = [
  `CREATE TABLE tenants (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     active_quiz TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE quizzes (
     id TEXT PRIMARY KEY,
     tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     data TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX quizzes_tenant ON quizzes(tenant_id, position);`,
  // Persönliche Konten mit Login per E-Mail-Link. Tokens und Sitzungs-IDs liegen nur als SHA-256 vor.
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL,
     last_login_at INTEGER
   );
   CREATE TABLE memberships (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK (role IN ('owner', 'editor')),
     created_at INTEGER NOT NULL,
     PRIMARY KEY (user_id, tenant_id)
   );
   CREATE INDEX memberships_tenant ON memberships(tenant_id);
   CREATE TABLE login_tokens (
     hash TEXT PRIMARY KEY,
     email TEXT NOT NULL COLLATE NOCASE,
     expires_at INTEGER NOT NULL,
     used_at INTEGER,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE sessions (
     hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   );
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE invites (
     hash TEXT PRIMARY KEY,
     tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
     email TEXT NOT NULL COLLATE NOCASE,
     role TEXT NOT NULL CHECK (role IN ('owner', 'editor')),
     invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     accepted_at INTEGER
   );
   CREATE INDEX invites_tenant ON invites(tenant_id);`,
  // Geheimer Beamer-Link pro Mandant: öffnet nur die Anzeige, keine Steuerung
  `ALTER TABLE tenants ADD COLUMN beamer_key TEXT;
   CREATE UNIQUE INDEX tenants_beamer_key ON tenants(beamer_key);`,
  // Sperre durch den Betreiber (Missbrauch)
  `ALTER TABLE tenants ADD COLUMN blocked_at INTEGER;`
];

export class Store {
  /** @param {string} dir Datenordner; ':memory:' für Tests */
  constructor(dir = process.env.DATA_DIR || path.resolve('data')) {
    this.dir = dir;
    if (dir !== ':memory:') fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(dir === ':memory:' ? ':memory:' : path.join(dir, 'pubquiz.db'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    this.migrate();
  }

  migrate() {
    const v = this.db.prepare('PRAGMA user_version').get().user_version;
    for (let i = v; i < MIGRATIONS.length; i++) {
      this.tx(() => { this.db.exec(MIGRATIONS[i]); this.db.exec(`PRAGMA user_version = ${i + 1}`); });
    }
  }

  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  renameTenant(id, name) {
    const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!n) return false;
    return this.db.prepare('UPDATE tenants SET name = ? WHERE id = ?').run(n, id).changes > 0;
  }
  /** Beamer-Schlüssel des Mandanten; entsteht beim ersten Abruf. */
  beamerKey(id) {
    const r = this.db.prepare('SELECT beamer_key FROM tenants WHERE id = ?').get(id);
    if (!r) return null;
    return r.beamer_key || this.rotateBeamerKey(id);
  }
  rotateBeamerKey(id) {
    const key = crypto.randomBytes(18).toString('base64url');
    this.db.prepare('UPDATE tenants SET beamer_key = ? WHERE id = ?').run(key, id);
    return key;
  }
  tenantByBeamerKey(key) {
    if (!key || typeof key !== 'string' || key.length > 64) return null;
    return this.db.prepare('SELECT id, name FROM tenants WHERE beamer_key = ?').get(key) || null;
  }
  isBlocked(id) { const r = this.db.prepare('SELECT blocked_at FROM tenants WHERE id = ?').get(id); return !!(r && r.blocked_at); }
  setBlocked(id, blocked) {
    return this.db.prepare('UPDATE tenants SET blocked_at = ? WHERE id = ?').run(blocked ? Date.now() : null, id).changes > 0;
  }
  countTenants() { return this.db.prepare('SELECT COUNT(*) AS n FROM tenants').get().n; }

  /** Übersicht für den Betreiber: alle Mandanten mit Ownern und Zahlen. */
  adminOverview() {
    const tenants = this.db.prepare(`
      SELECT t.id, t.name, t.created_at AS createdAt, t.blocked_at AS blockedAt,
        (SELECT COUNT(*) FROM memberships m WHERE m.tenant_id = t.id) AS members,
        (SELECT COUNT(*) FROM quizzes q WHERE q.tenant_id = t.id) AS quizzes,
        (SELECT group_concat(u.email, ', ') FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = t.id AND m.role = 'owner') AS owners,
        (SELECT MAX(u.last_login_at) FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = t.id) AS lastLogin
      FROM tenants t ORDER BY t.created_at DESC`).all();
    const n = (sql) => this.db.prepare(sql).get(Date.now()).n;
    return {
      tenants,
      users: this.db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      sessions: n('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?'),
      newUsers7d: n('SELECT COUNT(*) AS n FROM users WHERE created_at > ? - 604800000')
    };
  }
  deleteTenant(id) { return this.db.prepare('DELETE FROM tenants WHERE id = ?').run(id).changes > 0; }

  tenants() { return this.db.prepare('SELECT id, name, created_at AS createdAt FROM tenants ORDER BY created_at, id').all(); }
  tenant(id) { return this.db.prepare('SELECT id, name, created_at AS createdAt FROM tenants WHERE id = ?').get(id) || null; }

  /** Legt einen Mandanten mit einer Bibliothek an (Standard: Beispiel-Quiz). */
  createTenant(name, lib = {}) {
    const id = newId();
    this.tx(() => {
      this.db.prepare('INSERT INTO tenants (id, name, created_at) VALUES (?, ?, ?)').run(id, String(name).slice(0, 60) || 'Ohne Namen', Date.now());
      this.writeLibrary(id, lib);
    });
    return id;
  }

  /** Die Bibliothek eines Mandanten, immer in gültiger Form. */
  loadLibrary(tenantId) {
    const t = this.db.prepare('SELECT active_quiz FROM tenants WHERE id = ?').get(tenantId);
    if (!t) throw new Error(`Mandant ${tenantId} gibt es nicht.`);
    const quizzes = this.db.prepare('SELECT data FROM quizzes WHERE tenant_id = ? ORDER BY position').all(tenantId).map((r) => JSON.parse(r.data));
    return sanitizeLibrary({ active: t.active_quiz, quizzes });
  }

  /** Speichert die ganze Bibliothek eines Mandanten (höchstens 100 Quizze, also unkritisch). */
  saveLibrary(tenantId, lib) { this.tx(() => this.writeLibrary(tenantId, lib)); }

  writeLibrary(tenantId, lib) {
    const clean = sanitizeLibrary(lib);
    // Quiz-IDs sind systemweit eindeutig: eine ID, die einem anderen Mandanten gehört, wird neu vergeben
    const foreign = this.db.prepare('SELECT 1 FROM quizzes WHERE id = ? AND tenant_id <> ?');
    for (const q of clean.quizzes) {
      if (foreign.get(q.id, tenantId)) {
        const fresh = newId();
        if (clean.active === q.id) clean.active = fresh;
        q.id = fresh;
      }
    }
    const now = Date.now();
    this.db.prepare('DELETE FROM quizzes WHERE tenant_id = ?').run(tenantId);
    const ins = this.db.prepare('INSERT INTO quizzes (id, tenant_id, position, data, updated_at) VALUES (?, ?, ?, ?, ?)');
    clean.quizzes.forEach((q, i) => ins.run(q.id, tenantId, i, JSON.stringify(q), now));
    this.db.prepare('UPDATE tenants SET active_quiz = ? WHERE id = ?').run(clean.active, tenantId);
    Object.assign(lib, clean);
  }

  /**
   * Erster Start: gibt es noch keinen Mandanten, entsteht einer. Er übernimmt quizzes.json
   * (oder die noch ältere quiz.json), sonst das Beispiel-Quiz. Die JSON-Dateien bleiben als Sicherung liegen.
   */
  bootstrap(name = 'Standard') {
    const first = this.tenants()[0];
    if (first) return first.id;
    let lib = {};
    if (this.dir !== ':memory:') {
      const file = path.join(this.dir, 'quizzes.json');
      const old = path.join(this.dir, 'quiz.json');
      try {
        lib = readJson(file);
        console.log(`[store] quizzes.json übernommen in Mandant „${name}“`);
      } catch (e) {
        if (e.code !== 'ENOENT') console.warn('[store] quizzes.json nicht lesbar:', e.message);
        try {
          const q = sanitizeQuiz({ name: 'Mein Quiz', ...readJson(old) });
          lib = { active: q.id, quizzes: [q] };
          console.log('[store] quiz.json übernommen als „Mein Quiz“');
        } catch { /* frischer Start */ }
      }
    }
    return this.createTenant(name, lib);
  }

  close() { this.db.close(); }
}
