// HTTP-API für Konten: Login per E-Mail-Link, Mandanten anlegen und wechseln, Mitglieder und Einladungen.
// Schutz: Sitzung als HttpOnly-Cookie (SameSite=Lax), schreibende Aufrufe nur als JSON und von der eigenen Origin.
import express from 'express';
import { AccountError, normEmail, SESSION_TTL, hash } from './accounts.js';
import { loginMail, inviteMail } from './mail.js';

export const COOKIE = 'pq_session';

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* kaputt: ignorieren */ }
  }
  return out;
}

/** Einfaches Zeitfenster-Limit im Speicher: höchstens max Treffer je Schlüssel in windowMs. */
export function rateLimiter(max, windowMs) {
  const hits = new Map();
  const sweep = setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs);
  sweep.unref();
  // add = 0 prüft nur, ohne zu zählen
  return (key, add = 1) => {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    h.n += add;
    return add ? h.n <= max : h.n < max;
  };
}

/**
 * @param {object} d
 * @param {import('./accounts.js').Accounts} d.accounts
 * @param {import('./store.js').Store} d.store
 * @param {{send: Function}} d.mailer
 * @param {string} d.appUrl   öffentliche Adresse, Basis der Links in Mails
 * @param {'open'|'closed'} d.signup  closed: neue Konten nur per Einladung
 * @param {object} d.hooks    Rückmeldungen an die Socket-Seite
 */
