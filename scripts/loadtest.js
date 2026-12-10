// Lasttest: simuliert viele Handys, die ein komplettes Quiz durchspielen.
//
//   node scripts/loadtest.js                    startet einen eigenen Testserver (Port 3100, leerer Datenordner)
//   PLAYERS=150 node scripts/loadtest.js        mehr Mitspieler:innen (pro Spiel)
//   TENANTS=5 PLAYERS=100 node scripts/loadtest.js   5 Mandanten spielen gleichzeitig, je 100 Handys
//   URL=https://quiz.example.de COOKIE=pq_session=… node scripts/loadtest.js   gegen einen laufenden Server
//     (COOKIE: Sitzungs-Cookie einer angemeldeten Moderation, aus den Entwicklertools des Browsers kopiert)
//
// Weitere Schalter (Umgebungsvariablen):
//   SPREAD_MS=3000   Antworten kommen zufällig innerhalb so vieler ms nach Erscheinen der Frage
//   DROP=0.1         Anteil der Handys, die mitten im Spiel die Verbindung verlieren und zurückkommen
//   STEP_MS=1500     so lange wartet die simulierte Moderation auf Auflösung und Rangliste, bevor sie weiterklickt
//
// Achtung bei URL: der Test spielt dort wirklich ein Quiz durch und setzt das Spiel danach zurück in die Lobby.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';
import { Store, DEFAULT_QUIZ } from '../server/store.js';
import { Accounts } from '../server/accounts.js';

const N = Number(process.env.PLAYERS) || 50;
const T = Number(process.env.TENANTS) || 1;
const SPREAD = Number(process.env.SPREAD_MS ?? 3000);
const DROP = Number(process.env.DROP ?? 0.1);
const STEP = Number(process.env.STEP_MS ?? 1500);
const SPAWN = !process.env.URL;
const URL = process.env.URL || 'http://localhost:3100';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const pct = (arr, p) => { if (!arr.length) return NaN; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const ms = (v) => (Number.isFinite(v) ? `${v.toFixed(0)} ms` : '–');
const stats = (arr) => `p50 ${ms(pct(arr, 0.5))} · p95 ${ms(pct(arr, 0.95))} · max ${ms(Math.max(...arr))} (n=${arr.length})`;
// pro Mandant: Sitzungs-Cookie der Moderation und erwarteter Quiz-Titel
let SESSIONS = process.env.COOKIE ? [{ cookie: process.env.COOKIE, title: null }] : [];
const connect = (cookie) => io(URL, { forceNew: true, transports: ['websocket'], reconnection: false, extraHeaders: cookie ? { cookie } : {} });
const call = (s, ev, data) => new Promise((res) => s.timeout(10000).emit(ev, data, (err, r) => res(err ? { ok: false, error: 'timeout' } : r)));
const once = (s, ev) => new Promise((res) => s.once(ev, res));

// ---- Testserver ---------------------------------------------------------------
let server = null;
if (SPAWN) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-loadtest-'));
  // Mandant mit Beispiel-Quiz und eine angemeldete Moderation direkt in der Datenbank anlegen
  const store = new Store(dataDir);
  const accounts = new Accounts(store);
  for (let k = 1; k <= T; k++) {
    const title = `Lasttest-Quiz ${k}`;
    const tenant = store.createTenant(`Lasttest ${k}`, { quizzes: [{ ...structuredClone(DEFAULT_QUIZ), name: title }] });
    const { user } = accounts.ensureUser(`lasttest${k}@localhost.test`);
    accounts.addMember(tenant, user.id, 'owner');
    SESSIONS.push({ cookie: `pq_session=${accounts.createSession(user.id, tenant)}`, title });
  }
  store.close();
  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: '3100', DATA_DIR: dataDir, NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  process.on('exit', () => server.kill()); // auch bei Abbruch keinen Server zurücklassen
  process.on('unhandledRejection', (e) => { console.error(e.message || e); process.exit(1); });
  await new Promise((res, rej) => {
    server.stdout.on('data', (d) => { if (String(d).includes('läuft')) res(); });
    server.on('exit', (c) => rej(new Error(`Server beendet (${c})`)));
  });
}

// Serverlast: /healthz-Antwortzeit zeigt, ob die Event-Loop blockiert; ps liefert CPU und Speicher.
const health = [], cpu = [], rss = [];
const sampler = setInterval(async () => {
  const t = now();
  try { await fetch(`${URL}/healthz`); health.push(now() - t); } catch { health.push(NaN); }
  if (server) {
    try {
      const [c, r] = execFileSync('ps', ['-o', '%cpu=,rss=', '-p', String(server.pid)]).toString().trim().split(/\s+/).map(Number);
      cpu.push(c); rss.push(r / 1024);
    } catch { /* Prozess weg */ }
  }
}, 250);

