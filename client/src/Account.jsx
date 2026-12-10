// Anmeldung per E-Mail-Link, Bestätigung, Einladung annehmen, Mandant anlegen oder wählen.
import { useEffect, useState } from 'react';
import { api, reloadAll } from './net.js';
import { LegalLinks } from './Legal.jsx';

const NEXT = 'quiz.next';
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* privat */ } };
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const safeNext = (p) => (p && /^\/(host|beamer)$/.test(p) ? p : '/host');

function Card({ title, children }) {
  return (
    <div style={{ minHeight: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="card" style={{ width: '100%', maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h1 style={{ fontSize: 30 }}>{title}</h1>
        {children}
        <LegalLinks />
      </div>
    </div>
  );
}

/** E-Mail eingeben, Link kommt per Mail. */
export function EmailLogin({ title }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    save(NEXT, location.pathname);
    const r = await api('POST', '/auth/request', { email });
    setBusy(false);
    if (r.ok) setSent(email.trim()); else setError(r.error || 'Hat nicht geklappt.');
  };
  if (sent) {
    return (
      <Card title="Schau in dein Postfach">
        <p style={{ margin: 0 }}>Wir haben einen Anmelde-Link an <b>{sent}</b> geschickt. Er gilt 15 Minuten.</p>
        <p className="muted" style={{ margin: 0 }}>Öffne ihn am besten auf diesem Gerät. Dieses Fenster lädt sich dann von selbst neu.</p>
        <button className="btn btn-ghost" onClick={() => setSent('')}>Andere Adresse</button>
      </Card>
    );
  }
  return (
    <Card title={title}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p className="muted" style={{ margin: 0 }}>Gib deine E-Mail-Adresse ein. Du bekommst einen Link zum Anmelden, ein Passwort brauchst du nicht. Neu hier? Dann legen wir dein Konto gleich mit an.</p>
        <div className="field">
          <label htmlFor="email">E-Mail-Adresse</label>
          <input id="email" className="input" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        {error && <p role="alert" className="err" style={{ margin: 0 }}>{error}</p>}
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Moment …' : 'Link schicken'}</button>
      </form>
    </Card>
  );
}

/** /login/bestaetigen?t=… — löst erst auf Klick ein, damit Link-Vorschauen den Link nicht verbrauchen. */
export function ConfirmLogin() {
  const [token] = useState(() => new URLSearchParams(location.search).get('t') || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(token ? '' : 'Der Link ist unvollständig.');
  const go = async () => {
    setBusy(true);
    const r = await api('POST', '/auth/verify', { token });
    if (!r.ok) { setBusy(false); return setError(r.error || 'Anmeldung fehlgeschlagen.'); }
    save('quiz.login', String(Date.now())); // andere Tabs laden neu
    location.replace(safeNext(load(NEXT)));
  };
  return (
    <Card title="Anmelden">
      {error ? <>
        <p role="alert" className="err" style={{ margin: 0 }}>{error}</p>
        <a className="btn btn-ghost" href="/host">Neuen Link anfordern</a>
      </> : <>
        <p style={{ margin: 0 }}>Ein Klick noch, dann bist du drin.</p>
        <button className="btn btn-primary" onClick={go} disabled={busy}>{busy ? 'Moment …' : 'Jetzt anmelden'}</button>
      </>}
    </Card>
  );
}

const ROLE = { owner: 'Owner', editor: 'Redaktion' };

/** /einladung?t=… */
export function AcceptInvite() {
  const [token] = useState(() => new URLSearchParams(location.search).get('t') || '');
  const [inv, setInv] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!token) { setError('Der Link ist unvollständig.'); return; }
    api('GET', `/invites/${encodeURIComponent(token)}`).then((r) => (r.ok ? setInv(r) : setError(r.error || 'Einladung nicht gefunden.')));
  }, [token]);
  const accept = async () => {
    setBusy(true);
    const r = await api('POST', '/invites/accept', { token });
    if (!r.ok) { setBusy(false); return setError(r.error || 'Hat nicht geklappt.'); }
    save('quiz.login', String(Date.now()));
    location.replace('/host');
  };
  return (
    <Card title="Einladung">
      {error ? <p role="alert" className="err" style={{ margin: 0 }}>{error}</p>
        : !inv ? <p className="muted" style={{ margin: 0 }}>Lade …</p>
          : <>
            <p style={{ margin: 0 }}>Du wurdest zu <b>{inv.tenantName}</b> eingeladen, als {ROLE[inv.role] || inv.role}.</p>
            <p className="muted" style={{ margin: 0 }}>Angemeldet wirst du als {inv.email}.</p>
            <button className="btn btn-primary" onClick={accept} disabled={busy}>{busy ? 'Moment …' : 'Einladung annehmen'}</button>
          </>}
    </Card>
  );
}

/** Angemeldet, aber kein Mandant gewählt: vorhandenen wählen oder neuen anlegen. */
export function TenantPicker() {
  const [me, setMe] = useState(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { api('GET', '/me').then((r) => (r.ok ? setMe(r) : setError(r.error || ''))); }, []);
  const done = (r) => { if (r.ok) reloadAll(); else { setBusy(false); setError(r.error || 'Hat nicht geklappt.'); } };
  const create = async (e) => { e.preventDefault(); setBusy(true); done(await api('POST', '/tenants', { name })); };
  const pick = async (id) => { setBusy(true); done(await api('POST', '/session/tenant', { tenantId: id })); };
  if (!me) return <Card title="Willkommen">{error ? <p className="err">{error}</p> : <p className="muted">Lade …</p>}</Card>;
  return (
    <Card title="Willkommen">
      <p className="muted" style={{ margin: 0 }}>Angemeldet als {me.user.email}</p>
      {me.tenants.length > 0 && <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <b>Weiter mit</b>
        {me.tenants.map((t) => <button key={t.id} className="btn btn-ghost" disabled={busy} onClick={() => pick(t.id)}>{t.name} · {ROLE[t.role]}</button>)}
      </div>}
      <form onSubmit={create} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <b>{me.tenants.length ? 'Oder neu anlegen' : 'Leg los: Wie heißt deine Firma oder dein Team?'}</b>
        <div className="field">
          <label htmlFor="tname">Name</label>
          <input id="tname" className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Firma GmbH" required />
        </div>
        {error && <p role="alert" className="err" style={{ margin: 0 }}>{error}</p>}
        <button className="btn btn-primary" disabled={busy}>Anlegen</button>
      </form>
      <LogoutButton />
    </Card>
  );
}

export function LogoutButton({ small }) {
  const out = async () => { await api('POST', '/auth/logout', {}); reloadAll(); };
  return <button className="btn btn-ghost" style={small ? { padding: '6px 12px', fontSize: 14 } : undefined} onClick={out}>Abmelden</button>;
}

/** Was statt Moderation/Beamer zu sehen ist, solange die Anmeldung nicht steht. */
export function AuthGate({ auth, title }) {
  if (auth.status === 'login') return <EmailLogin title={title} />;
  if (auth.status === 'tenant') return <TenantPicker />;
  return <Card title={title}>{auth.error ? <p className="err">{auth.error}</p> : <p className="muted" style={{ margin: 0 }}>Verbinde …</p>}</Card>;
}

/** Mandantenwechsel und neuer Mandant in der Kopfzeile der Moderation. */
export function TenantSwitch({ auth }) {
  const [tenants, setTenants] = useState(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [admin, setAdmin] = useState(false);
  useEffect(() => { api('GET', '/me').then((r) => { if (r.ok) { setTenants(r.tenants); setAdmin(!!r.admin); } }); }, [auth.tenant && auth.tenant.id]);
  const change = async (id) => {
    if (id === '+') { setAdding(true); return; }
    const r = await api('POST', '/session/tenant', { tenantId: id });
    if (r.ok) reloadAll(); else setError(r.error || 'Hat nicht geklappt.');
  };
  const create = async (e) => {
    e.preventDefault();
    const r = await api('POST', '/tenants', { name });
    if (r.ok) reloadAll(); else setError(r.error || 'Hat nicht geklappt.');
  };
  if (!auth.tenant) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      {adding
        ? <form onSubmit={create} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input className="input" aria-label="Name des neuen Mandanten" placeholder="Name des neuen Mandanten" maxLength={60} autoFocus value={name} onChange={(e) => setName(e.target.value)} required style={{ width: 220 }} />
          <button className="btn btn-primary" style={{ padding: '6px 12px', fontSize: 14 }}>Anlegen</button>
          <button type="button" className="btn btn-ghost" style={{ padding: '6px 12px', fontSize: 14 }} onClick={() => { setAdding(false); setError(''); }}>Abbrechen</button>
        </form>
        : <select className="input" aria-label="Mandant" style={{ width: 'auto', fontWeight: 700 }} value={auth.tenant.id} onChange={(e) => change(e.target.value)}>
          {(tenants || [auth.tenant]).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          <option value="+">+ Neuer Mandant …</option>
        </select>}
      {error && <span className="err" role="alert">{error}</span>}
      <span className="muted" style={{ fontSize: 14 }}>{auth.user && auth.user.email} · {ROLE[auth.role] || ''}</span>
      {admin && <a className="btn btn-ghost" style={{ padding: '6px 12px', fontSize: 14 }} href="/admin">Betreiber</a>}
      <LogoutButton small />
    </div>
  );
}
