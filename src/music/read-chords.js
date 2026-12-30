// The chords of a whole piece, read by the chord network (chord-net.js) and
// written as chord symbols in the key.
import { inSignature, pc, spellNote, spellRoot } from './theory.js';
import { CHORD_TYPES } from './chords.js';
import { estimateKey, keyFromChords } from './key.js';
import { LINE, bestLine, chordPicture, stepTimes } from './chord-net.js';

/** @typedef {import('./theory.js').Note} Note */
/** @typedef {import('./theory.js').Key} Key */
/** @typedef {import('./theory.js').ChordSpan} ChordSpan */
/** @typedef {import('./theory.js').ChordGuess} ChordGuess */

const INTERVALS = new Map(CHORD_TYPES.map((t) => [t.quality, t.intervals]));
const LEFT_HAND = 55; // G3
const EARLY = 0.08; // s
const BASS_HOLDS = 0.6; // share of a chord under which one bass note stays: an inversion
const BEAT = 0.8; // of a beat, for a bass that comes a little early
const HELD = 3; // notes held over the bass: still the same chord
const NINTH = { m7: 'm9', maj7: 'maj9', 7: '9' };
const NINTH_HOLDS = 0.8; // share of the chord
const HAND = 14; // semitones
const CHORD_HOLDS = 0.5; // share of the time until the next chord
const WITH_THE_HAND = 0.9; // share of what the notes around it hold
const OTHERS = 5; // chords offered for each span
const SURE = 0.5; // average chance under which a chord is marked unsure
const HEARD = 0.04; // of all that sounds: more than a note in passing
const LONG = 4; // steps, two beats: the usual look knows best which colour such a chord has

