// The steady noise of a recording (hiss, a fan, hum of the mains) and how to take it away without hurting the music.
// The recording is looked at as pictures of its tones, four of them over each moment.
import { createFft } from '../audio/echo.js';

export const SIZE = 4096; // samples that one picture shows: fine enough to see the noise between the tones of a low chord
export const HOP = SIZE / 4;
export const BINS = SIZE / 2 + 1;
const EVEN = 2; // what the four windows, each used on the way there and back, add up to

const SILENT = 1e-11; // power of a picture with nothing in it at all: no recording, only zeros

// What noise looks like: patches of some moments and some neighbouring tones, all about equally loud.
const LONG = 8; // pictures in a patch
const WIDE = 2; // bins to each side
const NEXT = 3; // pictures to the next patch
const ALIKE = 7; // how little patches of noise differ: as the mean of so many would
const LEVELS = 360; // steps of the histogram
const STEP = 0.5; // dB
const LOWEST = -140; // dB
const LOWEST_TONE = 40; // Hz, where the first band begins
const PASSAGE = 24; // s: a fan may be switched on, the microphone may turn itself up
const OTHERS = 0.2; // how much the other passages count
const SURE = 0.01; // share of a band's patches that have to be noise
const RISE = 4; // dB for each octave down that noise may get louder, where the music hides it
const HOLES_FROM = 8000; // Hz: up there, compressed files leave out what hardly anybody hears, the noise too
const HOLES = 0.1;
const HUM = 4; // dB between the quietest and the usual: a tone that is always there is no music
const HUM_TO = 200; // bins

// Noise is even: from tone to tone and from moment to moment. Where a band is that for a while, its noise can simply be measured.
const SPOT = 1; // s
const EVEN_MOST = -0.27; // mean of the logarithms less the logarithm of the mean: noise that differs in both channels
const EVEN_LEAST = -0.6; // noise that is the same in both
const EVEN_ENOUGH = 0.12;
const TONES_LEAST = 16; // bins a band needs to tell
const TOGETHER = 4; // even bands that are enough to say how the noise of the others has changed

// Measuring again where only noise sounds.
const PLACE = 0.7; // s from one place to the next
const AROUND = 3; // pictures before and after
const ONLY_NOISE = 1.5; // times the noise: less than that, and there is no music in it
const CUT = 0.97; // what leaving out the louder ones makes the mean smaller
const PAUSE = 0.85; // share of the tones that are quiet when nobody plays
const PAUSES = 0.6; // s of pauses that are enough to hear each tone of the noise by itself

const window = Float32Array.from({ length: SIZE }, (_, i) => Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE)));

/** How many pictures a recording has; the first begins before it. */
export const pictures = (length) => Math.ceil(length / HOP) + 3;
const placeOf = (t) => (t - 3) * HOP;

/** Goes through a recording, two channels at a time: as the two halves of complex numbers they need one transform. */
export function createCamera([left, right = left]) {
  const fft = createFft(SIZE);
  const [re, im] = [new Float32Array(SIZE), new Float32Array(SIZE)];
  return {
    re,
    im,
    /** Look at picture t. */
    look(t) {
      const from = placeOf(t);
      for (let i = 0; i < SIZE; i++) {
        const at = from + i;
        re[i] = at >= 0 && at < left.length ? left[at] * window[i] : 0;
        im[i] = at >= 0 && at < left.length ? right[at] * window[i] : 0;
      }
      fft(re, im);
    },
    /** The power of both channels together, in each bin. */
    power(out) {
      for (let k = 0; k < BINS; k++) {
        const m = (SIZE - k) & (SIZE - 1);
        out[k] = (re[k] ** 2 + im[k] ** 2 + re[m] ** 2 + im[m] ** 2) / (4 * SIZE);
      }
    },
  };
}

