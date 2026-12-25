// Makes the piano sound like the one in the recording: how strong each octave is in both, and the filters that turn one
// into the other. Pure numbers.
import { createFft } from './echo.js';

/** The middle of each octave, Hz. */
export const OCTAVES = [63, 125, 250, 500, 1000, 2000, 4000, 8000];
const HEARD = [1, 7]; // the octaves (from, to) that make up the loudness
/** dB under the whole sound: a weaker octave tells nothing (no such note was played). */
const NOTHING = [-26, -30, -36, -36, -40, -48, -60, -70];
const CLEAR = 12; // dB under the loudest piece: in a softer one the noise of the recording may be louder than the string
const LOUDER = 7; // dB, at most
const SOFTER = 12;
const LEVEL = 9;
const WIDTH = 1.2; // Q of a filter one octave wide
const EDGE = 1 / 16; // of a piece fades in, and out
const BEFORE = 0.12; // s before a strike a piece begins: the attack is the brightest part

const ffts = new Map();
/** How strong each octave is. @param {Float32Array} x one side @param {number} rate @returns {number[]} */
export function octavesOf(x, rate) {
  const n = 2 ** Math.round(Math.log2(1.3 * rate));
  if (!ffts.has(n)) ffts.set(n, createFft(n));
  const powers = OCTAVES.map(() => 0);
  const weight = (i) => (i < EDGE * n ? 0.5 - 0.5 * Math.cos((Math.PI * i) / (EDGE * n)) : 1);
  let windows = 0;
  for (let from = 0; from === 0 || from + n <= x.length; from += n / 2) {
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    for (let i = 0; i < n && from + i < x.length; i++) re[i] = x[from + i] * weight(Math.min(i, n - 1 - i));
    ffts.get(n)(re, im);
    OCTAVES.forEach((hz, b) => {
      const to = Math.min(n / 2, (hz * Math.SQRT2 * n) / rate);
      for (let k = Math.ceil((hz * Math.SQRT1_2 * n) / rate); k < to; k++) powers[b] += (re[k] * re[k] + im[k] * im[k]) / (n * n);
    });
    windows++;
  }
  return powers.map((p) => p / windows);
}

/** How much stronger the two sides are than their middle, 1 to 2: the ears get more than a recording in mono holds. */
export function widthOf(left, right) {
  let [sides, middle] = [0, 0];
  for (let i = 0; i < left.length; i++) {
    sides += (left[i] ** 2 + right[i] ** 2) / 2;
    middle += ((left[i] + right[i]) / 2) ** 2;
  }
  return middle ? sides / middle : 1;
}

const sum = (powers) => powers.slice(...HEARD).reduce((a, b) => a + b, 0);
const dB = (x) => 10 * Math.log10(x + 1e-20);
const within = (x, low, high) => Math.min(high, Math.max(low, x));
const middle = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};

/**
 * What the piano needs to sound like the recording.
 * @param {{ours:number[], theirs:number[], wide?:number}[]} pieces of the song: the octaves of both in mono, and how wide ours is
 * @returns {{octaves:number[], level:number}|null} dB; null when nothing can be told
 */
export function toneBetween(pieces) {
  const good = pieces.filter((p) => dB(sum(p.ours)) > -80 && dB(sum(p.theirs)) > -80);
  if (!good.length) return null;
  const level = middle(good.map((p) => dB(sum(p.theirs)) - dB(sum(p.ours))));
  const found = OCTAVES.map((_, b) => {
    const loudest = Math.max(...good.map((p) => dB(p.ours[b])));
    const all = good.filter((p) => dB(p.ours[b]) - dB(sum(p.ours)) > NOTHING[b] && dB(p.ours[b]) > loudest - CLEAR).map((p) => dB(p.theirs[b]) - dB(p.ours[b]));
    return all.length ? middle(all) - level : null;
  });
  const known = found.flatMap((x, b) => (x === null ? [] : [b]));
  if (!known.length) return null;
  const octaves = found.map((x, b) => {
    const near = known.reduce((a, k) => (Math.abs(k - b) < Math.abs(a - b) ? k : a));
    return within(/** @type {number} */ (x ?? found[near]), -SOFTER, LOUDER);
  });
  const wide = middle(good.map((p) => dB(p.wide ?? 1)));
  return { octaves, level: within(level - wide, -LEVEL, LEVEL) };
}

