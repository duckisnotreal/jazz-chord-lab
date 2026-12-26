// The work between hearing notes and drawing the sheet, the same in the worker
// and on the page: clean, arrange, check.
import { loadBeatNet } from '../analysis/beat-model.js';
import { cleanNotes } from '../analysis/clean.js';
import { arrange } from '../arrange/arrange.js';
import { loadHandsNet } from '../arrange/hands-model.js';
import { verifyArrangement } from '../arrange/verify.js';
import { within } from '../hear/download.js';
import { createLive } from '../hear/live.js';
import { asKept } from '../library/pack.js';
import { loadChordNet } from '../music/chord-model.js';

/** @typedef {{pcm:Float32Array, sr:number, tune?:number}} Source */
/** @typedef {{notes?:any[], others:any[][]}} Cleaned without stray notes; notes: only where they had to be cleaned */

// How long the networks (for the beat, the chords and the hands) may still be loading before rules do their work, in ms.
const LIVE_PATIENCE = 1500;
const SHEET_PATIENCE = 5000;
const LONG = 7 * 60; // s: from here on one opinion about the chords is enough, a second one doubles the wait
const LOADERS = { chords: loadChordNet, beat: loadBeatNet, hands: loadHandsNet };
const soon = (load, ms) => within(load().catch(() => null), ms);
/** A network that may still be on its way. Only one sheet waits for it, the ones after that do without. */
function patiently(load) {
  let late = false;
  return async () => {
    const net = await soon(load, late ? 0 : SHEET_PATIENCE);
    late = !net;
    return net;
  };
}

/**
 * Remembers the cleaned notes of a song: cleaning takes seconds and does not
 * depend on the split or the tempo.
 */
export function createSteps() {
  const nets = Object.entries(LOADERS).map(([name, load]) => [name, patiently(load)]);
  let clean = null; // {id, notes, others, snare}
  let live = null; // {session, chart}
  return {
    /**
     * @param {Source} src
     * @param {{notes:any[], notesId:number, close?:boolean, second?:any[], cleaned?:Cleaned, given?:any, split:number, bpm?:number}} job
     *   close: from a piano model, which needs no cleaning; second: what the quick ear heard, a second opinion for the
     *   chords; cleaned: of a sheet from "My sheets", which has no recording any more to clean the notes with
     * @param {()=>void} onCheck when the check starts
     * @returns the arrangement; missing: the networks that were not there yet, with them a second try can be better;
     *   cleaned: to give back when the recording is gone
     */
    async arrange(src, { notes: heard, notesId, close, second, cleaned, given, split, bpm }, onCheck) {
      if (clean?.id !== notesId) {
        const others = () => (second && src.pcm.length < LONG * src.sr ? [cleanNotes(second, src)] : []);
        clean = { id: notesId, ...asKept(cleaned ?? { notes: close ? undefined : cleanNotes(heard, src), others: others() }) };
        clean.notes ??= heard;
      }
      const { notes, others, snare: known } = clean;
      const { chords: net, beat: beatNet, hands: handsNet } = Object.fromEntries(await Promise.all(nets.map(async ([name, get]) => [name, await get()])));
      const { snare = known, ...arr } = arrange(notes, { split, bpm, given, heard, net, beatNet, handsNet, others, sound: src.pcm.length ? src : undefined, snare: known }); // are there drums?
      clean.snare = snare; // of the drums, for when the recording is gone
      onCheck();
      const missing = [...(net ? [] : ['chords']), ...(beatNet ? [] : ['beat']), ...(handsNet ? [] : ['hands'])];
      // A sheet from "My sheets" has no recording any more to check it against.
      const checked = src.pcm.length ? verifyArrangement(arr, src.pcm, src.sr, notes, src.tune, { rename: !net }) : arr;
      return asKept({ ...checked, missing, touched: Boolean(close), cleaned: { notes: close ? undefined : notes, others, snare } });
    },
    /** Load a network. @param {'chords'|'beat'|'hands'} name */
    ready: (name) => LOADERS[name]().then(() => true),
    /** The chords so far while listening with the quick ear; null while the chord network is loading.
     * @returns {Promise<import('../hear/live.js').Heard|null>} */
    async live({ session, notes, from, now }) {
      if (live?.session !== session) {
        const net = await soon(loadChordNet, LIVE_PATIENCE);
        if (!net) return null;
        live = { session, chart: createLive(net) };
      }
      return live.chart.hear(cleanNotes(notes), from, now);
    },
  };
}
