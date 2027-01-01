// The steady noise of a recording (hiss, a fan, hum of the mains) and how to take it away without hurting the music.
// The recording is looked at as pictures of its tones, four of them over each moment.
import { createFft } from '../audio/echo.js';

export const SIZE = 4096; // samples that one picture shows: fine enough to see the noise between the tones of a low chord
export const HOP = SIZE / 4;
export const BINS = SIZE / 2 + 1;
const EVEN = 2; // what the four windows, each used on the way there and back, add up to

const LEVELS = 96; // steps of the histogram
const STEP = 1.5; // dB
const LOWEST = -140; // dB
const SILENT = 1e-11; // power of a picture with nothing in it at all: no recording, only zeros
const QUIET = 0.1; // the noise is what is left in the quietest tenth of the time
const QUIET_TOO = 0.25; // noise alone is hardly louder in the quietest quarter; music that dies away is
const CLIMB = 1.8; // dB from the one to the other that noise can have
const MUSIC = 4; // dB that the noise is taken for quieter with each dB above that
const MORE = 1.55; // the noise is on average so much above that
const NEAR = 1 / 5; // octaves to each side: noise is alike there, a tone that goes on is not
const NEAR_LEAST = 5; // bins
const LOW_ONES = 0.35; // share of the neighbours that are below what counts as noise
const PASSAGE = 24; // s: a fan may be switched on, the microphone may turn itself up
const LEAST = 6; // s of sound a passage needs
const HUM = 4; // dB between the quietest and the usual: a tone that is always there is no music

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

/** A value of a histogram below which `share` of all lies, in dB. */
function below(histogram, at, all, share) {
  let left = share * all;
  for (let i = 0; i < LEVELS; i++) {
    const n = histogram[at + i];
    if (n >= left) return LOWEST + STEP * (i + left / n);
    left -= n;
  }
  return LOWEST + STEP * LEVELS;
}

/** The noise of a passage, from how often each bin had which level. */
function noiseOf(histogram, all) {
  const at = (share) => Float32Array.from({ length: BINS }, (_, k) => below(histogram, k * LEVELS, all, share));
  const [low, higher, usual] = [at(QUIET), at(QUIET_TOO), at(0.5)];
  const out = new Float32Array(BINS);
  for (let k = 0; k < BINS; k++) {
    const side = Math.max(NEAR_LEAST, Math.round(k * (2 ** NEAR - 1)));
    const near = [];
    let climb = 0;
    for (let j = k - side, step = Math.max(1, side >> 4); j <= k + side; j += step) {
      if (j <= 0 || j >= BINS) continue;
      near.push(low[j]);
      climb += higher[j] - low[j];
    }
    climb /= near.length;
    near.sort((a, b) => a - b);
    const even = near[Math.floor(near.length * LOW_ONES)] - MUSIC * Math.max(0, climb - CLIMB);
    out[k] = MORE * 10 ** ((usual[k] - low[k] < HUM ? low[k] : Math.min(low[k], even)) / 10);
  }
  return out;
}

/**
 * The noise in each passage of a recording.
 * @param {Float32Array[]} channels one or two
 * @param {number} rate
 * @param {(f:number)=>void} [onProgress]
 * @returns {{every:number, passages:Float32Array[]}} every: pictures from the middle of one passage to the next; passages: the power in each bin
 */
export function findNoise(channels, rate, onProgress = () => {}) {
  const camera = createCamera(channels);
  const all = pictures(channels[0].length);
  const many = Math.max(1, Math.round((all * HOP) / rate / PASSAGE));
  const every = all / many;
  const now = new Float32Array(BINS);
  const smooth = new Float32Array(BINS);
  const passages = [];
  const sound = new Float64Array(BINS); // all there is, music and noise
  let heard = 0;
  for (let p = 0; p < many; p++) {
    const histogram = new Uint16Array(BINS * LEVELS);
    let seen = 0;
    for (let t = Math.round(p * every); t < Math.round((p + 1) * every); t++) {
      camera.look(t);
      camera.power(now);
      let sum = 0;
      for (let k = 0; k < BINS; k++) sum += now[k];
      if (sum < SILENT * BINS) continue;
      seen++;
      for (let k = 0; k < BINS; k++) {
        sound[k] += now[k];
        smooth[k] += 0.4 * ((now[Math.max(0, k - 1)] + now[k] + now[Math.min(BINS - 1, k + 1)]) / 3 - smooth[k]);
        const level = Math.floor((10 * Math.log10(smooth[k] + 1e-14) - LOWEST) / STEP);
        histogram[k * LEVELS + Math.min(LEVELS - 1, Math.max(0, level))]++;
      }
      if (t % 64 === 0) onProgress(t / all);
    }
    heard += seen;
    passages.push((seen * HOP) / rate < LEAST && many > 1 ? null : noiseOf(histogram, Math.max(1, seen)));
  }
  const some = passages.find(Boolean) ?? new Float32Array(BINS);
  for (let p = 0, last = some; p < many; p++) last = passages[p] ??= last;
  // What is left of it without the noise: how the music sounds on the whole.
  const music = Float32Array.from(sound, (v, k) => Math.max(0, v / Math.max(1, heard) - passages.reduce((all, x) => all + x[k], 0) / many));
  return { every, passages, music };
}

const KEEP = 0.6; // how much a tone that was there a moment ago is believed to be still there
const FLOOR = 10 ** (-16 / 20); // noise is turned down, not cut out: what is left sounds like a quiet room

/**
 * Turns the noise down, moment by moment.
 * @param {{every:number, passages:Float32Array[]}} noise
 * @returns {(t:number, power:Float32Array, next:Float32Array|null, gains:Float32Array)=>void}
 */
export function createCleaner({ every, passages }, { floor = FLOOR } = {}) {
  const before = new Float32Array(BINS); // the music that was there a moment ago, over the noise
  return (t, power, next, gains) => {
    const at = Math.min(passages.length - 1, Math.max(0, t / every - 0.5));
    const [a, b] = [passages[Math.floor(at)], passages[Math.ceil(at)]];
    const share = at - Math.floor(at);
    for (let k = 0; k < BINS; k++) {
      const noise = a[k] + share * (b[k] - a[k]) + 1e-14;
      const over = power[k] / noise;
      // A key that is struck in the next picture is already heard at the end of this one.
      const soon = next ? Math.max(over, Math.min(next[k] / noise, 4 * over)) : over;
      const music = KEEP * before[k] + (1 - KEEP) * Math.max(0, soon - 1);
      const gain = music / (1 + music);
      // (log-MMSE: it leaves less of a trace than the plain rule)
      const v = gain * over;
      const g = Math.min(1, gain * Math.exp(0.5 * e1(v)));
      before[k] = g * g * over;
      gains[k] = Math.max(floor, g);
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
