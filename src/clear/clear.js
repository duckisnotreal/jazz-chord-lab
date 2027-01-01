// Makes a recording clear, from the file to the parts that the mixer puts together.
import { besideSinger, isPhone } from '../hear/ears.js';
import { openSound, RATE } from './open.js';

const LONGEST = { phone: 8 * 60, computer: 15 * 60 }; // s: more is too much for the memory
const SHORTEST = 1; // s
const SILENCE = 1e-4;
export const longest = () => LONGEST[isPhone() ? 'phone' : 'computer'];

/** What is being done, and how much of the whole that is. */
const STEPS = { open: [0, 0.04], noise: [0.04, 0.34], voice: [0.34, 0.8], parts: [0.8, 1] };

/**
 * @param {Blob} file
 * @param {(step:keyof typeof STEPS, f:number)=>void} onStep f: 0 to 1 over the whole
 * @returns {{done:Promise<{was:{rate:number, length:number, whole:Int16Array[], unit:number}, parts:import('./parts.js').Parts, late:number}|null>, stop:()=>void}}
 *   null when stopped. It fails with an error whose `reason` is 'unreadable', 'long', 'short' or 'silent', or with any other
 */
export function makeClear(file, onStep) {
  const worker = new Worker(new URL('./clear-worker.js', import.meta.url), { type: 'module' });
  let stopped = false;
  let quit = () => {};
  const why = (reason) => Object.assign(new Error(reason), { reason });
  const at = (step) => (f) => stopped || onStep(step, STEPS[step][0] + f * (STEPS[step][1] - STEPS[step][0]));
  const ask = (question, move, onProgress) =>
    new Promise((resolve, reject) => {
      quit = () => resolve(null);
      worker.onmessage = ({ data }) => (data.type === 'progress' ? onProgress(data.data) : resolve(data.data));
      worker.onerror = (e) => reject(new Error(e.message || 'The worker stopped'));
      worker.postMessage(question, move);
    });

  async function run() {
    at('open')(0);
    const sound = await openSound(file, longest()).catch((err) => {
      throw Object.assign(why('unreadable'), { cause: err });
    });
    if (stopped) return null;
    if (sound.tooLong) throw why('long');
    const { channels, late } = sound;
    if (channels[0].length < SHORTEST * RATE) throw why('short');
    if (!channels.some((c) => c.some((v) => Math.abs(v) > SILENCE))) throw why('silent');
    at('noise')(0);
    const first = await ask({ channels, rate: RATE }, channels.map((c) => c.buffer), at('noise'));
    if (!first || stopped) return null;
    at('voice')(0);
    // Without the network the noise, the tone and the loudness are still put right; only the singer stays with the piano.
    const left = await besideSinger(first.all, { onProgress: at('voice'), shouldStop: () => stopped }).catch(() => null);
    if (stopped) return null;
    at('parts')(0);
    const parts = await ask({ left }, left ? [left.buffer] : [], at('parts'));
    return parts && { was: first.was, parts, late };
  }
  return {
    done: run().finally(() => worker.terminate()),
    stop() {
      stopped = true;
      worker.terminate();
      quit();
    },
  };
}
