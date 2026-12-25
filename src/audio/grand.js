// The recorded grand piano, without any sound in here: which recording plays a
// note, how loud and how bright, how long the string rings on, and how hard and
// how long the notes of a song were played.
import { pc } from '../music/theory.js';
import { HIGH, LOUDER, RECORDED } from './grand-levels.js';

const NAMES = { 0: 'C', 3: 'Eb', 6: 'Gb', 9: 'A' };
/** The touches (1 soft to 127 hard) that were recorded. */
export const LAYERS = Object.keys(LOUDER).map(Number);
export const USUAL = 61; // the layer for single chords, and the first that is loaded
const BRIGHTNESS = 0.35; // dB of the high tones for each step away from the recorded touch
const MOST = 5; // dB
const SOFTEST = 12;
const HARDEST = 124;
const FREE = 90; // midi: the shortest strings of a piano have no dampers

const nearest = (list, x) => list.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
/** The recorded note that plays this key. @param {number} midi */
export const recordedFor = (midi) => nearest(RECORDED, midi);
/** @param {number} touch */
export const layerFor = (touch) => nearest(LAYERS, touch);
/** The name of a recorded note in its files. @param {number} from */
export const nameOf = (from) => `${NAMES[from % 12]}${Math.floor(from / 12) - 1}`;
export const fileOf = (from, layer) => `${layer}/${nameOf(from)}.mp3`;

/** How loud a touch is, in dB against the usual one: a string sounds with the square of the touch. */
export const loudnessOf = (touch) => 40 * Math.log10(Math.max(1, touch) / USUAL);
/** How loud (a factor) the recording of note `from` in this layer is played for a touch. */
export const levelOf = (from, layer, touch) => 10 ** ((loudnessOf(touch) - LOUDER[layer][RECORDED.indexOf(from)]) / 20);
/** Cents that a well tuned grand is above the even steps: its overtones are a little high, and octaves must not beat. */
export function stretchOf(midi) {
  const x = (midi - 63) / 45;
  return x < 0 ? -13 * x * x : 6 * x + 20 * x ** 3;
}
/** How much faster (a factor) the recording of note `from` is played to sound as this key. */
export const ratioOf = (from, midi) => 2 ** ((midi - from) / 12 + (stretchOf(midi) - HIGH[RECORDED.indexOf(from)]) / 1200);
/** What the high tones need (dB) to sound like this touch and not like the recorded one. */
export const brightnessOf = (layer, touch) => Math.max(-MOST, Math.min(MOST, BRIGHTNESS * (touch - layer)));
/** How fast a string is quiet after its key is let go, in seconds: long strings take longer. */
export const dampingOf = (midi) => (midi >= FREE ? 0.6 : 0.06 + (0.14 * (FREE - midi)) / (FREE - 21));

const WIDEST = 30; // the touch of the middle half of all notes stays this close together
const MIDDLE = 64;
/**
 * How hard the notes of a song are struck. A quiet player stays quiet in sound, but not in loudness.
 * @param {{amp:number}[]} notes
 * @returns {{of:(x:{amp:number})=>number, level:number}} of: the touch of a note, 1 to 127; level: a factor for the whole song
 */
export function touches(notes) {
  const all = notes.map((x) => 127 * x.amp).sort((a, b) => a - b);
  if (!all.length) return { of: () => MIDDLE, level: 1 };
  const at = (part) => all[Math.floor(part * (all.length - 1))];
  const heart = Math.min(78, Math.max(44, at(0.5)));
  // The quick ear tells how sure it is, not how hard a key was struck: no hands differ that much.
  const calm = Math.min(1, WIDEST / Math.max(1, at(0.75) - at(0.25)));
  return {
    of: ({ amp }) => Math.min(HARDEST, Math.max(SOFTEST, heart + calm * (127 * amp - at(0.5)))),
    level: 10 ** ((loudnessOf(MIDDLE) - loudnessOf(heart)) / 20),
  };
}

const CATCH = 0.07; // s after the new chord: the foot goes up with it, and down again
const LONGEST = 6; // s
const TOUCHING = 0.04; // s that a note goes on under the next one
const LATE = 0.25; // s: a pedal that goes down this shortly before the written end is for the next notes
/**
 * What the foot does. When it was heard, notes ring as long as it held them. When it is only known that there is a pedal,
 * notes of the chord ring until the chord or the bar changes; notes beside the chord end when their key is let go, or
 * they would blur it. Without a pedal (swing) every key ends as it is written.
 * @template {{start:number, end:number, midi:number}} T
 * @param {T[]} notes by start
 * @param {{chords:{start:number, end:number, chord:{tones?:number[], bass?:number|null}}[], bars:number[], pedal:boolean|{start:number, end:number}[]}} song
 * @returns {(T & {until:number})[]} until = when the string is quiet
 */
