// Betrieb: Betreiber-Übersicht, Sperren, Obergrenzen, Aufräumen, PIN-Schutz, Backups, Impressum.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestServer, call, next } from './helpers.js';
import { Store } from '../server/store.js';
import { backupNow } from '../server/backup.js';

let t;
before(async () => {
  t = await startTestServer({ admins: ['chef@betreiber.test'], limits: { maxGames: 3, maxTenants: 4 }, legal: { name: 'Betreiber GmbH', address: ['Weg 1', '12345 Ort'], email: 'info@betreiber.test', ready: true } });
});
after(() => t.close());

test('Impressum-Angaben sind öffentlich abrufbar', async () => {
  const r = await t.client().req('GET', '/legal');
  assert.equal(r.name, 'Betreiber GmbH');
  assert.deepEqual(r.address, ['Weg 1', '12345 Ort']);
});

test('Betreiber: Übersicht nur für ADMIN_EMAILS, Sperren wirkt sofort', async () => {
  const admin = t.client();
  await admin.login('chef@betreiber.test');
  assert.equal((await admin.req('GET', '/me')).admin, true);

  const o = t.client();
  await o.login('kunde@firma.test');
  assert.equal((await o.req('GET', '/me')).admin, false);
  assert.equal((await o.req('GET', '/admin/overview')).status, 403);
  const K = (await o.req('POST', '/tenants', { name: 'Kunde' })).current.id;

  // Moderation, Beamer und ein Handy sind verbunden
  const hs = await o.socket();
  assert.ok((await call(hs, 'host:auth')).ok);
  const { key } = await o.req('GET', '/tenant/beamer');
  const bs = await t.open();
  assert.ok((await call(bs, 'beamer:watch', { k: key })).ok);
  const ph = await t.open();
  assert.ok((await call(ph, 'player:join', { pin: t.srv.games.get(K).pin, name: 'Pia' })).ok);

  const ov = await admin.req('GET', '/admin/overview');
  const row = ov.tenants.find((x) => x.id === K);
  assert.equal(row.owners, 'kunde@firma.test');
  assert.equal(row.live.players, 1);
  assert.ok(ov.users >= 2);

  // Löschen geht erst nach Sperren
  assert.equal((await admin.req('DELETE', `/admin/tenants/${K}`, {})).status, 409);

  const hostOut = next(hs, 'auth:changed'), beamerOut = next(bs, 'auth:changed'), kicked = next(ph, 'kicked');
  assert.ok((await admin.req('POST', `/admin/tenants/${K}/block`, { blocked: true })).ok);
  await Promise.all([hostOut, beamerOut, kicked]);
  assert.equal(t.srv.games.get(K), null);
  const again = await call(hs, 'host:auth');
  assert.equal(again.ok, false);
  assert.equal(again.blocked, true);
  assert.equal((await call(bs, 'beamer:watch', { k: key })).ok, false);
  assert.equal((await o.req('GET', '/tenant/members')).status, 423);

  // Entsperren: alles geht wieder
  await admin.req('POST', `/admin/tenants/${K}/block`, { blocked: false });
  assert.ok((await call(hs, 'host:auth')).ok);

  // Sperren und löschen
  await admin.req('POST', `/admin/tenants/${K}/block`, { blocked: true });
  assert.ok((await admin.req('DELETE', `/admin/tenants/${K}`, {})).ok);
  assert.equal(t.store.tenant(K), null);
});

test('Obergrenzen: höchstens maxGames Spiele gleichzeitig, maxTenants Mandanten', async () => {
  const results = [];
  for (let i = 0; i < 5; i++) {
    const c = t.client();
    await c.login(`voll${i}@x.test`);
    const r = await c.req('POST', '/tenants', { name: `Voll ${i}` });
    if (!r.ok) { results.push(r.error); continue; }
    const a = await call(await c.socket(), 'host:auth');
    results.push(a.ok ? 'ok' : a.error);
  }
  assert.ok(t.srv.games.byTenant.size <= 3);
  assert.ok(results.some((e) => /zu viele Spiele/.test(e)), JSON.stringify(results));
  assert.ok(results.some((e) => /keine neuen Mandanten/.test(e)), JSON.stringify(results));
});

test('Aufräumen gibt ungenutzte Spiele samt PIN frei, verbundene bleiben', () => {
  const g = t.srv.games;
  const connected = [...g.byTenant.keys()];
  for (const id of connected) g.get(id).touched = 0;
  // alle bisherigen Spiele haben noch verbundene Sockets
  assert.deepEqual(g.sweep(1000), []);
  for (const id of connected) g.remove(id);
  const lonely = g.forTenant('nur-im-speicher', { name: 'x', settings: { answerSec: 5, revealSec: 3, boardSec: 3 }, topics: [] });
  const pin = lonely.pin;
  assert.deepEqual(g.sweep(1000), [], 'frisch: bleibt');
  lonely.touched = 0;
  assert.deepEqual(g.sweep(1000), ['nur-im-speicher']);
  assert.equal(g.findByPin(pin), null);
});

test('falsche PINs werden je IP gebremst', async () => {
  const s = await t.open();
  let last;
  for (let i = 0; i < 22; i++) last = await call(s, 'player:join', { pin: '000001', name: 'Rate' });
  assert.match(last.error, /Zu viele falsche PINs/);
});

test('Backup: Kopie der Datenbank, nur die letzten 7 bleiben', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-bak-'));
  const s = new Store(dir);
  s.createTenant('Gesichert');
  for (let d = 1; d <= 9; d++) await backupNow(s, { now: new Date(Date.UTC(2026, 0, d)) });
  const files = fs.readdirSync(path.join(dir, 'backups')).sort();
  assert.equal(files.length, 7);
  assert.equal(files[0], 'pubquiz-2026-01-03.db');
  const copy = new Store(path.join(dir, 'restore'));
  copy.close();
  fs.copyFileSync(path.join(dir, 'backups', files.at(-1)), path.join(dir, 'restore', 'pubquiz.db'));
  for (const f of ['pubquiz.db-wal', 'pubquiz.db-shm']) fs.rmSync(path.join(dir, 'restore', f), { force: true });
  const restored = new Store(path.join(dir, 'restore'));
  assert.equal(restored.tenants()[0].name, 'Gesichert');
  restored.close(); s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