/**
 * The way back: pictures times gains, added up. What no later picture touches is written at once, so a recording can be printed over
 * itself: a long one fits into the memory only once. @param {Float32Array[]} channels two, or one that takes the middle of both
 */
export function createPrinter(channels) {
  const fft = createFft(SIZE);
  const [re, im] = [new Float32Array(SIZE), new Float32Array(SIZE)];
  const waiting = channels.map(() => new Float32Array(SIZE));
  return (t, camera, gains) => {
    for (let k = 0; k < BINS; k++) {
      const m = (SIZE - k) & (SIZE - 1);
      re[k] = camera.re[k] * gains[k];
      im[k] = camera.im[k] * gains[k];
      re[m] = camera.re[m] * gains[k];
      im[m] = camera.im[m] * gains[k];
    }
    fft(im, re); // swapped: back
    const from = placeOf(t);
    channels.forEach((out, c) => {
      const sum = waiting[c];
      for (let i = 0; i < SIZE; i++) sum[i] += ((channels.length === 2 ? (c ? im[i] : re[i]) : (re[i] + im[i]) / 2) * window[i]) / (SIZE * EVEN);
      for (let i = Math.max(0, -from), to = Math.min(HOP, out.length - from); i < to; i++) out[from + i] = sum[i];
      sum.copyWithin(0, HOP);
      sum.fill(0, SIZE - HOP);
    });
  };
}

/** Where a recording ends: files that were made small have nothing at all above 16 kHz or so. */
function endOf(mean, rate) {
  const from = Math.round((5000 * SIZE) / rate);
  const above = new Float32Array(BINS + 1);
  for (let k = BINS - 1; k >= 0; k--) above[k] = Math.max(above[k + 1], mean[k]);
  for (let k = BINS - 14; k > from; k--) {
    let here = 0;
    for (let j = k - 25; j <= k; j++) here = Math.max(here, mean[j]);
    if (here > 30 * above[k + 12] + 1e-13) return k;
  }
  return BINS;
}

/** The borders of the bands in which the noise is looked for: thirds of an octave, and never too narrow. */
function bandsTo(end, rate, share = 1 / 3, least = 60, first = LOWEST_TONE) {
  const edges = [];
  for (let f = first; f < rate / 2.4; f = Math.max(f * 2 ** share, f + least)) {
    const k = Math.round((f * SIZE) / rate);
    if (k < end - 12 && k !== edges[edges.length - 1]) edges.push(k);
  }
  edges.push(Math.min(end - 6, Math.round((rate / 2.4) * (SIZE / rate))));
  return edges;
}

// How patches of noise are spread around its true level.
const SPREAD = 40;
const shape = (() => {
  const s = Array.from({ length: 2 * SPREAD + 1 }, (_, i) => {
    const x = 10 ** (((i - SPREAD) * STEP) / 10);
    return Math.exp(ALIKE * Math.log(x) - ALIKE * x);
  });
  const all = s.reduce((a, b) => a + b);
  return s.map((v) => v / all);
})();
const shapeSum = shape.map(((sum) => (v) => (sum += v))(0));

/**
 * The level of the noise in a band: patches of noise crowd around it, those of music lie anywhere above.
 * @returns {[number, number]} dB, and which share of the patches is noise
 */
