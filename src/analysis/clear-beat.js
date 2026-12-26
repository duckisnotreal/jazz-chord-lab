// Where the network is not sure of the beat, the rhythm can tell. Along the right beats the notes fall on the beat, on halves,
// thirds and quarters of it, and are easy to write; along wrong ones they fall anywhere. So several tempos are tried, and a
// few facts about each are weighed. The weights were fitted to 40 seconds each of performances whose beats are known:
// classical (made of OpenScore Lieder, CC0), pop (POP909, MIT) and jazz (made up).
import { DIVISIONS, beatClock, offbeat, together } from './rhythm.js';

/** @typedef {{bpm:number, beats:number[], fit:number}} Heard from hearBeats */

const SURE = 4; // fit: from here on the network knows
const SLOWEST = 42; // bpm
const FASTEST = 250;
const NEXT = 2 ** (1 / 5); // one tempo that is tried to the next
const ONE_STRIKE = 0.035; // s
const LOW = 60; // midi: below it the left hand plays, as far as is known yet
const CLOSE = 0.07; // s: the same beat
const SAME = 0.9; // of the beats
const NOISE = 0.03; // s: so far off a strike may easily be
const PART = 0.12; // or this part of the time since the one before
const APART = 0.07; // s: two strikes in one place are no longer one chord
const EVEN = 0.05; // so much (a logarithm) one beat may easily be longer than the next
const USUAL = 110; // bpm
const LIMIT = 9; // no single strike says more against a row of beats

/** The strikes of a performance, and which hand may have played them. @param {{start:number, midi:number}[]} notes */
export function strikesOf(notes) {
  const times = [];
  const hands = [];
  for (const x of [...notes].sort((a, b) => a.start - b.start)) {
    if (!times.length || x.start - times.at(-1) > ONE_STRIKE) {
      times.push(x.start);
      hands.push(0);
    }
    hands[hands.length - 1] |= x.midi < LOW ? 1 : 2;
  }
  return { times, hands };
}

/** The places that are used in each beat, as what it is divided into: 1 = eighths, 2 = triplets, 3 = sixteenths, 4 = more. */
function kind(places) {
  const only = (n) => places.every((p) => p % n === 0);
  return only(12) ? 0 : only(6) ? 1 : only(4) ? 2 : only(3) ? 3 : 4;
}

/** What speaks for or against a row of beats. The order is that of the weights. @param {Heard} heard */
export function clues({ beats, bpm, fit }, { times, hands }) {
  const n = times.length;
  const beat = 60 / bpm;
  const at = times.map(beatClock(beats, bpm, beats[0]));
  const off = offbeat(at);
  const { snap, cost } = together(at, off, bpm, new Map(at.map((p, i) => [p, hands[i]])));
  const where = (div) => {
    const inside = ((div % DIVISIONS) + DIVISIONS) % DIVISIONS;
    return (div - inside) / DIVISIONS + (off > 0.5 && inside === 6 ? off : inside / DIVISIONS);
  };
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const square = (x) => Math.min(LIMIT, x * x);
  const far = at.map((p) => square(((where(snap.get(p)) - p) * beat) / NOISE));
  const steps = at.slice(1).map((p, i) => {
    const gap = p - at[i];
    if (snap.get(p) === snap.get(at[i])) return { lost: times[i + 1] - times[i] > APART ? 1 : 0, late: 0, part: 0 };
    const wrong = where(snap.get(p)) - where(snap.get(at[i])) - gap;
    return { lost: 0, late: square((wrong * beat) / NOISE), part: square(wrong / Math.max(0.1, gap) / PART) };
  });
  const places = new Map();
  for (const p of at) {
    const b = Math.floor(snap.get(p) / DIVISIONS);
    places.set(b, [...(places.get(b) ?? []), snap.get(p) - b * DIVISIONS]);
  }
  const kinds = [...places.values()].map(kind);
  const share = (k) => kinds.filter((x) => x === k).length / kinds.length;
  const gaps = beats.slice(1).map((t, i) => t - beats[i]);
  const rough = sum(gaps.slice(1).map((g, i) => square(Math.log(g / gaps[i]) / EVEN))) / Math.max(1, gaps.length - 1);
  const tempo = Math.log2(bpm / USUAL);
  return [
    cost / n, sum(far) / n, sum(steps.map((x) => x.late)) / n, sum(steps.map((x) => x.part)) / n, sum(steps.map((x) => x.lost)) / n,
    fit, rough, tempo, tempo * tempo, kinds.length / Math.max(kinds.length, beats.length), kinds.length / n, share(1), share(2), share(3), share(4), off > 0.5 ? 1 : 0,
  ];
}

