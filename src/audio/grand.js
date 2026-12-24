// The recorded grand piano, without any sound in here: which recording plays a
// note, how loud and how bright, how long the string rings on, and how hard and
// how long the notes of a song were played.
import { pc } from '../music/theory.js';
import { LOUDER, RECORDED } from './grand-levels.js';

const NAMES = { 0: 'C', 3: 'Eb', 6: 'Gb', 9: 'A' };
/** The touches (1 soft to 127 hard) that were recorded. */
export const LAYERS = Object.keys(LOUDER).map(Number);
export const USUAL = 60; // the layer for single chords, and the first that is loaded
const LOUDNESS = 0.25; // dB for each step of touch
const BRIGHTNESS = 0.16; // dB of the high tones for each step away from the recorded touch
const MOST = 5; // dB
const SOFTEST = 12;
const HARDEST = 124;
const FREE = 90; // midi: the shortest strings of a piano have no dampers

const nearest = (list, x) => list.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
/** The recorded note that plays this key. @param {number} midi */
export const recordedFor = (midi) => nearest(RECORDED, midi);
/** @param {number} touch */
export const layerFor = (touch) => nearest(LAYERS, touch);
export const fileOf = (from, layer) => `${layer}/${NAMES[from % 12]}${Math.floor(from / 12) - 1}.mp3`;

/** How loud (a factor) the recording of note `from` in this layer is played for a touch. */
export const levelOf = (from, layer, touch) => 10 ** ((LOUDNESS * (touch - USUAL) - LOUDER[layer][RECORDED.indexOf(from)]) / 20);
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
    level: 10 ** ((LOUDNESS * (MIDDLE - heart)) / 20),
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
