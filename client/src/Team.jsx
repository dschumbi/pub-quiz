// Team und Einstellungen: Mitglieder, Einladungen, Mandant, Beamer-Link, eigenes Konto.
// Owner verwalten alles, die Redaktion sieht das Team und kann sich selbst austragen.
import { useEffect, useState } from 'react';
import { api, reloadAll } from './net.js';

export const ROLE = { owner: 'Owner', editor: 'Redaktion' };
const sec = { display: 'flex', flexDirection: 'column', gap: 12 };
const row = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' };
const small = { padding: '6px 12px', fontSize: 14 };

function Status({ msg }) {
  if (!msg) return null;
  return <p role={msg.err ? 'alert' : 'status'} className={msg.err ? 'err' : 'muted'} style={{ margin: 0 }}>{msg.text}</p>;
}

/** Zweistufiger Knopf statt Browser-Dialog: erst fragen, dann ausführen. */
function Confirm({ label, yes, question, onYes, busy }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button className="btn btn-danger" style={small} onClick={() => setAsk(true)}>{label}</button>;
  return (
    <span style={row}>
      <span>{question}</span>
      <button className="btn btn-danger" style={small} disabled={busy} onClick={onYes}>{yes || 'Ja'}</button>
      <button className="btn btn-ghost" style={small} onClick={() => setAsk(false)}>Abbrechen</button>
    </span>
  );
}

export function BeamerLink({ beamerKey }) {
  const [copied, setCopied] = useState(false);
  if (!beamerKey) return null;
  const url = `${location.origin}/beamer?k=${beamerKey}`;
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* egal */ } };
  return (
    <span style={row}>
      <a className="btn btn-ghost" href={url} target="_blank" onClick={(e) => {
        // als eigenes Fenster öffnen (fürs Verschieben auf den Beamer); ist das Popup blockiert, normal als Tab
        const w = window.open(url, 'quiz-beamer', 'popup,width=1280,height=720');
        if (w) { e.preventDefault(); w.focus(); }
      }}>Beamer-Ansicht öffnen</a>
      <button className="btn btn-ghost" style={small} onClick={copy}>{copied ? 'Kopiert' : 'Beamer-Link kopieren'}</button>
    </span>
  );
}

/** Beamer-Schlüssel des aktuellen Mandanten laden. */
export function useBeamerKeyOf(tenantId) {
  const [key, setKey] = useState('');
  useEffect(() => { api('GET', '/tenant/beamer').then((r) => r.ok && setKey(r.key)); }, [tenantId]);
  return [key, setKey];
}

