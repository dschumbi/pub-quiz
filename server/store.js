// Alle Quizze in einer JSON-Datei im Datenordner (in Coolify ein persistentes Volume).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const DIR = process.env.DATA_DIR || path.resolve('data');
const FILE = path.join(DIR, 'quizzes.json');
const OLD_FILE = path.join(DIR, 'quiz.json'); // Stand vor mehreren Quizzen

export const newId = () => crypto.randomBytes(6).toString('base64url');

export const DEFAULT_QUIZ = {
  name: 'Beispiel-Quiz',
  settings: { answerSec: 20, revealSec: 30, boardSec: 30 },
  topics: [
    { name: 'Allgemeinwissen', questions: [
      { text: 'In welchem Jahr fiel die Berliner Mauer?', answers: ['1987', '1989', '1990', '1991'], correct: 1 },
      { text: 'Wie viele Spieler:innen pro Team stehen beim Fußball auf dem Feld?', answers: ['9', '10', '11', '12'], correct: 2 }
    ] },
    { name: 'Bier & Kneipe', questions: [
      { text: 'Wie viel Bier passt in eine Maß?', answers: ['0,5 Liter', '0,75 Liter', '1 Liter', '1,5 Liter'], correct: 2 },
      { text: 'Wo wurde das Pub-Quiz erfunden?', answers: ['Irland', 'Großbritannien', 'USA', 'Australien'], correct: 1 }
    ] },
    { name: 'Geografie', questions: [
      { text: 'Welches Land hat die meisten Zeitzonen?', answers: ['Frankreich', 'USA', 'Russland', 'China'], correct: 0 },
      { text: 'Was ist die Hauptstadt von Australien?', answers: ['Sydney', 'Melbourne', 'Canberra', 'Perth'], correct: 2 }
    ] }
  ]
};

const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);
const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** Bringt beliebige Eingaben in eine gültige Quiz-Form. */
export function sanitizeQuiz(q) {
  const s = (q && q.settings) || {};
  const topics = Array.isArray(q && q.topics) ? q.topics.slice(0, 30) : [];
  return {
    id: q && typeof q.id === 'string' && /^[\w-]{4,24}$/.test(q.id) ? q.id : newId(),
    name: str(q && q.name, 60).trim() || 'Ohne Namen',
    settings: {
      answerSec: int(s.answerSec, 5, 120, 20),
      revealSec: int(s.revealSec, 3, 120, 30),
      boardSec: int(s.boardSec, 3, 120, 30)
    },
    topics: topics.map((t) => ({
      name: str(t && t.name, 60) || 'Ohne Thema',
      questions: (Array.isArray(t && t.questions) ? t.questions.slice(0, 50) : []).map((x) => ({
        text: str(x && x.text, 200),
        answers: [0, 1, 2, 3].map((k) => str(x && Array.isArray(x.answers) ? x.answers[k] : '', 80)),
        correct: int(x && x.correct, 0, 3, 0)
      }))
    }))
  };
}

const readJson = async (f) => JSON.parse(await fs.readFile(f, 'utf8'));

/** Bringt die Bibliothek in Form: mindestens ein Quiz, eindeutige IDs, gültiges aktives Quiz. */
export function sanitizeLibrary(lib) {
  const seen = new Set();
  const quizzes = (Array.isArray(lib && lib.quizzes) ? lib.quizzes.slice(0, 100) : []).map(sanitizeQuiz)
    .map((q) => { while (seen.has(q.id)) q.id = newId(); seen.add(q.id); return q; });
  if (!quizzes.length) quizzes.push(sanitizeQuiz(DEFAULT_QUIZ));
  const active = quizzes.some((q) => q.id === (lib && lib.active)) ? lib.active : quizzes[0].id;
  return { active, quizzes };
}

export async function loadLibrary() {
  try {
    return sanitizeLibrary(await readJson(FILE));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[store] quizzes.json nicht lesbar:', e.message);
  }
  try {
    const old = sanitizeQuiz({ name: 'Mein Quiz', ...(await readJson(OLD_FILE)) });
    console.log('[store] quiz.json übernommen als „Mein Quiz“');
    return sanitizeLibrary({ active: old.id, quizzes: [old] });
  } catch {
    return sanitizeLibrary({});
  }
}

export async function saveLibrary(lib) {
  await fs.mkdir(DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(lib, null, 2));
  await fs.rename(tmp, FILE);
}
