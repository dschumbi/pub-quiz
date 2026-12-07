import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { socket, useStore, useRemaining, useHostAuth, call, fmt, LETTERS, COLORS } from './net.js';
import { QuestionView, PhoneAnswers, MiniStage } from './Views.jsx';

export function Login({ title, auth }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => { e.preventDefault(); setBusy(true); await auth.login(pw); setBusy(false); };
  return (
    <div style={{ minHeight: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <form onSubmit={submit} className="card" style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h1 style={{ fontSize: 32 }}>{title}</h1>
        <div className="field">
          <label htmlFor="pw">Moderations-Passwort</label>
          <input id="pw" className="input" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        </div>
        {auth.error && <p role="alert" className="err" style={{ margin: 0 }}>{auth.error}</p>}
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Moment …' : 'Anmelden'}</button>
      </form>
    </div>
  );
}

const PHASE = { lobby: 'Lobby: Leute treten bei', count: 'Countdown', question: 'Frage läuft', reveal: 'Auflösung', board: 'Rangliste', final: 'Siegerehrung' };
const NEXT = { lobby: 'Quiz starten', count: 'Countdown überspringen', question: 'Jetzt auflösen', reveal: 'Zur Rangliste', board: 'Weiter', final: 'Zurück zur Lobby' };
const Icon = ({ d }) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

/** Beamer-Ansicht als eigenes Fenster ohne Tableiste, zum Rüberziehen auf den Beamer-Bildschirm.
 *  Ein zweiter Klick holt dasselbe Fenster nach vorn. Die Anmeldung wird dabei mitgegeben. */
const openBeamer = (e) => {
  const w = window.open('/beamer', 'quiz-beamer', 'popup,width=1280,height=720');
  if (w) { e.preventDefault(); w.focus(); } // sonst (Popup blockiert) normal als Tab öffnen
};

function Live({ auth }) {
  const { state, host } = useStore();
  const rem = useRemaining(state);
  const [msg, setMsg] = useState('');
  const [confirm, setConfirm] = useState(null);
  if (!state || !host) return <p className="muted">Lade …</p>;
  const act = async (ev, data) => { setMsg(''); const r = await call(ev, data); if (!r.ok) setMsg(r.error || 'Hat nicht geklappt.'); };
  const q = state.q;
  const timed = !['lobby', 'final'].includes(state.phase);
  const joinUrl = `${location.origin}/?pin=${host.pin}`;
  const online = host.players.filter((p) => p.online).length;
  const isLast = q && q.i >= state.total - 1;
  return (
    <div className="editor">
      <main>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
            <h2 style={{ fontSize: 30 }}>{state.paused ? 'Pausiert' : PHASE[state.phase]}</h2>
            <span className="muted">{q ? `${q.topic} · Frage ${q.i + 1} von ${state.total}` : `${state.total} Fragen in ${state.topicCount} Runden`}</span>
          </div>
          {auth.library && (timed
            ? <span className="muted">Quiz: <b style={{ color: 'var(--ink)' }}>{state.title}</b></span>
            : <label style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}><span className="muted">Gespielt wird</span>
              <select className="input" style={{ width: 'auto', maxWidth: '100%', fontWeight: 700 }} value={auth.library.active} onChange={(e) => act('host:activate', { id: e.target.value })}>
                {auth.library.quizzes.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.topics.reduce((n, t) => n + t.questions.filter((y) => y.text.trim()).length, 0)} Fragen</option>)}
              </select></label>)}
          {q && q.text && <p style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{q.text}</p>}
          {timed && <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="bar" style={{ flex: 1 }}><div style={{ width: `${(rem / (state.duration || 1)) * 100}%` }} /></div>
            <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700, whiteSpace: 'nowrap' }}>{Math.ceil(rem / 1000)} s</span>
          </div>}
          {state.phase === 'question' && <span>{state.answered} von {online} haben geantwortet. Haben alle geantwortet, kommt die Auflösung sofort.</span>}
          {state.phase === 'board' && <span className="muted">{isLast ? 'Danach: Siegerehrung' : 'Danach: Countdown zur nächsten Frage'}</span>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={() => act('host:advance')}>{state.phase === 'board' && isLast ? 'Zur Siegerehrung' : NEXT[state.phase]}</button>
            {timed && <button className="btn btn-ghost" onClick={() => act('host:pause')}>{state.paused ? 'Weiterlaufen lassen' : 'Pause'}</button>}
            {state.phase !== 'lobby' && (confirm === 'reset'
              ? <button className="btn btn-danger" onClick={() => { setConfirm(null); act('host:reset'); }}>Wirklich abbrechen? Punkte gehen verloren</button>
              : <button className="btn btn-ghost" onClick={() => setConfirm('reset')}>Spiel abbrechen</button>)}
          </div>
          {msg && <p role="alert" className="err" style={{ margin: 0 }}>{msg}</p>}
        </div>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 style={{ fontSize: 20 }}>Links</h3>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <a className="btn btn-ghost" href="/beamer" target="_blank" onClick={openBeamer}>Beamer-Ansicht öffnen</a>
            <span className="muted">Mitspielen: <b style={{ color: 'var(--ink)', overflowWrap: 'anywhere' }}>{joinUrl}</b> · PIN <b style={{ color: 'var(--ink)' }}>{host.pin}</b></span>
          </div>
        </div>
      </main>
      <aside className="card">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h3 style={{ fontSize: 20 }}>Mitspieler:innen</h3>
          <span className="muted">{online} online</span>
        </div>
        <div className="players">
          {!host.players.length && <span className="muted">Noch niemand beigetreten.</span>}
          {host.players.map((p) => (
            <div key={p.token} className="prow">
              <span className="dot" style={{ background: p.online ? 'var(--d)' : 'var(--dim)' }} title={p.online ? 'online' : 'offline'} />
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
              {state.phase === 'question' && p.answered && <span style={{ color: 'var(--d)', fontSize: 13, fontWeight: 700 }}>geantwortet</span>}
              <span style={{ fontVariantNumeric: 'tabular-nums', width: 64, textAlign: 'right' }}>{fmt(p.score)}</span>
              {confirm === p.token
                ? <button className="btn btn-danger" style={{ minHeight: 36, padding: '0 12px', fontSize: 13 }} onClick={() => { setConfirm(null); act('host:kick', { token: p.token }); }}>Entfernen</button>
                : <button aria-label={`${p.name} entfernen`} style={{ width: 36, height: 36, borderRadius: 8, color: 'var(--mute)' }} onClick={() => setConfirm(p.token)}><Icon d="M6 6l12 12M18 6L6 18" /></button>}
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}

const blankQ = () => ({ text: '', answers: ['', '', '', ''], correct: 0 });

function PhoneQr({ url }) {
  const [svg, setSvg] = useState('');
  useEffect(() => { QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#12151b', light: '#f4f1ea' } }).then(setSvg).catch(() => setSvg('')); }, [url]);
  if (!svg) return null;
  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center', padding: 12, borderRadius: 12, background: 'var(--bg)', border: '1px solid var(--line)' }}>
      <div style={{ width: 112, height: 112, flex: 'none', borderRadius: 8, overflow: 'hidden' }} dangerouslySetInnerHTML={{ __html: svg }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontWeight: 800 }}>Auf dem echten Handy ansehen</span>
        <span className="muted" style={{ fontSize: 14 }}>Scannen und offen lassen: das Handy zeigt immer die hier gewählte Frage, auch beim Tippen. Es zählt nicht als Mitspieler:in.</span>
        <a href={url} target="_blank" rel="noreferrer" style={{ fontSize: 14, color: 'var(--c)' }}>Im Browser öffnen</a>
      </div>
    </div>
  );
}

function Editor({ auth }) {
  const { state } = useStore();
  const lib = auth.library;
  const [editId, setEditId] = useState(() => lib && lib.active);
  const [draft, setDraft] = useState(null);
  const [sel, setSel] = useState({ t: 0, q: 0 });
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  const [replay, setReplay] = useState(0);
  const [confirmDel, setConfirmDel] = useState(false);
  const stored = lib && (lib.quizzes.find((x) => x.id === editId) || lib.quizzes.find((x) => x.id === lib.active));
  // Ohne ungespeicherte Änderungen immer den Stand vom Server zeigen
  useEffect(() => { if (stored && (!dirty || !draft || draft.id !== stored.id)) { setDraft(structuredClone(stored)); setDirty(false); } }, [stored, dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const b = document.querySelector('.editor .qbtn[aria-current=true]'); if (b) b.scrollIntoView({ block: 'nearest' }); }, [sel.t, sel.q]);
  const sendPreview = draft && draft.topics[sel.t] && draft.topics[sel.t].questions[sel.q];
  const previewJson = sendPreview ? JSON.stringify({ topic: draft.topics[sel.t].name || 'Ohne Thema', qi: sel.q, n: draft.topics[sel.t].questions.length,
    text: sendPreview.text || 'Ohne Text', answers: sendPreview.answers.map((x) => x || '…'), secs: draft.settings.answerSec }) : '';
  useEffect(() => {
    if (!previewJson) return;
    const t = setTimeout(() => socket.emit('host:preview', { q: JSON.parse(previewJson) }), 250);
    return () => clearTimeout(t);
  }, [previewJson]);
  if (!lib || !draft) return null;

  const edit = (fn) => { if (locked) return; const d = structuredClone(draft); fn(d); setDraft(d); setDirty(true); setMsg(''); };
  const topic = draft.topics[sel.t];
  const q = topic && topic.questions[sel.q];
  const total = draft.topics.reduce((s, t) => s + t.questions.length, 0);
  const running = state && !['lobby', 'final'].includes(state.phase);
  const isActive = draft.id === lib.active;
  // Das gespielte Quiz ist vom Start bis zurück in die Lobby schreibgeschützt
  const locked = isActive && state && state.phase !== 'lobby';
  const open = (id) => { setEditId(id); setSel({ t: 0, q: 0 }); setDirty(false); setMsg(''); setConfirmDel(false); };
  const create = async (from, quiz) => {
    const r = await call('host:create', { from, quiz });
    if (r.ok) { open(r.id); setMsg(from || quiz ? 'Kopie angelegt.' : 'Neues Quiz angelegt.'); } else setMsg(r.error || 'Hat nicht geklappt.');
  };
  const remove = async () => {
    const r = await call('host:delete', { id: draft.id });
    if (r.ok) open(lib.active); else setMsg(r.error || 'Hat nicht geklappt.');
  };
  const activate = async () => {
    const r = await call('host:activate', { id: draft.id });
    setMsg(r.ok ? 'Dieses Quiz wird jetzt gespielt.' : r.error || 'Hat nicht geklappt.');
  };
  const save = async () => {
    const r = await call('host:save', { quiz: draft });
    if (r.ok) { setDirty(false); setMsg('Gespeichert.'); } else setMsg(r.error || 'Speichern hat nicht geklappt.');
  };
  const pq = q && { topic: topic.name || 'Ohne Thema', qi: sel.q, n: topic.questions.length, text: q.text || 'Ohne Text', answers: q.answers.map((x) => x || '…') };
  const long = q && (q.text.length > 110 || q.answers.some((x) => x.length > 40));
  const num = (k) => (e) => edit((d) => { d.settings[k] = Number(e.target.value); });

  return (
    <div className="editor">
      <section className="card quizbar" aria-label="Quiz">
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: '1 1 220px', maxWidth: 320 }}>
            <label htmlFor="quizsel">Quiz</label>
            <select id="quizsel" className="input" value={draft.id} disabled={dirty} title={dirty ? 'Erst speichern' : undefined} onChange={(e) => open(e.target.value)}>
              {lib.quizzes.map((x) => <option key={x.id} value={x.id}>{x.name}{x.id === lib.active ? ' · wird gespielt' : ''}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: '2 1 240px' }}>
            <label htmlFor="quizname">Name</label>
            <input id="quizname" className="input" disabled={locked} maxLength={60} style={{ fontWeight: 700 }} value={draft.name} onChange={(e) => edit((d) => { d.name = e.target.value; })} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-ghost" disabled={dirty} onClick={() => create()}>+ Neues Quiz</button>
            <button className="btn btn-ghost" disabled={dirty} onClick={() => create(draft.id)}>Duplizieren</button>
            {!isActive && (confirmDel
              ? <button className="btn btn-danger" onClick={() => { setConfirmDel(false); remove(); }}>Wirklich löschen?</button>
              : <button className="btn btn-danger" onClick={() => setConfirmDel(true)}>Löschen</button>)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            <span className="label" style={{ fontSize: 14 }}>Ablauf pro Frage</span>
            <span className="muted">Countdown 3 s</span>
            {[['answerSec', 'Antwortzeit max.'], ['revealSec', 'Auflösung'], ['boardSec', 'Rangliste']].map(([k, l]) => (
              <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>{l}
                <input type="number" min="3" max="120" className="input" disabled={locked} style={{ width: 72, height: 40, textAlign: 'center' }} value={draft.settings[k]} onChange={num(k)} /> s</label>
            ))}
          </div>
          {isActive
            ? <span className="badge">Wird gespielt</span>
            : <button className="btn btn-primary" disabled={dirty || running} title={running ? 'Erst nach dem Spiel' : dirty ? 'Erst speichern' : undefined} onClick={activate}>Dieses Quiz spielen</button>}
        </div>
        {locked && <div className="lockbar" role="status">
          <span><b>Wird gerade gespielt, Bearbeitung gesperrt.</b> Ansehen und Vorschau gehen weiter. Bearbeiten geht wieder, sobald das Spiel zurück in der Lobby ist.</span>
          <button className="btn btn-ghost" onClick={() => create(dirty ? null : draft.id, dirty ? draft : null)}>{dirty ? 'Änderungen als Kopie sichern' : 'Kopie zum Bearbeiten anlegen'}</button>
        </div>}
        <span className="muted" style={{ fontSize: 14 }}>Haben alle geantwortet, kommt die Auflösung sofort. Fragen ohne Text werden übersprungen.{dirty ? ' Zum Wechseln des Quiz erst speichern.' : ''}</span>
      </section>

      <aside className="card">
        {draft.topics.map((t, ti) => (
          <div key={ti} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span style={{ fontWeight: 800 }}>{t.name || 'Ohne Thema'}</span>
              <span className="muted" style={{ fontSize: 13 }}>{t.questions.length} {t.questions.length === 1 ? 'Frage' : 'Fragen'}</span>
            </div>
            {t.questions.map((x, qi) => (
              <button key={qi} className="qbtn" aria-current={sel.t === ti && sel.q === qi} onClick={() => setSel({ t: ti, q: qi })}>{qi + 1}. {x.text || 'Ohne Text'}</button>
            ))}
            {!locked && <button className="qbtn" style={{ background: 'transparent', border: '1px dashed #3a4252', color: 'var(--mute)', fontWeight: 600 }}
              onClick={() => { edit((d) => d.topics[ti].questions.push(blankQ())); setSel({ t: ti, q: t.questions.length }); }}>+ Frage</button>}
          </div>
        ))}
        {!locked && <button className="btn btn-ghost" onClick={() => { edit((d) => d.topics.push({ name: 'Neues Thema', questions: [blankQ()] })); setSel({ t: draft.topics.length, q: 0 }); }}>+ Neues Thema</button>}
      </aside>

      <main className="card">
        <fieldset className="plain" disabled={locked}>
        {topic ? <>
          <div className="field">
            <label htmlFor="topic">Thema dieser Runde</label>
            <div style={{ display: 'flex', gap: 10 }}>
              <input id="topic" className="input" style={{ flex: 1, fontWeight: 700 }} value={topic.name} onChange={(e) => edit((d) => { d.topics[sel.t].name = e.target.value; })} />
              <button className="btn btn-danger" onClick={() => { edit((d) => d.topics.splice(sel.t, 1)); setSel({ t: Math.max(0, sel.t - 1), q: 0 }); }}>Thema löschen</button>
            </div>
          </div>
          {q ? <>
            <div className="field">
              <label htmlFor="qtext">Frage</label>
              <textarea id="qtext" className="input" rows={2} maxLength={200} style={{ fontSize: 20, fontWeight: 700 }} value={q.text}
                onChange={(e) => edit((d) => { d.topics[sel.t].questions[sel.q].text = e.target.value; })} />
            </div>
            <div className="field">
              <span className="label">Antworten · der Haken markiert die richtige</span>
              <div className="grid2">
                {q.answers.map((a, k) => (
                  <div key={k} className="ansrow">
                    <span className="tile" style={{ background: COLORS[k] }}>{LETTERS[k]}</span>
                    <input aria-label={`Antwort ${LETTERS[k]}`} maxLength={80} value={a} style={{ flex: 1, height: 44, border: 0, background: 'transparent', fontSize: 16, fontWeight: 600 }}
                      onChange={(e) => edit((d) => { d.topics[sel.t].questions[sel.q].answers[k] = e.target.value; })} />
                    <button className="check" aria-pressed={q.correct === k} aria-label={`Antwort ${LETTERS[k]} als richtig markieren`}
                      onClick={() => edit((d) => { d.topics[sel.t].questions[sel.q].correct = k; })}><Icon d="M4 12.5l5 5L20 6" /></button>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button className="btn btn-ghost" disabled={sel.q === 0} onClick={() => { edit((d) => { const a = d.topics[sel.t].questions; [a[sel.q - 1], a[sel.q]] = [a[sel.q], a[sel.q - 1]]; }); setSel({ ...sel, q: sel.q - 1 }); }}>Nach oben</button>
              <button className="btn btn-ghost" disabled={sel.q >= topic.questions.length - 1} onClick={() => { edit((d) => { const a = d.topics[sel.t].questions; [a[sel.q + 1], a[sel.q]] = [a[sel.q], a[sel.q + 1]]; }); setSel({ ...sel, q: sel.q + 1 }); }}>Nach unten</button>
              {draft.topics.length > 1 && (
                <select className="input" aria-label="Frage in ein anderes Thema verschieben" value="" style={{ height: 44, borderRadius: 999, width: 'auto', maxWidth: 260, fontWeight: 700 }}
                  onChange={(e) => { const to = Number(e.target.value); if (Number.isNaN(to)) return; edit((d) => { const [m] = d.topics[sel.t].questions.splice(sel.q, 1); d.topics[to].questions.push(m); }); setSel({ t: to, q: draft.topics[to].questions.length }); }}>
                  <option value="" disabled>Verschieben nach …</option>
                  {draft.topics.map((t, ti) => ti !== sel.t && <option key={ti} value={ti}>{t.name || 'Ohne Thema'}</option>)}
                </select>
              )}
              <button className="btn btn-danger" onClick={() => { edit((d) => d.topics[sel.t].questions.splice(sel.q, 1)); setSel({ ...sel, q: Math.max(0, sel.q - 1) }); }}>Frage löschen</button>
            </div>
          </> : <p className="muted">Dieses Thema hat noch keine Fragen.</p>}
        </> : <p className="muted">Lege links ein Thema an.</p>}
        </fieldset>

        {q && <section style={{ display: 'flex', flexDirection: 'column', gap: 14, borderTop: '1px solid var(--line)', paddingTop: 16 }} aria-label="Vorschau">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <h3 style={{ fontSize: 20 }}>Vorschau</h3>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="muted" style={{ fontSize: 14 }}>Richtig ist {LETTERS[q.correct]}{q.answers[q.correct] ? `: ${q.answers[q.correct]}` : ''}</span>
              <button className="btn btn-ghost" onClick={() => setReplay((n) => n + 1)}>Animation abspielen</button>
            </div>
          </div>
          {auth.previewKey && <PhoneQr url={`${location.origin}/vorschau?k=${auth.previewKey}`} />}
          <div key={`${sel.t}-${sel.q}-${replay}`} style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ flex: '999 1 480px', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span className="label">Beamer</span>
              <MiniStage><QuestionView q={pq} secs={draft.settings.answerSec} ratio={1} answered="0 von 42 haben geantwortet" /></MiniStage>
            </div>
            <div style={{ flex: '1 0 260px', maxWidth: 300, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span className="label">Handy</span>
              <div style={{ height: 560, borderRadius: 32, border: '8px solid #05070a', overflow: 'hidden' }}>
                <div className="phone" style={{ height: '100%' }}>
                  <div className="phone-top" style={{ paddingTop: 12 }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{draft.name}</span><span>Sam · 0</span></div>
                  <div className="phone-body" style={{ padding: 14 }}><PhoneAnswers q={pq} note={`Frage ${pq.qi + 1} von ${pq.n} · noch ${draft.settings.answerSec} s`} /></div>
                </div>
              </div>
            </div>
          </div>
          {long && <p className="err" style={{ margin: 0 }}>Achtung: Lange Texte können auf dem Beamer umbrechen oder zu eng werden. Prüfe die Vorschau.</p>}
        </section>}

        <div className="savebar">
          <span className={msg && !/^(Gespeichert|Kopie|Neues Quiz|Dieses Quiz wird)/.test(msg) ? 'err' : 'muted'} role="status">
            {msg || (locked ? 'Schreibgeschützt, solange das Spiel läuft.' : dirty ? 'Ungespeicherte Änderungen' : `${draft.name} · ${draft.topics.length} Themen · ${total} Fragen`)}
          </span>
          <button className="btn btn-primary" disabled={!dirty || locked} onClick={save}>Speichern</button>
        </div>
      </main>

    </div>
  );
}

export default function Host() {
  const auth = useHostAuth();
  const { connected } = useStore();
  const [tab, setTab] = useState('live');
  if (!auth.authed) return <Login title="Moderation" auth={auth} />;
  return (
    <div className="host">
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
          <h1 style={{ fontSize: 32 }}>Pub-Quiz</h1>
          <div className="tabs" role="tablist">
            <button className="tab" role="tab" aria-selected={tab === 'live'} onClick={() => setTab('live')}>Live</button>
            <button className="tab" role="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>Fragen</button>
          </div>
        </div>
        {!connected && <span className="err">Verbindung zum Server weg, verbinde neu …</span>}
      </header>
      {tab === 'live' ? <Live auth={auth} /> : <Editor auth={auth} />}
    </div>
  );
}
