// Tägliche Sicherung der Datenbank in DATA_DIR/backups (Online-Backup von SQLite, läuft bei laufendem Server).
// Es bleiben die letzten KEEP Sicherungen liegen.
import fs from 'node:fs';
import path from 'node:path';
import { backup } from 'node:sqlite';

const KEEP = 7;

export async function backupNow(store, { keep = KEEP, now = new Date() } = {}) {
  if (store.dir === ':memory:') return null;
  const dir = path.join(store.dir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `pubquiz-${now.toISOString().slice(0, 10)}.db`);
  const tmp = file + '.tmp';
  await backup(store.db, tmp);
  fs.renameSync(tmp, file);
  const old = fs.readdirSync(dir).filter((f) => /^pubquiz-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

/** Sichert beim Start, falls es für heute noch keine Sicherung gibt, und prüft dann alle paar Stunden. */
export function scheduleBackups(store) {
  if (store.dir === ':memory:') return;
  const run = async () => {
    const today = path.join(store.dir, 'backups', `pubquiz-${new Date().toISOString().slice(0, 10)}.db`);
    if (fs.existsSync(today)) return;
    try { console.log('[backup]', await backupNow(store)); } catch (e) { console.error('[backup] fehlgeschlagen:', e.message); }
  };
  run();
  setInterval(run, 3 * 60 * 60 * 1000).unref();
}
