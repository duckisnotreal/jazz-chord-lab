// Jazz chord dictionary and chord naming from a set of notes.
import { pc, spellNote, spellRoot } from './theory.js';

/** @typedef {import('./theory.js').Note} Note */
/** @typedef {import('./theory.js').Key} Key */
/** @typedef {import('./theory.js').ChordGuess} ChordGuess */

// quality -> intervals from the root
const DICTIONARY = [
  ['', [0, 4, 7]],
  ['m', [0, 3, 7]],
  ['dim', [0, 3, 6]],
  ['aug', [0, 4, 8]],
  ['sus2', [0, 2, 7]],
  ['sus4', [0, 5, 7]],
  ['6', [0, 4, 7, 9]],
  ['m6', [0, 3, 7, 9]],
  ['69', [0, 4, 7, 9, 2]],
  ['maj7', [0, 4, 7, 11]],
  ['m7', [0, 3, 7, 10]],
  ['7', [0, 4, 7, 10]],
  ['m7b5', [0, 3, 6, 10]],
  ['dim7', [0, 3, 6, 9]],
  ['mMaj7', [0, 3, 7, 11]],
  ['7sus4', [0, 5, 7, 10]],
  ['maj9', [0, 4, 7, 11, 2]],
  ['m9', [0, 3, 7, 10, 2]],
  ['9', [0, 4, 7, 10, 2]],
  ['m11', [0, 3, 7, 10, 2, 5]],
  ['maj7#11', [0, 4, 7, 11, 6]],
  ['13', [0, 4, 7, 10, 2, 9]],
  ['13sus4', [0, 5, 7, 10, 2, 9]],
  ['7b9', [0, 4, 7, 10, 1]],
  ['7#9', [0, 4, 7, 10, 3]],
  ['7#11', [0, 4, 7, 10, 6]],
  ['7b13', [0, 4, 7, 10, 8]],
  ['7alt', [0, 4, 10, 1, 3, 8]],
  ['m9b5', [0, 3, 6, 10, 2]],
  ['add9', [0, 4, 7, 2]],
  ['maj13', [0, 4, 7, 11, 2, 9]],
  ['m13', [0, 3, 7, 10, 2, 9]],
  ['9sus4', [0, 5, 7, 10, 2]],
  ['7#5', [0, 4, 8, 10]],
  ['maj7#5', [0, 4, 8, 11]],
  ['9#11', [0, 4, 7, 10, 2, 6]],
  ['13#11', [0, 4, 7, 10, 2, 6, 9]],
  ['13b9', [0, 4, 7, 10, 1, 9]],
];

/**
 * Required tones: the 3rd (major 3rd first, then minor, then the 4th or 2nd
 * for sus chords), plus the 7th, or the 6th when there is no 7th.
 * Root and 5th are optional, so rootless voicings still match.
 */
function requiredOf(intervals) {
  const has = (i) => intervals.includes(i);
  const req = [[4, 3, 5, 2].find(has)];
  const seventh = [10, 11].find(has) ?? (has(9) ? 9 : undefined);
  if (seventh !== undefined) req.push(seventh);
  return req;
}

/** @type {{quality:string, intervals:number[], required:number[]}[]} */
export const CHORD_TYPES = DICTIONARY.map(([quality, intervals]) => ({
  quality,
  intervals,
  required: requiredOf(intervals),
}));

const BY_QUALITY = new Map(CHORD_TYPES.map((t) => [t.quality, t]));

// Scoring weights, tuned on piano-sample recordings with known chords and
// checked on others that were kept aside.
const FOREIGN = 0.5;
const MISSING_REQUIRED = 0.48;
const MISSING_THRESHOLD = 0.08;
const SIMPLICITY = 0.013;
// An added tone (not the root, 5th, 3rd or 7th) that is not heard: a 13 chord
// still needs no 9th, but 'C13b9' or 'Cadd9' need their b9 or 9.
const UNHEARD_TENSION = 0.02;
const ROOT_IN_BASS = 0.6;
// A pitch class weaker than HEARD (share of the strongest) is not part of the
// harmony: a passing melody note or a faint stray neither adds a tension nor
// counts as a foreign tone.
const HEARD = 0.085;
// With a sustained bass, a candidate whose root is not heard (weight below
// HEARD) is penalised, so 'Am9/C' stays well behind 'Cmaj7' over a C bass and
// 'D13sus4/C' behind 'C' when the D is only a passing melody note. Not applied
// without a bass, so rootless voicings are still named.
const ABSENT_ROOT = 0.24;
const DIATONIC_ROOT = 0.07;
const FOREIGN_BASS_SLASH = 0.2;
const FOREIGN_BASS_MIN = 0.3;
// A note counts as the "sustained" bass if its weight is at least this share
// of the heaviest note, so a short ghost note low down is not the bass.
const BASS_MIN_SHARE = 0.25;

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const NATURAL_MINOR = [0, 2, 3, 5, 7, 8, 10];