export function createApi({ accounts, store, mailer, appUrl, signup = 'open', hooks }) {
  const api = express.Router();
  const secure = appUrl.startsWith('https:');
  const origin = new URL(appUrl).origin;
  const perIp = rateLimiter(20, 15 * 60 * 1000);
  const perEmail = rateLimiter(5, 15 * 60 * 1000);
  const perIpVerify = rateLimiter(30, 15 * 60 * 1000);

  const setCookie = (res, raw) => res.append('Set-Cookie',
    `${COOKIE}=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL / 1000)}${secure ? '; Secure' : ''}`);
  const clearCookie = (res) => res.append('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
  const fail = (res, status, error) => res.status(status).json({ ok: false, error });

  // Mailfehler (z. B. falsche SMTP-Zugangsdaten) kurz loggen und als verständliche Meldung zurückgeben
  const MAIL_FAILED = 'Die Mail konnte gerade nicht verschickt werden. Bitte versuch es später noch mal.';
  const sendMail = async (m) => {
    try { await mailer.send(m); return true; } catch (e) { console.error(`[mail] Versand an ${m.to} fehlgeschlagen: ${e.code || ''} ${e.response || e.message}`); return false; }
  };

  api.use(express.json({ limit: '16kb' }));
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method === 'GET') return next();
    // Gegen CSRF: nur JSON (erzwingt bei fremden Seiten einen CORS-Preflight) und nur von der eigenen Origin
    if (!req.is('application/json')) return fail(res, 415, 'Bitte als JSON senden.');
    const o = req.get('origin');
    if (o && o !== origin && !hooks.devOrigin(o) && !hooks.sameHost(o, req.get('host'))) return fail(res, 403, 'Falsche Herkunft.');
    next();
  });
  // Sitzung aus dem Cookie
  api.use((req, _res, next) => { req.session = accounts.session(parseCookies(req.headers.cookie)[COOKIE]); next(); });

  const wrap = (fn) => (req, res) => {
    try {
      const r = fn(req, res);
      Promise.resolve(r).catch((e) => handle(e, res));
    } catch (e) { handle(e, res); }
  };
  const handle = (e, res) => {
    if (e instanceof AccountError) return fail(res, 400, e.message);
    console.error(e);
    fail(res, 500, 'Serverfehler.');
  };
  const needUser = (req, res) => { if (!req.session) { fail(res, 401, 'Bitte melde dich an.'); return false; } return true; };
  const needTenant = (req, res, role) => {
    if (!needUser(req, res)) return false;
    if (!req.session.tenantId) { fail(res, 409, 'Bitte wähle zuerst einen Mandanten.'); return false; }
    if (store.isBlocked(req.session.tenantId)) { fail(res, 423, 'Dieser Mandant ist gesperrt. Bitte wende dich an den Betreiber.'); return false; }
    if (role === 'owner' && req.session.role !== 'owner') { fail(res, 403, 'Das dürfen nur Owner.'); return false; }
    return true;
  };
  const me = (s) => {
    const tenants = accounts.tenantsOf(s.user.id);
    return { ok: true, user: s.user, admin: hooks.isAdmin(s.user), tenants, current: tenants.find((t) => t.id === s.tenantId) || null };
  };

  // ---- Login ----------------------------------------------------------------------
  api.post('/auth/request', wrap(async (req, res) => {
    const email = normEmail(req.body && req.body.email);
    if (!email) return fail(res, 400, 'Bitte gib eine gültige E-Mail-Adresse ein.');
    if (!perIp(req.ip) || !perEmail(email)) return fail(res, 429, 'Zu viele Versuche. Bitte warte ein paar Minuten.');
    // Antwort ist immer gleich, damit niemand herausfinden kann, welche Adressen ein Konto haben
    if (signup === 'open' || accounts.userByEmail(email)) {
      const raw = accounts.issueLoginToken(email);
      const m = loginMail(`${appUrl}/login/bestaetigen?t=${raw}`);
      if (!(await sendMail({ to: email, ...m }))) return fail(res, 502, MAIL_FAILED);
    }
    res.json({ ok: true });
  }));

  // Der Link in der Mail öffnet eine Seite, die erst auf Klick einlöst: Link-Vorschauen von Mailprogrammen verbrauchen ihn so nicht
  api.post('/auth/verify', wrap((req, res) => {
    if (!perIpVerify(req.ip)) return fail(res, 429, 'Zu viele Versuche. Bitte warte ein paar Minuten.');
    const r = accounts.consumeLoginToken(String((req.body && req.body.token) || ''));
    if (!r) return fail(res, 400, 'Der Link ist abgelaufen oder wurde schon benutzt. Fordere einfach einen neuen an.');
    setCookie(res, accounts.createSession(r.user.id));
    res.json({ ok: true, created: r.created });
  }));

  api.post('/auth/logout', wrap((req, res) => {
    if (req.session) { accounts.deleteSession(req.session.hash); hooks.sessionEnded(req.session.hash); }
    clearCookie(res);
    res.json({ ok: true });
  }));

  // ---- Eigenes Konto ---------------------------------------------------------------
  api.get('/me', wrap((req, res) => { if (needUser(req, res)) res.json(me(req.session)); }));
  api.patch('/me', wrap((req, res) => {
    if (!needUser(req, res)) return;
    accounts.rename(req.session.user.id, req.body && req.body.name);
    res.json(me(accounts.session(parseCookies(req.headers.cookie)[COOKIE])));
  }));
  api.delete('/me', wrap((req, res) => {
    if (!needUser(req, res)) return;
    const gone = accounts.deleteUser(req.session.user.id);
    gone.forEach(hooks.tenantDeleted);
    hooks.userChanged(req.session.user.id);
    clearCookie(res);
    res.json({ ok: true });
  }));

  // ---- Mandanten --------------------------------------------------------------------
  api.post('/tenants', wrap((req, res) => {
    if (!needUser(req, res)) return;
    const id = accounts.createTenantFor(req.session.user.id, req.body && req.body.name);
    accounts.setSessionTenant(req.session.hash, id);
    hooks.sessionChanged(req.session.hash);
    res.json(me(accounts.session(parseCookies(req.headers.cookie)[COOKIE])));
  }));
  api.post('/session/tenant', wrap((req, res) => {
    if (!needUser(req, res)) return;
    const id = String((req.body && req.body.tenantId) || '');
    if (!accounts.role(req.session.user.id, id)) return fail(res, 403, 'Diesen Mandanten gibt es für dich nicht.');
    accounts.setSessionTenant(req.session.hash, id);
    hooks.sessionChanged(req.session.hash);
    res.json(me(accounts.session(parseCookies(req.headers.cookie)[COOKIE])));
  }));
  api.patch('/tenant', wrap((req, res) => {
    if (!needTenant(req, res, 'owner')) return;
    if (!store.renameTenant(req.session.tenantId, req.body && req.body.name)) return fail(res, 400, 'Bitte gib einen Namen ein.');
    res.json(me(req.session));
  }));
  api.delete('/tenant', wrap((req, res) => {
    if (!needTenant(req, res, 'owner')) return;
    if (hooks.gameRunning(req.session.tenantId)) return fail(res, 409, 'Gerade läuft ein Spiel. Löschen geht erst danach.');
    store.deleteTenant(req.session.tenantId);
    hooks.tenantDeleted(req.session.tenantId);
    res.json(me(accounts.session(parseCookies(req.headers.cookie)[COOKIE])));
  }));

  // ---- Beamer-Link -----------------------------------------------------------------
  api.get('/tenant/beamer', wrap((req, res) => {
    if (!needTenant(req, res)) return;
    res.json({ ok: true, key: store.beamerKey(req.session.tenantId) });
  }));
  api.post('/tenant/beamer', wrap((req, res) => {
    if (!needTenant(req, res, 'owner')) return;
    const key = store.rotateBeamerKey(req.session.tenantId);
    hooks.beamerKeyChanged(req.session.tenantId);
    res.json({ ok: true, key });
  }));

  // ---- Mitglieder und Einladungen -----------------------------------------------------
  api.get('/tenant/members', wrap((req, res) => {
    if (!needTenant(req, res)) return;
    const owner = req.session.role === 'owner';
    res.json({ ok: true, members: accounts.members(req.session.tenantId), invites: owner ? accounts.invites(req.session.tenantId) : [] });
  }));
  api.post('/tenant/invites', wrap(async (req, res) => {
    if (!needTenant(req, res, 'owner')) return;
    if (!perIp(req.ip)) return fail(res, 429, 'Zu viele Versuche. Bitte warte ein paar Minuten.');
    const { email, role = 'editor' } = req.body || {};
    const raw = accounts.invite(req.session.tenantId, email, role, req.session.user.id);
    const t = store.tenant(req.session.tenantId);
    const u = req.session.user;
    if (!(await sendMail({ to: normEmail(email), ...inviteMail(`${appUrl}/einladung?t=${raw}`, t.name, u.name || u.email) }))) {
      accounts.revokeInvite(req.session.tenantId, hash(raw));
      return fail(res, 502, MAIL_FAILED);
    }
    res.json({ ok: true, invites: accounts.invites(req.session.tenantId) });
  }));
  api.delete('/tenant/invites/:id', wrap((req, res) => {
    if (!needTenant(req, res, 'owner')) return;
    accounts.revokeInvite(req.session.tenantId, req.params.id);
    res.json({ ok: true, invites: accounts.invites(req.session.tenantId) });
  }));
  api.patch('/tenant/members/:userId', wrap((req, res) => {
    if (!needTenant(req, res, 'owner')) return;
    accounts.setRole(req.session.tenantId, req.params.userId, req.body && req.body.role);
    hooks.userChanged(req.params.userId);
    res.json({ ok: true, members: accounts.members(req.session.tenantId) });
  }));
  // Owner entfernen andere; jede:r kann sich selbst austragen
  api.delete('/tenant/members/:userId', wrap((req, res) => {
    const self = req.session && req.params.userId === req.session.user.id;
    if (!needTenant(req, res, self ? undefined : 'owner')) return;
    accounts.removeMember(req.session.tenantId, req.params.userId);
    hooks.userChanged(req.params.userId);
    res.json({ ok: true, members: accounts.members(req.session.tenantId) });
  }));

  api.get('/invites/:token', wrap((req, res) => {
    const inv = accounts.peekInvite(req.params.token);
    if (!inv) return fail(res, 404, 'Diese Einladung ist abgelaufen oder wurde schon angenommen.');
    res.json({ ok: true, tenantName: inv.tenantName, email: inv.email, role: inv.role });
  }));
  api.post('/invites/accept', wrap((req, res) => {
    if (!perIpVerify(req.ip)) return fail(res, 429, 'Zu viele Versuche. Bitte warte ein paar Minuten.');
    const r = accounts.acceptInvite(String((req.body && req.body.token) || ''));
    if (!r) return fail(res, 400, 'Diese Einladung ist abgelaufen oder wurde schon angenommen.');
    // Angemeldet als dieselbe Person: Sitzung behalten, sonst neue Sitzung für die eingeladene Adresse
    if (req.session && req.session.user.id === r.user.id) {
      accounts.setSessionTenant(req.session.hash, r.tenantId);
      hooks.sessionChanged(req.session.hash);
    } else {
      setCookie(res, accounts.createSession(r.user.id, r.tenantId));
    }
    res.json({ ok: true, tenantId: r.tenantId });
  }));

  // ---- Impressum und Datenschutz (öffentlich) ----------------------------------------
  api.get('/legal', (_req, res) => res.json({ ok: true, ...hooks.legal }));

  // ---- Betreiber (Superadmin, per ADMIN_EMAILS) ---------------------------------------
  const needAdmin = (req, res) => {
    if (!needUser(req, res)) return false;
    if (!hooks.isAdmin(req.session.user)) { fail(res, 403, 'Nur für den Betreiber.'); return false; }
    return true;
  };
  api.get('/admin/overview', wrap((req, res) => {
    if (!needAdmin(req, res)) return;
    const o = store.adminOverview();
    const live = hooks.live();
    res.json({ ok: true, ...o, games: hooks.stats(), tenants: o.tenants.map((t) => ({ ...t, live: live[t.id] || null })) });
  }));
  api.post('/admin/tenants/:id/block', wrap((req, res) => {
    if (!needAdmin(req, res)) return;
    const blocked = !!(req.body && req.body.blocked);
    if (!store.setBlocked(req.params.id, blocked)) return fail(res, 404, 'Diesen Mandanten gibt es nicht.');
    if (blocked) hooks.tenantBlocked(req.params.id);
    res.json({ ok: true });
  }));
  api.delete('/admin/tenants/:id', wrap((req, res) => {
    if (!needAdmin(req, res)) return;
    if (!store.isBlocked(req.params.id)) return fail(res, 409, 'Erst sperren, dann löschen.');
    if (!store.deleteTenant(req.params.id)) return fail(res, 404, 'Diesen Mandanten gibt es nicht.');
    hooks.tenantDeleted(req.params.id);
    res.json({ ok: true });
  }));

  api.use((_req, res) => fail(res, 404, 'Gibt es nicht.'));
  return api;
}