function crowd(histogram, holes) {
  let [first, top, total] = [0, LEVELS - 1, 0];
  while (first < LEVELS && !histogram[first]) first++;
  if (first === LEVELS) return [LOWEST, 0];
  while (!histogram[top]) top--;
  for (let i = first; i <= top; i++) total += histogram[i];
  let best = [-Infinity, first, 0];
  for (let level = first; level <= Math.min(top, first + 120); level++) {
    const width = Math.max(8, top - level + 1);
    const nothing = holes ? HOLES / Math.max(20, level - first) : 1e-9;
    let [share, fits] = [0.3, 0];
    for (let round = 0; round < 12; round++) {
      let noisy = 0;
      fits = 0;
      for (let i = first; i <= top; i++) {
        if (!histogram[i]) continue;
        const d = i - level + SPREAD;
        const noise = d >= 0 && d <= 2 * SPREAD ? share * shape[d] : 0;
        const music = ((1 - share) * (d < 0 ? 0 : d > 2 * SPREAD ? 1 : shapeSum[d])) / width;
        const any = noise + music + (d < SPREAD ? nothing : 1e-9);
        noisy += (histogram[i] * noise) / any;
        fits += histogram[i] * Math.log(any);
      }
      share = Math.min(0.999, Math.max(0.001, noisy / total));
    }
    if (fits > best[0]) best = [fits, level, share];
  }
  return [LOWEST + best[1] * STEP, best[2]];
}

/** From bands to bins, along a line from the middle of one band to the next. */
function spread(edges, values, out, each) {
  const middle = values.map((_, b) => Math.sqrt(edges[b] * edges[b + 1]));
  for (let k = 0, b = 0; k < BINS; k++) {
    while (b < middle.length - 2 && k > middle[b + 1]) b++;
    const f = middle.length < 2 ? 0 : Math.min(1, Math.max(0, Math.log(Math.max(k, 1) / middle[b]) / Math.log(middle[b + 1] / middle[b])));
    out[k] = each(values[b] + f * ((values[b + 1] ?? values[b]) - values[b]), k);
  }
  return out;
}

/** The levels of a passage's bands, in dB. Where the music never lets the noise through, it is believed to go on as it is next to it. */
function levelsOf(histograms, edges, rate) {
  const found = histograms.map((h, b) => crowd(h, (edges[b] * rate) / SIZE > HOLES_FROM));
  const levels = found.map(([level]) => level);
  let sure = -1;
  for (let b = levels.length - 1; b >= 0; b--) {
    if (found[b][1] >= SURE) sure = b;
    else if (sure >= 0) levels[b] = Math.min(levels[b], levels[sure] + (RISE / 2) * Math.log2((edges[sure] * edges[sure + 1]) / (edges[b] * edges[b + 1])));
  }
  return levels;
}

/** Goes through some of a band's bins. */
function eachOf(edges, b, what) {
  const step = Math.max(1, Math.floor((edges[b + 1] - edges[b]) / 24));
  for (let k = edges[b]; k < edges[b + 1]; k += step) what(k);
}

/** The noise as it is measured where it is heard alone, second by second; a microphone that turns itself up does it for all bands at once. */
function followed(spot, edges, all, at) {
  const evenness = (x) => x.logs / x.many - Math.log(x.sum / x.many);
  const tells = (x, b) => edges[b + 1] - edges[b] >= TONES_LEAST && x.many > 0;
  const sorted = spot.flatMap((row) => row.filter(tells).map(evenness)).sort((a, b) => a - b);
  const usual = Math.min(EVEN_MOST, Math.max(EVEN_LEAST, sorted[Math.floor(sorted.length * 0.9)] ?? EVEN_LEAST));
  const middle = (s) => ((s + 0.5) / spot.length) * all;
  const rows = spot.map((row, s) => {
    const noise = at(middle(s));
    return row.map((x, b) => {
      if (!tells(x, b) || evenness(x) < usual - EVEN_ENOUGH) return 0;
      let [sum, many] = [0, 0];
      eachOf(edges, b, (k) => {
        sum += noise[k];
        many++;
      });
      return x.sum / x.many / (sum / many + 1e-14);
    });
  });
  const together = rows.map((row) => {
    const known = row.filter(Boolean).sort((a, b) => a - b);
    return known.length >= TOGETHER ? Math.log(known[known.length >> 1]) : null;
  });
  return rows.map((row, s) => {
    let [sum, weight] = [0, 1e-6];
    together.forEach((x, j) => {
      if (x === null) return;
      const w = Math.exp(-Math.abs(j - s) * 2);
      sum += w * x;
      weight += w;
    });
    const others = Math.exp(sum / weight);
    const noise = Float32Array.from(at(middle(s)));
    return spread(edges, row.map((x) => x || others), new Float32Array(BINS), (times, k) => noise[k] * times);
  });
}

