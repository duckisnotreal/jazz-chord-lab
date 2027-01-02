// Clicks: a fingernail on a key, a phone that is touched, a sleeve. They last some milliseconds and sound in all high tones at once.
// A key that is struck does so too, but its tones go on afterwards: what is louder than both before and after is the click.
import { createFft } from '../audio/echo.js';

const SIZE = 512;
const HOP = 128;
const BINS = SIZE / 2 + 1;
const LOWEST = 1000; // Hz: below that the music hides a click
const WIDTH = 2 ** (1 / 3);
// near, far: pictures. What is nearer may be the click itself. from, sure: dB over what is around: less is no click, more is one.
export const SHORT = { near: 5, far: 24, from: 4, sure: 6 }; // wider windows would take the "t" and "k" of a singer too
export const LONG = { near: 30, far: 90, from: 8, sure: 12, rise: 3 }; // a sleeve, a page: only where nobody sings. rise: dB, how a struck key is known
const PLACE = 0.65; // which band counts, from the one that stands out least to the one that stands out most
const LEFT = 1.5; // dB over what is around that may stay
const MOST = 30; // dB

const window = Float32Array.from({ length: SIZE }, (_, i) => Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE)));

/**
 * Takes the clicks out of a recording, in the same memory.
 * @returns {{many:number}} how many there were
 */
export function withoutClicks(channels, rate, onProgress = () => {}, { near, far, from, sure, rise = Infinity } = SHORT) {
  const [left, right = left] = channels;
  const fft = createFft(SIZE);
  const [re, im] = [new Float32Array(SIZE), new Float32Array(SIZE)];
  const edges = [];
  for (let hz = LOWEST; hz < Math.min(15000, rate / 2); hz *= WIDTH) edges.push(Math.round((hz * SIZE) / rate));
  const bands = edges.length - 1;
  const all = Math.max(0, Math.floor((left.length - SIZE) / HOP) + 1);
  const look = (t) => {
    for (let i = 0, at = t * HOP; i < SIZE; i++, at++) {
      re[i] = left[at] * window[i];
      im[i] = right[at] * window[i];
    }
    fft(re, im);
  };
  const levels = new Float32Array(all * bands); // dB
  const low = new Float32Array(all); // the same of the low tones
  for (let t = 0; t < all; t++) {
    look(t);
    for (let b = 0; b < bands; b++) {
      let sum = 1e-9;
      for (let k = edges[b]; k < edges[b + 1]; k++) sum += re[k] ** 2 + im[k] ** 2 + re[SIZE - k] ** 2 + im[SIZE - k] ** 2;
      levels[t * bands + b] = 10 * Math.log10(sum / (edges[b + 1] - edges[b]));
    }
    let sum = 1e-7;
    for (let k = Math.round((200 * SIZE) / rate); k * rate < LOWEST * SIZE; k++) sum += re[k] ** 2 + im[k] ** 2 + re[SIZE - k] ** 2 + im[SIZE - k] ** 2;
    low[t] = 10 * Math.log10(sum);
    if (t % 1024 === 0) onProgress(t / all);
  }
  /** Is a key struck close by? Then the low tones are louder afterwards. */
  const struck = (t) => {
    for (let s = Math.max(12, t - near); s <= Math.min(all - 13, t + near); s++) {
      let more = 0;
      for (let i = 3; i <= 12; i++) more += low[s + i] - low[s - i];
      if (more > 10 * rise) return true;
    }
    return false;
  };
  const step = Math.ceil((far - near) / 24);
  const some = new Float32Array(far);
  const usually = (b, a, z) => { // the middle one: a second click close by must not count
    let many = 0;
    for (let t = Math.max(0, a); t <= Math.min(all - 1, z); t += step) some[many++] = levels[t * bands + b];
    return many ? some.subarray(0, many).sort()[many >> 1] : -90;
  };
  const over = new Float32Array(bands);
  const cut = (t) => {
    for (let b = 0; b < bands; b++) over[b] = levels[t * bands + b] - Math.max(usually(b, t - far, t - near), usually(b, t + near, t + far));
    const usual = Float32Array.from(over).sort()[Math.floor(bands * PLACE)];
    const share = Math.min(1, Math.max(0, (usual - from) / (sure - from)));
    return share && !(rise < Infinity && struck(t)) ? over.map((v) => -share * Math.min(MOST, Math.max(0, v - LEFT))) : null;
  };

  let many = 0;
  let last = -9;
  const changes = []; // what is to be added once the recording has been looked at there
  const add = ([at, a, b]) => {
    for (let i = 0; i < SIZE; i++) {
      left[at + i] += a[i];
      if (right !== left) right[at + i] += b[i];
    }
  };
  const gains = new Float32Array(BINS);
  for (let t = 0; t < all; t++) {
    while (changes.length && changes[0][0] + SIZE <= t * HOP) add(changes.shift());
    const down = cut(t);
    if (!down) continue;
    if (t - last > 3) many++;
    last = t;
    for (let k = 0; k < BINS; k++) {
      let b = 0;
      while (b < bands && k >= edges[b + 1]) b++;
      gains[k] = k < edges[0] ? 0 : 10 ** (down[Math.min(b, bands - 1)] / 20) - 1;
    }
    look(t);
    for (let k = 0; k < SIZE; k++) {
      const g = gains[k < BINS ? k : SIZE - k] / 2; // four windows, there and back, add up to 2
      re[k] *= g;
      im[k] *= -g; // turned round, so that the same transform leads back
    }
    fft(re, im);
    changes.push([t * HOP, re.map((v, i) => (v * window[i]) / SIZE), im.map((v, i) => (-v * window[i]) / SIZE)]);
  }
  changes.forEach(add);
  onProgress(1);
  return { many };
}
