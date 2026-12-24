// The work between hearing notes and drawing the sheet, the same in the worker
// and on the page: clean, arrange, check.
import { loadBeatNet } from '../analysis/beat-model.js';
import { cleanNotes } from '../analysis/clean.js';
import { arrange } from '../arrange/arrange.js';
import { verifyArrangement } from '../arrange/verify.js';
import { within } from '../hear/download.js';
import { createLive } from '../hear/live.js';
import { loadChordNet } from '../music/chord-model.js';

/** @typedef {{pcm:Float32Array, sr:number, tune?:number}} Source */

// How long the two networks (for the beat and the chords) may still be loading before rules do their work, in ms.
const LIVE_PATIENCE = 1500;
const SHEET_PATIENCE = 5000;
const LONG = 7 * 60; // s: from here on one opinion about the chords is enough, a second one doubles the wait
const chordNet = (ms) => within(loadChordNet().catch(() => null), ms);
const beatNet = (ms) => within(loadBeatNet().catch(() => null), ms);

/**
 * Remembers the cleaned notes of a song: cleaning takes seconds and does not
 * depend on the split or the tempo.
 */
export function createSteps() {
  let clean = null; // {id, notes, others}
  let live = null; // {session, chart}
  return {
    /**
     * @param {Source} src
     * @param {{notes:any[], notesId:number, close?:boolean, second?:any[], split:number, bpm?:number}} job close: from
     *   a piano model, which needs no cleaning; second: what the quick ear heard, a second opinion for the chords
     * @param {()=>void} onCheck when the check starts
     * @returns the arrangement; byRules: a network was not there yet, a second try can be better
     */
    async arrange(src, { notes: heard, notesId, close, second, split, bpm }, onCheck) {
      if (clean?.id !== notesId) clean = { id: notesId, notes: close ? heard : cleanNotes(heard, src), others: second && src.pcm.length < LONG * src.sr ? [cleanNotes(second, src)] : [] };
      const { notes, others } = clean;
      const [net, beats] = await Promise.all([chordNet(SHEET_PATIENCE), beatNet(SHEET_PATIENCE)]);
      const arr = arrange(notes, { split, bpm, heard, net, beatNet: beats, others });
      onCheck();
      return { ...verifyArrangement(arr, src.pcm, src.sr, notes, src.tune, { rename: !net }), byRules: !net || !beats, touched: Boolean(close) };
    },
    /** Load the networks. */
    ready: () => Promise.all([loadChordNet(), loadBeatNet()]).then(() => true),
    /** The chords so far while listening with the quick ear; null while the chord network is loading.
     * @returns {Promise<import('../hear/live.js').Heard|null>} */
    async live({ session, notes, from, now }) {
      if (live?.session !== session) {
        const net = await chordNet(LIVE_PATIENCE);
        if (!net) return null;
        live = { session, chart: createLive(net) };
      }
      return live.chart.hear(cleanNotes(notes), from, now);
    },
  };
}
