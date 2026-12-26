// Plays the part of a bass player on a recorded bass (browser), in the way that pianist.js plays the piano: a performance
// is opened somewhere, begins when it is told to, and can fade into another one.
import { loadSounds, strike } from '../band/player.js';

/** @typedef {{midi:number, start:number, until:number, touch:number}} Strike */
/** @typedef {{strikes:Strike[], tune?:number, by:'bass'}} BassLine */

const AHEAD = 0.5; // s of notes that are given to the audio clock
const AHEAD_HIDDEN = 3; // a page in the background wakes up seldom
const SHORTEST = 0.05; // s of a note that is left when the music begins in the middle of it
const FAST = 0.012; // s to fade out
const LEVEL = 0.85; // as loud as the recording

/** Notes as the bass player wants them. @param {{midi:number, start:number, end:number, amp:number}[]} notes @param {number} [tune] @returns {BassLine} */
export function bassLineOf(notes, tune = 1) {
  const usual = notes.reduce((sum, x) => sum + x.amp, 0) / Math.max(1, notes.length) || 1;
  // How sure the ear is of a note says little about how hard it was plucked: only a hint of it is heard.
  const strikes = notes.map((x) => ({ midi: x.midi, start: x.start, until: x.end, touch: Math.min(1.3, Math.max(0.7, 0.5 + (0.5 * x.amp) / usual)) }));
  return { strikes, tune, by: 'bass' };
}

export function createBassist() {
  let sounds = null; // Promise
  let of = null; // the audio context they were made with
  const get = (ctx) => {
    if (of !== ctx) {
      of = ctx;
      sounds = loadSounds(ctx, 'bass');
      sounds.catch(() => (of = null)); // the next time once more
    }
    return sounds;
  };
  return {
    /** @param {AudioContext} ctx @param {AudioNode} into @param {BassLine} line @param {number} from s in the song */
    open(ctx, into, { strikes, tune = 1 }, from) {
      const out = ctx.createGain();
      out.connect(into);
      const sources = new Set();
      let recorded = null;
      let zero = null; // when `from` is heard, on the clock of the speakers
      let next = strikes.findIndex((x) => x.until > from + SHORTEST);
      if (next < 0) next = strikes.length;
      let silent = Infinity;
      const mine = {
        ready: get(ctx).then((all) => (recorded = all), () => (recorded = new Map())), // then it stays quiet
        gain: out.gain,
        unheard: false,
        /** Until when there is sound, on the clock of the speakers. */
        get reaches() {
          return recorded && zero !== null ? ctx.currentTime + AHEAD : 0;
        },
        get done() {
          return zero !== null && next >= strikes.length;
        },
        pump() {
          if (silent < Infinity || zero === null || !recorded?.size) return;
          const until = ctx.currentTime + (globalThis.document?.hidden ? AHEAD_HIDDEN : AHEAD);
          for (; next < strikes.length && zero + strikes[next].start - from < until; next++) {
            const { midi, start, until: end, touch } = strikes[next];
            const at = Math.max(ctx.currentTime + 0.005, zero + start - from);
            const long = zero + end - from - at;
            if (long < SHORTEST) continue;
            const source = strike(ctx, out, recorded, { id: 'bass', midi, amp: touch * LEVEL }, at, long);
            source.playbackRate.value *= tune;
            sources.add(source);
            source.onended = () => sources.delete(source);
          }
        },
        begin(at) {
          zero = at;
          mine.pump();
        },
        /** Silence, a moment after `at`. */
        end(at = ctx.currentTime) {
          if (at >= silent) return;
          silent = at;
          out.gain.cancelScheduledValues(ctx.currentTime);
          out.gain.setTargetAtTime(0, at, FAST);
          for (const source of sources) source.stop(Math.max(at, ctx.currentTime) + 8 * FAST);
          setTimeout(() => out.disconnect(), 1000 * (Math.max(0, at - ctx.currentTime) + 1));
        },
      };
      return mine;
    },
  };
}