/**
 * The noise of a recording, at each moment.
 * @param {Float32Array[]} channels one or two
 * @param {number} rate
 * @param {(f:number)=>void} [onProgress]
 * @returns {{at:(t:number)=>Float32Array, noise:Float32Array, music:Float32Array}} at: its power in each bin at picture t (only good until the
 *   next call); noise and music: how much there is of each on the whole
 */
export function findNoise(channels, rate, onProgress = () => {}) {
  const camera = createCamera(channels);
  const all = pictures(channels[0].length);
  const now = new Float32Array(BINS);
  const see = (t) => {
    camera.look(t);
    camera.power(now);
    let sum = 0;
    for (let k = 0; k < BINS; k++) sum += now[k];
    return sum >= SILENT * BINS;
  };

  // All there is, music and noise, from a few hundred moments.
  const sound = new Float64Array(BINS);
  let heard = 0;
  for (let t = 3; t < all; t += Math.max(1, Math.floor(all / 400))) if (see(t) && ++heard) for (let k = 0; k < BINS; k++) sound[k] += now[k];
  for (let k = 0; k < BINS; k++) sound[k] /= Math.max(1, heard);
  const end = endOf(sound, rate);

  // How loud are patches of the sound, in each band?
  const edges = bandsTo(end, rate);
  const many = Math.max(1, Math.round((all * HOP) / rate / PASSAGE));
  const every = all / many;
  const counts = Array.from({ length: many }, () => edges.slice(1).map(() => new Float32Array(LEVELS)));
  const last = Array.from({ length: LONG }, () => new Float32Array(BINS));
  const sum = new Float64Array(BINS);
  const up = new Float64Array(BINS + 1);
  const lows = []; // for the hum
  const spots = Math.max(1, Math.round((all * HOP) / rate / SPOT));
  const spot = Array.from({ length: spots }, () => edges.slice(1).map(() => ({ many: 0, sum: 0, logs: 0 })));
  for (let t = 0, since = 0; t < all; t++) {
    since = see(t) ? since + 1 : 0;
    const gone = last[t % LONG];
    for (let k = 0; k < BINS; k++) sum[k] += now[k] - gone[k];
    gone.set(now);
    if (t % 64 === 0) onProgress((0.4 * t) / all);
    if (since > 3 && t < all - 3) {
      spot[Math.min(spots - 1, Math.floor((t / all) * spots))].forEach((x, b) => eachOf(edges, b, (k) => {
        x.many++;
        x.sum += now[k] + 1e-14;
        x.logs += Math.log(now[k] + 1e-14);
      }));
    }
    if (since < LONG + 3 || t % NEXT || t > all - 4) continue;
    for (let k = 0; k < BINS; k++) up[k + 1] = up[k] + Math.max(0, sum[k]) / LONG;
    const passage = counts[Math.min(many - 1, Math.floor(t / every))];
    for (let b = 0; b + 1 < edges.length; b++) {
      eachOf(edges, b, (k) => {
        const from = Math.max(0, k - WIDE);
        const to = Math.min(BINS, k + WIDE + 1);
        const level = Math.round((10 * Math.log10(Math.max(1e-14, (up[to] - up[from]) / (to - from))) - LOWEST) / STEP);
        passage[b][Math.min(LEVELS - 1, Math.max(0, level))]++;
      });
    }
    if (t % (NEXT * 5) === 0) lows.push(Float32Array.from({ length: HUM_TO }, (_, k) => up[k + 1] - up[k]));
  }
  const total = edges.slice(1).map((_, b) => Float32Array.from({ length: LEVELS }, (_, i) => counts.reduce((s, c) => s + c[b][i], 0)));
  const hum = Array.from({ length: HUM_TO }, (_, k) => {
    const sorted = Float32Array.from(lows, (l) => l[k]).sort();
    const [low, usual] = [0.1, 0.5].map((share) => sorted[Math.floor(sorted.length * share)] ?? 0);
    return usual < low * 10 ** (HUM / 10) ? low * 1.3 : 0;
  });
  let tables = counts.map((own) => {
    const levels = levelsOf(own.map((h, b) => h.map((n, i) => n + OTHERS * (total[b][i] - n))), edges, rate);
    return spread(edges, levels, new Float32Array(BINS), (level, k) => {
      if (k >= end) return 2 * sound[k]; // the recording has ended: whatever there is
      const power = 10 ** (level / 10);
      return hum[k] > 2 * power ? hum[k] : power;
    });
  });
  const mix = new Float32Array(BINS);
  const at = (t) => {
    const place = Math.min(tables.length - 1, Math.max(0, (t / all) * tables.length - 0.5));
    const [a, b] = [tables[Math.floor(place)], tables[Math.ceil(place)]];
    const share = place - Math.floor(place);
    for (let k = 0; k < BINS; k++) mix[k] = a[k] + share * (b[k] - a[k]);
    return mix;
  };
  tables = followed(spot, edges, all, at);
  // Now that it is known where the music is, the rest can be measured.
  tables = again(all, end, rate, see, now, at, (f) => onProgress(0.4 + 0.6 * f));

  const noise = new Float32Array(BINS);
  for (const table of tables) for (let k = 0; k < BINS; k++) noise[k] += table[k] / tables.length;
  return { at, noise, music: Float32Array.from(sound, (v, k) => Math.max(0, v - noise[k])) };
}

