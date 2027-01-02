// From a recording to its parts, clean: the noise goes, the tone is put right, and with the help of a network that knows voices the
// singer and the piano come apart. All of it is done by turning tones up and down, so the two parts always add up to the whole.
import { LONG, withoutClicks } from './clicks.js';
import { BINS, HOP, SIZE, createCamera, createCleaner, createPrinter, findNoise, pictures } from './noise.js';
import { findTone } from './tone.js';
import { LOUD, loudness } from './loud.js';
import { createFft } from '../audio/echo.js';
import { createResampler } from '../audio/pcm-buffer.js';

export const NET_RATE = 22050; // what the network hears
const NET_SIZE = 2048; // samples: about as long as SIZE at 48000
const NET_BINS = NET_SIZE / 2 + 1;
const TOP = [6000, 10000]; // Hz: above this the network hears nothing; there the voice has the share it has here
const MOMENT = 0.5; // s
const SINGS = 0.03; // of the power of the piano: so much voice was never found in piano alone, and always where somebody sang
const SILENT = 1e-3; // of the usual power: nothing to hear
const A_SINGER = 1.5; // s of singing at least

/** Mono at the rate of the network. @param {Float32Array[]} channels */
export function forNetwork(channels, rate) {
  const resampler = createResampler(rate, NET_RATE);
  const [left, right] = channels;
  const PIECE = 1 << 16;
  const pieces = [];
  for (let from = 0; from < left.length; from += PIECE) {
    const piece = left.slice(from, from + PIECE);
    if (right) for (let i = 0; i < piece.length; i++) piece[i] = (piece[i] + right[from + i]) / 2;
    pieces.push(resampler.push(piece).slice());
  }
  pieces.push(resampler.flush());
  const out = new Float32Array(pieces.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of pieces) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

/** Goes through a recording picture by picture and prints it anew, over itself if wanted. each(t): fills the gains */
function printed(channels, outs, each, onProgress) {
  const camera = createCamera(channels);
  const many = pictures(channels[0].length);
  const printers = outs.map((x) => [createPrinter(x.channels), x.gains]);
  for (let t = 0; t < many; t++) {
    camera.look(t);
    each(t);
    for (const [print, gains] of printers) print(t, camera, gains);
    if (t % 64 === 0) onProgress(t / many);
  }
}

const MICROPHONE = -43; // dB: noise against music. Recordings of a room have -19 to -37, finished songs less than -49

/** Is it a recording of a room, and not a finished song? Silence is none. */
function microphone({ noise, music }, rate) {
  const sum = (x, from, to) => x.subarray(Math.round((from * SIZE) / rate), Math.round((to * SIZE) / rate)).reduce((s, v) => s + v, 0);
  const all = sum(music, 50, 10000);
  return all > 0 && 10 * Math.log10((sum(noise, 1000, 10000) + 1e-20) / all) > MICROPHONE;
}

/**
 * Takes the noise out of a recording; the channels that are given become the clean ones.
 * @param {Float32Array[]} channels one or two
 * @param {number} rate
 * @param {(f:number)=>void} [onProgress]
 */
export function withoutNoise(channels, rate, onProgress = () => {}) {
  const found = findNoise(channels, rate, (f) => onProgress(0.45 * f));
  // Before the noise goes: or each click would let some of it in around itself. Finished songs have no fingernails in them, but drums.
  const room = microphone(found, rate);
  const clicks = room ? withoutClicks(channels, rate, (f) => onProgress(0.45 + 0.1 * f)).many : 0;
  const clean = createCleaner(channels, found);
  const gains = new Float32Array(BINS);
  printed(channels, [{ channels, gains }], (t) => clean(t, gains), (f) => onProgress(0.55 + 0.45 * f));
  return { channels, found, room, clicks };
}

const LOOK = 30; // s in the middle of a recording that tell whether there is noise in it

/**
 * For an ear that looks for notes: a recording of a room without its noise.
 * @param {Float32Array} pcm mono; it becomes the clean one
 * @param {number} rate
 * @param {(f:number)=>void} [onProgress] only called when there is noise to take away
 * @returns {Float32Array|null} null: there is hardly any
 */
export function withoutRoom(pcm, rate, onProgress = () => {}) {
  const from = Math.max(0, Math.floor((pcm.length - LOOK * rate) / 2));
  if (!microphone(findNoise([pcm.slice(from, from + LOOK * rate)], rate), rate)) return null;
  const channels = [pcm];
  const clean = createCleaner(channels, findNoise(channels, rate, (f) => onProgress(0.45 * f)));
  const gains = new Float32Array(BINS);
  printed(channels, [{ channels, gains }], (t) => clean(t, gains), (f) => onProgress(0.45 + 0.55 * f));
  return pcm;
}

/** What the network says: how the power of each picture is shared between the singer and the rest. */
function createEar({ all, left }, rate) {
  const fft = createFft(NET_SIZE);
  const [re, im] = [new Float32Array(NET_SIZE), new Float32Array(NET_SIZE)];
  const window = Float32Array.from({ length: NET_SIZE }, (_, i) => Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NET_SIZE)));
  const [voice, rest] = [new Float32Array(NET_BINS + 1), new Float32Array(NET_BINS + 1)];
  const step = (rate / SIZE) / (NET_RATE / NET_SIZE); // bins of the network for each of ours
  const [low, high] = TOP.map((f) => Math.round((f * SIZE) / rate));
  return (t, share) => {
    const middle = (((t - 3) * HOP + SIZE / 2) * NET_RATE) / rate;
    const from = Math.round(middle) - NET_SIZE / 2;
    for (let i = 0; i < NET_SIZE; i++) {
      const at = from + i;
      const there = at >= 0 && at < left.length && at < all.length;
      re[i] = there ? (all[at] - left[at]) * window[i] : 0;
      im[i] = there ? left[at] * window[i] : 0;
    }
    fft(re, im);
    for (let k = 0; k < NET_BINS; k++) {
      const m = (NET_SIZE - k) & (NET_SIZE - 1);
      voice[k] = (re[k] + re[m]) ** 2 + (im[k] - im[m]) ** 2;
      rest[k] = (im[k] + im[m]) ** 2 + (re[k] - re[m]) ** 2;
    }
    let [sung, sound] = [0, 0];
    for (let k = 0; k < high; k++) {
      const at = Math.min(NET_BINS - 1, k * step);
      const i = Math.floor(at);
      const f = at - i;
      const v = voice[i] + f * (voice[i + 1] - voice[i]);
      const r = rest[i] + f * (rest[i + 1] - rest[i]);
      share[k] = v / (v + r + 1e-12);
      if (k >= low) {
        sung += v;
        sound += v + r;
      }
    }
    share.fill(sung / (sound + 1e-12), high);
  };
}

