// Ear-training progress: per-level history, streak, best, current level.
// Persisted in localStorage under 'jcl-ear-v1'; works without storage.
import { LEVELS } from './drills.js';

const KEY = 'jcl-ear-v1';
export const HISTORY = 20;
export const UNLOCK_AT = 0.8;

/** @typedef {{history:boolean[], correct:number, total:number}} LevelStats */
/** @typedef {{levels:Record<string,LevelStats>, streak:number, best:number, current:string}} State */

const fresh = () => ({ levels: {}, streak: 0, best: 0, current: 'L1' });
const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

function sanitize(raw) {
  const s = fresh();
  if (!raw || typeof raw !== 'object') return s;
  for (const { id } of LEVELS) {
    const l = raw.levels?.[id];
    if (!l || !Array.isArray(l.history)) continue;
    s.levels[id] = {
      history: l.history.filter((h) => typeof h === 'boolean').slice(-HISTORY),
      correct: count(l.correct),
      total: count(l.total),
    };
  }
  s.streak = count(raw.streak);
  s.best = Math.max(count(raw.best), s.streak);
  s.current = LEVELS.some((l) => l.id === raw.current) ? raw.current : 'L1';
  return s;
}

function save(state) {
  try {
    globalThis.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* no storage: progress lasts until the page closes */
  }
}

/** @returns {State} */
function load() {
  try {
    const text = globalThis.localStorage.getItem(KEY);
    return text ? sanitize(JSON.parse(text)) : fresh();
  } catch {
    return fresh();
  }
}

/** Share of correct answers in the last 20 (null with no answers). */
export function recentAccuracy(state, levelId) {
  const h = state.levels[levelId]?.history ?? [];
  return h.length ? h.filter(Boolean).length / h.length : null;
}

const passed = (state, levelId) => {
  const h = state.levels[levelId]?.history ?? [];
  return h.length >= HISTORY && h.filter(Boolean).length / h.length >= UNLOCK_AT;
};

/** Ids of unlocked levels: L1 always; the next once 80% of the last 20 are right. */
export function unlocked(state) {
  const ids = [LEVELS[0].id];
  for (let i = 1; i < LEVELS.length; i++) {
    const prev = LEVELS[i - 1].id;
    const used = (state.levels[LEVELS[i].id]?.total ?? 0) > 0; // once open, stays open
    if (passed(state, prev) || used) ids.push(LEVELS[i].id);
    else break;
  }
  return ids;
}

/**
 * Record an answer. `prev` is the caller's current state; pass it so progress
 * still accumulates when storage is unavailable (default: load from storage).
 * @returns {State}
 */
function record(levelId, correct, prev = load()) {
  const s = sanitize(prev);
  const l = (s.levels[levelId] ??= { history: [], correct: 0, total: 0 });
  l.history = [...l.history, Boolean(correct)].slice(-HISTORY);
  l.total += 1;
  if (correct) l.correct += 1;
  s.streak = correct ? s.streak + 1 : 0;
  s.best = Math.max(s.best, s.streak);
  s.current = levelId;
  save(s);
  return s;
}

/** Remember the level being practised. @returns {State} */
function select(levelId, prev = load()) {
  const s = sanitize(prev);
  if (LEVELS.some((l) => l.id === levelId)) s.current = levelId;
  save(s);
  return s;
}

export const progress = { load, record, select, unlocked };
