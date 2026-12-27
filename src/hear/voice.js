// Takes a singer out of a recording, or everything but the piano and what sounds like it, so that the ears hear only that.
// These are networks of Spleeter (Deezer, MIT), made by scripts/pack-voice-model.mjs: they look at 12 seconds at a time as a
// picture of all tones up to 11 kHz, and each says of every place in it how much comes from what it listens for.
import { createFft } from '../audio/echo.js';

const WINDOW = 2048; // samples at 22050 Hz
const HOP = 512;
export const BINS = 1024;
export const FRAMES = 512; // of one picture
const DEPTH = 6;
const LOUD = 2; // Spleeter hears at 44.1 kHz through a window twice as long, in which the same tone is twice as loud
const LEAK = 0.2;
const OVERLAP = 1.5; // what four windows, each used twice, add up to

const hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));

/**
 * A recording as pictures of its tones, each place made as quiet as `look` says, and back.
 * @param {Float32Array} pcm at 22050 Hz
 * @param {(picture:Float32Array, number:number)=>Promise<ArrayLike<number>|null>} look the share of each place that stays, for FRAMES moments of BINS tones; null: it only wanted to see it
 * @param {{onProgress?:(f:number)=>void, shouldStop?:()=>boolean|Promise<boolean>}} [on]
 * @returns {Promise<Float32Array|null>} null when stopped
 */
export async function filtered(pcm, look, { onProgress = () => {}, shouldStop = () => false } = {}) {
  const fft = createFft(WINDOW);
  const out = new Float32Array(pcm.length);
  const total = Math.ceil(pcm.length / HOP) + WINDOW / HOP; // the first windows begin before the recording
  const [re, im] = [new Float32Array(WINDOW), new Float32Array(WINDOW)];
  const parts = Array.from({ length: FRAMES }, () => [new Float32Array(BINS + 1), new Float32Array(BINS + 1)]);
  for (let from = 0; from < total; from += FRAMES) {
    if (await shouldStop()) return null;
    const picture = new Float32Array(FRAMES * BINS);
    for (let f = 0; f < FRAMES; f++) {
      const at = (from + f) * HOP - WINDOW + HOP;
      for (let i = 0; i < WINDOW; i++) re[i] = hann[i] * (pcm[at + i] ?? 0);
      im.fill(0);
      fft(re, im);
      const [a, b] = parts[f];
      a.set(re.subarray(0, BINS + 1));
      b.set(im.subarray(0, BINS + 1));
      for (let k = 0; k < BINS; k++) picture[f * BINS + k] = LOUD * Math.hypot(a[k], b[k]);
    }
    const share = await look(picture, from / FRAMES);
    for (let f = 0; share && f < FRAMES; f++) {
      const [a, b] = parts[f];
      for (let k = 0; k <= BINS; k++) {
        const s = share[f * BINS + Math.min(k, BINS - 1)];
        re[k] = s * a[k];
        im[k] = -s * b[k]; // the way back is the way there, with the other sign
      }
      for (let k = 1; k < BINS; k++) {
        re[WINDOW - k] = re[k];
        im[WINDOW - k] = -im[k];
      }
      fft(re, im);
      const at = (from + f) * HOP - WINDOW + HOP;
      for (let i = Math.max(0, -at); i < WINDOW && at + i < out.length; i++) out[at + i] += (re[i] * hann[i]) / (WINDOW * OVERLAP);
    }
    onProgress(Math.min(1, (from + FRAMES) / total));
  }
  return out;
}

/** One of the networks: how much of each place in a picture is what it listens for, 0..1. */
function createLooker(tf, weights, smooth = false) {
  const [inward, outward] = smooth ? [tf.elu, tf.elu] : [(x) => tf.leakyRelu(x, LEAK), tf.relu];
  const w = Object.fromEntries(Object.entries(weights).map(([name, { data, shape }]) => [name, tf.tensor(data, shape)]));
  const evened = (x, name) => x.mul(w[`${name}.by`]).add(w[`${name}.plus`]);
  return {
    look(x) {
      const seen = [];
      for (let i = 0; i < DEPTH; i++) {
        seen.push(tf.conv2d(x, w[`down${i}.filter`], 2, 'same').add(w[`down${i}.bias`]));
        if (i < DEPTH - 1) x = inward(evened(seen[i], `down${i}`));
      }
      x = seen.pop();
      for (let i = 0; i < DEPTH; i++) {
        const [, frames, bins] = x.shape;
        const filter = w[`up${i}.filter`];
        const y = tf.conv2dTranspose(x, filter, [1, 2 * frames, 2 * bins, filter.shape[2]], 2, 'same').add(w[`up${i}.bias`]);
        x = evened(outward(y), `up${i}`);
        if (seen.length) x = tf.concat([seen.pop(), x], 3);
      }
      return tf.sigmoid(tf.conv2d(x, w['mask.filter'], 1, 'same', 'NHWC', 2).add(w['mask.bias'])).mean(3);
    },
    dispose() {
      for (const x of Object.values(w)) x.dispose();
    },
  };
}