/** The numbers of a filter as the Web Audio API makes it. @returns {{b:number[], a:number[]}} */
export function numbersOf({ type, frequency, Q, gain }, rate) {
  const A = 10 ** (gain / 40);
  const w0 = (2 * Math.PI * frequency) / rate;
  const [c, s] = [Math.cos(w0), Math.sin(w0)];
  if (type === 'peaking') {
    const alpha = s / (2 * Q);
    return { b: [1 + alpha * A, -2 * c, 1 - alpha * A], a: [1 + alpha / A, -2 * c, 1 - alpha / A] };
  }
  const k = type === 'lowshelf' ? 1 : -1;
  const alpha = 2 * Math.sqrt(A) * (s / 2) * Math.SQRT2;
  return {
    b: [A * (A + 1 - k * (A - 1) * c + alpha), 2 * k * A * (A - 1 - k * (A + 1) * c), A * (A + 1 - k * (A - 1) * c - alpha)],
    a: [A + 1 + k * (A - 1) * c + alpha, -2 * k * (A - 1 + k * (A + 1) * c), A + 1 + k * (A - 1) * c - alpha],
  };
}

/** What it does at a frequency, in dB. */
export function responseOf(filter, rate, hz) {
  const { b, a } = numbersOf(filter, rate);
  const w = (2 * Math.PI * hz) / rate;
  const power = ([x, y, z]) => (x + y * Math.cos(w) + z * Math.cos(2 * w)) ** 2 + (y * Math.sin(w) + z * Math.sin(2 * w)) ** 2;
  return 10 * Math.log10(power(b) / power(a));
}

/**
 * Filters, one for each octave, that together do this.
 * @param {number[]} octaves dB @param {number} rate
 * @returns {{type:'lowshelf'|'peaking'|'highshelf', frequency:number, Q:number, gain:number}[]}
 */
export function filtersFor(octaves, rate) {
  const last = OCTAVES.length - 1;
  const filters = OCTAVES.map((hz, b) => ({
    type: /** @type {any} */ (b === 0 ? 'lowshelf' : b === last ? 'highshelf' : 'peaking'),
    frequency: b === 0 ? hz * Math.SQRT2 : b === last ? hz * Math.SQRT1_2 : hz,
    Q: WIDTH,
    gain: octaves[b],
  }));
  // Neighbours reach into each other: a few rounds until the sum is right.
  for (let round = 0; round < 12; round++) {
    const is = OCTAVES.map((hz) => filters.reduce((all, f) => all + responseOf(f, rate, hz), 0));
    filters.forEach((f, b) => (f.gain = within(f.gain + 0.7 * (octaves[b] - is[b]), -18, 14)));
  }
  return filters;
}

export const SPAN = 1.486; // s of a song that are compared at once: 2^15 samples at 22050 Hz
/**
 * Places of a song to compare, spread over a part of it: in each piece of it where the most is heard.
 * @param {{start:number, until:number, touch:number}[]} strikes @param {number} from s @param {number} to @param {number} count
 * @returns {{at:number, strikes:any[]}[]} each with the strikes that sound there
 */
export function placesIn(strikes, from, to, count) {
  const step = Math.max(SPAN, (to - from) / count);
  const places = [];
  for (let start = from; start + SPAN <= to + 1e-6; start += step) {
    let best = null;
    let most = 0;
    const end = Math.min(to, start + step + SPAN / 2);
    const near = strikes.filter((x) => x.start < end && x.until > start);
    for (const { start: struck } of near) {
      const at = Math.max(0, struck - BEFORE);
      if (at < start || at + SPAN > end) continue;
      const here = near.filter((x) => x.start < at + SPAN && x.until > at + 0.05);
      const heard = here.reduce((all, x) => all + x.touch ** 4 * (Math.min(x.until, at + SPAN) - Math.max(x.start, at)), 0);
      if (heard > most) [best, most] = [{ at, strikes: here }, heard];
    }
    if (best) places.push(best);
  }
  return places;
}

/** The filters as a part of the sound (browser). @param {AudioContext} ctx @param {AudioNode} to */
export function createTone(ctx, to) {
  const flat = OCTAVES.map(() => 0);
  const input = ctx.createGain();
  const nodes = filtersFor(flat, ctx.sampleRate).map(({ type, frequency, Q }) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = Q;
    node.gain.value = 0;
    return node;
  });
  [input, ...nodes].reduce((a, b) => a.connect(b)).connect(to);
  return {
    input,
    /** @param {{octaves:number[], level:number}|null} tone @param {number} [slow] s; 0: at once */
    set(tone, slow = 0.15) {
      const go = (param, value) => (slow ? param.setTargetAtTime(value, ctx.currentTime, slow) : param.setValueAtTime(value, ctx.currentTime));
      filtersFor(tone?.octaves ?? flat, ctx.sampleRate).forEach((f, i) => go(nodes[i].gain, f.gain));
      go(input.gain, 10 ** ((tone?.level ?? 0) / 20));
    },
  };
}