/** Measures the noise once more, where by what is known so far only noise sounds. */
function again(all, end, rate, see, now, at, onProgress) {
  const edges = bandsTo(end, rate, 1 / 4, 50, 50);
  edges[0] = 1;
  const bands = edges.length - 1;
  const many = Math.max(1, Math.round((all * HOP) / rate / PLACE));
  const grid = () => Array.from({ length: many }, () => new Float64Array(bands));
  const [is, was] = [grid(), grid()]; // the power in the places without music, and what it was taken for
  const [each, eachWas, alone, aloneWas] = [0, 0, 0, 0].map(() => new Float64Array(BINS)); // the same for each tone: everywhere, and in the pauses
  const length = 2 * AROUND + 1;
  const ring = Array.from({ length }, () => ({ power: new Float32Array(BINS), noise: new Float32Array(BINS), over: new Float32Array(BINS) }));
  const sum = new Float64Array(BINS);
  const up = new Float64Array(BINS + 1);
  const near = new Float32Array(BINS);
  const [low, high] = [100, 5000].map((f) => Math.round((f * SIZE) / rate));
  let paused = 0;
  for (let t = 0, since = 0; t < all; t++) {
    since = see(t) ? since + 1 : 0;
    const noise = at(t);
    const slot = ring[t % length];
    for (let k = 0; k < BINS; k++) {
      const over = now[k] / (noise[k] + 1e-14);
      sum[k] += over - slot.over[k];
      slot.over[k] = over;
    }
    slot.power.set(now);
    slot.noise.set(noise);
    if (t % 64 === 0) onProgress(t / all);
    if (since < length + 3 || t > all - 4) continue;
    const { power, noise: then } = ring[(t - AROUND) % length];
    for (let k = 0; k < BINS; k++) up[k + 1] = up[k] + sum[k] / length;
    const place = Math.min(many - 1, Math.floor(((t - AROUND) / all) * many));
    let still = 0;
    for (let k = 2, b = 0; k < edges[bands]; k++) {
      while (k >= edges[b + 1]) b++;
      near[k] = (up[k + 3] - up[k - 2]) / 5;
      if (near[k] >= ONLY_NOISE || near[k] < 0.05) continue;
      if (k >= low && k < high) still++;
      is[place][b] += power[k];
      was[place][b] += then[k];
      each[k] += power[k];
      eachWas[k] += then[k];
    }
    if (still < PAUSE * (high - low)) continue;
    paused++;
    for (let k = 2; k < edges[bands]; k++) {
      if (near[k] > 4 * ONLY_NOISE) continue;
      alone[k] += power[k];
      aloneWas[k] += then[k];
    }
  }
  // A place counts with those beside it, and a little with all others.
  const rows = is.map((_, w) => Array.from({ length: bands }, (_, b) => {
    let [a, z] = [0, 0];
    for (let j = 0; j < many; j++) {
      const weight = Math.exp(-((j - w) ** 2)) + 0.02;
      a += weight * is[j][b];
      z += weight * was[j][b];
    }
    return z > 0 ? Math.min(3, Math.max(0.33, a / z / CUT)) : 1;
  }));
  const usual = Array.from({ length: bands }, (_, b) => rows.reduce((s, r) => s + r[b], 0) / many);
  const pauses = (paused * HOP) / rate >= PAUSES;
  const [a, z, cut] = pauses ? [alone, aloneWas, 1] : [each, eachWas, CUT];
  const fine = new Float32Array(BINS).fill(1);
  for (let k = 2, b = 0; k < edges[bands] - 1; k++) {
    while (k >= edges[b + 1]) b++;
    const before = z[k - 1] + z[k] + z[k + 1];
    if (before > 0) fine[k] = Math.min(pauses ? 4 : 2.5, Math.max(0.5, (a[k - 1] + a[k] + a[k + 1]) / before / cut / usual[b]));
  }
  return rows.map((row, w) => {
    const then = Float32Array.from(at(((w + 0.5) / many) * all));
    return spread(edges, row, new Float32Array(BINS), (times, k) => then[k] * (k < end ? times * fine[k] : 1));
  });
}

