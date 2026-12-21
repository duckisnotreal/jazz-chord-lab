// Ear-training question generators and answer checking. Pure: the random
// source is injectable (rng returns [0,1)) so tests can be seeded.
import { CHORD_TYPES } from '../music/chords.js';
import { suggestVoicings } from '../music/voicings.js';
import { pc, spellPc } from '../music/theory.js';

/** @typedef {{prompt:string, play:number[][], answer:string|number[], choices?:string[], kind:string, levelId:string, explain:string}} Question */

const TRIADS = ['', 'm'];
const SEVENTHS = ['maj7', 'm7', '7', 'm7b5', 'dim7'];

export const LEVELS = [
  { id: 'L1', name: 'Major or minor', kind: 'quality', qualities: TRIADS },
  { id: 'L2', name: 'Triads +', kind: 'quality', qualities: [...TRIADS, 'dim', 'aug', 'sus4'] },
  { id: 'L3', name: 'Seventh chords', kind: 'quality', qualities: SEVENTHS },
  { id: 'L4', name: 'Inversions', kind: 'inversion', qualities: ['', 'm', 'maj7', 'm7', '7'] },
  { id: 'L5', name: 'Find every note: triads', kind: 'notes', qualities: ['', 'm', 'dim', 'aug', 'sus4'] },
  { id: 'L6', name: 'Find every note: sevenths', kind: 'notes', qualities: SEVENTHS },
  { id: 'L7', name: 'Jazz extensions', kind: 'extension', qualities: ['maj9', 'm9', '9', '13', '7b9', '7#9', 'm11'] },
  { id: 'L8', name: 'ii\u2013V\u2013I', kind: 'progression', qualities: ['m7', '7', 'maj7'] },
  { id: 'L9', name: 'ii\u2013V\u2013I altered', kind: 'progression', qualities: ['m7', '7b9', '7#9', '7alt', 'maj7'] },
];

const LABELS = {
  '': 'Major',
  m: 'Minor',
  dim: 'Diminished',
  aug: 'Augmented',
  sus4: 'Suspended 4th',
  maj7: 'Major 7th',
  m7: 'Minor 7th',
  7: 'Dominant 7th',
  m7b5: 'Half-diminished',
  dim7: 'Diminished 7th',
  maj9: 'Major 9th',
  m9: 'Minor 9th',
  9: 'Dominant 9th',
  13: 'Dominant 13th',
  '7b9': 'Dominant 7\u266D9',
  '7#9': 'Dominant 7\u266F9',
  m11: 'Minor 11th',
};

/** Plain-words name of a chord quality, e.g. 'm7b5' -> 'Half-diminished'. */
export const qualityLabel = (quality) => LABELS[quality] ?? quality;

export const INVERSIONS = ['Root position', '1st inversion', '2nd inversion', '3rd inversion'];

const intervalsOf = (quality) => CHORD_TYPES.find((t) => t.quality === quality).intervals;
const pick = (rng, list) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];

/** Fisher-Yates on a copy. */
export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Triad stacked close together just above G3, so it sits around middle C. */
function closeTriad(root, quality) {
  const base = 55 + pc(root - 55);
  return intervalsOf(quality).map((i) => base + i).sort((a, b) => a - b);
}

/** A comfortable voicing: close triad, else Drop 2 (or Shell) with the bass note. */
function voice(root, quality) {
  if (intervalsOf(quality).length === 3) return closeTriad(root, quality);
  const symbol = spellPc(root) + quality;
  const all = suggestVoicings(symbol);
  const v = all.find((x) => x.name === 'Drop 2') ?? all.find((x) => x.name === 'Shell') ?? all[0];
  return [...v.lh, ...v.rh].sort((a, b) => a - b);
}

/** Close-position chord with chord tone number `k` (0 = root) in the bass. */
function inverted(root, quality, k) {
  const base = 53 + pc(root - 53);
  const notes = intervalsOf(quality).map((i, j) => base + i + (j < k ? 12 : 0));
  return notes.sort((a, b) => a - b);
}

function qualityChoices(level, answer, rng) {
  const others = shuffle(level.qualities.filter((q) => q !== answer), rng).slice(0, 3);
  return shuffle([answer, ...others], rng);
}

