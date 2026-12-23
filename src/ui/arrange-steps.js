// The work between hearing notes and drawing the sheet, the same in the worker
// and on the page: clean, arrange, check.
import { cleanNotes } from '../analysis/clean.js';
import { arrange } from '../arrange/arrange.js';
import { soundMatch, verifyArrangement } from '../arrange/verify.js';
import { loadChordNet } from '../music/chord-model.js';

/** @typedef {{pcm:Float32Array, sr:number, tune?:number}} Source */

/**
 * Remembers the cleaned notes of a song: cleaning takes seconds and does not
 * depend on the split or the tempo.
 */
export function createSteps() {
  let clean = null; // {id, notes}
  return {
    /**
     * @param {Source} src
     * @param {{notes:any[], notesId:number, close?:boolean, split:number, bpm?:number}} job close: from the
     *   piano model, which needs no cleaning
     * @param {()=>void} onCheck when the check starts
     */
    async arrange(src, { notes: heard, notesId, close, split, bpm }, onCheck) {
      if (clean?.id !== notesId) clean = { id: notesId, notes: close ? heard : cleanNotes(heard, src) };
      const { notes } = clean;
      const net = await loadChordNet().catch(() => null); // without it, chords are named by rules
      const arr = arrange(notes, { split, bpm, heard, net });
      onCheck();
      return verifyArrangement(arr, src.pcm, src.sr, notes, src.tune, { rename: !net });
    },
    /** How well notes account for the recording, 0..1. */
    match: (src, { notes }) => soundMatch(notes, src.pcm, src.sr, src.tune),
  };
}