// ---- Ein Spiel: Moderation und N Handys ---------------------------------------------
async function runGame(sess, label) {
  // ---- Moderation ---------------------------------------------------------------
  const host = connect(sess.cookie);
  await once(host, 'connect');
  const hostEvent = once(host, 'host'); // kommt noch vor der Bestätigung der Anmeldung
  const auth = await call(host, 'host:auth');
  if (!auth.ok) throw new Error(`Moderations-Anmeldung fehlgeschlagen: ${auth.error}`);
  const pin = (await hostEvent).pin;
  let hostState = null;
  host.on('state', (s) => { hostState = s; });
  await call(host, 'host:reset');
  const tag = T > 1 ? `[${label}] ` : '';
  const title = sess.title || auth.library.quizzes.find((q) => q.id === auth.library.active).name;
  console.log(`${tag}Server ${URL} · PIN ${pin} · ${N} Handys · Antworten innerhalb ${SPREAD} ms · ${Math.round(DROP * 100)} % Verbindungsabbrüche`);

  // ---- Handys -------------------------------------------------------------------
  const joinLat = [], answerLat = [], fanout = [], rejoinLat = [];
  const arrivals = new Map(); // "phase:frage" -> Ankunftszeiten bei den Handys
  const failures = [];

  class Bot {
    constructor(i) { this.i = i; this.name = `${label} Bot ${String(i).padStart(3, '0')}`.slice(-20); this.msgs = 0; this.bytes = 0; this.answered = new Set(); this.me = null; this.state = null; }
    async open() {
      this.s = connect();
      this.s.onAny((ev, payload) => { this.msgs++; this.bytes += JSON.stringify(payload ?? null).length; });
      this.s.on('me', (m) => { this.me = m; });
      this.s.on('state', (st) => this.onState(st));
      await once(this.s, 'connect');
    }
    async join() {
      const t = now();
      const r = await call(this.s, 'player:join', this.token ? { token: this.token } : { pin, name: this.name });
      if (!r.ok) throw new Error(`${this.name}: ${r.error}`);
      this.token = r.token;
      return now() - t;
    }
    onState(st) {
      this.state = st;
      if (st.title !== title) this.foreign = (this.foreign || 0) + 1; // Spielstand eines anderen Mandanten
      // nur die erste Ankunft jeder Phase zählt (danach folgen Updates, z. B. Antwortzähler)
      const key = `${st.phase}:${st.q ? st.q.i : '-'}`;
      this.seen ??= new Set();
      if (!this.seen.has(key)) { this.seen.add(key); if (!arrivals.has(key)) arrivals.set(key, []); arrivals.get(key).push(now()); }
      if (st.phase === 'question' && st.q && !this.answered.has(st.q.i) && !st.paused) {
        this.answered.add(st.q.i);
        const qi = st.q.i;
        setTimeout(async () => {
          if (!this.s.connected) return; // gerade offline: diese Frage verpasst
          const t = now();
          const r = await call(this.s, 'player:answer', { i: qi, choice: Math.floor(Math.random() * 4) });
          answerLat.push(now() - t);
          // abgelehnt ist nur ein Fehler, wenn die Frage noch läuft
          if (!r.ok && this.state.phase === 'question' && this.state.q?.i === qi) failures.push(`${this.name}: Antwort auf Frage ${qi + 1} abgelehnt`);
        }, Math.random() * SPREAD);
      }
    }
  }

  const bots = Array.from({ length: N }, (_, i) => new Bot(i + 1));
  let t0 = now();
  await Promise.all(bots.map((b) => b.open()));
  const connectMs = now() - t0;
  t0 = now();
  for (const lat of await Promise.all(bots.map((b) => b.join()))) joinLat.push(lat);
  console.log(`${tag}Verbunden in ${ms(connectMs)}, angemeldet in ${ms(now() - t0)}`);
  await sleep(500);
  if (hostState.playerCount !== N) failures.push(`Lobby zeigt ${hostState.playerCount} statt ${N} Spieler:innen`);

  // ---- Spiel --------------------------------------------------------------------
  arrivals.clear();
  const tGame = now();
  let dropped = false;
  const finished = new Promise((resolve) => {
    host.on('state', async (s) => {
      if (s.phase === 'final') return resolve();
      if ((s.phase === 'reveal' || s.phase === 'board') && !s.paused) {
        await sleep(STEP);
        if (hostState.phase === s.phase && hostState.q?.i === s.q.i) await call(host, 'host:advance');
      }
      // In der zweiten Frage verliert ein Teil der Handys die Verbindung und kommt nach 2 s zurück
      if (s.phase === 'question' && s.q.i === 1 && !dropped && DROP > 0) {
        dropped = true;
        const victims = bots.slice(0, Math.round(N * DROP));
        victims.forEach((b) => b.s.disconnect());
        await sleep(2000);
        await Promise.all(victims.map(async (b) => { await b.open(); rejoinLat.push(await b.join()); }));
      }
    });
  });
  const total = hostState.total;
  await call(host, 'host:advance');
  await Promise.race([finished, sleep(total * 60000)]);
  const gameMs = now() - tGame;
  console.log(`${tag}${total} Fragen fertig in ${(gameMs / 1000).toFixed(1)} s`);
  await sleep(500);

  // Fan-out: wie weit liegen die Ankunftszeiten derselben Phase bei allen Handys auseinander?
  for (const [key, times] of arrivals) if (times.length >= N * 0.8 && !key.startsWith('lobby')) fanout.push(Math.max(...times) - Math.min(...times));

  // ---- Prüfungen ----------------------------------------------------------------
  const finals = bots.filter((b) => b.state?.phase === 'final').length;
  if (finals !== N) failures.push(`${N - finals} Handys haben die Siegerehrung nicht bekommen`);
  const noScore = bots.filter((b) => !b.me || typeof b.me.score !== 'number').length;
  if (noScore) failures.push(`${noScore} Handys ohne eigenen Punktestand`);
  const foreign = bots.filter((b) => b.foreign).length;
  if (foreign) failures.push(`${foreign} Handys haben Spielstand eines anderen Mandanten bekommen`);
  const lost = bots.filter((b) => b.state && b.state.playerCount !== N).length;
  if (lost) failures.push(`${lost} Handys sehen eine falsche Spielerzahl`);
  const expectedAnswers = N * total - Math.round(N * DROP);
  if (answerLat.length < expectedAnswers * 0.95) failures.push(`nur ${answerLat.length} von ~${expectedAnswers} Antworten abgeschickt`);

  const msgs = bots.map((b) => b.msgs), kb = bots.map((b) => b.bytes / 1024);
  await new Promise((r) => setTimeout(r, 0));
  console.log(`\nErgebnis${T > 1 ? ` ${label}` : ''}`);
  console.log(`  Anmelden           ${stats(joinLat)}`);
  if (rejoinLat.length) console.log(`  Wiederkommen       ${stats(rejoinLat)}`);
  console.log(`  Antwort bestätigt  ${stats(answerLat)}`);
  console.log(`  Phasenwechsel      Streuung über alle Handys ${stats(fanout)}`);
  console.log(`  Pro Handy          ${pct(msgs, 0.5)} Nachrichten · ${pct(kb, 0.5).toFixed(0)} KB (≈ ${(pct(kb, 0.5) / (gameMs / 1000)).toFixed(1)} KB/s)`);
  console.log(`  Server gesamt      ${msgs.reduce((a, b) => a + b, 0)} Nachrichten · ${(kb.reduce((a, b) => a + b, 0) / 1024).toFixed(1)} MB rausgeschickt`);
  console.log(failures.length ? `  PROBLEME:\n    ${failures.slice(0, 20).join('\n    ')}` : '  Keine Fehler: alle Handys haben jede Phase und die Siegerehrung bekommen.');

  // aufräumen
  await call(host, 'host:reset');
  for (const b of bots) if (b.token) await call(host, 'host:kick', { token: b.token });
  bots.forEach((b) => b.s.disconnect());
  host.disconnect();
  return failures;

}