export default function Team({ auth }) {
  const owner = auth.role === 'owner';
  const me = auth.user;
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('editor');
  const [tname, setTname] = useState(auth.tenant ? auth.tenant.name : '');
  const [uname, setUname] = useState(me ? me.name : '');
  const [beamerKey, setBeamerKey] = useBeamerKeyOf(auth.tenant && auth.tenant.id);

  const load = () => api('GET', '/tenant/members').then((r) => (r.ok ? setData(r) : setMsg({ err: true, text: r.error })));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Führt einen Aufruf aus und meldet Erfolg oder Fehler
  const run = async (p, ok, after) => {
    setBusy(true); setMsg(null);
    const r = await p;
    setBusy(false);
    if (!r.ok) { setMsg({ err: true, text: r.error || 'Hat nicht geklappt.' }); return null; }
    if (ok) setMsg({ text: ok });
    if (after) after(r);
    return r;
  };

  const invite = async (e) => {
    e.preventDefault();
    const r = await run(api('POST', '/tenant/invites', { email, role }), `Einladung an ${email.trim()} ist raus.`);
    if (r) { setEmail(''); setData((d) => ({ ...d, invites: r.invites })); }
  };
  const revoke = (id) => run(api('DELETE', `/tenant/invites/${encodeURIComponent(id)}`), 'Einladung zurückgezogen.', (r) => setData((d) => ({ ...d, invites: r.invites })));
  const setMemberRole = (id, r2) => run(api('PATCH', `/tenant/members/${id}`, { role: r2 }), 'Rolle geändert.', (r) => setData((d) => ({ ...d, members: r.members })));
  const remove = (id) => run(api('DELETE', `/tenant/members/${id}`, {}), 'Entfernt.', (r) => setData((d) => ({ ...d, members: r.members })));
  const leave = () => run(api('DELETE', `/tenant/members/${me.id}`, {}), null, reloadAll);
  const renameTenant = (e) => { e.preventDefault(); run(api('PATCH', '/tenant', { name: tname }), null, reloadAll); };
  const deleteTenant = () => run(api('DELETE', '/tenant', {}), null, reloadAll);
  const rename = (e) => { e.preventDefault(); run(api('PATCH', '/me', { name: uname }), 'Gespeichert.'); };
  const deleteMe = () => run(api('DELETE', '/me', {}), null, reloadAll);
  const rotate = () => run(api('POST', '/tenant/beamer', {}), 'Neuer Beamer-Link erzeugt. Der alte geht nicht mehr.', (r) => setBeamerKey(r.key));

  return (
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', alignItems: 'start' }}>
      {msg && <div style={{ gridColumn: '1 / -1' }}><Status msg={msg} /></div>}
      <section className="card" style={sec}>
        <h2 style={{ fontSize: 22 }}>Team von {auth.tenant && auth.tenant.name}</h2>
        {!data ? <p className="muted">Lade …</p> : data.members.map((m) => (
          <div key={m.id} style={{ ...row, justifyContent: 'space-between', borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <span style={{ display: 'flex', flexDirection: 'column' }}>
              <b>{m.name || m.email}{m.id === me.id && ' (du)'}</b>
              {m.name && <span className="muted" style={{ fontSize: 14 }}>{m.email}</span>}
            </span>
            <span style={row}>
              {owner && m.id !== me.id
                ? <select className="input" aria-label={`Rolle von ${m.email}`} style={{ width: 'auto', ...small }} value={m.role} disabled={busy} onChange={(e) => setMemberRole(m.id, e.target.value)}>
                  <option value="owner">Owner</option><option value="editor">Redaktion</option>
                </select>
                : <span className="muted">{ROLE[m.role]}</span>}
              {owner && m.id !== me.id && <Confirm label="Entfernen" yes="Ja, entfernen" question={`${m.email} entfernen?`} busy={busy} onYes={() => remove(m.id)} />}
            </span>
          </div>
        ))}
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>Owner verwalten Team und Einstellungen. Die Redaktion baut Quizze und moderiert.</p>
      </section>

      {owner && <section className="card" style={sec}>
        <h2 style={{ fontSize: 22 }}>Jemanden einladen</h2>
        <form onSubmit={invite} style={sec}>
          <div className="field">
            <label htmlFor="inv-email">E-Mail-Adresse</label>
            <input id="inv-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="inv-role">Rolle</label>
            <select id="inv-role" className="input" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="editor">Redaktion: Quizze bauen und moderieren</option>
              <option value="owner">Owner: dazu Team und Einstellungen</option>
            </select>
          </div>
          <button className="btn btn-primary" disabled={busy}>Einladung schicken</button>
        </form>
        {data && data.invites.length > 0 && <>
          <b>Offene Einladungen</b>
          {data.invites.map((i) => (
            <div key={i.id} style={{ ...row, justifyContent: 'space-between' }}>
              <span>{i.email} · {ROLE[i.role]} <span className="muted" style={{ fontSize: 14 }}>bis {new Date(i.expiresAt).toLocaleDateString('de-DE')}</span></span>
              <button className="btn btn-ghost" style={small} disabled={busy} onClick={() => revoke(i.id)}>Zurückziehen</button>
            </div>
          ))}
        </>}
      </section>}

      <section className="card" style={sec}>
        <h2 style={{ fontSize: 22 }}>Beamer</h2>
        <p className="muted" style={{ margin: 0 }}>Mit diesem Link zeigt jeder Rechner die Beamer-Ansicht, ohne Anmeldung. Steuern kann man damit nichts. Gib ihn nur an Leute, die den Beamer bedienen.</p>
        <BeamerLink beamerKey={beamerKey} />
        {owner && <Confirm label="Neuen Link erzeugen" yes="Ja, neu erzeugen" question="Der alte Link geht dann nicht mehr." busy={busy} onYes={rotate} />}
      </section>

      {owner && <section className="card" style={sec}>
        <h2 style={{ fontSize: 22 }}>Mandant</h2>
        <form onSubmit={renameTenant} style={{ ...row, alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: 1, minWidth: 180 }}>
            <label htmlFor="t-name">Name</label>
            <input id="t-name" className="input" maxLength={60} value={tname} onChange={(e) => setTname(e.target.value)} required />
          </div>
          <button className="btn btn-ghost" disabled={busy || !tname.trim() || tname === (auth.tenant && auth.tenant.name)}>Umbenennen</button>
        </form>
        <Confirm label="Mandant löschen" yes="Ja, löschen" question="Alle Quizze dieses Mandanten sind dann weg." busy={busy} onYes={deleteTenant} />
      </section>}

      <section className="card" style={sec}>
        <h2 style={{ fontSize: 22 }}>Mein Konto</h2>
        <span className="muted">{me.email}</span>
        <form onSubmit={rename} style={{ ...row, alignItems: 'flex-end' }}>
          <div className="field" style={{ flex: 1, minWidth: 180 }}>
            <label htmlFor="u-name">Anzeigename (steht in Einladungen)</label>
            <input id="u-name" className="input" maxLength={60} value={uname} onChange={(e) => setUname(e.target.value)} />
          </div>
          <button className="btn btn-ghost" disabled={busy}>Speichern</button>
        </form>
        <span style={row}>
          <Confirm label="Austreten" yes="Ja, austreten" question={`Aus „${auth.tenant && auth.tenant.name}“ austreten?`} busy={busy} onYes={leave} />
          <Confirm label="Konto löschen" yes="Ja, Konto löschen" question="Endgültig? Mandanten, in denen du allein bist, verschwinden mit." busy={busy} onYes={deleteMe} />
        </span>
      </section>
    </div>
  );
}
