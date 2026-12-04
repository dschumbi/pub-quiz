// Handy-Vorschau für die Moderation: zeigt live die Frage, die im Editor gewählt ist.
import { useEffect, useState } from 'react';
import { socket, call, LETTERS } from './net.js';
import { PhoneAnswers } from './Views.jsx';
import { useWakeLock } from './wakelock.js';

export default function Preview() {
  const [k] = useState(() => new URLSearchParams(location.search).get('k') || '');
  const [q, setQ] = useState(null);
  const [status, setStatus] = useState('wait'); // wait | ok | bad
  const [pick, setPick] = useState(null);
  const [run, setRun] = useState(0);
  useWakeLock(status === 'ok');

  useEffect(() => {
    const watch = async () => {
      const res = await call('preview:watch', { k });
      if (!res.ok) return setStatus('bad');
      setStatus('ok');
      if (res.preview) setQ(res.preview);
    };
    const onPreview = (p) => setQ(p);
    socket.on('connect', watch);
    socket.on('preview', onPreview);
    if (socket.connected) watch();
    return () => { socket.off('connect', watch); socket.off('preview', onPreview); };
  }, [k]);

  // Andere Frage gewählt: Antwort zurücksetzen und Animation neu abspielen
  const id = q ? `${q.topic}|${q.qi}` : '';
  useEffect(() => { setPick(null); setRun((n) => n + 1); }, [id]);

  let body;
  if (status === 'bad') {
    body = <div className="center"><h2 style={{ fontSize: 26 }}>Vorschau abgelaufen</h2><p style={{ color: 'var(--paper-mute)' }}>Der Server wurde neu gestartet. Scanne den QR-Code in der Moderation neu.</p></div>;
  } else if (!q) {
    body = <div className="center"><p>Wähle in der Moderation eine Frage aus …</p></div>;
  } else if (pick !== null) {
    body = (
      <div className="center pop">
        <h2 style={{ fontSize: 30 }}>Antwort gesendet</h2>
        <p style={{ color: 'var(--paper-mute)', fontSize: 18 }}>Du hast {LETTERS[pick]} gewählt. Warte auf die anderen …</p>
        <button className="btn btn-dark" onClick={() => { setPick(null); setRun((n) => n + 1); }}>Zurück zur Frage</button>
      </div>
    );
  } else {
    body = <PhoneAnswers key={run} q={q} onPick={setPick} note={`Frage ${q.qi + 1} von ${q.n} · noch ${q.secs} s`} />;
  }

  return (
    <div className="phone">
      <div className="phone-top"><span>Pub-Quiz</span><span style={{ color: 'var(--b)' }}>Vorschau</span></div>
      <div className="phone-body">{body}</div>
    </div>
  );
}