const PROGRESSIONS = {
  L8: { ii: ['m7', 'm9'], V: ['7', '9', '13'], I: ['maj7', 'maj9', '6'] },
  L9: { ii: ['m7', 'm9'], V: ['7b9', '7#9', '7alt'], I: ['maj7', 'maj9'] },
};

function progressionQuestion(level, rng) {
  const options = PROGRESSIONS[level.id];
  const slots = ['ii', 'V', 'I'];
  const tonic = Math.floor(rng() * 12);
  const key = { tonic, mode: 'major' };
  const roots = { ii: pc(tonic + 2), V: pc(tonic + 7), I: tonic };
  const make = (qs) => slots.map((s, i) => spellPc(roots[s], key) + qs[i]);

  const answerQs = slots.map((s) => pick(rng, options[s]));
  // Every other combination, closest to the answer first (ties shuffled).
  let combos = [[]];
  for (const s of slots) combos = combos.flatMap((c) => options[s].map((q) => [...c, q]));
  const dist = (c) => c.filter((q, i) => q !== answerQs[i]).length;
  const near = shuffle(combos.filter((c) => dist(c) > 0), rng).sort((a, b) => dist(a) - dist(b)).slice(0, 3);
  const answer = make(answerQs).join(' ');
  const choices = shuffle([answer, ...near.map((c) => make(c).join(' '))], rng);

  const symbols = make(answerQs);
  const styles = ['Rootless A', 'Rootless B', 'Rootless A'];
  const play = symbols.map((sym, i) => {
    const all = suggestVoicings(sym);
    const v = all.find((x) => x.name === styles[i]) ?? all[0];
    return [...v.lh, ...v.rh].sort((a, b) => a - b);
  });
  return {
    prompt: level.id === 'L9' ? 'Name the ii\u2013V\u2013I (the V is altered).' : 'Name the ii\u2013V\u2013I.',
    play,
    answer,
    choices,
    explain: answer,
  };
}

/**
 * Make one question for a level.
 * @param {string} levelId 'L1'..'L9'
 * @param {() => number} [rng]
 * @returns {Question}
 */
export function makeQuestion(levelId, rng = Math.random) {
  const level = LEVELS.find((l) => l.id === levelId);
  if (!level) throw new Error(`Unknown level ${levelId}`);
  const base = { kind: level.kind, levelId };
  const root = Math.floor(rng() * 12);
  const name = spellPc(root);

  if (level.kind === 'progression') return { ...base, ...progressionQuestion(level, rng) };

  const quality = pick(rng, level.qualities);
  if (level.kind === 'quality' || level.kind === 'extension') {
    return {
      ...base,
      prompt: 'What kind of chord is this?',
      play: [voice(root, quality)],
      answer: quality,
      choices: qualityChoices(level, quality, rng),
      explain: `${name}${quality} (${qualityLabel(quality)})`,
    };
  }
  if (level.kind === 'inversion') {
    const count = intervalsOf(quality).length;
    const k = Math.floor(rng() * count);
    return {
      ...base,
      prompt: `Which inversion is this ${name}${quality} chord?`,
      play: [inverted(root, quality, k)],
      answer: INVERSIONS[k],
      choices: INVERSIONS.slice(0, count),
      explain: `${name}${quality}, ${INVERSIONS[k].toLowerCase()}`,
    };
  }
  // notes
  const play = voice(root, quality);
  const answer = [...new Set(play.map(pc))].sort((a, b) => a - b);
  return {
    ...base,
    prompt: `Find every note: tap all ${answer.length} notes of this chord, then press Check.`,
    play: [play],
    answer,
    explain: `${name}${quality}`,
  };
}

/**
 * Check an answer. For 'notes' questions `given` is a list of MIDI notes (any
 * octave); pitch classes are compared. missing/extra are pitch classes and
 * only present when non-empty.
 * @param {Question} q
 * @param {string|number[]} given
 * @returns {{correct:boolean, missing?:number[], extra?:number[]}}
 */
export function checkAnswer(q, given) {
  if (q.kind !== 'notes') return { correct: given === q.answer };
  const have = new Set((given ?? []).map(pc));
  const want = new Set(q.answer);
  const missing = [...want].filter((p) => !have.has(p)).sort((a, b) => a - b);
  const extra = [...have].filter((p) => !want.has(p)).sort((a, b) => a - b);
  const result = { correct: !missing.length && !extra.length };
  if (missing.length) result.missing = missing;
  if (extra.length) result.extra = extra;
  return result;
}
