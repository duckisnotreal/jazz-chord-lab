// Ear-training question generators and answer checking. Pure: the random
// source is injectable (rng returns [0,1)) so tests can be seeded.
import { CHORD_TYPES } from '../music/chords.js';
import { suggestVoicings } from '../music/voicings.js';
import { pc, spellPc, spellRoot } from '../music/theory.js';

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
  { id: 'L8', name: 'ii\u2013V\u2013I', kind: 'progression', qualities: ['m9', 'm11', '13', '13sus4', 'maj9', '69'] },
  { id: 'L9', name: 'ii\u2013V\u2013I altered', kind: 'progression', qualities: ['m9', 'm11', '7b9', '7#9', '7alt', 'maj9', '69'] },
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

/**
 * Place a right-hand voicing around C4-C5: lowest note 55-64 and nothing above
 * 79. The voicing as given is used when it fits; otherwise the lowest note is
 * moved up an octave (the next inversion) until it does.
 */
function placeRightHand(rh) {
  let notes = [...rh].sort((a, b) => a - b);
  if (notes[notes.length - 1] - notes[0] > 16) {
    // Too wide (some extension voicings): the same tones in close position.
    const close = [notes[0]];
    for (const m of notes.slice(1)) close.push(close[close.length - 1] + 1 + pc(m - close[close.length - 1] - 1));
    notes = close;
  }
  for (let k = 0; k < notes.length; k++) {
    const low = 55 + pc(notes[0] - 55);
    const shifted = notes.map((m) => m - notes[0] + low);
    if (low <= 64 && Math.max(...shifted) <= 79) return shifted;
    notes = [...notes.slice(1), notes[0] + 12];
  }
  const low = 55 + pc(rh[0] - 55);
  return rh.map((m) => m - rh[0] + low);
}

/**
 * A comfortable voicing: close triad, else Drop 2 (Close for dim7) with the bass
 * note low (36-47) and the right hand centred around C4-C5.
 */
function voice(root, quality) {
  if (intervalsOf(quality).length === 3) return closeTriad(root, quality);
  const symbol = spellPc(root) + quality;
  const all = suggestVoicings(symbol);
  const v = all.find((x) => x.name === 'Drop 2') ?? all.find((x) => x.name === 'Close') ?? all[0];
  return [...v.lh, ...placeRightHand(v.rh)].sort((a, b) => a - b);
}

/** Close-position chord with chord tone number `k` (0 = root) in the bass (48-59), stacked upward. */
function inverted(root, quality, k) {
  const tones = intervalsOf(quality).map((i) => pc(root + i));
  const order = [...tones.slice(k), ...tones.slice(0, k)];
  const notes = [];
  let prev = 48 + pc(order[0] - 48) - 1;
  for (const p of order) {
    prev += 1 + pc(p - (prev + 1));
    notes.push(prev);
  }
  return notes;
}

function qualityChoices(level, answer, rng) {
  const others = shuffle(level.qualities.filter((q) => q !== answer), rng).slice(0, 3);
  return shuffle([answer, ...others], rng);
}

// What each slot may be. Rootless voicings carry the 9th (or 13th), so the
// chord is labelled by the notes actually played: a rootless m7 is a m9.
const PROGRESSIONS = {
  L8: { ii: ['m7', 'm11'], V: ['7', '13sus4'], I: ['maj7', '6'], altered: false },
  L9: { ii: ['m7', 'm11'], V: ['7b9', '7#9', '7alt'], I: ['maj7', '6'], altered: true },
};
const ALTERED_V = { '7b9': [4, 7, 10, 1], '7#9': [4, 7, 10, 3], '7alt': [4, 8, 10, 1, 3] };
const STYLES = { ii: 'Rootless A', V: 'Rootless B', I: 'Rootless A' };

/** Smallest dictionary chord on `root` that contains every sounding pitch class, or null. */
function labelOf(root, midis) {
  const have = new Set(midis.map(pc));
  let best = null;
  for (const t of CHORD_TYPES) {
    const tones = new Set(t.intervals.map((i) => pc(root + i)));
    if (![...have].every((p) => tones.has(p))) continue;
    if (!best || tones.size < best.size) best = { quality: t.quality, size: tones.size };
  }
  return best?.quality ?? null;
}

/** One chord of a progression: its notes (bass first) and the symbol they spell, or null. */
function slotChord(slot, root, quality, key, altered) {
  const name = spellRoot(root, key);
  const all = suggestVoicings(name + quality);
  if (!all.length) return null;
  if (altered && slot === 'V') {
    const rh = [];
    let prev = 59;
    for (const i of ALTERED_V[quality]) {
      prev += 1 + pc(root + i - (prev + 1));
      rh.push(prev);
    }
    return { symbol: name + quality, midis: [all[0].lh[0], ...rh] };
  }
  const v = all.find((x) => x.name === STYLES[slot]) ?? all[0];
  const midis = [...v.lh, ...v.rh];
  const label = labelOf(root, midis);
  return label === null ? null : { symbol: name + label, midis };
}

/** What a chord sounds like: sorted pitch classes (octave and order ignored). */
const soundOf = (midis) => midis.map(pc).sort((a, b) => a - b).join(',');

function progressionQuestion(level, rng) {
  const options = PROGRESSIONS[level.id];
  const slots = ['ii', 'V', 'I'];
  const tonic = Math.floor(rng() * 12);
  const key = { tonic, mode: 'major' };
  const roots = { ii: pc(tonic + 2), V: pc(tonic + 7), I: tonic };

  // Every progression the slots allow; ones whose notes cannot be named are dropped.
  let pool = [[]];
  for (const s of slots) {
    const chords = options[s]
      .map((q) => slotChord(s, roots[s], q, key, options.altered))
      .filter(Boolean);
    pool = pool.flatMap((c) => chords.map((x) => [...c, x]));
  }
  const sounds = (c) => c.map((x) => soundOf(x.midis));
  const answerChords = pick(rng, pool);
  const same = sounds(answerChords);
  const differing = (c) => sounds(c).filter((snd, i) => snd !== same[i]).length;
  // Distractors must sound different from the answer, closest first (ties shuffled).
  const near = shuffle(pool.filter((c) => differing(c) > 0), rng)
    .sort((a, b) => differing(a) - differing(b))
    .slice(0, 3);
  const symbols = (c) => c.map((x) => x.symbol).join(' ');
  const answer = symbols(answerChords);
  const options4 = shuffle([answerChords, ...near], rng);
  return {
    prompt: level.id === 'L9' ? 'Name the ii\u2013V\u2013I (the V is altered).' : 'Name the ii\u2013V\u2013I.',
    play: answerChords.map((x) => [...x.midis].sort((a, b) => a - b)),
    answer,
    choices: options4.map(symbols),
    choicePlays: options4.map((c) => c.map((x) => [...x.midis].sort((a, b) => a - b))),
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