/** The tones that make the name of a chord what it is, as intervals from its root: Dm11 is nothing without its G. */
export function namedTones(quality) {
  const out = [];
  if (/dim7/.test(quality)) out.push(9);
  else if (/maj/i.test(quality)) out.push(11);
  else if (/7|^m?(9|11|13)/.test(quality)) out.push(10);
  if (/^m?6/.test(quality) || /(?<!b)13/.test(quality)) out.push(9);
  if (/b13/.test(quality)) out.push(8);
  if (/#11/.test(quality)) out.push(6);
  else if (/11|sus4/.test(quality)) out.push(5);
  if (/b9/.test(quality)) out.push(1);
  else if (/#9/.test(quality)) out.push(3);
  else if (/9|sus2/.test(quality)) out.push(2);
  return out;
}

/** @returns {ChordGuess} */
function guess(root, quality, bass, key, score) {
  const tones = INTERVALS.get(quality).map((i) => pc(root + i));
  const name = spellRoot(root, key, quality) + quality;
  const slash = bass === null ? '' : `/${tones.includes(bass) ? spellNote(bass, key, { symbol: name, root, quality, tones }) : spellRoot(bass, key)}`;
  return { symbol: name + slash, root, quality, bass, tones, score };
}

/** Whether a low note after another is a step of the bass: a beat later. Sooner it belongs to a chord that the left hand breaks. */
function steps(x, first, notes, beat) {
  if (x.midi < first.midi) return true;
  const between = notes.filter((y) => y.midi < LEFT_HAND + 9 && y.start > first.start && y.start < x.start - EARLY);
  const single = between.filter((y) => !between.some((z) => z !== y && Math.abs(z.start - y.start) < EARLY / 2)); // chords are the other hand
  return x.start - Math.max(first.start, ...single.map((y) => y.start)) >= BEAT * beat;
}

/** The bass note of an inversion or a pedal point; null when the root is in the bass or the bass walks. @param {number} beat s */
function slashBass(notes, root, start, end, beat) {
  // Struck in this chord, or held through most of it: not what only rings on from the chord before.
  const here = (x) => x.start < end - EARLY && x.end > start + EARLY && (x.start > start - EARLY || Math.min(x.end, end) - start >= BASS_HOLDS * (end - start));
  const low = notes.filter((x) => x.midi < LEFT_HAND && here(x));
  if (!low.length) return null;
  const sounding = low.filter((x) => x.start < start + EARLY);
  const first = (sounding.length ? sounding : low).reduce((a, b) => (b.midi < a.midi ? b : a));
  const bass = pc(first.midi);
  if (bass === root || low.some((x) => pc(x.midi) === root && x.midi <= first.midi + 7)) return null;
  const until = Math.min(end, ...low.filter((x) => x.start > first.start + EARLY && x.midi < first.midi + 5 && pc(x.midi) !== bass && steps(x, first, notes, beat)).map((x) => x.start));
  return until - start >= BASS_HOLDS * (end - start) ? bass : null;
}

/** @typedef {{from:number, to:number, chord:number, start:number, end:number}} Step a chord of the line */

/** One chord where only the bass walks to another chord tone under notes that are held. */
function underHeldNotes(line, notes, types) {
  const upper = notes.filter((x) => x.midi >= LEFT_HAND - 3);
  return line.reduce((out, s) => {
    const last = out.at(-1);
    const held = last && upper.filter((x) => x.start < s.start - EARLY && x.end > s.start + EARLY).length >= HELD;
    const again = held && upper.filter((x) => x.start > s.start - EARLY && x.start < s.end - EARLY).length >= 2;
    const tones = last && INTERVALS.get(types[last.chord % types.length]).map((i) => pc(Math.floor(last.chord / types.length) + i));
    if (held && !again && tones.includes(Math.floor(s.chord / types.length))) out[out.length - 1] = { ...last, to: s.to, end: s.end };
    else out.push(s);
    return out;
  }, []);
}

/**
 * A 9th that is struck with the chord and held through it belongs to its name. So does one inside the hand that is let go
 * with the rest of the chord: a player does not always hold a chord until the next.
 */
function withNinth(s, notes, types) {
  const ninth = types.indexOf(NINTH[types[s.chord % types.length]]);
  if (ninth < 0) return s;
  const p = pc(Math.floor(s.chord / types.length) + 2);
  const length = s.end - s.start;
  const early = s.start + Math.max(EARLY, 0.1 * length);
  const holds = (x) => Math.min(x.end, s.end) - x.start;
  const struck = notes.filter((x) => x.midi >= LEFT_HAND - 3 && x.start > s.start - 2 * EARLY && x.start < early);
  const held = struck.some((x) => {
    if (pc(x.midi) !== p) return false;
    if (holds(x) >= NINTH_HOLDS * length) return true;
    const hand = struck.filter((y) => y !== x && Math.abs(y.midi - x.midi) <= HAND && Math.abs(y.start - x.start) < EARLY);
    if (hand.length < 2 || !hand.some((y) => y.midi > x.midi)) return false; // on top it may be the tune
    const usual = hand.map(holds).sort((a, b) => a - b)[hand.length >> 1];
    return usual >= CHORD_HOLDS * length && holds(x) >= WITH_THE_HAND * usual;
  });
  return held ? { ...s, chord: s.chord - (s.chord % types.length) + ninth } : s;
}

/** The beats with one more in the middle of each: a chord that lasts one beat looks like one that lasts two. */
const halved = (beats) => beats.flatMap((b, i) => (i < beats.length - 1 ? [b, (b + beats[i + 1]) / 2] : [b]));

/** What the network says about the steps of halved beats, two by two: as many steps as with the beats themselves. */
function pooled({ chords, change }, steps, size) {
  const out = { chords: new Float32Array(steps * size), change: new Float32Array(steps) };
  for (let t = 0; t < steps; t++) {
    const [a, b] = [2 * t, 2 * t + 1].map((i) => Math.min(change.length - 1, i));
    for (let c = 0; c < size; c++) out.chords[t * size + c] = (chords[a * size + c] + chords[b * size + c]) / 2;
    out.change[t] = 1 - (1 - change[a]) * (1 - change[b]);
  }
  return out;
}

/** What several looks at the same music say together: the mean, as chances that add up to 1 again. */
function agreed(looks, size) {
  if (looks.length === 1) return looks[0];
  const mean = (name) => looks[0][name].map((_, i) => looks.reduce((a, x) => a + x[name][i], 0) / looks.length);
  const chords = mean('chords');
  for (let at = 0; at < chords.length; at += size) {
    const step = chords.subarray(at, at + size);
    const all = Math.log(step.reduce((a, v) => a + Math.exp(v), 0));
    step.forEach((v, i) => (step[i] = v - all));
  }
  return { chords, change: mean('change') };
}

/**
 * A chord of which nothing is struck is the one before, still ringing. So is one that the network is unsure about
 * when no more than one of its tones is struck: a few notes that lead to the next chord.
 */
function onlyStruck(spans, notes) {
  return spans.reduce((out, s) => {
    const struck = new Set(notes.filter((x) => x.start > s.start - EARLY && x.start < s.end - EARLY).map((x) => pc(x.midi)));
    const own = [...struck].filter((p) => s.chord.tones.includes(p)).length;
    if (out.length && (!struck.size || (s.unsure && own < 2))) {
      const last = out.at(-1);
      out[out.length - 1] = { ...last, end: s.end, notes: [...last.notes, ...s.notes] };
    } else out.push(s);
    return out;
  }, []);
}

const TWINS = [['m7', '6'], ['m7b5', 'm6']]; // of the same notes: Cm7 is Eb6, and Cm7b5 is Ebm6
const LENT = 0.7;

/** Until the bass is struck nobody can tell twins apart, and each has half of the chance: one lends the other its own. */
function withTwins({ chords, change }, types) {
  const K = types.length;
  const out = Float32Array.from(chords);
  const pairs = TWINS.map((pair) => pair.map((type) => types.indexOf(type))).filter((pair) => pair.every((q) => q >= 0));
  for (let t = 0; t < change.length; t++) {
    for (let root = 0; root < 12; root++) {
      for (const [low, high] of pairs) {
        const a = (t * 12 + root) * K + low;
        const b = (t * 12 + pc(root + 3)) * K + high;
        out[a] = Math.log(Math.exp(chords[a]) + LENT * Math.exp(chords[b]));
        out[b] = Math.log(Math.exp(chords[b]) + LENT * Math.exp(chords[a]));
      }
    }
  }
  return { chords: out, change };
}

const ONE = 2; // how much easier a chord changes on beat 1, as a logarithm
const ON_BEAT = 0.2; // of a beat

/** Where a bar begins, chords like to change. @param {number[]} times of the steps @param {{beats:number[], bar?:{perBar:number, first:number}}} bars */
function eagerAt(times, { beats, bar }) {
  if (!bar) return [];
  const ones = beats.filter((_, b) => (b - bar.first) % bar.perBar === 0);
  let k = 0;
  return times.map((t) => {
    while (k + 1 < ones.length && ones[k + 1] - t <= t - ones[k]) k++;
    const near = ones.length > 1 ? (ON_BEAT * (ones.at(-1) - ones[0])) / ((ones.length - 1) * bar.perBar) : 0;
    return Math.abs(ones[k] - t) < near ? ONE : 0;
  });
}

/**
 * @param {Note[]} notes
 * @param {number[]} beats
 * @param {{types:string[], read:(p:Uint8Array)=>{chords:Float32Array, change:Float32Array}}} net from createChordNet
 * @param {Note[][]} [others] the same music as another ear heard it, for a second opinion
 * @param {{quick?:boolean, usual?:any, known?:any, bars?:{beats:number[], bar?:{perBar:number, first:number}}}} [opts] quick: only one look at each, without halved beats: it takes a third of the
 *   time; usual: what such a quick reading with the same beats gave back, so that this one need not look at it again;
 *   known: what a full reading with the same beats gave back as heard, and bars: where the bars are, found since then
 * @returns {{key:Key, chords:ChordSpan[], usual:any, heard:any}}
 */
export function readChords(notes, beats, net, others = [], { quick = false, usual, known, bars } = {}) {
  const end = Math.max(...notes.map((x) => x.end));
  const times = stepTimes(beats, end);
  const K = net.types.length;
  const all = [notes, ...others].filter((x) => x.length);
  usual ??= agreed(all.map((x) => net.read(chordPicture(x, times))), 12 * K);
  const closer = quick || known ? [] : stepTimes(halved(beats), end);
  const heard = known ?? (quick ? usual : agreed([usual, agreed(all.map((x) => pooled(net.read(chordPicture(x, closer)), times.length - 1, 12 * K)), 12 * K)], 12 * K));
  const first = Math.min(...notes.map((x) => x.start));
  const parts = bestLine(withTwins(heard, net.types), K, LINE, bars && eagerAt(times, bars))
    .map(({ from, to, chord }) => ({ from, to, chord, start: Math.max(first, times[from]), end: Math.min(end, times[to]) }))
    .filter((s) => s.end > s.start);
  // A hand that is a moment before the first beat, or rings on after the last one, is no chord of its own.
  const whole = parts.filter((s) => s.end - s.start > EARLY);
  const spans = whole.length ? whole : parts;
  const named = net.types.map(namedTones);
  const thirds = net.types.map((type) => (/^(7|9|13)/.test(type) ? 0 : [4, 3].find((i) => INTERVALS.get(type).includes(i)) ?? 0)); // major, minor; a dominant chord may leave it out
  let key = estimateKey(notes);
  /** Whether a chord is said to be major where only the minor third of the key is played, or the other way round. */
  const wrongThird = (root, third, sounds, start, stop) => {
    if (!third || (key.mode === 'minor' && root === pc(key.tonic + 7))) return false; // E major is at home in A minor
    const [named, other] = [root + third, root + 7 - third].map(pc);
    if (sounds.has(named) || inSignature(named, key) || !inSignature(other, key)) return false;
    let [all, its] = [0, 0];
    for (const x of notes) {
      const long = Math.min(x.end, stop) - Math.max(x.start, start);
      if (long > 0) all += long;
      if (long > 0 && pc(x.midi) === other) its += long;
    }
    return its > HEARD * all;
  };
  /** Which kind of chord it is on its root. No tone may be in the name that nobody plays. */
  const kindOf = ({ from, to, chord, start, end: stop }) => {
    const root = Math.floor(chord / K);
    const sounds = new Set(notes.filter((x) => x.start < stop - EARLY && x.end > start + EARLY).map((x) => pc(x.midi)));
    const { chords } = to - from < LONG ? heard : usual;
    let best = -Infinity;
    named.forEach((tones, q) => {
      if (!tones.every((i) => sounds.has(pc(root + i)))) return;
      if (wrongThird(root, thirds[q], sounds, start, stop)) return;
      let sum = 0;
      for (let t = from; t < to; t++) sum += chords[(t * 12 + root) * K + q];
      if (sum > best) [best, chord] = [sum, root * K + q];
    });
    return chord;
  };
  const line = underHeldNotes(spans.map((s) => ({ ...s, chord: kindOf(s) })), notes, net.types).map((s) => withNinth(s, notes, net.types));
  if (line.length) [line[0].start, line.at(-1).end] = [first, end];

  const write = (key) => onlyStruck(line.map(({ from, to, chord, start, end: stop }) => {
    const mean = new Float64Array(12 * K);
    for (let t = from; t < to; t++) for (let c = 0; c < 12 * K; c++) mean[c] += heard.chords[t * 12 * K + c] / (to - from);
    const root = Math.floor(chord / K);
    const bass = slashBass(notes, root, start, stop, (2 * (stop - start)) / (to - from));
    const others = [...mean.keys()].filter((c) => c !== chord).sort((a, b) => mean[b] - mean[a]).slice(0, OTHERS - 1);
    const candidates = [chord, ...others].map((c) => {
      const r = Math.floor(c / K);
      return guess(r, net.types[c % K], r === root ? bass : null, key, Math.exp(mean[c]));
    });
    // Ab, B and Eb over B in Ab major are Abm/Cb: a sixth chord has its fifth, or its root in the key.
    const sixth = pc(root + 9);
    if (net.types[chord % K] === '6' && bass === null && !inSignature(root, key) && inSignature(sixth, key)) {
      const fifth = notes.some((x) => pc(x.midi - root) === 7 && x.start < stop - EARLY && x.end > start + EARLY);
      if (!fifth) candidates.unshift(guess(sixth, 'm', root, key, candidates[0].score));
    }
    // Sure of the root and the kind of chord; which colour note it has matters less.
    let share = 0;
    for (let q = 0; q < K; q++) share += Math.exp(mean[root * K + q]);
    return {
      start, end: stop, chord: candidates[0], candidates, unsure: share < SURE,
      notes: notes.filter((x) => x.start < stop && x.end > start).map((x) => ({ ...x, start: Math.max(x.start, start), end: Math.min(x.end, stop) })),
    };
  }), notes);
  let chords = write(key);
  const told = keyFromChords(notes, chords); // the chords say more about the key than the notes
  if (told.tonic !== key.tonic || told.mode !== key.mode) {
    key = told;
    chords = write(key);
  }
  return { key: { tonic: key.tonic, mode: key.mode }, chords, usual, heard };
}
