// Testserver mit echter Datenbank im Temp-Ordner und einem Mail-Fänger statt SMTP.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect } from 'socket.io-client';
import { Store } from '../server/store.js';
import { Accounts } from '../server/accounts.js';
import { createQuizServer } from '../server/app.js';

export async function startTestServer({ signup = 'open', limits = {}, admins = [], legal = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-test-'));
  const store = new Store(dir);
  const accounts = new Accounts(store, limits);
  const mails = [];
  const mailer = { send: async (m) => { mails.push(m); } };
  // appUrl wird nach dem Start auf den echten Port gesetzt; bis dahin ein Platzhalter
  let url = 'http://127.0.0.1';
  const srv = createQuizServer({ store, accounts, mailer, appUrl: 'http://127.0.0.1:1', signup, dist: dir, limits, admins, legal });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${srv.server.address().port}`;
  const sockets = [];

  const t = {
    store, accounts, mails, srv, url,
    /** fetch mit Cookie-Glas */
    client() {
      let cookie = '';
      const c = {
        get cookie() { return cookie; },
        async req(method, p, body, headers = {}) {
          const res = await fetch(url + '/api' + p, {
            method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
            body: body !== undefined ? JSON.stringify(body) : undefined
          });
          const set = res.headers.get('set-cookie');
          if (set) { const v = set.split(';')[0]; cookie = v.endsWith('=') ? '' : v; }
          return { status: res.status, ...(await res.json()) };
        },
        /** Kompletter Magic-Link-Login über die abgefangene Mail */
        async login(email) {
          const before = mails.length;
          const r = await c.req('POST', '/auth/request', { email });
          if (!r.ok) throw new Error(r.error);
          const m = mails.slice(before).find((x) => x.to === email);
          if (!m) throw new Error('keine Mail');
          const tok = m.text.match(/[?&]t=([\w-]+)/)[1];
          const v = await c.req('POST', '/auth/verify', { token: tok });
          if (!v.ok) throw new Error(v.error);
          return v;
        },
        socket() { return t.open(cookie); }
      };
      return c;
    },
    open(cookie = '') {
      return new Promise((resolve, reject) => {
        const s = connect(url, { transports: ['websocket'], forceNew: true, extraHeaders: cookie ? { cookie } : {} });
        sockets.push(s);
        s.on('connect', () => resolve(s));
        s.on('connect_error', reject);
      });
    },
    async close() {
      sockets.forEach((s) => s.close());
      await srv.close();
      srv.server.close();
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  return t;
}

export const call = (s, ev, d) => new Promise((r) => s.emit(ev, d, r));
export const next = (s, ev, pred = () => true, ms = 3000) => new Promise((resolve, reject) => {
  const tm = setTimeout(() => { s.off(ev, f); reject(new Error(`kein ${ev}`)); }, ms);
  const f = (x) => { if (pred(x)) { clearTimeout(tm); s.off(ev, f); resolve(x); } };
  s.on(ev, f);
});
export const quiz = (name, answerSec = 5) => ({ name, settings: { answerSec, revealSec: 3, boardSec: 3 },
  topics: [{ name: `${name} Runde`, questions: [{ text: `${name}?`, answers: ['a', 'b', 'c', 'd'], correct: 1 }] }] });
