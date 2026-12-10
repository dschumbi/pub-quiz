import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useStore, useRemaining, useHostAuth, useBeamerKey, fmt, LETTERS, COLORS } from './net.js';
import { AuthGate } from './Account.jsx';
import { QuestionView } from './Views.jsx';
import { useWakeLock } from './wakelock.js';
import { SFX } from './sfx.js';
import { quip, revealQuip } from './quips.js';

function useScale() {
  const [s, setS] = useState(1);
  useEffect(() => {
    const f = () => setS(Math.min(window.innerWidth / 1600, window.innerHeight / 900));
    f(); window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return s;
}

/** Vollbild an/aus. Der Knopf erscheint nur, wenn sich die Maus bewegt; F oder Doppelklick schalten auch um. */
function useFullscreen(active) {
  const [full, setFull] = useState(!!document.fullscreenElement);
  const [awake, setAwake] = useState(false); // Maus kürzlich bewegt
  const toggle = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => {});
  };
  useEffect(() => {
    const onChange = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  useEffect(() => {
    if (!active) return;
    let t = null;
    const wake = () => { setAwake(true); clearTimeout(t); t = setTimeout(() => setAwake(false), 2500); };
    const onKey = (e) => {
      if (e.key !== 'f' && e.key !== 'F') return;
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      toggle();
    };
    window.addEventListener('mousemove', wake);
    window.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); window.removeEventListener('mousemove', wake); window.removeEventListener('keydown', onKey); };
  }, [active]);
  return { full, awake, toggle };
}