/**
 * @typedef {Record<string, {data:Float32Array, shape:number[]}>} Weights
 * @typedef {{load:(report:(f:number)=>void)=>Promise<Weights>, smooth?:boolean, hears?:'voice'|'instruments'}} Network smooth: it was taught with ELU
 */
const LOADING = 0.3; // of the time a network takes
const FULL = 255;

const HEARS = { 'voice-model': 'instruments', 'parts/voice': 'voice' };
/** The networks for what is wanted: that one first, then those for everything else there is. */
const WAYS = {
  instruments: ['voice-model'], // all but the singer
  piano: ['parts/rest'], // no singer, no bass and no drums
  bass: ['parts/bass'],
  'only piano': ['parts/rest', 'parts/voice', 'parts/drums', 'parts/bass'], // cleaner, and four times as long
};

/**
 * @param {keyof typeof WAYS} way
 * @param {(folder:string, report:(f:number)=>void)=>Promise<Weights>} loadModel
 * @returns {Network[]}
 */
export const networksFor = (way, loadModel) => WAYS[way].map((folder) => ({ load: (report) => loadModel(folder, report), smooth: folder.startsWith('parts/'), hears: HEARS[folder] }));

/**
 * What the first network listens for, out of a recording. With more networks each place is shared out between what all of
 * them hear, which is cleaner. One after the other: a phone has no room for all of them at once.
 * @param {any} tf TensorFlow.js
 * @param {Float32Array} pcm at 22050 Hz
 * @param {Network[]} networks
 * @param {{onProgress?:(f:number)=>void, shouldStop?:()=>boolean|Promise<boolean>}} [on]
 * @returns {Promise<{left:Float32Array, voice:Float32Array|null}|null>} left: what the first network listens for; voice: the
 *   singer, when one network listens for it, or for everything else; null when stopped
 */
export async function separate(tf, pcm, networks, { onProgress = () => {}, shouldStop } = {}) {
  /** @type {Uint8Array[][]} what each network said about each picture */ const said = [];
  for (const [i, { load, smooth }] of networks.entries()) {
    const at = (f) => onProgress((i + f) / networks.length);
    const looker = createLooker(tf, await load((f) => at(f * LOADING)), smooth);
    const look = async (picture) => {
      const share = tf.tidy(() => looker.look(tf.tensor(picture, [1, FRAMES, BINS, 1])));
      try {
        return await share.data();
      } finally {
        share.dispose();
      }
    };
    const on = { shouldStop, onProgress: (f) => at(LOADING + f * (1 - LOADING)) };
    try {
      if (networks.length === 1) {
        const left = await filtered(pcm, look, on);
        return left && { left, voice: networks[0].hears === 'instruments' ? pcm.map((v, k) => v - left[k]) : null };
      }
      said.push([]);
      const kept = await filtered(pcm, async (picture) => {
        said[i].push(Uint8Array.from(await look(picture), (v) => Math.round(v * FULL)));
        return null;
      }, on);
      if (!kept) return null;
    } finally {
      looker.dispose();
    }
  }
  const shareOf = (which) => filtered(pcm, async (_, k) => {
    const mine = said[which][k];
    const all = said.map((pictures) => pictures[k]);
    return Float32Array.from(mine, (v, x) => (v ? (v * v) / all.reduce((sum, o) => sum + o[x] * o[x], 0) : 0));
  }, { shouldStop });
  const left = await shareOf(0);
  const singer = networks.findIndex((x) => x.hears === 'voice');
  return left && { left, voice: singer < 0 ? null : await shareOf(singer) };
}
