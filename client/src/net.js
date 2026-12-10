// Verbindung zum Server und ein kleiner Store für den Spielstand.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';

export const socket = io({ transports: ['websocket', 'polling'] });

const store = { state: null, me: null, host: null, connected: false };
let offset = 0; // Serverzeit minus eigene Uhr
const subs = new Set();
const notify = () => subs.forEach((f) => f());
const set = (k, v) => { store[k] = v; snapshot = { ...store }; notify(); };
let snapshot = { ...store };

socket.on('state', (s) => { offset = s.serverNow - Date.now(); set('state', s); });
socket.on('me', (m) => set('me', m));
socket.on('host', (h) => set('host', h));
socket.on('connect', () => set('connected', true));
socket.on('disconnect', () => set('connected', false));

export function useStore() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => snapshot);
}

/** Verbleibende Millisekunden der aktuellen Phase, alle 100 ms neu. */
export function useRemaining(state) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((x) => x + 1), 100); return () => clearInterval(id); }, []);
  if (!state || !state.endsAt) return 0;
  if (state.paused) return state.remaining;
  return Math.max(0, state.endsAt - (Date.now() + offset));
}

export const call = (event, data) => new Promise((resolve) => {
  socket.timeout(8000).emit(event, data, (err, res) => resolve(err ? { ok: false, error: 'Keine Antwort vom Server.' } : res));
});

export const fmt = (n) => Number(n || 0).toLocaleString('de-DE');
export const LETTERS = ['A', 'B', 'C', 'D'];
export const COLORS = ['#ff6b4a', '#ffc531', '#4cb6ff', '#59d499'];

/** JSON-Aufruf an die Konto-API; liefert immer ein Objekt mit ok und ggf. error. */
export async function api(method, path, body) {
  try {
    const res = await fetch('/api' + path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const j = await res.json().catch(() => ({ ok: false, error: 'Keine Antwort vom Server.' }));
    return { status: res.status, ...j };
  } catch {
    return { ok: false, error: 'Keine Verbindung zum Server.' };
  }
}

/** Nach Login oder Mandantenwechsel neu laden: die Socket-Verbindung nimmt das Cookie nur beim Aufbau mit. */
export const LOGIN_SIGNAL = 'quiz.login';
export const reloadAll = () => { try { localStorage.setItem(LOGIN_SIGNAL, String(Date.now())); } catch { /* privat */ } location.reload(); };

/**
 * Anmeldung für Moderation und Beamer über die Sitzung (Cookie).
 * status: 'loading' | 'login' (nicht angemeldet) | 'tenant' (angemeldet, kein Mandant gewählt) | 'ok'
 */
export function useHostAuth() {
  const [a, setA] = useState({ status: 'loading', library: null, previewKey: '', user: null, role: null, tenant: null, error: '' });
  useEffect(() => {
    const auth = async () => {
      const res = await call('host:auth');
      if (res.ok) setA({ status: 'ok', library: res.library, previewKey: res.previewKey || '', user: res.user, role: res.role, tenant: res.tenant, error: '' });
      else setA((x) => ({ ...x, status: res.tenant ? 'tenant' : 'login', error: res.login || res.tenant ? '' : res.error || '' }));
    };
    const onLibrary = (l) => setA((x) => ({ ...x, library: l }));
    // In einem anderen Tab angemeldet (Link aus der Mail): hier neu laden, damit die Verbindung das Cookie hat
    const onStorage = (e) => { if (e.key === LOGIN_SIGNAL) location.reload(); };
    socket.on('connect', auth);
    socket.on('auth:changed', auth);
    socket.on('library', onLibrary);
    window.addEventListener('storage', onStorage);
    if (socket.connected) auth();
    return () => { socket.off('connect', auth); socket.off('auth:changed', auth); socket.off('library', onLibrary); window.removeEventListener('storage', onStorage); };
  }, []);
  return { ...a, authed: a.status === 'ok' };
}

/** Beamer über den geheimen Link (/beamer?k=…): nur Anzeige, keine Anmeldung nötig. */
export function useBeamerKey(k) {
  const [a, setA] = useState({ status: 'loading', error: '', tenantName: '' });
  useEffect(() => {
    const watch = async () => {
      const res = await call('beamer:watch', { k });
      setA(res.ok ? { status: 'ok', error: '', tenantName: res.tenant } : { status: 'error', error: res.error || 'Beamer-Link ungültig.', tenantName: '' });
    };
    socket.on('connect', watch);
    socket.on('auth:changed', watch);
    if (socket.connected) watch();
    return () => { socket.off('connect', watch); socket.off('auth:changed', watch); };
  }, [k]);
  return { ...a, authed: a.status === 'ok' };
}