const WEIGHTS = [-2.28, -0.0355, -0.426, -0.406, -11.6, 0.156, -0.303, -0.936, -0.135, 1.48, -1.05, -0.557, -1.46, -0.84, 0.2, 1.01];
const STAY = 0.613; // for the row that the network hears by itself
const WORSE = 0.5; // a tempo whose beats are so much worse is no choice any more
const OCTAVE = 1.2; // the same for the same beats twice or half as fast
const NEAR_TEMPO = 1.06; // times faster or slower is still the same tempo
// How sure the site can be of the beats it took, fitted to whether 85 % of the steps from note to note came out right.
const TRUST = [-3.36, -0.385, -0.569, -0.424, 6.93, 0.061, -0.00904, -1.26, 0.256, 3.32, -2.39, 0.965, -3.61, 0.258, -0.609, -0.278];
const ENOUGH = -2.85; // as likely wrong as right
const weigh = (weights, list) => list.reduce((sum, x, i) => sum + x * weights[i], 0);

/** Whether two rows of beats are the same one, or one has a beat more in the middle of each. */
function sameRow(a, b) {
  const [slow, fast] = a.beats.length < b.beats.length ? [a.beats, b.beats] : [b.beats, a.beats];
  let i = 0;
  const met = slow.filter((t) => {
    while (i + 1 < fast.length && Math.abs(fast[i + 1] - t) <= Math.abs(fast[i] - t)) i++;
    return Math.abs(fast[i] - t) < CLOSE;
  });
  return met.length > SAME * slow.length;
}

/** The same beats twice as fast, the new ones on a strike where one is near. @param {Heard} row @param {number[]} times */
function twice({ bpm, beats }, times) {
  let i = 0;
  const out = beats.flatMap((t, k) => {
    if (k === beats.length - 1) return [t];
    const middle = (t + beats[k + 1]) / 2;
    while (i + 1 < times.length && Math.abs(times[i + 1] - middle) <= Math.abs(times[i] - middle)) i++;
    return [t, Math.abs(times[i] - middle) < CLOSE ? times[i] : middle];
  });
  return { bpm: 2 * bpm, beats: out };
}

/** Every other beat: those that meet more of another row. @param {Heard} row @param {Heard} like */
function everyOther({ bpm, beats }, like) {
  const halves = [0, 1].map((from) => beats.filter((_, i) => i % 2 === from));
  const met = halves.map((half) => half.filter((t) => like.beats.some((x) => Math.abs(x - t) < CLOSE)).length);
  return { bpm: bpm / 2, beats: halves[met[1] > met[0] ? 1 : 0] };
}

/** The row at a tempo, if there is one. @param {Heard[]} rows @param {number} bpm */
export function atTempo(rows, bpm) {
  const off = (row) => Math.abs(Math.log(row.bpm / bpm));
  const near = rows.reduce((a, b) => (!a || off(b) < off(a) ? b : a), null);
  return near && off(near) < Math.log(NEAR_TEMPO) ? near : null;
}

/** The tempos that are tried. */
export const TEMPOS = Array.from({ length: Math.ceil(Math.log(FASTEST / SLOWEST) / Math.log(NEXT)) }, (_, i) => SLOWEST * NEXT ** i);

const LONG = 90; // s: of a longer song two parts are judged
const PART_LENGTH = 40; // s
const PARTS = [1 / 4, 2 / 3]; // where in the song their middles are
const FEW = 24; // strikes

