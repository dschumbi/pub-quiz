// Betreiber-Seite (/admin): alle Mandanten, laufende Spiele, Sperren und Löschen. Nur für ADMIN_EMAILS.
import { useEffect, useState } from 'react';
import { api } from './net.js';
import { EmailLogin } from './Account.jsx';

const date = (ms) => (ms ? new Date(ms).toLocaleDateString('de-DE') : '–');
const small = { padding: '6px 12px', fontSize: 14 };
const PHASE = { lobby: 'Lobby', count: 'läuft', question: 'läuft', reveal: 'läuft', board: 'läuft', final: 'Siegerehrung' };

export default function Admin() {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState(0);
  const [msg, setMsg] = useState('');
  const [ask, setAsk] = useState('');
  const [filter, setFilter] = useState('');

  const load = async () => {
    const r = await api('GET', '/admin/overview');
    setStatus(r.status || 0);
    if (r.ok) setData(r);
  };
  useEffect(() => { load(); const id = setInterval(load, 15000); return () => clearInterval(id); }, []);

  const act = async (p, ok) => {
    setMsg(''); setAsk('');
    const r = await p;
    setMsg(r.ok ? ok : r.error || 'Hat nicht geklappt.');
    load();
  };

  if (status === 401) return <EmailLogin title="Betreiber" />;
  if (status === 403) return <div className="center" style={{ padding: 20 }}><h2>Nur für den Betreiber</h2><p className="muted">Dein Konto steht nicht in ADMIN_EMAILS.</p></div>;
  if (!data) return <div className="center"><p className="muted">Lade …</p></div>;

  const f = filter.trim().toLowerCase();
  const rows = data.tenants.filter((t) => !f || t.name.toLowerCase().includes(f) || String(t.owners || '').toLowerCase().includes(f));
  return (
    <div className="host" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <h1 style={{ fontSize: 32 }}>Betreiber</h1>
        <a className="btn btn-ghost" style={small} href="/host">Zur Moderation</a>
      </header>
      <section style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {[['Mandanten', data.tenants.length], ['Konten', data.users], ['neu in 7 Tagen', data.newUsers7d], ['Sitzungen', data.sessions],
          ['Spiele im Speicher', data.games.games], ['laufen gerade', data.games.running], ['Handys', data.games.players]].map(([k, v]) => (
          <div key={k} className="card" style={{ minWidth: 130 }}><div className="display" style={{ fontSize: 30 }}>{v}</div><div className="muted" style={{ fontSize: 14 }}>{k}</div></div>
        ))}
      </section>
      {msg && <p role="status" className="muted" style={{ margin: 0 }}>{msg}</p>}
      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, overflowX: 'auto' }}>
        <input className="input" aria-label="Mandanten filtern" placeholder="Filtern nach Name oder Owner …" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 360 }} />
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr style={{ textAlign: 'left' }} className="muted">
              {['Mandant', 'Owner', 'Leute', 'Quizze', 'angelegt', 'letzter Login', 'Spiel', ''].map((h) => <th key={h} style={{ padding: '6px 8px', fontWeight: 600 }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} style={{ borderTop: '1px solid var(--line)', opacity: t.blockedAt ? 0.6 : 1 }}>
                <td style={{ padding: '8px' }}><b>{t.name}</b>{t.blockedAt && <span className="err"> · gesperrt</span>}</td>
                <td style={{ padding: '8px', overflowWrap: 'anywhere' }}>{t.owners || '–'}</td>
                <td style={{ padding: '8px' }}>{t.members}</td>
                <td style={{ padding: '8px' }}>{t.quizzes}</td>
                <td style={{ padding: '8px' }}>{date(t.createdAt)}</td>
                <td style={{ padding: '8px' }}>{date(t.lastLogin)}</td>
                <td style={{ padding: '8px' }}>{t.live ? `${PHASE[t.live.phase] || t.live.phase} · ${t.live.online}/${t.live.players}` : '–'}</td>
                <td style={{ padding: '8px', whiteSpace: 'nowrap' }}>
                  {ask === t.id
                    ? <>
                      <button className="btn btn-danger" style={small} onClick={() => act(t.blockedAt ? api('DELETE', `/admin/tenants/${t.id}`, {}) : api('POST', `/admin/tenants/${t.id}/block`, { blocked: true }), t.blockedAt ? `„${t.name}“ gelöscht.` : `„${t.name}“ gesperrt.`)}>
                        {t.blockedAt ? 'Ja, endgültig löschen' : 'Ja, sperren'}
                      </button>{' '}
                      <button className="btn btn-ghost" style={small} onClick={() => setAsk('')}>Abbrechen</button>
                    </>
                    : t.blockedAt
                      ? <>
                        <button className="btn btn-ghost" style={small} onClick={() => act(api('POST', `/admin/tenants/${t.id}/block`, { blocked: false }), `„${t.name}“ entsperrt.`)}>Entsperren</button>{' '}
                        <button className="btn btn-danger" style={small} onClick={() => setAsk(t.id)}>Löschen</button>
                      </>
                      : <button className="btn btn-danger" style={small} onClick={() => setAsk(t.id)}>Sperren</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>Sperren beendet sofort Spiel, Moderation und Beamer des Mandanten; die Daten bleiben. Löschen geht nur bei gesperrten Mandanten und ist endgültig (Backups halten 7 Tage).</p>
      </section>
    </div>
  );
}
