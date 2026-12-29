// Which keys somebody presses, as the pocket ear hears it, and whether they are the right ones. It hears a stretch of the last
// seconds again and again, so every strike comes several times, and more surely when more of it has sounded.
import { FRAME, KEYS, LOW_MIDI, MELS, bandAt } from '../hear/pocket.js';

/** @typedef {{midi:number, at:number, sure:number, rise:number}} Strike at: s; rise: dB that the string gets louder */

const HARDLY = 0.03; // chance from which a strike is told at all
const SAME = 0.09; // s: the same strike, heard once more
const SURE = 0.15; // a key that is waited for counts from here on
const WEAK = 0.1; // or from here on, when no key next to it sounds and it does not lie at the edge
const ONCE_MORE = 0.6; // a key that was struck a moment ago and still rings: so sure, or
const LOUDER = 10; // dB that it gets louder again: ringing only fades
const RINGS = 3; // s
const KEEP = 4; // s that strikes are remembered
const EDGE = 0.1; // s before now, where the ear flutters
const STRONG = 0.2; // a key next to it that sounds like this was rather the one
const STRANGE = 0.5; // a key that nobody asked for has to be this clear
const INSTEAD = 4; // semitones from a key that is still missing: only there it is called a mistake, or overtones would be blamed
const CHORD = 0.15; // s: struck together
const SOUNDED = 0.2; // s that a strange key has sounded before it is called wrong
const NEXT = 0.08; // s after a chord that the next one may begin
const AGAIN = 0.13; // s: nobody strikes the same key again sooner, but the ear may place one strike twice
const OVERTONES = [12, 19, 24, 28, 31, 36]; // semitones from a key: what rings along with it, or seems to

/** The strikes in what the ear made of a stretch of sound. @param {import('../hear/pocket.js').Heard} heard @returns {Strike[]} at: from the beginning of the stretch */
export function strikesOf({ struck, picture, frames, lead }) {
  const out = [];
  const level = (f, band) => Math.max(...[-1, 0, 1].map((d) => picture[f * MELS + Math.max(0, Math.min(MELS - 1, band + d))]));
  /** How much louder the first two tones of a key are after frame f than before it. */
  const riseOf = (midi, f) => Math.max(...[1, 2].map((n) => {
    const band = bandAt(440 * 2 ** ((midi - 69) / 12) * n);
    const [before, after] = [[f - 4, f - 3, f - 2], [f + 1, f + 2, f + 3]].map((all) => all.filter((x) => x >= 0 && x < frames).map((x) => level(x, band)));
    return before.length && after.length ? Math.max(...after) - Math.min(...before) : 0;
  }));
  for (let k = 0; k < KEYS; k++) {
    const p = (f) => (f < 0 || f >= frames ? 0 : struck[f * KEYS + k]);
    for (let f = lead; f < frames; f++) if (p(f) > HARDLY && p(f) >= p(f - 1) && p(f) > p(f + 1)) out.push({ midi: LOW_MIDI + k, at: (f - lead) * FRAME, sure: p(f), rise: riseOf(LOW_MIDI + k, f) });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Strikes that were known, and the new ones: each once, as surely as it was ever heard. @param {Strike[]} known @param {Strike[]} heard @returns {Strike[]} */
export function together(known, heard) {
  const out = known.map((x) => ({ ...x }));
  for (const y of heard) {
    const same = out.find((x) => x.midi === y.midi && Math.abs(x.at - y.at) < SAME);
    if (!same) out.push({ ...y });
    else if (y.sure > same.sure) Object.assign(same, y);
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Which of the keys that are waited for were struck.
 * @param {Strike[]} strikes all of the last seconds
 * @param {number[]} missing keys that are waited for
 * @param {{from:number, now:number, all?:number[], soon?:number[], used?:Map<number, number>}} when from: only what was struck later
 *   counts; now: how far the ear has heard; all: the whole chord; soon: the keys that come next, which may be struck already; used: when a
 *   key was struck that has done its duty
 * @returns {{got:Strike[], wrong:Strike[]}} wrong: struck instead of one that is missing
 */
export function judge(strikes, missing, { from, now, all = missing, soon = [], used = new Map() }) {
  const mine = strikes.filter((x) => {
    const since = x.at - (used.get(x.midi) ?? -Infinity);
    if (x.at <= from || since <= AGAIN) return false;
    if (since < RINGS && x.rise < LOUDER) return x.sure > ONCE_MORE;
    return x.sure > (x.at > now - EDGE ? STRONG : WEAK);
  });
  const best = (midi) => mine.reduce((top, x) => (x.midi === midi && x.sure > (top?.sure ?? 0) ? x : top), /** @type {Strike|null} */ (null));
  const got = [];
  for (const midi of missing) {
    const x = best(midi);
    if (!x) continue;
    // Hardly heard, and a key next to it clearly: that was the one.
    if (x.sure <= SURE && [-2, -1, 1, 2].some((d) => !all.includes(midi + d) && (best(midi + d)?.sure ?? 0) > STRONG)) continue;
    // The first time that it counts: when it is struck again, that may belong to what comes next.
    got.push(mine.find((y) => y.midi === midi && y.sure >= Math.min(SURE, x.sure)));
  }
  const open = missing.filter((midi) => !got.some((x) => x.midi === midi));
  const rings = (y) => strikes.some((x) => x.sure > SURE && x.midi !== y.midi && Math.abs(x.at - y.at) < CHORD && OVERTONES.includes(Math.abs(y.midi - x.midi)));
  const wrong = mine.filter((x) => x.sure > STRANGE && x.at < now - SOUNDED && !all.includes(x.midi) && !soon.includes(x.midi) && !rings(x) && open.some((midi) => Math.abs(midi - x.midi) <= INSTEAD));
  return { got, wrong };
}

/**
 * Follows somebody who plays, step by step.
 * @param {{waiter:()=>ReturnType<typeof import('./parts.js').createWaiter>|null, press:(midi:number)=>void}} on waiter: what is waited for;
 *   press: a key was struck, the right one or a wrong one
 */
export function createFollower({ waiter, press }) {
  let known = [];
  let from = -Infinity;
  let last = -Infinity; // strike of this step
  let used = new Map();
  let blamed = [];
  return {
    /** What was struck until now does not count any more. @param {number} now s */
    begin(now) {
      [known, from, last, used, blamed] = [[], now, now, new Map(), []];
    },
    /** @param {Strike[]} strikes what the ear heard in the last seconds @param {number} now s, how far it has heard */
    take(strikes, now) {
      known = together(known.filter((x) => x.at > now - KEEP), strikes);
      blamed = blamed.filter((x) => x.at > now - KEEP);
      for (;;) {
        const w = waiter();
        const step = w?.step;
        if (!step) return;
        const { got, wrong } = judge(known, w.missing, { from, now, used, all: step.keys.map((k) => k.midi), soon: w.soon });
        for (const x of wrong) {
          if (blamed.some((y) => y.midi === x.midi && Math.abs(y.at - x.at) < CHORD)) continue;
          blamed.push(x);
          press(x.midi);
        }
        for (const x of got) {
          used.set(x.midi, x.at);
          last = Math.max(last, x.at);
          press(x.midi);
        }
        if (waiter()?.step === step) return;
        from = last + NEXT;
      }
    },
  };
}
