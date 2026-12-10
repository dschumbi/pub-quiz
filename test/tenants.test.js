// Zwei Mandanten spielen gleichzeitig: keine Nachricht, kein Quiz und keine Steuerung darf beim anderen landen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect } from 'socket.io-client';
import { Store } from '../server/store.js';
import { createQuizServer } from '../server/app.js';

const quiz = (name, answerSec = 5) => ({ name, settings: { answerSec, revealSec: 3, boardSec: 3 },
  topics: [{ name: `${name} Runde`, questions: [{ text: `${name}?`, answers: ['a', 'b', 'c', 'd'], correct: 1 }] }] });

let dir, store, srv, url, A, B;
const sockets = [];
const open = () => new Promise((resolve) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  s.on('connect', () => resolve(s));
});
const call = (s, ev, d) => new Promise((r) => s.emit(ev, d, r));
const next = (s, ev, pred = () => true) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`kein ${ev}`)), 3000);
  const f = (x) => { if (pred(x)) { clearTimeout(t); s.off(ev, f); resolve(x); } };
  s.on(ev, f);
});

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-test-'));
  store = new Store(dir);
  A = store.createTenant('Firma A', { quizzes: [quiz('A-Quiz')] });
  B = store.createTenant('Firma B', { quizzes: [quiz('B-Quiz')] });
  const pw = { a: A, b: B };
  srv = createQuizServer({ store, authenticate: ({ password }) => (pw[password] ? { tenantId: pw[password] } : { error: 'Falsches Passwort.' }), dist: dir });
  await new Promise((r) => srv.server.listen(0, r));
  url = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => { sockets.forEach((s) => s.close()); await srv.close(); srv.server.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Bootstrap übernimmt quizzes.json in den ersten Mandanten', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-boot-'));
  fs.writeFileSync(path.join(d, 'quizzes.json'), JSON.stringify({ active: 'abcd1234', quizzes: [{ ...quiz('Alt'), id: 'abcd1234' }] }));
  const s = new Store(d);
  const t = s.bootstrap('Altbestand');
  assert.equal(s.bootstrap('egal'), t, 'zweiter Start legt keinen neuen Mandanten an');
  const lib = s.loadLibrary(t);
  assert.equal(lib.active, 'abcd1234');
  assert.equal(lib.quizzes[0].name, 'Alt');
  s.close();
  fs.rmSync(d, { recursive: true, force: true });
});

test('Quiz-IDs bleiben systemweit eindeutig', () => {
  const libB = store.loadLibrary(B);
  const stolen = { active: libB.active, quizzes: [{ ...libB.quizzes[0], name: 'Klau' }] };
  const C = store.createTenant('Firma C', stolen);
  const libC = store.loadLibrary(C);
  assert.notEqual(libC.quizzes[0].id, libB.quizzes[0].id);
  assert.equal(libC.active, libC.quizzes[0].id);
  assert.equal(store.loadLibrary(B).quizzes[0].name, 'B-Quiz', 'B bleibt unverändert');
});

test('zwei Mandanten parallel', async () => {
  const hostA = await open(), hostB = await open();
  const ra = await call(hostA, 'host:auth', { password: 'a' });
  const rb = await call(hostB, 'host:auth', { password: 'b' });
  assert.ok(ra.ok && rb.ok);
  assert.equal(ra.library.quizzes[0].name, 'A-Quiz');
  assert.equal(rb.library.quizzes[0].name, 'B-Quiz');
  assert.notEqual(ra.previewKey, rb.previewKey);
  assert.equal((await call(await open(), 'host:auth', { password: 'x' })).ok, false);

  const pinA = srv.games.get(A).pin, pinB = srv.games.get(B).pin;
  assert.notEqual(pinA, pinB);

  // Handys treten über die PIN bei
  const pa = await open(), pb = await open();
  const stA = next(pa, 'state', (s) => s.names.includes('Anna'));
  const ja = await call(pa, 'player:join', { pin: pinA, name: 'Anna' });
  assert.ok(ja.ok);
  assert.equal((await stA).title, 'A-Quiz');
  const jb = await call(pb, 'player:join', { pin: pinB, name: 'Ben' });
  assert.ok(jb.ok);
  assert.deepEqual((await call(await open(), 'player:join', { pin: '000000', name: 'X' })).ok, false);

  // Nichts von B landet bei A
  const leaks = [];
  pa.on('state', (s) => { if (s.title !== 'A-Quiz') leaks.push(s.title); });
  hostA.on('host', (h) => { if (h.players.some((p) => p.name === 'Ben')) leaks.push('Ben bei A'); });
  hostA.on('library', (l) => { if (l.quizzes.some((q) => q.name.startsWith('B'))) leaks.push('B-Bibliothek bei A'); });

  // B startet, A bleibt in der Lobby
  const qB = next(pb, 'state', (s) => s.phase === 'question');
  assert.ok((await call(hostB, 'host:advance')).ok);
  await call(hostB, 'host:advance'); // Countdown überspringen
  const sq = await qB;
  assert.equal(sq.q.text, 'B-Quiz?');
  assert.equal(srv.games.get(A).phase, 'lobby');

  // Ben antwortet richtig, Auflösung kommt sofort (alle haben geantwortet)
  const rev = next(pb, 'me', (m) => m.result);
  assert.ok((await call(pb, 'player:answer', { i: 0, choice: 1 })).ok);
  assert.equal((await rev).result.right, true);
  assert.equal(srv.games.get(A).players.get(ja.token).score, 0);

  // Anna kann nicht in Bs Spiel antworten
  assert.equal((await call(pa, 'player:answer', { i: 0, choice: 1 })).ok, false);

  // Speichern bei B ändert As Bibliothek nicht
  const libB = rb.library;
  const saved = await call(hostB, 'host:create', { from: libB.quizzes[0].id });
  assert.ok(saved.ok);
  assert.equal(store.loadLibrary(A).quizzes.length, 1);
  assert.equal(store.loadLibrary(B).quizzes.length, 2);

  // Wiederverbinden mit Token landet im richtigen Spiel
  const pa2 = await open();
  const back = await call(pa2, 'player:join', { token: ja.token });
  assert.ok(back.ok);
  assert.equal(back.name, 'Anna');
  assert.equal(srv.games.findByToken(ja.token), srv.games.get(A));

  // Vorschau nur für den eigenen Mandanten
  const vb = await open();
  assert.ok((await call(vb, 'preview:watch', { k: rb.previewKey })).ok);
  const pv = next(vb, 'preview');
  await call(hostB, 'host:preview', { q: { topic: 'T', qi: 0, n: 1, text: 'Vorschau B', answers: ['1', '2', '3', '4'] } });
  assert.equal((await pv).text, 'Vorschau B');
  let wrong = false;
  vb.on('preview', (p) => { if (p.text === 'Vorschau A') wrong = true; });
  await call(hostA, 'host:preview', { q: { topic: 'T', qi: 0, n: 1, text: 'Vorschau A', answers: ['1', '2', '3', '4'] } });

  // Rauswurf bei A betrifft Ben nicht
  await call(hostA, 'host:kick', { token: jb.token });
  assert.ok(srv.games.get(B).players.has(jb.token));

  await new Promise((r) => setTimeout(r, 200));
  assert.equal(wrong, false, 'Vorschau von A bei B angekommen');
  assert.deepEqual(leaks, []);
  assert.equal((await call(await open(), 'host:advance')).ok, false, 'ohne Anmeldung keine Steuerung');
});