if (!SESSIONS.length) { console.error('Für URL=… bitte COOKIE=pq_session=… einer angemeldeten Moderation angeben.'); process.exit(1); }
console.log(`${SESSIONS.length} Spiel(e) gleichzeitig mit je ${N} Handys, insgesamt ${SESSIONS.length * N}\n`);
const tAll = now();
const results = await Promise.allSettled(SESSIONS.map((sess, k) => runGame(sess, `M${k + 1}`)));
const allFailures = results.flatMap((r, k) => (r.status === 'fulfilled' ? r.value : [`M${k + 1}: ${r.reason && r.reason.message}`]).map((f) => (SESSIONS.length > 1 && !String(f).startsWith('M') ? `M${k + 1}: ${f}` : f)));

console.log(`\nServer (alle Spiele zusammen, ${((now() - tAll) / 1000).toFixed(1)} s)`);
console.log(`  /healthz           ${stats(health.filter(Number.isFinite))}${health.some((h) => !Number.isFinite(h)) ? ' · AUSFÄLLE!' : ''}`);
if (cpu.length) console.log(`  Server-CPU         Mittel ${(cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(0)} % · Spitze ${Math.max(...cpu).toFixed(0)} %`);
if (rss.length) console.log(`  Server-Speicher    Spitze ${Math.max(...rss).toFixed(0)} MB`);
console.log(allFailures.length ? `\nPROBLEME (${allFailures.length}):\n  ${allFailures.slice(0, 30).join('\n  ')}` : `\nKeine Fehler in ${SESSIONS.length} Spiel(en).`);

// ---- Aufräumen ----------------------------------------------------------------
clearInterval(sampler);
if (server) server.kill();
process.exit(allFailures.length ? 1 : 0);
