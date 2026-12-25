// A second look at what the exact ear is not sure of. It gives each strike that could have been a score, and around its
// limit there are as many notes as mistakes: soft octaves inside a chord that nobody would miss in the score, and
// overtones that nobody played. What sounds at the partials of a key right before and right after the strike tells most
// of them apart. A small network weighs that, together with what the ear says about the keys around it.
import { createFft } from '../audio/echo.js';
import { HEAR_SR, HOP } from './features.js';
import { think } from './judge.js';
import { LOW_KEY } from './network.js';

/** @typedef {import('./decode.js').Scores} Scores */
/** @typedef {{key:number, first:number, from:number, to:number, score:number, facts:number[]}} Strike first: its frame; from, to: the frames that mean the same strike */

const LOOK = -4.5; // score from which a strike is looked at
const LOOK_ALONE = 0.75; // added to a score that got no second look: far too little for one below that
const SAME = 2; // frames: one strike
const LONGEST = 5; // frames
const NOTHING = -7; // the score of a key that is not suspected
const N = 4096; // samples before and after a strike that are looked at
const SHORT = 1024; // the same for the moment of the strike itself, on high keys
const BEFORE = Math.round(0.015 * HEAR_SR); // so far before it the look back ends
const AFTER = Math.round(0.01 * HEAR_SR); // so far after it the look ahead begins
const LATER = Math.round(0.15 * HEAR_SR);
const PARTIALS = [1, 2, 3, 4, 5, 6];
const BETWEEN = [0.5, 1.5, 2.5, 3.5, 4.5]; // partials of the key an octave lower that are none of this one
const THIRDS = [1 / 3, 2 / 3, 4 / 3, 5 / 3]; // the same of the key a twelfth lower
const WIDE = 0.012; // of a frequency: strings are not exactly in tune with it
const QUIET = -80; // dB
const NEIGHBOURS = [12, -12, -19, -24, -28];
const SOON = 9; // frames until the same key is struck again

const looks = new Map(); // length -> {window, fft}
const lookOf = (n) => {
  if (!looks.has(n)) looks.set(n, { window: Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n)), fft: createFft(n) });
  return looks.get(n);
};

/** The strikes of one key: the best score at each first frame, and only the best of frames next to each other. @param {Scores} scores */
function strikesOf({ b, e, s }) {
  const best = new Map();
  for (let i = 0; i < b.length; i++) {
    const got = best.get(b[i]);
    if (!got || s[i] > got.score) best.set(b[i], { first: b[i], last: e[i], score: s[i] });
  }
  const out = [];
  let from = -Infinity;
  for (const x of [...best.values()].sort((p, q) => p.first - q.first)) {
    if (out.length && x.first - out.at(-1).end <= SAME && x.first - from <= LONGEST) {
      out.at(-1).end = x.first;
      if (x.score > out.at(-1).score) Object.assign(out.at(-1), x);
    } else {
      out.push({ ...x, from: x.first, end: x.first });
      from = x.first;
    }
  }
  return out;
}

/** How loud a frequency is in a piece of the recording, in dB. */
function createLooker(pcm, n) {
  const { window, fft } = lookOf(n);
  const seen = new Map();
  const spectrum = (at) => {
    let out = seen.get(at);
    if (out) return out;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = Math.max(0, -at); i < n && at + i < pcm.length; i++) re[i] = pcm[at + i] * window[i];
    fft(re, im);
    out = new Float32Array(n / 2);
    for (let k = 0; k < n / 2; k++) out[k] = re[k] * re[k] + im[k] * im[k];
    seen.set(at, out);
    return out;
  };
  return {
    forget: (before) => {
      for (const at of seen.keys()) if (at < before) seen.delete(at);
    },
    level(at, hz) {
      const wide = Math.max(1.2, (WIDE * hz * n) / HEAR_SR);
      const middle = (hz * n) / HEAR_SR;
      const x = spectrum(at);
      let most = 0;
      for (let k = Math.max(1, Math.ceil(middle - wide)); k <= middle + wide && k < n / 2; k++) if (x[k] > most) most = x[k];
      return 10 * Math.log10(most + 1e-9);
    },
  };
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const clip = (v, low, high) => Math.min(high, Math.max(low, v));

/**
 * Every strike worth a second look, with what is known about it.
 * @param {Scores[]} scores of each key, averaged over the pieces
 * @param {Float32Array} pcm the recording, mono at HEAR_SR
 * @returns {Strike[]} in the order of time
 */
