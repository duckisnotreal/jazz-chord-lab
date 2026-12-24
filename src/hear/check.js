// Can this device run the model? It hears a little tune whose notes are known.
// A graphics chip that gets the numbers wrong is found out here, before it
// writes wrong sheets.
import { HEAR_SR, HOP } from './features.js';

/** The tune: a key and the seconds it is held, [midi, from, to]. Alone and in chords. */
export const TUNE = [
  [60, 1, 1.6], [64, 1.6, 2.2], [67, 2.2, 2.8], [72, 2.8, 4],
  [48, 4, 5.8], [52, 4, 5.8], [58, 4, 5.8], [63, 4, 5.8], [69, 4, 4.6], [74, 4.6, 5.2], [72, 5.2, 5.8],
  [50, 6, 8], [57, 6, 8], [60, 6, 8], [65, 6, 8], [69, 6.2, 6.6], [72, 6.6, 7], [77, 7, 8],
];
const EARLY = 0.05; // s that a heard note may be off
const MISSED = 1; // notes that may be missing, and as many that may be too much

/** The tune as sound, `hops` long. @returns {Float32Array} at HEAR_SR */
export function tuneSound(hops) {
  const pcm = new Float32Array(hops * HOP);
  for (const [midi, from, to] of TUNE) {
    const base = 440 * 2 ** ((midi - 69) / 12);
    const first = Math.round(from * HEAR_SR);
    const length = Math.min(pcm.length - first, Math.round((to - from + 0.12) * HEAR_SR));
    for (let k = 1; k <= 8; k++) {
      const f = base * k * Math.sqrt(1 + 0.0003 * k * k); // strings are a little stiff
      if (f > HEAR_SR * 0.45) break;
      const loud = 0.09 * 0.62 ** (k - 1);
      const fades = 1.2 + 0.7 * k + (midi - 40) / 24; // higher tones die sooner
      for (let i = 0; i < length; i++) {
        const t = i / HEAR_SR;
        const damped = Math.min(1, Math.max(0, (to - from + 0.12 - t) / 0.12));
        pcm[first + i] += loud * Math.min(1, t * 300) * damped * Math.exp(-fades * t) * Math.sin(2 * Math.PI * f * t);
      }
    }
  }
  return pcm;
}

/** @param {{midi:number, start:number}[]} notes what the model heard in it */
export function hearsRight(notes) {
  const left = [...notes];
  let missed = 0;
  for (const [midi, from] of TUNE) {
    const i = left.findIndex((x) => x.midi === midi && Math.abs(x.start - from) < EARLY);
    if (i < 0) missed++;
    else left.splice(i, 1);
  }
  return missed <= MISSED && left.length <= MISSED;
}