const noteWeight = (note) => Math.max(0, note.end - note.start) * note.amp;

/**
 * Pitch-class weights: duration x amp summed per pitch class, normalised to max 1.
 * @param {Note[]} notes
 * @returns {number[]}
 */
export function pcWeights(notes) {
  const w = new Array(12).fill(0);
  for (const note of notes) w[pc(note.midi)] += noteWeight(note);
  const max = Math.max(...w);
  return max > 0 ? w.map((x) => x / max) : w;
}

/** What a chord is without its colour notes: 3rd, 5th, 6th or 7th. */
const isColour = (type, i) => i !== 0 && i !== 7 && !type.required.includes(i) && !(i === 6 && type.intervals.includes(3)) && i !== 8;

/**
 * The chord without the 9ths, 11ths and 13ths that only the melody sang:
 * Cmaj9 becomes Cmaj7 when no D is in the harmony.
 * @param {ChordGuess} chord
 * @param {Note[]} harmony the notes under the melody
 * @returns {ChordGuess}
 */
export function withoutMelodyColour(chord, harmony) {
  const type = BY_QUALITY.get(chord.quality);
  if (!chord.symbol || !type || !harmony.length) return chord;
  const w = pcWeights(harmony);
  const sung = type.intervals.filter((i) => isColour(type, i) && w[pc(chord.root + i)] < HEARD);
  if (!sung.length) return chord;
  const kept = type.intervals.filter((i) => !sung.includes(i));
  const need = type.intervals.filter((i) => !isColour(type, i) || w[pc(chord.root + i)] >= HEARD);
  const plainer = CHORD_TYPES.filter((t) => t.intervals.every((i) => kept.includes(i)) && need.every((i) => t.intervals.includes(i)));
  const best = plainer.reduce((a, b) => (!a || b.intervals.length > a.intervals.length ? b : a), null);
  if (!best) return chord;
  const root = /^[A-G][#b]?/.exec(chord.symbol)[0];
  const slash = /\/[A-G][#b]?$/.exec(chord.symbol)?.[0] ?? '';
  return { ...chord, symbol: root + best.quality + slash, quality: best.quality, tones: best.intervals.map((i) => pc(chord.root + i)) };
}

/** Pitch class of the lowest sustained note, or null. */
export function bassPc(notes) {
  const maxW = Math.max(0, ...notes.map(noteWeight));
  if (maxW <= 0) return null;
  let low = null;
  for (const note of notes) {
    if (noteWeight(note) >= BASS_MIN_SHARE * maxW && (low === null || note.midi < low.midi)) low = note;
  }
  return low ? pc(low.midi) : null;
}

function isDiatonic(p, key) {
  const scale = key.mode === 'minor' ? NATURAL_MINOR : MAJOR_SCALE;
  return scale.includes(pc(p - key.tonic));
}

const EMPTY = Object.freeze({ symbol: '', root: 0, quality: '', bass: null, tones: [], score: 0 });

/**
 * Name the chord the notes make.
 * @param {Note[]} notes
 * @param {Key} [key]
 * @returns {{best: ChordGuess, candidates: ChordGuess[]}}
 */
export function nameChord(notes, key) {
  const raw = pcWeights(notes);
  if (!raw.some((x) => x > 0)) return { best: { ...EMPTY, tones: [] }, candidates: [] };
  const w = raw.map((x) => (x < HEARD ? 0 : x));
  const bass = bassPc(notes);
  const all = [];
  for (let root = 0; root < 12; root++) {
    for (const type of CHORD_TYPES) {
      const tones = type.intervals.map((i) => pc(root + i));
      const inTemplate = new Set(tones);
      let score = 0;
      for (let p = 0; p < 12; p++) score += inTemplate.has(p) ? w[p] : -FOREIGN * w[p];
      score -= MISSING_REQUIRED * type.required.filter((i) => w[pc(root + i)] < MISSING_THRESHOLD).length;
      score -= SIMPLICITY * (tones.length - 3);
      score -= UNHEARD_TENSION * type.intervals.filter((i) => i !== 0 && i !== 7 && !type.required.includes(i) && w[pc(root + i)] === 0).length;
      if (bass === root) score += ROOT_IN_BASS;
      else if (bass !== null && w[root] < HEARD) score -= ABSENT_ROOT;
      if (key && isDiatonic(root, key)) score += DIATONIC_ROOT;
      let slash = null;
      if (bass !== null && bass !== root) {
        if (inTemplate.has(bass)) slash = bass;
        else if (w[bass] >= FOREIGN_BASS_MIN) {
          slash = bass;
          score -= FOREIGN_BASS_SLASH;
        }
      }
      const name = spellRoot(root, key, type.quality) + type.quality;
      const inChord = slash !== null && inTemplate.has(slash);
      const slashName = () => (inChord ? spellNote(slash, key, { symbol: name, root, quality: type.quality, tones }) : spellRoot(slash, key));
      all.push({
        symbol: slash === null ? name : `${name}/${slashName()}`,
        root,
        quality: type.quality,
        bass: slash,
        tones,
        score,
      });
    }
  }
  // Stable sort: on a tie the simpler (earlier) dictionary entry wins.
  all.sort((a, b) => b.score - a.score);
  const candidates = all.slice(0, 5);
  return { best: candidates[0], candidates };
}

/**
 * The chord that these keys make, by the rules and not by likeness: every key belongs to it, and only its 5th may be missing.
 * '' when they make none.
 * @param {number[]} midis
 */
export function chordOf(midis) {
  const played = new Set(midis.map(pc));
  if (played.size < 3) return '';
  const bass = pc(Math.min(...midis));
  let best = { cost: Infinity, symbol: '' };
  for (const root of [bass, ...[...played].filter((p) => p !== bass)]) {
    CHORD_TYPES.forEach((type, i) => {
      const missing = type.intervals.filter((x) => !played.has(pc(root + x)));
      if (type.intervals.length - missing.length !== played.size || missing.some((x) => x !== 7)) return;
      const cost = i + 100 * missing.length + (root === bass ? 0 : /^(m|dim|6|m6|7|m7|maj7|m7b5)?$/.test(type.quality) ? 20 : 60);
      if (cost >= best.cost) return;
      const name = spellRoot(root, undefined, type.quality) + type.quality;
      const tones = type.intervals.map((x) => pc(root + x));
      best = { cost, symbol: root === bass ? name : `${name}/${spellNote(bass, undefined, { symbol: name, root, quality: type.quality, tones })}` };
    });
  }
  return best.symbol;
}

const SYMBOL_RE = /^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/;
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function parseNote(name) {
  const acc = name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0;
  return pc(LETTER_PC[name[0]] + acc);
}

/**
 * Split an ASCII chord symbol into root pitch class, quality and slash bass
 * (pitch class or null), e.g. 'F/A' -> {root:5, quality:'', bass:9}.
 * Returns null for '' or a symbol with an unknown quality.
 * @param {string} symbol
 * @returns {{root:number, quality:string, bass:number|null}|null}
 */
export function parseSymbol(symbol) {
  const m = SYMBOL_RE.exec(symbol ?? '');
  if (!m || !BY_QUALITY.has(m[2])) return null;
  return { root: parseNote(m[1]), quality: m[2], bass: m[3] ? parseNote(m[3]) : null };
}

/**
 * Pitch classes of a chord symbol, e.g. 'Bb7' -> [10,2,5,8]. A slash bass not
 * in the chord is appended. Returns [] for '' or an unknown symbol.
 * @param {string} symbol
 * @returns {number[]}
 */
export function chordTones(symbol) {
  const parsed = parseSymbol(symbol);
  if (!parsed) return [];
  const tones = BY_QUALITY.get(parsed.quality).intervals.map((i) => pc(parsed.root + i));
  if (parsed.bass !== null && !tones.includes(parsed.bass)) tones.push(parsed.bass);
  return tones;
}
