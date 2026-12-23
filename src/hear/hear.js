// Listen to a piano recording and write down every key: overlapping pieces of
// 16 seconds go through the model one after the other.
import { FRAME, HEAR_SR, HOP, WINDOWS, createFeatures } from './features.js';
import { KEYS, createNetwork } from './network.js';
import { bestNotes, createTimeline, createTouch } from './decode.js';

const SIZE = 256;
export const PIECE = 688; // frames the model hears at once, 16 s
export const STEP = 344; // frames from one piece to the next
const SILENT = 1e-4;

/**
 * @param {any} tf
 * @param {Record<string, {data:Float32Array, shape:number[]}>} w
 */
export function createListener(tf, w) {
  const features = createFeatures(w['window.sigma'].data, w['window.center'].data);
  const network = createNetwork(tf, w);
  const touch = createTouch(w);

  /**
   * One piece: the notes of PCM that starts at frame `at` of the recording.
   * @param {Float32Array} pcm
   * @param {number} frames
   * @param {number[]} from per key, the first frame not taken by an earlier note
   * @returns {Promise<{key:number, first:number, last:number, start:number, end:number, amp:number, begins:boolean, ends:boolean}[]>}
   */
  async function piece(pcm, frames, from) {
    const { rows, scores } = network.listen(features(pcm, frames), frames);
    try {
      const s = await scores.data();
      const found = [];
      for (let key = 0; key < KEYS; key++) for (const [first, last] of bestNotes(s, key, frames, from[key])) found.push({ key, first, last });
      const at = await network.pick(rows, found.flatMap(({ key, first, last }) => [key * frames + first, key * frames + last]));
      const end = new Float64Array(KEYS);
      return found.map((x, i) => {
        const t = touch(at.subarray(2 * i * SIZE, (2 * i + 1) * SIZE), at.subarray((2 * i + 1) * SIZE, (2 * i + 2) * SIZE));
        const start = Math.max(x.first + t.start, end[x.key]);
        end[x.key] = Math.max(x.last + t.end, start);
        return { ...x, amp: t.amp, start, end: end[x.key], begins: x.first > 0 || t.begins, ends: x.last < frames - 1 || t.ends };
      });
    } finally {
      rows.dispose();
      scores.dispose();
    }
  }

  return {
    piece,
    /**
     * @param {Float32Array} pcm mono at HEAR_SR, tuned to A = 440 Hz
     * @param {{onProgress?:(f:number)=>void, shouldStop?:()=>boolean, size?:number, step?:number}} [opts]
     * @returns {Promise<import('../music/theory.js').Note[]|null>} null when stopped
     */
    async listen(pcm, { onProgress = () => {}, shouldStop = () => false, size = PIECE, step = STEP } = {}) {
      const timeline = createTimeline();
      const lead = size - step; // silence before the start, so the first notes are heard from their beginning
      let from = new Array(KEYS).fill(lead);
      const total = Math.ceil((pcm.length / HOP + lead) / step);
      for (let k = 0; k < total; k++) {
        if (shouldStop()) return null;
        const at = k * step - lead;
        const slice = new Float32Array(size * HOP);
        const begin = Math.max(0, at * HOP);
        const part = pcm.subarray(begin, Math.max(begin, (at + size) * HOP));
        slice.set(part, begin - at * HOP);
        const last = new Array(KEYS).fill(0);
        if (part.some((v) => Math.abs(v) > SILENT)) {
          for (const x of await piece(slice, size + 1, from)) {
            if (x.ends) last[x.key] = x.last;
            timeline.add(x.key, { ...x, start: x.start + at, end: x.end + at });
          }
        }
        from = last.map((f) => Math.max(0, f - step));
        onProgress((k + 1) / total);
      }
      return timeline.notes();
    },
  };
}

export { FRAME, HEAR_SR, WINDOWS };