export function ringing(notes, { chords, bars, pedal }) {
  const changes = [...new Set([...chords.map((s) => s.start), ...bars])].sort((a, b) => a - b);
  const heard = Array.isArray(pedal) ? pedal : null;
  const next = new Map(); // key -> when it is struck again
  let c = changes.length;
  let s = chords.length - 1;
  return [...notes].reverse().map((x) => {
    while (c > 0 && changes[c - 1] > x.start + CATCH) c--;
    while (s >= 0 && chords[s].start > x.start + CATCH) s--;
    const { tones = [], bass } = chords[s]?.chord ?? {};
    const inChord = tones.includes(pc(x.midi)) || pc(x.midi) === bass;
    const lift = c < changes.length ? changes[c] + CATCH : Infinity;
    let until = x.end + TOUCHING;
    if (heard) until = Math.max(until, Math.min(x.start + 2 * LONGEST, heard.find((p) => p.start < x.end - LATE && x.end < p.end)?.end ?? 0));
    else if (pedal && inChord) until = Math.max(until, Math.min(lift, x.start + LONGEST));
    until = Math.min(until, next.get(x.midi) ?? Infinity);
    next.set(x.midi, x.start);
    return { ...x, until: Math.max(until, x.start + 0.05) };
  }).reverse();
}

const AFTER = 0.03; // s after the foot went up, until it is down again
const SHORTEST = 0.1; // s
/**
 * When the foot is down: as it was heard; else, when there is a pedal, from each chord or bar to the next one.
 * @param {{chords:{start:number}[], bars:number[], pedal:boolean|{start:number, end:number}[]}} song @param {number} length s
 * @returns {{start:number, end:number}[]}
 */
export function feetOf({ chords, bars, pedal }, length) {
  if (Array.isArray(pedal)) return pedal;
  if (!pedal) return [];
  const changes = [...new Set([...chords.map((s) => s.start), ...bars])].filter((t) => t < length).sort((a, b) => a - b);
  return changes.map((t, i) => ({ start: t + CATCH + AFTER, end: (changes[i + 1] ?? length + LONGEST) + CATCH })).filter((p) => p.end - p.start > SHORTEST);
}

const TOGETHER = 0.02; // s: a pedal that goes down as the key goes up still catches the string
const HELD = 0.15; // s that a string rings on after its key: then the pedal holds it
const LIFT = 0.1; // s: strings that fall silent together
/**
 * When the pedal was down, as far as the strings tell: some ring on after their keys went up, and when it goes up most of
 * them fall silent at once.
 * @param {{start:number, end:number, rings?:number}[]} notes by start
 * @returns {{start:number, end:number}[]}
 */
export function pedalFrom(notes) {
  const held = notes.flatMap(({ end, rings = 0 }) => (rings > end + HELD ? [{ end, rings }] : [])).sort((a, b) => a.rings - b.rings);
  const lifts = held.flatMap(({ rings: t }, i) => {
    let together = 1;
    let goOn = 0;
    for (let k = i - 1; k >= 0 && held[k].rings > t - LIFT; k--) together++;
    for (let k = i + 1; k < held.length && held[k].rings < t + 8; k++) {
      if (held[k].rings < t + LIFT) together++;
      else if (held[k].end < t) goOn++;
    }
    return together > 1 && together > 2 * goOn ? [t] : [];
  });
  const out = [];
  for (const { end: start, rings: end } of [...held].sort((a, b) => a.end - b.end)) {
    const last = out.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out.flatMap(({ start, end }) => {
    const cuts = lifts.filter((t) => t > start + HELD && t < end - HELD).filter((t, i, all) => !i || t - all[i - 1] > HELD);
    return [start, ...cuts].map((from, i) => ({ start: from + (i ? LIFT / 2 : 0), end: cuts[i] ?? end }));
  });
}

/**
 * The notes as they were heard, each with the time its string is quiet: the foot holds it after the key.
 * @template {{start:number, end:number, midi:number}} T
 * @param {T[]} notes by start @param {{start:number, end:number}[]} feet by start
 * @returns {(T & {until:number})[]}
 */
export function asPlayed(notes, feet) {
  const next = new Map(); // key -> when it is struck again
  let p = feet.length - 1;
  return [...notes].reverse().map((x) => {
    while (p > 0 && feet[p].start > x.end + TOGETHER) p--;
    // notes that begin earlier may end later: look around
    let q = p;
    while (q + 1 < feet.length && feet[q + 1].start <= x.end + TOGETHER) q++;
    const foot = feet[q];
    let until = Math.max(x.rings ?? 0, foot && foot.start <= x.end + TOGETHER && x.end < foot.end ? foot.end : x.end);
    until = Math.max(x.start + 0.05, Math.min(until, next.get(x.midi) ?? Infinity));
    next.set(x.midi, x.start);
    return { ...x, until };
  }).reverse();
}
