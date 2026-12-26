// Takes a singer out of a recording, so that the ears hear only the instruments. These are the two networks of Spleeter
// (Deezer, MIT), made by scripts/pack-voice-model.mjs: they look at 12 seconds at a time as a picture of all tones up to
// 11 kHz, and say of each place in it how much comes from the instruments, and how much from the singer.
import { createFft } from '../audio/echo.js';

const WINDOW = 2048; // samples at 22050 Hz
const HOP = 512;
export const BINS = 1024;
export const FRAMES = 512; // of one picture
const DEPTH = 6;
const LOUD = 2; // Spleeter hears at 44.1 kHz through a window twice as long, in which the same tone is twice as loud
const LEAK = 0.2;
const NOTHING = 1e-10;
const OVERLAP = 1.5; // what four windows, each used twice, add up to

const hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));

/**
 * A recording as pictures of its tones, each place made as quiet as `look` says, and back.
 * @param {Float32Array} pcm at 22050 Hz
 * @param {(picture:Float32Array)=>Promise<ArrayLike<number>>} look the share of each place that stays, for FRAMES moments of BINS tones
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
    const share = await look(picture);
    for (let f = 0; f < FRAMES; f++) {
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
function createLooker(tf, weights) {
  const w = Object.fromEntries(Object.entries(weights).map(([name, { data, shape }]) => [name, tf.tensor(data, shape)]));
  const evened = (x, name) => x.mul(w[`${name}.by`]).add(w[`${name}.plus`]);
  return {
    look(x) {
      const seen = [];
      for (let i = 0; i < DEPTH; i++) {
        seen.push(tf.conv2d(x, w[`down${i}.filter`], 2, 'same').add(w[`down${i}.bias`]));
        if (i < DEPTH - 1) x = tf.leakyRelu(evened(seen[i], `down${i}`), LEAK);
      }
      x = seen.pop();
      for (let i = 0; i < DEPTH; i++) {
        const [, frames, bins] = x.shape;
        const filter = w[`up${i}.filter`];
        const y = tf.conv2dTranspose(x, filter, [1, 2 * frames, 2 * bins, filter.shape[2]], 2, 'same').add(w[`up${i}.bias`]);
        x = evened(tf.relu(y), `up${i}`);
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
 * @param {any} tf TensorFlow.js
 * @param {Weights} instruments of vendor/voice-model
 * @param {Weights|null} [singer] of vendor/singer-model: with both of them each place is shared out, which is cleaner and takes twice as long
 */
export function createVoiceRemover(tf, instruments, singer = null) {
  const ears = [instruments, ...(singer ? [singer] : [])].map((weights) => createLooker(tf, weights));
  const share = (picture) => tf.tidy(() => {
    const x = tf.tensor(picture, [1, FRAMES, BINS, 1]);
    const [played, sung] = ears.map((ear) => ear.look(x));
    if (!sung) return played;
    const [a, b] = [played.square(), sung.square()];
    return a.div(a.add(b).add(NOTHING));
  });
  return {
    /** The same recording without the singer, see filtered. @param {Float32Array} pcm at 22050 Hz */
    instruments: (pcm, on) => filtered(pcm, async (picture) => {
      const seen = share(picture);
      try {
        return await seen.data();
      } finally {
        seen.dispose();
      }
    }, on),
    dispose: () => ears.forEach((ear) => ear.dispose()),
  };
}