const FLOOR = 10 ** (-28 / 20); // noise is turned down, not cut out: what is left sounds like a quiet room
const ABOVE = 10 ** (0.08); // the noise is taken for a little louder than it is
const STAYS = 0.9; // how much a tone that was there a moment ago is believed to be still there
const TONE = 8; // pictures before and after: as long as a tone goes on, noise does not
const ENOUGH = 5; // times the noise: louder is not more certain, or one knock would count as a long tone
const MOST_DOUBT = 0.998;

/** From 0, surely noise, to 1, surely music. */
const chance = (times, none, sure) => Math.min(1, Math.max(0, Math.log(Math.max(times, 1e-3) / none) / Math.log(sure / none)));

/**
 * Turns the noise down, moment by moment. It looks at what comes before and after: a single peak is noise, a tone goes on, and a key that
 * is struck sounds in many bins at once. (OM-LSA: the rule for the louder, log-MMSE, weighed by the chance that there is music at all.)
 * @param {Float32Array[]} channels read a little ahead of picture t; what is before it may already be printed over
 * @param {{at:(t:number)=>Float32Array}} noise
 * @returns {(t:number, gains:Float32Array)=>void} to be called for every picture, one after the other
 */
export function createCleaner(channels, { at }, { floor = FLOOR } = {}) {
  const camera = createCamera(channels);
  const many = pictures(channels[0].length);
  const whole = (t) => t >= 3 && t <= many - 4; // the others show less than they could
  const length = 2 * TONE + 1;
  const ring = Array.from({ length }, () => new Float32Array(BINS)); // how many times the noise
  const of = (t) => ring[((t % length) + length) % length];
  const long = new Float64Array(BINS);
  const around = new Float32Array(BINS);
  const up = new Float64Array(BINS + 1); // sums of what is around, bin by bin
  const own = new Float64Array(BINS + 1); // the same of this moment alone
  const before = new Float32Array(BINS); // the music that was there a moment ago, over the noise
  const weights = Array.from({ length: AROUND + 1 }, (_, j) => 0.5 + 0.5 * Math.cos((Math.PI * j) / (AROUND + 1)));
  const quiet = Math.log(floor);
  let seen = -1;
  const ahead = (t) => {
    const slot = of(t);
    if (whole(t - length)) for (let k = 0; k < BINS; k++) long[k] -= Math.min(ENOUGH, slot[k]);
    if (t >= many) return void slot.fill(0);
    camera.look(t);
    camera.power(slot);
    const noise = at(t);
    for (let k = 0; k < BINS; k++) slot[k] /= noise[k] * ABOVE + 1e-14;
    if (whole(t)) for (let k = 0; k < BINS; k++) long[k] += Math.min(ENOUGH, slot[k]);
  };
  const mean = (sums, k, side) => {
    const [from, to] = [Math.max(0, k - side), Math.min(BINS, k + side + 1)];
    return (sums[to] - sums[from]) / (to - from);
  };
  return (t, gains) => {
    while (seen < t + TONE) ahead(++seen);
    const [now, next] = [of(t), of(t + 1)];
    let all = 0;
    around.fill(0);
    for (let j = -AROUND; j <= AROUND; j++) {
      if (t + j < 0 || (j && !whole(t + j))) continue;
      const [other, weight] = [of(t + j), weights[Math.abs(j)]];
      all += weight;
      for (let k = 0; k < BINS; k++) around[k] += weight * other[k];
    }
    const tones = Math.max(1, Math.min(t + TONE, many - 4) - Math.max(t - TONE, 3) + 1);
    for (let k = 0; k < BINS; k++) up[k + 1] = up[k] + Math.min(30, (around[k] /= all));
    for (let k = 0; k < BINS; k++) own[k + 1] = own[k] + Math.min(30, now[k]);
    for (let k = 0; k < BINS; k++) {
      const over = now[k];
      // What sounds around this moment counts only as far as this moment has some of it: or the noise would be let in before and after a knock.
      const near = Math.min(mean(up, k, 1), 2 * mean(own, k, 3));
      const tone = Math.max(0, long[k] / tones);
      // A key that is struck in the next picture is already heard at the end of this one.
      const soon = Math.max(over, Math.min(next[k], 4 * over));
      const music = Math.max(1e-3, STAYS * before[k] + (1 - STAYS) * Math.max(0, soon - 1), 0.5 * (near - 1.3), Math.min(tone, 2 * around[k]) - 1.3);
      const gain = music / (1 + music);
      const v = gain * over;
      const g = Math.min(1, gain * Math.exp(0.5 * e1(v)));
      before[k] = g * g * over;
      const here = Math.max(chance(near, 1.8, 3.5), chance(Math.max(tone, (tone + Math.max(0, long[Math.max(0, k - 1)] / tones)) / 2), 1.5, 2.5));
      const doubt = Math.min(MOST_DOUBT, 1 - here * (here > 0.99 ? 1 : chance(mean(up, k, 12), 1.15, 1.6)));
      const is = 1 / (1 + (doubt / (1 - doubt)) * (1 + music) * Math.exp(-Math.min(50, v)));
      gains[k] = Math.max(floor, Math.exp(is * Math.log(g + 1e-9) + (1 - is) * quiet));
    }
  };
}

/** The exponential integral. */
function e1(x) {
  if (x > 20) return 0;
  if (x < 1e-6) return 13.2;
  if (x <= 1) return -Math.log(x) - 0.57721566 + x * (0.99999193 + x * (-0.24991055 + x * (0.05519968 + x * (-0.00976004 + x * 0.00107857))));
  return (Math.exp(-x) / x) * ((x * x + 2.334733 * x + 0.250621) / (x * x + 3.330657 * x + 1.681534));
}
