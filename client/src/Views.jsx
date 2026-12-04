// Bausteine, die Beamer, Handy und die Vorschau in der Moderation gemeinsam nutzen.
import { useEffect, useRef, useState } from 'react';
import { LETTERS, COLORS } from './net.js';

/** Die Frage auf dem Beamer (1600x900-Bühne). */
export function QuestionView({ q, secs, ratio, answered }) {
  const hot = secs <= 5;
  return <>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <span className="muted" style={{ fontSize: 22, fontWeight: 600, width: 420 }}>{q.topic} · Frage {q.qi + 1} von {q.n}</span>
      <div className={hot ? 'pulse' : ''} style={{ width: 104, height: 104, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: `conic-gradient(${hot ? 'var(--a)' : 'var(--b)'} ${ratio * 360}deg, #2c3443 0)` }}>
        <div className="display" style={{ width: 86, height: 86, borderRadius: '50%', background: 'var(--panel)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 36 }}>{secs}</div>
      </div>
      <span className="muted" style={{ fontSize: 22, fontWeight: 600, width: 420, textAlign: 'right' }}>{answered}</span>
    </div>
    <h2 className="slam" style={{ fontSize: 56, textAlign: 'center', textWrap: 'balance', animationDelay: '.3s' }}>{q.text}</h2>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 20, flex: 1 }}>
      {q.answers.map((a, k) => (
        <div key={k} className="ans up" style={{ background: COLORS[k], animationDelay: `${0.55 + k * 0.1}s` }}><span className="k">{LETTERS[k]}</span>{a}</div>
      ))}
    </div>
  </>;
}

/** Die vier Antwortknöpfe auf dem Handy. */
export function PhoneAnswers({ q, onPick, note }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
      <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--paper-mute)' }}>{note}</span>
      <span style={{ fontWeight: 800, fontSize: 18, lineHeight: 1.3 }}>{q.text}</span>
      {q.answers.map((a, k) => (
        <button key={k} type="button" className="pick up" style={{ background: COLORS[k], animationDelay: `${k * 0.08}s` }} onClick={onPick ? () => onPick(k) : undefined} tabIndex={onPick ? 0 : -1}>
          <span className="display" style={{ fontSize: 26, width: 30 }}>{LETTERS[k]}</span>{a}
        </button>
      ))}
    </div>
  );
}

/** Verkleinerte Beamer-Bühne, die sich der Breite ihres Platzes anpasst. */
export function MiniStage({ children }) {
  const ref = useRef(null);
  const [s, setS] = useState(0.3);
  useEffect(() => {
    const el = ref.current;
    const ro = new ResizeObserver(() => setS(el.clientWidth / 1600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} style={{ width: '100%', height: 900 * s, position: 'relative', overflow: 'hidden', borderRadius: 12, border: '1px solid var(--line)' }}>
      <div className="stage" style={{ left: 0, top: 0, transform: `scale(${s})`, transformOrigin: 'top left' }}>
        <div className="screen">{children}</div>
      </div>
    </div>
  );
}
