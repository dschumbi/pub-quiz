// Konten: Magic Link, Sitzungen, Mandanten, Einladungen, Rollen, Löschen, Schutzmechanismen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, call, next } from './helpers.js';

let t;
before(async () => { t = await startTestServer(); });
after(() => t.close());

const tokenOf = (mail) => mail.text.match(/[?&]t=([\w-]+)/)[1];

test('Magic Link: einmal gültig, legt Konto an, Cookie ist HttpOnly', async () => {
  const c = t.client();
  assert.equal((await c.req('GET', '/me')).status, 401);
  assert.equal((await c.req('POST', '/auth/request', { email: 'kein-mail' })).status, 400);
  const r = await c.req('POST', '/auth/request', { email: ' Neu@Example.TEST ' });
  assert.ok(r.ok);
  const m = t.mails.at(-1);
  assert.equal(m.to, 'neu@example.test');
  assert.match(m.text, /\/login\/bestaetigen\?t=/);
  const tok = tokenOf(m);
  assert.equal(t.accounts.db.prepare('SELECT COUNT(*) n FROM login_tokens WHERE hash = ?').get(tok).n, 0, 'Token nur als Hash gespeichert');

  const res = await fetch(t.url + '/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: tok }) });
  const set = res.headers.get('set-cookie');
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/);
  assert.equal((await res.json()).created, true);
  assert.equal((await c.req('POST', '/auth/verify', { token: tok })).ok, false, 'zweites Einlösen scheitert');

  const me = t.client();
  await me.login('neu@example.test');
  const info = await me.req('GET', '/me');
  assert.equal(info.user.email, 'neu@example.test');
  assert.deepEqual(info.tenants, []);
  assert.equal(info.current, null);

  // ohne Mandant: Socket-Anmeldung fordert Mandantenwahl
  const s = await me.socket();
  const a = await call(s, 'host:auth');
  assert.equal(a.ok, false);
  assert.equal(a.tenant, true);

  await me.req('POST', '/auth/logout', {});
  assert.equal((await me.req('GET', '/me')).status, 401);
});

test('abgelaufener Link geht nicht', async () => {
  const raw = t.accounts.issueLoginToken('alt@example.test');
  t.accounts.db.prepare('UPDATE login_tokens SET expires_at = 0').run();
  const c = t.client();
  assert.equal((await c.req('POST', '/auth/verify', { token: raw })).ok, false);
});

