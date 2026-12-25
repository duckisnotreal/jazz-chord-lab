// Where the network is not sure of the beat, the rhythm can tell. Along the right beats the notes fall on the beat, on halves,
// thirds and quarters of it, and are easy to write; along wrong ones they fall anywhere. So several tempos are tried, and a
// few facts about each are weighed. The weights were fitted to 40 seconds each of classical, pop and jazz performances whose
// beats are known; how well that works on others is in the README.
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

const WEIGHTS = [-1, 0, 0, 0, 0, 0.05, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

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

/** The rows of beats it could be, the heard one first. @param {(bpm:number)=>Heard|null} at the beats at a given tempo */
export function candidates(heard, at) {
  const out = [heard];
  for (let bpm = SLOWEST; bpm < FASTEST; bpm *= NEXT) {
    const x = at(bpm);
    if (x && !out.some((y) => y.beats.length === x.beats.length && y.beats.every((t, i) => Math.abs(t - x.beats[i]) < 0.01))) out.push(x);
  }
  return out;
}

/**
 * The beats along which the notes make the most sense, where the network hears none clearly.
 * @param {Heard} heard without a given tempo
 * @param {{start:number, midi:number}[]} notes
 * @param {(bpm:number)=>Heard|null} at the beats at a given tempo
 * @returns {Heard}
 */
export function clearBeats(heard, notes, at) {
  if (heard.fit >= SURE) return heard;
  const strikes = strikesOf(notes);
  const good = (x) => clues(x, strikes).reduce((s, v, i) => s + v * WEIGHTS[i], 0);
  const best = candidates(heard, at).map((x) => ({ x, good: good(x) })).reduce((a, b) => (b.good > a.good ? b : a)).x;
  return sameRow(heard, best) ? heard : best; // fast or slow is another question
}