export function strikesIn(scores, pcm) {
  const all = scores.map(strikesOf);
  const at = all.map((list) => {
    const by = new Map();
    for (const x of list) by.set(x.first, x);
    return by;
  });
  const said = (key, frame, around = 3) => {
    let best = NOTHING;
    for (let f = frame - around; f <= frame + around; f++) best = Math.max(best, at[key]?.get(f)?.score ?? NOTHING);
    return best;
  };
  const list = all.flatMap((strikes, key) => strikes.map((x, i) => ({ ...x, key, before: strikes[i - 1], after: strikes[i + 1] })))
    .filter((x) => x.score > LOOK).sort((a, b) => a.first - b.first || a.key - b.key);
  const { level, forget } = createLooker(pcm, N);
  const short = createLooker(pcm, SHORT);
  // The loud moments of the recording are the measure.
  const tops = list.filter((x) => x.score > 2).map((x) => level(x.first * HOP + AFTER, 440 * 2 ** ((LOW_KEY + x.key - 69) / 12))).sort((a, b) => a - b);
  const full = tops[Math.floor(0.9 * tops.length)] ?? 0;
  forget(Infinity);
  let from = 0;
  return list.map((x) => {
    const { key, first, last, score } = x;
    const midi = LOW_KEY + key;
    const hz = 440 * 2 ** ((midi - 69) / 12);
    const sample = first * HOP;
    while (list[from].first < first - SAME) from++;
    let [above, below] = [0, 0];
    for (let i = from; i < list.length && list[i].first <= first + SAME; i++) {
      if (list[i] === x || list[i].score <= 0) continue;
      if (list[i].key > key) above++;
      else below++;
    }
    forget(sample - 2 * N);
    short.forget(sample - 2 * N);
    const db = (start, f) => (f > 0.48 * HEAR_SR ? QUIET : clip(level(start, f) - full, QUIET, 20));
    const [then, now, later] = [sample - BEFORE - N, sample + AFTER, sample + AFTER + LATER];
    const loud = PARTIALS.map((k) => db(now, k * hz));
    const rise = PARTIALS.map((k, i) => clip(loud[i] - db(then, k * hz), -20, 40));
    const between = BETWEEN.map((k) => db(now, k * hz));
    const betweenRise = BETWEEN.slice(0, 3).map((k, i) => clip(between[i] - db(then, k * hz), -20, 40));
    const thirds = THIRDS.map((k) => db(now, k * hz));
    // The strike itself, in steps of a twentieth of a second.
    const moment = [1, 2].map((k) => {
      const f = Math.max(150, k * hz);
      return clip(short.level(sample + BEFORE, f) - short.level(sample - BEFORE - SHORT, f), -20, 40);
    });
    const rings = x.before && x.before.last >= first && x.before.score > 0 ? x.before : null;
    const facts = [
      score / 4,
      Math.log(1 + last - first) / 3,
      ...NEIGHBOURS.map((d) => said(key + d, first) / 4),
      Math.max(said(key - 1, first), said(key + 1, first)) / 4,
      Math.max(said(key - 2, first), said(key + 2, first)) / 4,
      rings ? 1 : 0,
      rings ? Math.min(1, (first - rings.first) / 40) : 0,
      x.before && !rings ? clip(1 - (first - x.before.first) / 20, 0, 1) : 0,
      x.after && x.after.first - first < SOON ? x.after.score / 4 : NOTHING / 4,
      above / 3,
      below / 3,
      (midi - 60) / 20,
      ((midi - 60) / 20) ** 2,
      ...loud.map((v) => v / 30 + 1),
      ...rise.map((v) => v / 20),
      ...[0, 1].map((i) => clip(db(later, PARTIALS[i] * hz) - loud[i], -30, 15) / 15),
      ...between.map((v, i) => (v - loud[i]) / 20),
      ...betweenRise.map((v) => v / 20),
      ...thirds.map((v) => (v - loud[0]) / 20),
      ...moment.map((v) => v / 20),
    ];
    return { key, first, from: x.from, to: x.end, score, facts };
  });
}

/**
 * The scores after the second look: a note was played where they are above 0. What is far below the limit stays there.
 * @param {Scores[]} scores of each key, averaged over the pieces
 * @param {Float32Array} pcm mono at HEAR_SR
 * @param {import('./judge.js').Judge} net
 * @returns {Scores[]}
 */
export function lookAgain(scores, pcm, net) {
  const change = scores.map(() => []); // of each key: {from, to, by}
  for (const x of strikesIn(scores, pcm)) change[x.key].push({ from: x.from, to: x.to, by: think(net, x.facts) - x.score });
  return scores.map(({ b, e, s }, key) => {
    let k = 0;
    const mine = change[key];
    return { b, e, s: s.map((v, i) => {
      while (k < mine.length && mine[k].to < b[i]) k++;
      return mine[k]?.from <= b[i] ? v + mine[k].by : v + LOOK_ALONE;
    }) };
  });
}