const FullIcon = ({ exit }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {exit
      ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
      : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
  </svg>
);

const Check = ({ size = 34 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#59d499" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="richtig"><path d="M4 12.5l5 5L20 6" /></svg>
);

const BEAMER_KEY = new URLSearchParams(location.search).get('k') || '';

function BeamerByLogin() { return <BeamerView auth={useHostAuth()} />; }
function BeamerByKey() { return <BeamerView auth={useBeamerKey(BEAMER_KEY)} />; }
/** /beamer?k=… läuft ohne Anmeldung über den geheimen Link des Mandanten, /beamer mit Login. */
export default function Beamer() { return BEAMER_KEY ? <BeamerByKey /> : <BeamerByLogin />; }

function BeamerView({ auth }) {
  const { state, host: hs } = useStore();
  useWakeLock(auth.authed); // kein Bildschirmschoner während des Quiz
  const pin = hs ? hs.pin : '';
  const rem = useRemaining(state);
  const scale = useScale();
  const [armed, setArmed] = useState(false);
  const fs = useFullscreen(armed);
  const [qr, setQr] = useState('');
  const joinUrl = pin ? `${location.origin}/?pin=${pin}` : '';

  useEffect(() => {
    if (!joinUrl) return;
    QRCode.toString(joinUrl, { type: 'svg', margin: 1, color: { dark: '#12151b', light: '#f4f1ea' } }).then(setQr).catch(() => setQr(''));
  }, [joinUrl]);

  const phase = state ? state.phase : 'lobby';
  const q = state && state.q;
  const digit = phase === 'count' ? Math.max(0, Math.ceil(rem / 1000) - 1) : null;
  const secs = Math.ceil(rem / 1000);

  // Sounds an den Phasenwechseln
  const key = state ? `${phase}:${q ? q.i : ''}` : '';
  useEffect(() => {
    if (!state || !armed) return;
    if (phase === 'question') SFX.go();
    else if (phase === 'reveal') SFX.reveal();
    else if (phase === 'board') SFX.board((state.board || []).length || 1);
    else if (phase === 'final') SFX.final();
  }, [key, armed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (armed && digit !== null && !state.paused) SFX.count(digit); }, [digit, armed]); // eslint-disable-line
  useEffect(() => { if (armed && phase === 'question' && secs > 0 && secs <= 5 && !state.paused) SFX.tick(); }, [phase === 'question' ? secs : -1, armed]); // eslint-disable-line
  const names = (hs && hs.recent) || [];
  const nNames = hs ? hs.players.length : 0;
  const more = nNames - names.length; // nicht alle passen auf den Beamer
  const lastN = useRef(0);
  useEffect(() => { if (armed && nNames > lastN.current) SFX.pop(); lastN.current = nNames; }, [nNames, armed]);

  const confetti = useMemo(() => Array.from({ length: 60 }, (_, k) => ({
    left: Math.random() * 100, w: 10 + Math.random() * 8, h: 14 + Math.random() * 12, c: COLORS[k % 4],
    dur: 2.6 + Math.random() * 2.2, delay: -Math.random() * 3
  })), []);

  const start = () => {
    SFX.unlock();
    document.documentElement.requestFullscreen?.().catch(() => {});
    setArmed(true);
  };

  if (!auth.authed) {
    if (auth.status === 'error') return <AuthGate title="Beamer-Ansicht" auth={auth} />;
    if (BEAMER_KEY) return <div className="stage-wrap"><div className="center"><p className="muted">Verbinde mit dem Quiz …</p></div></div>;
    return <AuthGate title="Beamer-Ansicht" auth={auth} />;
  }
  if (!state) return <div className="stage-wrap"><div className="center"><p className="muted">Verbinde mit dem Quiz …</p></div></div>;

  const host = location.host;
  const votesTotal = q && q.votes ? Math.max(1, q.votes.reduce((a, b) => a + b, 0)) : 1;
  const rightCount = q && q.votes && q.correct !== null ? q.votes[q.correct] : 0;

  return (
    <div className="stage-wrap" onDoubleClick={armed ? fs.toggle : undefined}
      style={{ cursor: armed && !fs.awake ? 'none' : undefined }}>
      {armed && <button className="btn btn-ghost fs-btn" data-show={fs.awake || undefined} onClick={fs.toggle}
        onDoubleClick={(e) => e.stopPropagation()} title="Vollbild (Taste F)" aria-label={fs.full ? 'Vollbild beenden' : 'Vollbild'}>
        <FullIcon exit={fs.full} />{fs.full ? 'Vollbild beenden' : 'Vollbild'}
      </button>}
      <div className="stage" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div key={key} className="screen">
          {phase === 'lobby' && <>
            <div style={{ display: 'flex', gap: 32, alignItems: 'stretch' }}>
              <div className="pop" style={{ flex: 1, background: 'var(--paper)', color: 'var(--paper-ink)', borderRadius: 20, padding: '28px 36px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 24, fontWeight: 600 }}>Mitmachen auf <b>{host}</b></span>
                <span style={{ fontSize: 20, color: 'var(--paper-mute)' }}>oder QR-Code scannen, Spiel-PIN eingeben:</span>
                <span className="display" style={{ fontSize: 96, letterSpacing: 4 }}>{pin.replace(/(\d{3})(?=\d)/, '$1 ')}</span>
              </div>
              <div className="pop" style={{ width: 236, borderRadius: 20, background: 'var(--paper)', padding: 14, animationDelay: '.1s' }}
                aria-label="QR-Code zum Mitmachen" role="img" dangerouslySetInnerHTML={{ __html: qr }} />
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 32 }}>
              <h1 style={{ fontSize: 44, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{state.title || 'Pub-Quiz'}</h1>
              <span style={{ fontSize: 22, whiteSpace: 'nowrap' }} className="muted">{state.topicCount} Runden · {state.total} Fragen · <b style={{ color: 'var(--ink)' }}>{state.playerCount} dabei</b></span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignContent: 'flex-start', flex: 1, overflow: 'hidden' }}>
              {names.map((n) => <span key={n} className="chip pop">{n}</span>)}
              {more > 0 && <span className="chip">und {fmt(more)} weitere</span>}
              {!names.length && <span className="muted" style={{ fontSize: 22 }}>Noch niemand da. Handys raus!</span>}
            </div>
          </>}

          {phase === 'count' && q && <div className="center" style={{ gap: 14 }}>
            <div className="wipe" style={{ background: 'var(--a)' }} />
            <span className="pop" style={{ fontSize: 26, fontWeight: 700, color: 'var(--b)', animationDelay: '.3s' }}>
              {q.qi === 0 ? `Neue Runde ${q.ti + 1} von ${state.topicCount}` : `Runde ${q.ti + 1}`}
            </span>
            <h2 className="slam" style={{ fontSize: 76, animationDelay: '.4s' }}>{q.topic}</h2>
            <span className="muted" style={{ fontSize: 24 }}>Frage {q.qi + 1} von {q.n}</span>
            <div style={{ height: 320, display: 'flex', alignItems: 'center' }}>
              <div key={digit} className="digit slam" style={{ width: 290, height: 290, fontSize: 180, background: COLORS[3 - digit] }}>{digit}</div>
            </div>
          </div>}

          {phase === 'question' && q && <>
            <div className="wipe" style={{ background: 'var(--c)' }} />
            <QuestionView q={q} secs={secs} ratio={rem / (state.duration || 1)} answered={`${state.answered} von ${state.playerCount} haben geantwortet`} />
          </>}

          {phase === 'reveal' && q && <>
            <div className="wipe" style={{ background: 'var(--d)' }} />
            <span className="muted" style={{ fontSize: 22, fontWeight: 600 }}>{q.topic} · Frage {q.qi + 1} von {q.n} · Auflösung</span>
            <h2 style={{ fontSize: 44 }}>{q.text}</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
              {q.answers.map((a, k) => {
                const ok = k === q.correct;
                return (
                  <div key={k} className={ok ? 'pulse' : ''} style={{ display: 'flex', alignItems: 'center', gap: 20, padding: '10px 18px', borderRadius: 14,
                    opacity: ok ? 1 : 0.45, background: ok ? 'rgba(89,212,153,.12)' : 'transparent', animationDelay: '1.2s' }}>
                    <span className="display" style={{ width: 44, fontSize: 30 }}>{LETTERS[k]}</span>
                    <span style={{ width: 360, fontSize: 28, fontWeight: 700 }}>{a}</span>
                    <div style={{ flex: 1, height: 48, borderRadius: 10, background: 'rgba(255,255,255,.07)', overflow: 'hidden' }}>
                      <div className="grow" style={{ height: '100%', width: `${Math.round((q.votes[k] / votesTotal) * 100)}%`, background: COLORS[k], borderRadius: 10, animationDelay: `${0.35 + k * 0.12}s` }} />
                    </div>
                    <span style={{ width: 56, textAlign: 'right', fontSize: 28, fontWeight: 800 }}>{q.votes[k]}</span>
                    <span style={{ width: 40, display: 'flex', justifyContent: 'center' }}>{ok && <Check />}</span>
                  </div>
                );
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 24 }}>
              <span className="display slam" style={{ fontSize: 34, color: 'var(--b)', animationDelay: '1.2s' }}>{revealQuip(rightCount, state.answered, q.i)}</span>
              <span className="muted" style={{ fontSize: 22 }}>{rightCount} von {state.answered} lagen richtig</span>
            </div>
          </>}

          {phase === 'board' && state.board && <>
            <div className="wipe" style={{ background: 'var(--b)' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <h2 className="slam" style={{ fontSize: 56, animationDelay: '.25s' }}>Rangliste</h2>
              {state.board[0] && <span className="pop" style={{ fontSize: 26, fontWeight: 700, color: 'var(--b)', animationDelay: '1.5s' }}>{quip('lead', q ? q.i : 0).replace('{n}', state.board[0].name)}</span>}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
              {state.board.map((r, k) => (
                <div key={r.name} className="fly" style={{ display: 'flex', alignItems: 'center', gap: 20, padding: '0 28px', height: 84, borderRadius: 16,
                  background: k === 0 ? 'var(--b)' : 'var(--row)', color: k === 0 ? 'var(--paper-ink)' : 'var(--ink)', animationDelay: `${0.4 + (state.board.length - 1 - k) * 0.18}s` }}>
                  <span className="display" style={{ width: 72, fontSize: 34 }}>{r.rank}.</span>
                  <span style={{ flex: 1, fontSize: 32, fontWeight: 700 }}>{r.name}</span>
                  <span style={{ width: 90, textAlign: 'right', fontSize: 22, fontWeight: 800, color: k === 0 ? 'var(--paper-ink)' : r.delta > 0 ? 'var(--d)' : '#ff8a70' }}>
                    {r.delta > 0 ? `▲ ${r.delta}` : r.delta < 0 ? `▼ ${-r.delta}` : ''}
                  </span>
                  <span style={{ width: 160, textAlign: 'right', fontSize: 32, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{fmt(r.score)}</span>
                </div>
              ))}
            </div>
          </>}

          {phase === 'final' && state.podium && <div className="center" style={{ justifyContent: 'flex-start', gap: 14 }}>
            <div className="wipe" style={{ background: 'var(--a)' }} />
            <div aria-hidden="true" style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
              {confetti.map((c, k) => <span key={k} className="fall" style={{ position: 'absolute', top: 0, left: `${c.left}%`, width: c.w, height: c.h, borderRadius: 3, background: c.c, animationDuration: `${c.dur}s`, animationDelay: `${c.delay}s` }} />)}
            </div>
            <h2 className="slam" style={{ fontSize: 72, animationDelay: '.3s' }}>Siegerehrung</h2>
            <span className="muted" style={{ fontSize: 24 }}>Ruhm, Ehre und ein Platz in der Firmenchronik.</span>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 28, flex: 1, position: 'relative' }}>
              {[1, 0, 2].map((k) => state.podium[k] && (
                <div key={k} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, width: 320 }}>
                  <span className="slam" style={{ fontSize: 36, fontWeight: 800, animationDelay: `${[1.9, 1.3, 0.8][k]}s` }}>{state.podium[k].name}</span>
                  <span className="pop muted" style={{ fontSize: 22, animationDelay: `${[2, 1.4, 0.9][k]}s` }}>{fmt(state.podium[k].score)} Punkte</span>
                  <div className="rise display" style={{ width: '100%', height: [340, 250, 180][k], borderRadius: '16px 16px 0 0', background: ['#ffc531', '#c9d1dc', '#e0965f'][k],
                    color: 'var(--paper-ink)', display: 'flex', justifyContent: 'center', paddingTop: 20, fontSize: 72, animationDelay: `${[1.4, 0.8, 0.3][k]}s` }}>{k + 1}</div>
                </div>
              ))}
            </div>
          </div>}
        </div>

        {phase !== 'lobby' && <div className="footer-join">Mitmachen: {host} · PIN {pin}</div>}
        {state.paused && <div className="display" style={{ position: 'absolute', top: 18, left: '50%', transform: 'translateX(-50%)', background: 'var(--b)', color: 'var(--paper-ink)', padding: '8px 24px', borderRadius: 999, fontSize: 24, zIndex: 6 }}>Pause</div>}
        {!armed && <div className="overlay">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20, textAlign: 'center' }}>
            <h1 style={{ fontSize: 56 }}>Beamer-Ansicht</h1>
            <p className="muted" style={{ fontSize: 22, margin: 0, maxWidth: 640 }}>Einmal klicken, damit der Browser Ton abspielen darf. Die Ansicht geht dabei in den Vollbildmodus.</p>
            <div style={{ display: 'flex', gap: 14 }}>
              <button className="btn btn-primary" style={{ fontSize: 22, minHeight: 64, padding: '0 36px' }} onClick={start}>Mit Ton starten</button>
              <button className="btn btn-ghost" style={{ fontSize: 20, minHeight: 64 }} onClick={() => { SFX.on = false; setArmed(true); }}>Ohne Ton</button>
            </div>
          </div>
        </div>}
      </div>
    </div>
  );
}
