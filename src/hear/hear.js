// Listen to a piano recording and write down every key. The model hears 16
// seconds at a time (it was trained on exactly that, and one frame more or less
// makes it miss notes), each piece starting 8 seconds after the one before.
import { FRAME, HEAR_SR, HOP, createFeatures } from './features.js';
import { KEYS, createNetwork } from './network.js';
import { createTouch, pieceNotes, possibleNotes, settle } from './decode.js';

const SIZE = 256;
export const PIECE = 690; // hops the model hears at once
const FRAMES = PIECE + 1;
export const STEP = 344; // hops from one piece to the next
const SILENT = 1e-4;
const KEYS_AT_ONCE = 8;

/** Let the worker read its messages: on the processor nothing else does while it listens. */
const breathe = () => new Promise((resolve) => setTimeout(resolve));

/** Where each piece starts, in hops: the first starts before the recording, in silence. */
export function planPieces(samples) {
  const out = [];
  for (let at = -STEP; at < samples / HOP; at += STEP) out.push(at);
  return out;
}

/**
 * @param {any} tf
 * @param {Record<string, {data:Float32Array, shape:number[]}>} w
 */
export function createListener(tf, w) {
  const features = createFeatures(w['window.sigma'].data, w['window.center'].data);
  const network = createNetwork(tf, w);
  const touch = createTouch(w);

  /** What the model hears in the piece of `pcm` that starts at hop `at`; null in silence, or when stopped. */
  async function hearPiece(pcm, at, shouldStop) {
    const slice = new Float32Array(PIECE * HOP);
    const begin = Math.max(0, at * HOP);
    const part = pcm.subarray(begin, Math.max(begin, (at + PIECE) * HOP));
    if (!part.some((v) => Math.abs(v) > SILENT)) return null;
    slice.set(part, begin - at * HOP);
    const rows = network.listen(features(slice, FRAMES), FRAMES);
    try {
      const possible = [];
      for (let key = 0; key < KEYS; key += KEYS_AT_ONCE) {
        if (shouldStop) await breathe();
        if (shouldStop?.()) return null;
        const s = await network.scores(rows, FRAMES, key, KEYS_AT_ONCE);
        // A real result always has some sure "no note here" in it.
        if (!Number.isFinite(s[0]) || !Number.isFinite(s[s.length - 1]) || !s.some((v) => v < 0)) throw new Error('This device gave no usable result');
        possible.push(...possibleNotes(s, FRAMES, at));
      }
      const found = pieceNotes(possible);
      const where = found.flatMap((list, key) => list.flatMap(([a, b]) => [key * FRAMES + a - at, key * FRAMES + b - at]));
      const r = await network.pick(rows, where);
      let i = 0;
      const next = () => r.subarray(i * SIZE, ++i * SIZE);
      const touches = found.map((list) => list.map(([first, last]) => ({ first, last, inside: Math.min(first - at, PIECE - first + at), ...touch(next(), next()) })));
      return { at, possible, touches };
    } finally {
      rows.dispose();
    }
  }

  return {
    /**
     * The newest sound while the music goes on, up to PIECE hops of it.
     * @param {Float32Array} pcm mono at HEAR_SR; its end is now
     * @returns {Promise<import('../music/theory.js').Note[]>} seconds from the start of pcm
     */
    async listenNow(pcm) {
      const end = Math.floor(pcm.length / HOP);
      const piece = await hearPiece(pcm, end - PIECE);
      return piece ? settle([piece], PIECE, end) : [];
    },
    /**
     * @param {Float32Array} pcm mono at HEAR_SR, tuned to A = 440 Hz
     * @param {{onProgress?:(f:number)=>void, onPiece?:(seconds:number)=>void, shouldStop?:()=>boolean}} [opts] onPiece: a piece with sound was heard, and how long that took
     * @returns {Promise<import('../music/theory.js').Note[]|null>} null when stopped
     */
    async listen(pcm, { onProgress = () => {}, onPiece = () => {}, shouldStop = () => false } = {}) {
      const plan = planPieces(pcm.length);
      const pieces = [];
      for (let k = 0; k < plan.length; k++) {
        await breathe();
        const began = performance.now();
        const piece = shouldStop() ? null : await hearPiece(pcm, plan[k], shouldStop);
        if (shouldStop()) return null;
        if (piece) {
          pieces.push(piece);
          onPiece((performance.now() - began) / 1000);
        }
        onProgress((k + 1) / plan.length);
      }
      return settle(pieces, PIECE, pcm.length / HOP);
    },
  };
}

export { FRAME, HEAR_SR, KEYS };
