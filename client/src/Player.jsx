import { useEffect, useState } from 'react';
import { socket, useStore, useRemaining, call, fmt, LETTERS, COLORS } from './net.js';
import { quip } from './quips.js';
import { PhoneAnswers } from './Views.jsx';
import { useWakeLock } from './wakelock.js';
import { LegalLinks } from './Legal.jsx';

const TOKEN = 'quiz.token';
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* privat */ } };
const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch { /* egal */ } };

export default function Player() {
  const { state, me, connected } = useStore();
  const rem = useRemaining(state);
  const [joined, setJoined] = useState(false);
  const [kicked, setKicked] = useState(false);
  const [pin, setPin] = useState(() => new URLSearchParams(location.search).get('pin') || '');
  const [name, setName] = useState(() => read('quiz.name') || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState({}); // Durchlauf:Frage -> Wahl, bis der Server bestätigt
  useWakeLock(joined && !kicked); // Bildschirm bleibt an, solange man im Spiel ist

  // Nach jedem (Wieder-)Verbinden mit dem gespeicherten Token zurück ins Spiel
  useEffect(() => {
    const rejoin = async () => {
      const token = read(TOKEN);
      if (!token) return;
      const res = await call('player:join', { token });
      if (res.ok) setJoined(true); else { write(TOKEN, null); setJoined(false); }
    };
    socket.on('connect', rejoin);
    if (socket.connected) rejoin();
    const onKick = () => { write(TOKEN, null); setJoined(false); setKicked(true); };
    socket.on('kicked', onKick);
    return () => { socket.off('connect', rejoin); socket.off('kicked', onKick); };
  }, []);

  const phase = state ? state.phase : 'lobby';
  const q = state && state.q;
  const key = `${phase}:${q ? q.i : ''}`;
  useEffect(() => {
    if (phase === 'reveal' && me && me.result) buzz(me.result.right ? [60, 40, 60] : 300);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const join = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    const res = await call('player:join', { pin, name });
    setBusy(false);
    if (!res.ok) return setError(res.error || 'Beitreten hat nicht geklappt.');
    write(TOKEN, res.token); write('quiz.name', name.trim());
    setJoined(true);
  };
  const answer = async (choice) => {
    if (!q) return;
    buzz(30);
    const k = `${state.run}:${q.i}`;
    setPicked((p) => ({ ...p, [k]: choice }));
    const res = await call('player:answer', { i: q.i, choice });
    if (!res.ok) setPicked((p) => ({ ...p, [k]: undefined }));
  };

  const myPick = me && me.pick !== null ? me.pick : q ? picked[`${state.run}:${q.i}`] : undefined;
  const digit = phase === 'count' ? Math.max(0, Math.ceil(rem / 1000) - 1) : 0;
  const n = q ? q.i : 0;

  let body;
  if (kicked) {
    body = <div className="center"><h2 style={{ fontSize: 28 }}>Du bist nicht mehr im Quiz</h2><p style={{ color: 'var(--paper-mute)' }}>Die Moderation hat dich entfernt oder das Spiel beendet. Du kannst mit einem anderen Namen neu beitreten.</p>
      <button className="btn btn-dark" onClick={() => setKicked(false)}>Neu beitreten</button></div>;
  } else if (!joined) {
    body = (
      <form onSubmit={join} style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1, justifyContent: 'center' }}>
        <h1 style={{ fontSize: 34 }}>Mitspielen</h1>
        <label htmlFor="pin" style={{ fontWeight: 600 }}>Spiel-PIN</label>
        <input id="pin" className="input" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="6 Ziffern" style={{ letterSpacing: 2, fontWeight: 700 }} required />
        <label htmlFor="nick" style={{ fontWeight: 600 }}>Dein Name im Quiz</label>
        <input id="nick" className="input" maxLength={20} autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Sam aus dem Vertrieb" required />
        {error && <p role="alert" style={{ margin: 0, color: '#b3261e', fontWeight: 700 }}>{error}</p>}
        <button className="btn btn-dark" style={{ minHeight: 56, fontSize: 18, marginTop: 6 }} disabled={busy || !connected}>{busy ? 'Moment …' : 'Beitreten'}</button>
        <LegalLinks color="var(--paper-mute)" />
      </form>
    );
  } else if (!state || !me) {
    body = <div className="center"><p>Verbinde …</p></div>;
  } else if (phase === 'lobby') {
    body = <div className="center pop">{state.title && <span style={{ fontWeight: 700, color: 'var(--paper-mute)' }}>{state.title}</span>}<h2 style={{ fontSize: 34 }}>Du bist drin!</h2><p style={{ color: 'var(--paper-mute)', fontSize: 18 }}>Schau auf den Beamer, gleich geht es los.</p></div>;
  } else if (phase === 'count' && q) {
    body = (
      <div className="center" style={{ background: 'var(--bg)', color: 'var(--paper)', borderRadius: 24, padding: 20 }}>
        <span style={{ fontWeight: 700, color: 'var(--b)' }}>{q.topic}</span>
        <span className="muted">Frage {q.qi + 1} von {q.n}</span>
        <div style={{ height: 190, display: 'flex', alignItems: 'center' }}>
          <div key={digit} className="digit slam" style={{ width: 170, height: 170, fontSize: 104, background: COLORS[3 - digit] }}>{digit}</div>
        </div>
        <span style={{ fontWeight: 700 }}>{quip('count', n)}</span>
      </div>
    );
  } else if (phase === 'question' && q) {
    body = myPick === undefined || myPick === null ? (
      <PhoneAnswers q={q} onPick={answer} note={`Frage ${q.qi + 1} von ${q.n} · noch ${Math.ceil(rem / 1000)} s`} />
    ) : (
      <div className="center pop"><h2 style={{ fontSize: 30 }}>Antwort gesendet</h2><p style={{ color: 'var(--paper-mute)', fontSize: 18 }}>Du hast {LETTERS[myPick]} gewählt. Warte auf die anderen …</p></div>
    );
  } else if (phase === 'reveal' && q && me.result) {
    const r = me.result;
    body = (
      <div className={`center ${r.right ? 'slam' : 'shake'}`} style={{ borderRadius: 24, padding: 20, background: r.right ? 'var(--d)' : 'var(--a)' }}>
        <h2 style={{ fontSize: 36 }}>{!r.answered ? 'Zu langsam!' : r.right ? quip('rightT', n) : quip('wrongT', n)}</h2>
        <span style={{ fontSize: 18, fontWeight: 700 }}>{r.right ? `+${fmt(r.pts)} Punkte` : `Richtig war ${LETTERS[q.correct]}: ${q.answers[q.correct]}`}</span>
        <span style={{ fontStyle: 'italic' }}>{!r.answered ? quip('slow', n) : r.right ? quip('right', n + 1) : quip('wrong', n + 2)}</span>
        <span>Gesamt: {fmt(me.score)} Punkte · Platz {me.rank}</span>
      </div>
    );
  } else if (phase === 'board') {
    const mood = me.rankBefore > me.rank ? 'up' : me.rankBefore && me.rankBefore < me.rank ? 'down' : 'same';
    body = <div className="center pop"><h2 style={{ fontSize: 40 }}>Platz {me.rank}</h2><p style={{ margin: 0, fontSize: 18 }}>{fmt(me.score)} Punkte</p><p style={{ margin: 0, color: 'var(--paper-mute)' }}>{quip(mood, n)}</p></div>;
  } else if (phase === 'final') {
    const t = me.rank === 1 ? 'Champion des Abends!' : me.rank <= 3 ? 'Ab aufs Treppchen!' : 'Dabei sein ist alles. Fast.';
    body = <div className="center slam"><h2 style={{ fontSize: 36 }}>Endstand: Platz {me.rank}</h2><p style={{ margin: 0, fontSize: 18 }}>{fmt(me.score)} Punkte</p><p style={{ margin: 0, color: 'var(--paper-mute)' }}>{t}</p></div>;
  } else {
    body = <div className="center"><p>Gleich geht es weiter …</p></div>;
  }

  return (
    <div className="phone">
      <div className="phone-top">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{(state && state.title) || 'Pub-Quiz'}</span>
        <span>{!connected ? 'Verbindung weg …' : me && joined ? `${me.name} · ${fmt(me.score)}` : ''}</span>
      </div>
      <div className="phone-body">{body}</div>
    </div>
  );
}
