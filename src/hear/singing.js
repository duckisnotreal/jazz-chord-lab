// Does somebody sing? A voice trembles and glides from one key to the next, while the strings of a piano stand still. The
// quick ear (Basic Pitch) follows every tone on three lines for each key, so it can tell.
import { BP_SR, loadEngine, retune } from '../audio/detect.js';

const PLACES = [0.2, 0.5, 0.8]; // of the song
const LONG = 8; // s that are looked at in each place
const LINES = 3; // for each key
const LOWEST = 27 * LINES; // C3, where the lines begin at A0
const HIGHEST = 63 * LINES; // C6
const CLEAR = 0.25; // strength of a tone that counts
const NEAR = 2; // lines: from one moment to the next it is still the same tone
const SINGS = 0.0035; // share of moments in which a tone moves: pianos 0 to 0.002, a soft singer 0.004, others 0.01 to 0.04
const FEW = 100; // moments

/** The share of moments in which a tone has moved to another line. @param {ArrayLike<number>[]} contours how strong each line is, for each moment */
export function moving(contours) {
  let steps = 0;
  let moves = 0;
  let before = [];
  for (const row of contours) {
    const now = [];
    for (let b = LOWEST; b < HIGHEST; b++) if (row[b] > CLEAR && row[b] >= row[b - 1] && row[b] > row[b + 1]) now.push(b);
    for (const b of now) {
      const was = before.find((y) => Math.abs(y - b) <= NEAR);
      if (was === undefined) continue;
      steps++;
      if (was !== b) moves++;
    }
    before = now;
  }
  return steps < FEW ? 0 : moves / steps;
}

/**
 * @param {Float32Array} pcm at 22050 Hz
 * @param {{tune?:number, engine?:any, shouldStop?:()=>boolean}} [opts] tune: the pitch of the recording, see detectNotes; engine: replaces the model (tests)
 * @returns {Promise<boolean>}
 */
export async function hearsSinging(pcm, { tune = 1, engine, shouldStop = () => false } = {}) {
  return (await singing(pcm, { tune, engine, shouldStop })) > SINGS;
}

const LITTLE = 0.02; // of the sound

/** Whether what was taken out of a recording was a voice at all: of a piano alone next to nothing is missing. @param {Float32Array} pcm @param {Float32Array} left */
export function voiceWasThere(pcm, left) {
  let all = 0;
  let gone = 0;
  for (let i = 0; i < pcm.length; i++) {
    all += pcm[i] * pcm[i];
    gone += (pcm[i] - left[i]) ** 2;
  }
  return gone > LITTLE * all;
}

/** The same as hearsSinging, as a number. */
export async function singing(pcm, { tune = 1, engine, shouldStop = () => false } = {}) {
  const { bp, tf } = engine ?? (await loadEngine());
  const size = Math.min(pcm.length, LONG * BP_SR);
  const contours = [];
  for (const place of PLACES) {
    if (shouldStop()) return 0;
    const from = Math.round(place * (pcm.length - size));
    const part = pcm.slice(from, from + size);
    tf.engine().startScope();
    try {
      await bp.evaluateModel(tune === 1 ? part : retune(part, tune), (_, __, lines) => contours.push(...lines), () => {});
    } finally {
      tf.engine().endScope();
    }
    contours.push(new Float32Array(HIGHEST + 1)); // nothing goes on from here to the next place
  }
  return moving(contours);
}