/** When somebody sings, and how loud against the piano (dB) at these moments; null when nobody does. */
export function singer({ all, left }) {
  const size = Math.round(MOMENT * NET_RATE);
  const moments = [];
  for (let from = 0; from + size <= Math.min(all.length, left.length); from += size) {
    let [v, r] = [0, 0];
    for (let i = from; i < from + size; i++) {
      v += (all[i] - left[i]) ** 2;
      r += left[i] ** 2;
    }
    moments.push([v, r]);
  }
  const usual = moments.reduce((s, [v, r]) => s + v + r, 0) / Math.max(1, moments.length);
  const sung = moments.filter(([v, r]) => v > SINGS * r && v > SILENT * usual);
  if (sung.length * MOMENT < Math.min(A_SINGER, (moments.length * MOMENT) / 4)) return null;
  const sum = (i) => sung.reduce((s, x) => s + x[i], 0);
  const whole = (i) => moments.reduce((s, x) => s + x[i], 0);
  return { level: 10 * Math.log10(sum(0) / (sum(1) + 1e-12)), share: whole(0) / (whole(0) + whole(1)) };
}

/** As whole numbers of 16 bits, which take half the memory. */
export const small = (x, scale) => {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.round(x[i] * scale);
  return out;
};
const peakOf = (channels) => channels.reduce((top, c) => c.reduce((m, v) => Math.max(m, Math.abs(v)), top), 0);

/**
 * @typedef {object} Parts
 * @property {number} rate
 * @property {number} length samples
 * @property {Int16Array[]} whole the clean recording
 * @property {Int16Array|null} voice the singer in it, in the middle between the loudspeakers; null when nobody sings
 * @property {number} unit what a 1 in these numbers stands for
 * @property {{piano:number, voice:number}} loud LUFS of the two
 * @property {number} level dB of the singer against the piano, while somebody sings
 * @property {number} gained dB that the recording is louder than it was, before any slider is moved
 * @property {number[]} bands what was done to the tone, dB from deep to high
 * @property {number} clicks how many were taken away
 */

/**
 * The clean parts of a recording whose noise is gone. The channels that are given are used up.
 * @param {{channels:Float32Array[], found:ReturnType<typeof findNoise>}} clean
 * @param {number} rate
 * @param {{all:Float32Array, left:Float32Array}|null} heard for the network, and what it left without the singer
 * @param {(f:number)=>void} [onProgress]
 * @returns {Parts}
 */
export function partsOf({ channels, found, room, clicks = 0 }, rate, heard, onProgress = () => {}) {
  const sung = heard && singer(heard);
  if (room && heard && !sung) clicks += withoutClicks(channels, rate, () => {}, LONG).many;
  const tone = findTone(found, rate, sung?.share ?? 0);
  const length = channels[0].length;
  const whole = channels; // printed over itself
  const was = loudness(channels, rate);
  const one = sung ? new Float32Array(length) : null;
  const share = new Float32Array(BINS);
  const outs = [{ channels: whole, gains: tone.gains }];
  if (sung) {
    const ear = createEar(heard, rate);
    outs.push({ channels: [one], gains: share });
    printed(channels, outs, (t) => {
      ear(t, share);
      for (let k = 0; k < BINS; k++) share[k] *= tone.gains[k];
    }, onProgress);
  } else printed(channels, outs, () => {}, onProgress);
  const unit = Math.max(1e-6, peakOf(whole.concat(one ?? []))) / 32767;
  const parts = {
    rate,
    length,
    unit,
    whole: whole.map((x) => small(x, 1 / unit)),
    voice: one ? small(one, 1 / unit) : null,
    loud: { piano: 0, voice: -Infinity },
    level: sung?.level ?? -Infinity,
    bands: tone.bands,
    clicks,
  };
  if (one) {
    parts.loud.voice = loudness(channels.map(() => one), rate);
    for (const x of whole) for (let i = 0; i < length; i++) x[i] -= one[i];
  }
  parts.loud.piano = loudness(whole, rate);
  parts.gained = LOUD - was;
  return parts;
}
