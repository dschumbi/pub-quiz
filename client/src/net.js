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

const PW = 'quiz.pw';
/** Anmeldung für Moderation und Beamer. Das Passwort bleibt nur in diesem Tab gespeichert. */
export function useHostAuth() {
  const [authed, setAuthed] = useState(false);
  const [library, setLibrary] = useState(null);
  const [error, setError] = useState('');
  const [previewKey, setPreviewKey] = useState('');
  useEffect(() => {
    const auth = async () => {
      let pw = null;
      try { pw = sessionStorage.getItem(PW); } catch { /* privat */ }
      if (!pw) return;
      const res = await call('host:auth', { password: pw });
      if (res.ok) { setAuthed(true); setLibrary(res.library); setPreviewKey(res.previewKey || ''); } else { setAuthed(false); setError(res.error || ''); }
    };
    const onLibrary = (l) => setLibrary(l);
    socket.on('connect', auth);
    socket.on('library', onLibrary);
    if (socket.connected) auth();
    return () => { socket.off('connect', auth); socket.off('library', onLibrary); };
  }, []);
  const login = async (password) => {
    setError('');
    const res = await call('host:auth', { password });
    if (!res.ok) { setError(res.error || 'Anmeldung fehlgeschlagen.'); return; }
    try { sessionStorage.setItem(PW, password); } catch { /* privat */ }
    setAuthed(true); setLibrary(res.library); setPreviewKey(res.previewKey || '');
  };
  return { authed, library, error, login, previewKey };
}