/** What is judged: all of a song, or two parts of a long one. @returns {([number, number]|undefined)[]} */
function partsOf(notes) {
  const starts = notes.map((x) => x.start);
  const first = starts.reduce((a, b) => Math.min(a, b), Infinity);
  const length = starts.reduce((a, b) => Math.max(a, b), 0) - first;
  if (length <= LONG) return [undefined];
  return PARTS.map((p) => [first + p * length - PART_LENGTH / 2, first + p * length + PART_LENGTH / 2]);
}

/**
 * The beats along which the notes make the most sense, where the network does not hear them clearly.
 * @param {Heard} heard without a given tempo
 * @param {{start:number, midi:number}[]} notes
 * @param {(bpm?:number, part?:[number, number])=>Heard|null} at the beats at a given tempo, in a part of the song
 * @param {Heard[]} [even] rows of a click, when the recording was made to one (clickRows)
 * @returns {{heard:Heard, at:(bpm:number)=>Heard|null, doubt:boolean}} at: the same without tempos that fit clearly worse;
 *   doubt: it may well be wrong
 */
export function clearBeats(heard, notes, at, even = []) {
  if (heard.fit >= SURE) return { heard, at, doubt: false };
  const parts = partsOf(notes)
    .map((part) => ({ part, strikes: strikesOf(part ? notes.filter((x) => x.start >= part[0] && x.start <= part[1]) : notes) }))
    .filter(({ strikes }) => strikes.times.length >= FEW);
  if (!parts.length) return { heard, at, doubt: false };
  const said = new Map(); // tempo (0: as the network hears it by itself) -> its clues, the mean of the parts
  const facts = (bpm) => {
    if (!said.has(bpm)) {
      const lists = parts.map(({ part, strikes }) => {
        const x = bpm || part ? at(bpm || undefined, part) : heard;
        return x && clues(x, strikes);
      });
      said.set(bpm, lists.includes(null) ? null : lists[0].map((_, i) => lists.reduce((sum, list) => sum + list[i], 0) / lists.length));
    }
    return said.get(bpm);
  };
  const good = (bpm) => (facts(bpm) ? weigh(WEIGHTS, facts(bpm)) + (bpm ? 0 : STAY) : -Infinity);
  const best = TEMPOS.reduce((a, b) => (good(b) > good(a) ? b : a), 0);
  const other = best ? at(best) : null;
  /** The same for a row that is there already. */
  const goodRow = (x) => parts.reduce((sum, { part, strikes }) => {
    const beats = part ? x.beats.filter((t) => t > part[0] - 60 / x.bpm && t < part[1] + 60 / x.bpm) : x.beats;
    return sum + (beats.length > 3 ? weigh(WEIGHTS, clues({ ...x, beats }, strikes)) / parts.length : -Infinity);
  }, 0);
  if (even.length) {
    const worth = even.map(goodRow);
    const top = Math.max(...worth);
    if (top > good(best)) return { heard: even[worth.indexOf(top)], at: (bpm) => atTempo(even.filter((_, i) => worth[i] > top - OCTAVE), bpm), doubt: false };
  }
  const moves = Boolean(other) && !sameRow(heard, other); // fast or slow is another question
  const row = moves ? other : heard;
  const all = strikesOf(notes);
  return {
    heard: row,
    at: (bpm) => {
      const x = at(bpm);
      if (!x || sameRow(row, x) || good(bpm) > good(best) - WORSE) return x;
      const by = Math.round(Math.log2(bpm / row.bpm) * 100) / 100; // octaves
      const same = by === 1 ? { ...x, ...twice(row, all.times) } : by === -1 ? { ...x, ...everyOther(row, x) } : null;
      return same && goodRow(same) > goodRow(row) - OCTAVE ? same : null;
    },
    doubt: facts(moves ? best : 0) !== null && weigh(TRUST, facts(moves ? best : 0)) < ENOUGH,
  };
}
