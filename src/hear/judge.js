// Which notes were really played? The pocket ear and the quick ear make
// different mistakes: one hears overtones and misses inner notes of a chord,
// the other confuses keys that go on ringing. For every note that either of
// them could have heard, a small network looks at what both say about it.
import { agreement } from './agree.js';
import { FRAME, KEYS, LOW_MIDI, MELS, bandAt } from './pocket.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('./pocket.js').Heard} Heard */

const POSSIBLE = 0.03; // chance from which a peak is looked at
const OWN = 0.25; // chance from which the pocket ear alone would write the note
const SAME = 0.07; // s, both ears mean the same strike
const TOGETHER = 0.05; // s, struck at once
const LATE = 0.01; // s, the pocket ear notices a strike this much after it
const RINGS = 0.5;
const OVERTONES = [12, 19, 24, 28, 31];
const BESIDE = [-3, -2, -1, 1, 2, 3]; // frames
const ALONG = [-2, -1, 0, 1, 2, 4, 6, 9];
const AROUND = [-3, -2, -1, 0, 2, 3, 5];
const OUT = -80; // dB, outside the recording

// How hard a key was struck, from its first four partials in dB under the
// loudest moments of the recording: fitted to recorded pianos that were played by a program.
const PARTIALS = [1, 2, 3, 4];
const TOUCH = { from: 0.182, mean: 0.009, sum: 0.0065, key: 0.0083, edge: 0.0204 };
const SOFTEST = 0.08;
const LOUDEST = 0.95;

const hzOf = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** Loudness of the bands against the loud moments of the recording: (frame, band) => dB. */
function levels({ picture, frames }) {
  const tops = [];
  for (let t = 0; t < frames; t++) {
    let top = -Infinity;
    for (let b = 0; b < MELS; b++) top = Math.max(top, picture[t * MELS + b]);
    tops.push(top);
  }
  tops.sort((a, b) => a - b);
  const full = tops[Math.floor(frames * 0.95)] ?? 0;
  return (t, b) => (t < 0 || t >= frames ? OUT : picture[t * MELS + b] - full);
}

/**
 * Every note that could have been struck, with what is known about it.
 * @param {Heard} heard by the pocket ear
 * @param {Note[]} light heard by the quick ear, in the same time
 * @returns {{midi:number, t:number, start:number, amp:number, facts:number[]}[]}
 */