test('Schutz: nur JSON, nur eigene Origin, Rate-Limit pro Adresse', async () => {
  const form = await fetch(t.url + '/api/auth/request', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=a@b.test' });
  assert.equal(form.status, 415);
  const c = t.client();
  assert.equal((await c.req('POST', '/auth/request', { email: 'x@y.test' }, { origin: 'https://boese.example' })).status, 403);
  let last;
  for (let i = 0; i < 6; i++) last = await c.req('POST', '/auth/request', { email: 'flut@example.test' });
  assert.equal(last.status, 429);
});

test('Mandant, Einladung, Rollen, Wechsel, Austritt', async () => {
  const owner = t.client();
  await owner.login('chefin@firma.test');
  const created = await owner.req('POST', '/tenants', { name: '  Firma   X ' });
  assert.equal(created.current.name, 'Firma X');
  assert.equal(created.current.role, 'owner');
  const X = created.current.id;
  await owner.req('PATCH', '/me', { name: 'Chefin' });

  // Owner-Socket ist angemeldet und bekommt Bibliothek mit Beispiel-Quiz
  const os = await owner.socket();
  const auth = await call(os, 'host:auth');
  assert.ok(auth.ok);
  assert.equal(auth.tenant.name, 'Firma X');
  assert.equal(auth.library.quizzes[0].name, 'Beispiel-Quiz');

  // Einladung
  const inv = await owner.req('POST', '/tenant/invites', { email: 'Kollege@Firma.test', role: 'editor' });
  assert.equal(inv.invites.length, 1);
  const mail = t.mails.at(-1);
  assert.equal(mail.to, 'kollege@firma.test');
  assert.match(mail.subject, /Firma X/);
  assert.match(mail.text, /Chefin hat dich/);
  const raw = tokenOf(mail);
  const peek = await t.client().req('GET', `/invites/${raw}`);
  assert.equal(peek.tenantName, 'Firma X');

  const kollege = t.client();
  const acc = await kollege.req('POST', '/invites/accept', { token: raw });
  assert.ok(acc.ok);
  assert.equal((await t.client().req('POST', '/invites/accept', { token: raw })).ok, false, 'Einladung nur einmal');
  const kme = await kollege.req('GET', '/me');
  assert.equal(kme.current.id, X);
  assert.equal(kme.current.role, 'editor');

  // Editor darf moderieren, aber nicht einladen
  const ks = await kollege.socket();
  assert.ok((await call(ks, 'host:auth')).ok);
  assert.equal((await kollege.req('POST', '/tenant/invites', { email: 'z@z.test' })).status, 403);
  assert.equal((await kollege.req('PATCH', '/tenant', { name: 'Gekapert' })).status, 403);
  const members = await kollege.req('GET', '/tenant/members');
  assert.equal(members.members.length, 2);
  assert.deepEqual(members.invites, [], 'Editor sieht keine Einladungen');

  // letzter Owner kann sich nicht herabstufen oder austreten
  const ownerId = (await owner.req('GET', '/me')).user.id;
  assert.equal((await owner.req('PATCH', `/tenant/members/${ownerId}`, { role: 'editor' })).status, 400);
  assert.equal((await owner.req('DELETE', `/tenant/members/${ownerId}`, {})).status, 400);

  // Fremder Mandant: Wechsel verweigert
  const fremd = t.client();
  await fremd.login('fremd@andere.test');
  const F = (await fremd.req('POST', '/tenants', { name: 'Andere' })).current.id;
  assert.equal((await owner.req('POST', '/session/tenant', { tenantId: F })).status, 403);

  // Owner entfernt den Kollegen: dessen Socket wird abgemeldet und kommt nicht mehr rein
  const kid = kme.user.id;
  const changed = next(ks, 'auth:changed');
  await owner.req('DELETE', `/tenant/members/${kid}`, {});
  await changed;
  assert.equal((await call(ks, 'host:advance')).ok, false);
  const again = await call(ks, 'host:auth');
  assert.equal(again.ok, false);
  assert.equal(again.tenant, true);
});

test('Registrierung geschlossen: nur bekannte Adressen bekommen Mails', async () => {
  const closed = await startTestServer({ signup: 'closed' });
  try {
    const c = closed.client();
    const r = await c.req('POST', '/auth/request', { email: 'unbekannt@x.test' });
    assert.ok(r.ok, 'Antwort verrät nichts');
    assert.equal(closed.mails.length, 0);
    closed.accounts.ensureUser('bekannt@x.test');
    await c.req('POST', '/auth/request', { email: 'bekannt@x.test' });
    assert.equal(closed.mails.length, 1);
  } finally { await closed.close(); }
});

test('Konto löschen: eigener Mandant verschwindet, einziger Owner mit Team muss erst übergeben', async () => {
  const solo = t.client();
  await solo.login('solo@x.test');
  const S = (await solo.req('POST', '/tenants', { name: 'Solo' })).current.id;
  assert.ok((await solo.req('DELETE', '/me', {})).ok);
  assert.equal(t.store.tenant(S), null);
  assert.equal((await solo.req('GET', '/me')).status, 401);

  const boss = t.client();
  await boss.login('boss@team.test');
  await boss.req('POST', '/tenants', { name: 'Team' });
  await boss.req('POST', '/tenant/invites', { email: 'mit@team.test' });
  await t.client().req('POST', '/invites/accept', { token: tokenOf(t.mails.at(-1)) });
  const del = await boss.req('DELETE', '/me', {});
  assert.equal(del.status, 400);
  assert.match(del.error, /einziger Owner/);
});

test('Mandant löschen beendet Spiel und Moderation', async () => {
  const o = t.client();
  await o.login('weg@x.test');
  const W = (await o.req('POST', '/tenants', { name: 'Weg' })).current.id;
  const s = await o.socket();
  assert.ok((await call(s, 'host:auth')).ok);
  const pin = t.srv.games.get(W).pin;
  const changed = next(s, 'auth:changed');
  assert.ok((await o.req('DELETE', '/tenant', {})).ok);
  await changed;
  assert.equal(t.srv.games.get(W), null);
  assert.equal(t.srv.games.findByPin(pin), null);
  assert.equal(t.store.tenant(W), null);
});

test('Beamer-Link: nur Anzeige, keine Tokens, neu erzeugen sperrt alten Link', async () => {
  const o = t.client();
  await o.login('beamer@x.test');
  const T = (await o.req('POST', '/tenants', { name: 'Beamer GmbH' })).current.id;
  const { key } = await o.req('GET', '/tenant/beamer');
  assert.ok(key && key.length >= 20);
  assert.equal((await o.req('GET', '/tenant/beamer')).key, key, 'bleibt stabil');

  const phone = await t.open();

  const b = await t.open(); // ohne Cookie
  const hostEv = next(b, 'host');
  const w = await call(b, 'beamer:watch', { k: key });
  assert.ok(w.ok);
  assert.equal(w.tenant, 'Beamer GmbH');
  const h = await hostEv;
  assert.equal(h.pin, t.srv.games.get(T).pin);
  assert.deepEqual(h.players, []);
  assert.equal((await call(b, 'host:advance')).ok, false, 'Beamer darf nicht steuern');
  assert.equal((await call(await t.open(), 'beamer:watch', { k: 'falsch' })).ok, false);

  // Spielstand kommt an
  const pin = t.srv.games.get(T).pin;
  const st = next(b, 'host', (h) => h.recent.includes('Pia') && h.players.length === 0); // Lobby-Namen ja, Tokens nein
  assert.ok((await call(phone, 'player:join', { pin, name: 'Pia' })).ok);
  await st;

  // Redaktion darf Link sehen, aber nicht neu erzeugen; Owner erzeugt neu -> Beamer fliegt raus
  const changed = next(b, 'auth:changed');
  const r = await o.req('POST', '/tenant/beamer', {});
  assert.notEqual(r.key, key);
  await changed;
  assert.equal((await call(await t.open(), 'beamer:watch', { k: key })).ok, false);
});

test('Herkunft: eigener Host erlaubt (auch ohne passende APP_URL), fremder nicht', async () => {
  const c = t.client();
  const host = new URL(t.url).host;
  assert.equal((await c.req('POST', '/auth/request', { email: 'same@host.test' }, { origin: `http://${host}` })).ok, true);
  assert.equal((await c.req('POST', '/auth/request', { email: 'same@host.test' }, { origin: 'https://boese.example' })).status, 403);
  const { io: connect } = await import('socket.io-client');
  const bad = connect(t.url, { transports: ['websocket'], forceNew: true, extraHeaders: { origin: 'https://boese.example' } });
  const good = connect(t.url, { transports: ['websocket'], forceNew: true, extraHeaders: { origin: `http://${host}` } });
  const result = (s) => new Promise((r) => { s.on('connect', () => r('ok')); s.on('connect_error', () => r('abgelehnt')); });
  assert.equal(await result(bad), 'abgelehnt');
  assert.equal(await result(good), 'ok');
  bad.close(); good.close();
});

test('Mailfehler: verständliche Meldung, Einladung wird nicht angelegt', async () => {
  const s = await startTestServer();
  try {
    const c = s.client();
    await c.login('mailfehler@x.test');
    await c.req('POST', '/tenants', { name: 'Mailfehler' });
    s.mails.push = () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH', response: '535 Authentication credentials invalid' }); };
    const r = await c.req('POST', '/auth/request', { email: 'mailfehler@x.test' });
    assert.equal(r.status, 502);
    assert.match(r.error, /nicht verschickt/);
    const inv = await c.req('POST', '/tenant/invites', { email: 'neu@x.test' });
    assert.equal(inv.status, 502);
    assert.deepEqual((await c.req('GET', '/tenant/members')).invites, []);
  } finally { await s.close(); }
});
