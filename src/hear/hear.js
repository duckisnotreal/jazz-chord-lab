// Listen to a piano recording and write down every key. The model hears 16
// seconds at a time (it was trained on exactly that, and one frame more or less
// makes it miss notes), each piece starting 8 seconds after the one before.
import { FRAME, HEAR_SR, HOP, createFeatures } from './features.js';
import { KEYS, PEDALS, createNetwork } from './network.js';
import { createTouch, pedalDown, pieceNotes, possibleNotes, settle, settlePedal } from './decode.js';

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
 * Hear one piece after the other.
 * @param {number} count
 * @param {(k:number)=>Promise<any>} hear what is heard in piece k; null in silence
 * @param {{heard?:any[], onProgress?:(f:number)=>void, onPiece?:(seconds:number)=>void, shouldStop?:()=>boolean}} [opts]
 *   heard: the pieces that were heard so far. It goes on after them, and adds its own: so nothing is heard twice when an
 *   engine has to start again.
 * @returns {Promise<any[]|null>} null when stopped
 */
export async function hearAll(count, hear, { heard = [], onProgress = () => {}, onPiece = () => {}, shouldStop = () => false } = {}) {
  while (heard.length < count) {
    const k = heard.length;
    await breathe();
    const began = performance.now();
    const piece = shouldStop() ? null : await hear(k);
    if (shouldStop()) return null;
    if (heard.length !== k) continue; // the engine was given up meanwhile, and the next one was faster
    if (piece) onPiece((performance.now() - began) / 1000);
    heard.push(piece);
    onProgress(heard.length / count);
  }
  return heard;
}

/**
 * The same by several at once: each takes the next piece that nobody has. Whoever fails gives its piece back and goes; only
 * when the first one fails, all is lost.
 * @param {number} count
 * @param {((k:number)=>Promise<any>)[]} hearers what each hears in piece k
 * @param {Parameters<typeof hearAll>[2]} [opts]
 * @returns {Promise<any[]|null>} null when stopped
 */
export async function hearTogether(count, hearers, { heard = [], onProgress = () => {}, onPiece = () => {}, shouldStop = () => false } = {}) {
  const pieces = new Array(count).fill(null);
  const open = Array.from({ length: count }, (_, k) => k).reverse(); // the next one is the last in the list
  const began = performance.now();
  let done = 0;
  let stopped = false;
  const work = async (hear, needed) => {
    while (open.length && !stopped) {
      const k = open.pop();
      await breathe();
      try {
        const piece = (stopped ||= shouldStop()) ? null : await hear(k);
        if ((stopped ||= shouldStop())) return;
        pieces[k] = piece;
      } catch (err) {
        if (needed) throw err;
        open.push(k);
        return;
      }
      onProgress(++done / count);
    }
  };
  const [first, ...others] = hearers;
  const helping = others.map((hear) => work(hear, false));
  await work(first, true);
  if (!stopped) await Promise.all(helping);
  await work(first, true); // what a helper gave back at the very end
  if (stopped) return null;
  const loud = pieces.filter(Boolean).length;
  if (loud) onPiece((performance.now() - began) / 1000 / loud);
  heard.push(...pieces);
  return heard;
}

/**
 * @param {any} tf
 * @param {Record<string, {data:Float32Array, shape:number[]}>} w
 * @param {Parameters<typeof createNetwork>[2]} [opts] for a device with little memory or without a graphics chip, see createNetwork
 */
export function createListener(tf, w, opts) {
  const features = createFeatures(w['window.sigma'].data, w['window.center'].data);
  const network = createNetwork(tf, w, opts);
  const touch = createTouch(w);

  /** What the model hears in the piece of `pcm` that starts at hop `at`; null in silence, or when stopped. */
  async function hearPiece(pcm, at, shouldStop) {
    const slice = new Float32Array(PIECE * HOP);
    const begin = Math.max(0, at * HOP);
    const part = pcm.subarray(begin, Math.max(begin, (at + PIECE) * HOP));
    if (!part.some((v) => Math.abs(v) > SILENT)) return null;
    slice.set(part, begin - at * HOP);
    const asked = async () => {
      await breathe();
      return shouldStop();
    };
    const heard = await network.listen(features(slice, FRAMES), FRAMES, shouldStop && asked);
    if (!heard) return null;
    try {
      const possible = [];
      for (let key = 0; key < KEYS; key += KEYS_AT_ONCE) {
        if (shouldStop) await breathe();
        if (shouldStop?.()) return null;
        const s = await network.scores(heard, FRAMES, PEDALS + key, KEYS_AT_ONCE);
        // A real result always has some sure "no note here" in it.
        if (!Number.isFinite(s[0]) || !Number.isFinite(s[s.length - 1]) || !s.some((v) => v < 0)) throw new Error('This device gave no usable result');
        possible.push(...possibleNotes(s, FRAMES, at));
      }
      const pedal = pedalDown(possibleNotes((await network.scores(heard, FRAMES, 0, KEYS_AT_ONCE)).subarray(0, FRAMES * FRAMES), FRAMES, at)[0]);
      const found = pieceNotes(possible);
      const where = found.flatMap((list, key) => list.flatMap(([a, b]) => [a, b].map((t) => (PEDALS + key) * FRAMES + t - at)));
      const r = await network.pick(heard, FRAMES, where);
      let i = 0;
      const next = () => r.subarray(i * SIZE, ++i * SIZE);
      const touches = found.map((list) => list.map(([first, last]) => ({ first, last, inside: Math.min(first - at, PIECE - first + at), ...touch(next(), next()) })));
      return { at, possible, touches, pedal };
    } finally {
      heard.dispose();
    }
  }

  return {
    /** What is heard in one piece of a recording: for a helper. @param {Float32Array} pcm @param {number} k see planPieces */
    piece: (pcm, k) => hearPiece(pcm, planPieces(pcm.length)[k]),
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
     * @param {Parameters<typeof hearAll>[2] & {helpers?:((k:number)=>Promise<any>)[], onNotes?:(notes:import('../music/theory.js').Note[])=>void}} [opts] onPiece: a piece with sound was heard, and
     *   how long that took; helpers: they hear pieces of the same recording at the same time; onNotes: what one piece says, for somebody
     *   who watches: the next piece may know better
     * @returns {Promise<{notes:import('../music/theory.js').Note[], pedal:{start:number, end:number}[]}|null>} null when
     *   stopped; pedal: when the right pedal is down, s
     */
    async listen(pcm, opts = {}) {
      const plan = planPieces(pcm.length);
      const hear = (k) => hearPiece(pcm, plan[k], opts.shouldStop ?? (() => false));
      const told = (listen) => (opts.onNotes ? async (k) => {
        const piece = await listen(k);
        if (piece) opts.onNotes(settle([piece], PIECE, pcm.length / HOP));
        return piece;
      } : listen);
      const pieces = await (opts.helpers?.length ? hearTogether(plan.length, [hear, ...opts.helpers].map(told), opts) : hearAll(plan.length, told(hear), opts));
      if (!pieces) return null;
      const loud = pieces.filter(Boolean);
      return { notes: settle(loud, PIECE, pcm.length / HOP), pedal: settlePedal(loud, PIECE) };
    },
  };
}

export { FRAME, HEAR_SR, KEYS };