export function possible(heard, light) {
  const { struck, ringing, frames, lead } = heard;
  const level = levels(heard);
  const o = (t, key) => (t < 0 || t >= frames || key < 0 || key >= KEYS ? 0 : struck[t * KEYS + key]);
  const around = (t, key) => Math.max(o(t - 1, key), o(t, key), o(t + 1, key));
  const rings = (from, to, key) => {
    let sum = 0;
    for (let t = from; t <= to; t++) sum += t < 0 || t >= frames ? 0 : ringing[t * KEYS + key];
    return sum / (to - from + 1);
  };
  const byKey = Array.from({ length: KEYS }, () => []);
  for (const x of light) byKey[x.midi - LOW_MIDI]?.push(x);
  const lightAt = (key, at) => (byKey[key] ?? []).reduce((best, x) => (Math.abs(x.start - at) < SAME ? Math.max(best, x.amp) : best), 0);

  const perKey = byKey.map((mine, key) => {
    const out = [];
    for (let t = 0; t < frames; t++) {
      const v = o(t, key);
      if (v < POSSIBLE || v < o(t - 1, key) || v <= o(t + 1, key)) continue;
      const [a, c] = [o(t - 1, key), o(t + 1, key)];
      out.push({ t, start: Math.max(0, (t - lead + (c - a) / (a + v + c)) * FRAME - LATE), chance: v });
    }
    for (const x of mine) {
      if (out.some((y) => Math.abs(y.start - x.start) < SAME)) continue;
      const t = Math.min(frames - 1, Math.round(x.start / FRAME) + lead);
      out.push({ t, start: x.start, chance: Math.max(o(t - 2, key), around(t, key), o(t + 2, key)) });
    }
    return out.sort((a, b) => a.start - b.start);
  });

  const list = perKey.flatMap((mine, key) => mine.map((x, i) => ({ ...x, key, before: mine[i - 1], after: mine[i + 1] }))).sort((a, b) => a.start - b.start || a.key - b.key);
  // How far the two agree about this recording: is it a piano at all?
  const own = list.filter((x) => x.chance >= OWN).map((x) => ({ midi: x.key + LOW_MIDI, start: x.start, amp: 1 }));
  const agrees = [agreement(light, own), agreement(own, light)];
  let from = 0;
  return list.map((x) => {
    const { t, start, key, chance } = x;
    const midi = key + LOW_MIDI;
    while (list[from].start < start - TOGETHER) from++;
    let company = 0;
    for (let i = from; i < list.length && list[i].start < start + TOGETHER; i++) if (list[i] !== x && list[i].chance >= RINGS) company++;
    const now = (b) => Math.max(level(t + 1, b), level(t + 2, b));
    const own = bandAt(hzOf(midi));
    const loud = now(own);
    const db = PARTIALS.map((k) => now(bandAt(hzOf(midi) * k)));
    const mean = db.reduce((a, b) => a + b) / db.length;
    const sum = 10 * Math.log10(db.reduce((a, b) => a + 10 ** (b / 10), 0));
    const touch = TOUCH.from + TOUCH.mean * mean + TOUCH.sum * sum + TOUCH.key * midi + (TOUCH.edge * (midi - 60) ** 2) / 100;
    // A lower key that this could be an overtone of.
    let [under, below, lightUnder] = [0, 0, 0];
    for (const up of OVERTONES) {
      const chanceThere = around(t, key - up);
      if (chanceThere > under) [under, below] = [chanceThere, loud - now(bandAt(hzOf(midi - up)))];
      lightUnder = Math.max(lightUnder, lightAt(key - up, start));
    }
    const lightRings = (byKey[key] ?? []).some((y) => y.start < start - SAME && y.end > start + TOGETHER);
    const gap = x.before ? start - x.before.start : 9;
    const next = x.after ? x.after.start - start : 9;
    const facts = [
      Math.log((chance + 0.003) / (1.003 - chance)) / 3,
      chance,
      rings(t, t + 3, key),
      rings(t - 4, t - 2, key),
      lightAt(key, start) ? 1 : 0,
      lightAt(key, start),
      lightRings ? 1 : 0,
      loud / 30 + 1,
      Math.max(-1, Math.min(1, (loud - Math.max(level(t - 2, own), level(t - 1, own))) / 20)),
      mean / 30 + 1,
      (midi - 60) / 20,
      ((midi - 60) / 20) ** 2,
      under,
      Math.max(-1.5, Math.min(1.5, below / 20)),
      lightUnder,
      around(t, key + 12),
      lightAt(key + 12, start),
      gap < 0.5 ? 1 - gap / 0.5 : 0,
      gap < 0.5 ? x.before.chance : 0,
      next < 0.2 ? x.after.chance : 0,
      company / 4,
      Math.max(around(t, key - 1), around(t, key + 1)),
      ...agrees,
      // what happens just before and after
      ...BESIDE.map((d) => o(t + d, key)),
      ...ALONG.map((d) => rings(t + d, t + d, key)),
      ...[1, 2, 3].flatMap((k) => {
        const b = bandAt(hzOf(midi) * k);
        return AROUND.map((d) => Math.max(-1.5, Math.min(1.5, (level(t + d, b) - level(t + 1, b)) / 20)));
      }),
    ];
    return { midi, t, start, amp: Math.min(LOUDEST, Math.max(SOFTEST, touch)), facts };
  });
}

/** @typedef {{mean:number[], spread:number[], limit?:number, layers:{m:number[][], b:number[]}[]}} Judge */

/** What a small network makes of some facts. */
function think({ mean, spread, limit = Infinity, layers }, facts) {
  let x = facts.map((v, i) => Math.max(-limit, Math.min(limit, (v - mean[i]) / spread[i])));
  layers.forEach(({ m, b }, k) => {
    const last = k === layers.length - 1;
    x = m.map((row, i) => {
      let sum = b[i];
      for (let j = 0; j < row.length; j++) sum += row[j] * x[j];
      return last ? sum : Math.tanh(sum);
    });
  });
  return x[0];
}

