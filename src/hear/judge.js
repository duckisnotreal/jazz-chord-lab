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
// loudest moments of the recording: fitted to pianos that note it down.
const PARTIALS = [1, 2, 3, 4];
const TOUCH = { from: 0.267, mean: 0.0108, sum: 0.0027, key: 0.0069, edge: 0.0371 };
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

/** @typedef {{mean:number[], spread:number[], layers:{m:number[][], b:number[]}[]}} Judge */

/** The chance, 0..1, that a note with these facts was played. */
export function chanceOf({ mean, spread, layers }, facts) {
  let x = facts.map((v, i) => (v - mean[i]) / spread[i]);
  layers.forEach(({ m, b }, k) => {
    const last = k === layers.length - 1;
    x = m.map((row, i) => {
      let sum = b[i];
      for (let j = 0; j < row.length; j++) sum += row[j] * x[j];
      return last ? 1 / (1 + Math.exp(-sum)) : Math.tanh(sum);
    });
  });
  return x[0];
}

/** The strikes that the pocket ear hears without the help of the quick one. */
export const ownStrikes = (heard) => possible(heard, []).filter((x) => x.facts[1] >= OWN);

const PLAYED = 0.4;
const AGAIN = 0.055; // s: struck twice this soon is one strike heard twice
const HOLDS = [0.8, 0.5, 0.3]; // chance of ringing while the key is down; the first that says anything counts
const FEW = 1; // frames that say nothing
const HOLES = 2; // frames below it that end the note
const SHORT = 0.06; // s

/**
 * The notes that were played, from what both ears heard.
 * @param {Heard} heard
 * @param {Note[]} light in the same time
 * @param {(facts:number[]) => number} chance
 * @returns {Note[]}
 */
export function playedNotes(heard, light, chance) {
  const { ringing, frames, lead } = heard;
  const byKey = new Map();
  for (const x of possible(heard, light)) {
    const sure = chance(x.facts);
    if (sure < PLAYED) continue;
    const mine = byKey.get(x.midi) ?? byKey.set(x.midi, []).get(x.midi);
    const last = mine.at(-1);
    if (last && x.start - last.start < AGAIN) {
      if (sure > last.sure) mine[mine.length - 1] = { ...x, sure };
    } else mine.push({ ...x, sure });
  }
  const out = [];
  for (const [midi, mine] of byKey) {
    const lightHere = light.filter((y) => y.midi === midi);
    mine.forEach(({ t, start, amp }, i) => {
      const until = mine[i + 1]?.start ?? Infinity;
      const rings = (limit) => {
        let end = t + 1;
        for (let u = t + 1, holes = 0; u < frames && (u - lead) * FRAME < until && holes < HOLES; u++) {
          if (ringing[u * KEYS + midi - LOW_MIDI] >= limit) [end, holes] = [u + 1, 0];
          else holes++;
        }
        return end - t > FEW ? (end - lead) * FRAME - LATE : 0;
      };
      // The shorter of what both ears say; an ear that hardly hears it ring says nothing.
      const same = lightHere.find((y) => Math.abs(y.start - start) < SAME && y.end > start + SHORT);
      const said = [HOLDS.map(rings).find(Boolean), same?.end].filter(Boolean);
      const stop = Math.min(...said, until === Infinity && !said.length ? start + SHORT : until);
      out.push({ start, end: Math.max(stop, Math.min(start + SHORT, until)), midi, amp });
    });
  }
  return out.sort((a, b) => a.start - b.start || a.midi - b.midi);
}