/** The strikes that the pocket ear hears without the help of the quick one. */
export const ownStrikes = (heard) => possible(heard, []).filter((x) => x.facts[1] >= OWN);

export const chanceFrom = (odds) => 1 / (1 + Math.exp(-odds));

/** The chance, 0..1, that a note with these facts was played. */
export const chanceOf = (net, facts) => chanceFrom(think(net, facts));
/** The same as log-odds. */
export const oddsOf = (net, facts) => think(net, facts);
/** How long a note was held, as the logarithm of seconds. */
export const lengthOf = (net, facts) => think(net, facts);

export const PLAYED = 0.4;
const AGAIN = 0.055; // s: struck twice this soon is one strike heard twice
const HOLES = 2; // frames below a limit that end the ringing
const SHORT = 0.06; // s
const LONG = 8; // s
const LIMITS = [0.9, 0.8, 0.7, 0.5, 0.3, 0.2, 0.1]; // chances of ringing
const SILENT = LIMITS.indexOf(0.8); // below this the string is quiet, or only a hall is left of it
const FADES = [2, 4, 8, 16, 32]; // frames after the strike
const LOW = 52; // midi: a new bass often lets the pedal go
const HAND = 8; // semitones

const inLog = (seconds) => Math.log(Math.min(LONG, Math.max(SHORT / 2, seconds)));

/**
 * What tells how long a note was held.
 * @param {Heard} heard
 * @param {Note[]} light in the same time
 * @param {{midi:number, t:number, start:number, amp:number}[]} played all notes, by start
 * @returns {number[][]} one list per note
 */
export function ringFacts(heard, light, played) {
  const { ringing, frames, lead } = heard;
  const level = levels(heard);
  const lightBy = Array.from({ length: KEYS }, () => []);
  for (const x of light) lightBy[x.midi - LOW_MIDI]?.push(x);
  return played.map((x, i) => {
    const { midi, t, start, amp } = x;
    const key = midi - LOW_MIDI;
    const gapTo = (fits) => {
      for (let j = i + 1; j < played.length; j++) {
        const gap = played[j].start - start;
        if (gap > LONG) break;
        if (gap > SAME && fits(played[j])) return gap;
      }
      return LONG;
    };
    const again = gapTo((y) => y.midi === midi);
    const ring = (u) => (u < frames ? ringing[u * KEYS + key] : 0);
    const runs = LIMITS.map((limit) => {
      let end = t + 1;
      for (let u = t + 1, holes = 0; u < frames && (u - t) * FRAME < again && holes < HOLES; u++) {
        if (ring(u) >= limit) [end, holes] = [u + 1, 0];
        else holes++;
      }
      return (end - lead) * FRAME - LATE - start;
    });
    const same = lightBy[key].find((y) => Math.abs(y.start - start) < SAME);
    let last = same?.end ?? 0; // the quick ear often breaks a long note in two
    if (same) for (const y of lightBy[key]) if (y.start > same.start && y.start < last + SAME && y.start < start + again - SAME) last = Math.max(last, y.end);
    const [first, second] = [1, 2].map((k) => bandAt(hzOf(midi) * k));
    const at = Math.max(level(t + 1, first), level(t + 2, first));
    const at2 = Math.max(level(t + 1, second), level(t + 2, second));
    const fade = (u, b, from) => Math.max(-2, Math.min(0.5, (level(u, b) - from) / 20));
    let company = 0;
    for (let j = i - 1; j >= 0 && start - played[j].start < TOGETHER; j--) company++;
    for (let j = i + 1; j < played.length && played[j].start - start < TOGETHER; j++) company++;
    return [
      ...runs.map(inLog),
      same ? 1 : 0,
      same ? inLog(same.end - start) : 0,
      same ? inLog(last - start) : 0,
      inLog(again),
      again < LONG ? 1 : 0,
      inLog(gapTo(() => true)),
      inLog(gapTo((y) => Math.abs(y.midi - midi) <= HAND)),
      inLog(gapTo((y) => y.midi < LOW)),
      ...FADES.flatMap((d) => [ring(t + d), fade(t + d, first, at), fade(t + d, second, at2)]),
      (midi - 60) / 20,
      ((midi - 60) / 20) ** 2,
      amp,
      company / 4,
    ];
  });
}

const HARDLY = 0.02;

/** Every strike that is possible at all, with the chance that it was played. @param {Heard} heard @param {Note[]} light @param {(facts:number[]) => number} chance */
export const weighed = (heard, light, chance) => possible(heard, light).map((x) => ({ ...x, sure: chance(x.facts) })).filter((x) => x.sure > HARDLY);

const SAY = 0.5; // how much the second network says
/** C3: below it hardly anybody sings, and a chord needs its bass. */
export const DEEP = 48;
const NEARBY = 2; // s on both sides
const CALM = 8; // notes a second: here it has its full say
const FAST = 11; // and from here on none: in a storm of notes it takes too many faint ones for leftovers

/**
 * The same for what is left of a recording when a singer was taken out of it: a second network knows what such leftovers
 * sound like, and both decide together. Not about deep notes: it cannot tell the left hand from a bass player.
 * @param {Heard} heard
 * @param {Note[]} light in the same time
 * @param {{chance:Judge, left:Judge}} nets
 */
export function weighedLeft(heard, light, { chance, left }) {
  const all = possible(heard, light).map((x) => ({ ...x, say: think(chance, x.facts) }));
  const sure = all.filter((x) => chanceFrom(x.say) >= PLAYED).map((x) => x.start).sort((a, b) => a - b);
  const before = (t) => {
    let [from, to] = [0, sure.length];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (sure[middle] < t) from = middle + 1;
      else to = middle;
    }
    return from;
  };
  return all.map(({ say, ...x }) => {
    if (x.midi < DEEP) return { ...x, sure: chanceFrom(say) };
    const speed = (before(x.start + NEARBY) - before(x.start - NEARBY)) / (2 * NEARBY);
    const part = SAY * Math.min(1, Math.max(0, (FAST - speed) / (FAST - CALM)));
    return { ...x, sure: chanceFrom((1 - part) * say + part * think(left, x.facts)) };
  }).filter((x) => x.sure > HARDLY);
}

/**
 * The notes that were played, from what both ears heard.
 * @param {Heard} heard
 * @param {Note[]} light in the same time
 * @param {{chance:(facts:number[]) => number, length:(facts:number[]) => number}} judge chance: that a note was
 *   played; length: how long it was held, as the logarithm of seconds
 * @param {ReturnType<typeof weighed>} [strikes]
 * @returns {(Note & {rings:number})[]} rings: when the string is quiet, the pedal can hold it longer than the key
 */
export function playedNotes(heard, light, { chance, length }, strikes = weighed(heard, light, chance)) {
  const byKey = new Map();
  for (const x of strikes) {
    const { sure } = x;
    if (sure < PLAYED) continue;
    const mine = byKey.get(x.midi) ?? byKey.set(x.midi, []).get(x.midi);
    const last = mine.at(-1);
    if (last && x.start - last.start < AGAIN) {
      if (sure > last.sure) mine[mine.length - 1] = { ...x, sure };
    } else mine.push({ ...x, sure });
  }
  const played = [...byKey.values()].flatMap((mine) => mine.map((x, i) => ({ ...x, until: mine[i + 1]?.start ?? Infinity })));
  played.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const facts = ringFacts(heard, light, played);
  const over = (heard.frames - heard.lead) * FRAME; // the recording ends here
  return played.map(({ midi, start, amp, until }, i) => {
    const held = Math.max(SHORT, Math.min(Math.exp(length(facts[i])), over - start));
    const end = Math.min(until, start + held);
    return { start, end, midi, amp, rings: Math.min(until, Math.max(end, start + Math.exp(facts[i][SILENT]))) };
  });
}
