// Somebody sings: the two rounds of the small ears, the recording without the singer and the piano alone, decide
// together about every strike that one of them thinks possible. A small network weighs what both know about it, what
// the singer sings at that moment, and which other keys sound with it.
import { DEEP, PLAYED, chanceFrom, oddsOf } from './judge.js';
import { isSung } from './tune-line.js';

const SAME = 0.05; // s, both rounds mean one strike
const HEARD = 0.06; // s, the quick ear means it too
const HARDLY = 0.08; // a strike that no round thinks more likely than this is none
const [NEVER, LEAST, MOST] = [-4, 0.018, 0.999];
const HELD = 0.4; // s of a strike that are compared with the singer
const TOGETHER = 0.06; // s, struck with it
const AROUND = 1.5; // s on both sides: how busy the music is
const LIKELY = 0.5; // odds
const DOUBT = 5; // odds less for a strike on the pitch of the singer: better one note too few than the voice on the sheet
const BASS = 0.5; // odds more for a strike below C3: a chord without its bass is another chord
const FULL = 3; // so many keys struck above a bass note speak for it
const SUNG = 10; // which fact says how much of it is on the pitch of the singer
/** How many facts there are about one strike in a round (judge.js). */
const FACTS = 59;

const odds = (p) => {
  const q = Math.min(MOST, Math.max(LEAST, p));
  return Math.log(q / (1 - q));
};

/**
 * @typedef {{midi:number, t:number, start:number, sure:number, amp:number, facts:ArrayLike<number>}} Strike t: its frame, for how long it is held
 * @typedef {{strikes:Strike[], light:{midi:number, start:number, end:number, amp?:number}[]}} Heard light: by the quick ear
 * @typedef {import('./tune-line.js').SungLine} Line
 */

/** The strikes that one of the rounds thinks possible, by time. @param {Heard[]} rounds */
function candidates(rounds) {
  const all = rounds.flatMap(({ strikes }, r) => strikes.map((x) => ({ x, r })));
  all.sort((a, b) => a.x.midi - b.x.midi || a.x.start - b.x.start);
  const found = [];
  for (const { x, r } of all) {
    let last = found.at(-1);
    if (last?.midi !== x.midi || x.start - last.first >= SAME) found.push((last = { midi: x.midi, first: x.start, by: [] }));
    if (!(last.by[r]?.sure >= x.sure)) last.by[r] = x;
  }
  return found
    .map(({ midi, by }) => {
      const best = !by[1] || by[0]?.sure >= by[1].sure ? by[0] : by[1];
      const each = [0, 1].map((r) => (by[r] ? odds(by[r].sure) : NEVER));
      return { midi, by, t: best.t, start: best.start, amp: best.amp, sure: best.sure, each, mean: (each[0] + each[1]) / 2 };
    })
    .filter((x) => x.sure > HARDLY)
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** What is known about each of them. @param {Heard[]} rounds @param {Line|null} line what the singer sings */
export function bothFacts(rounds, line) {
  const found = candidates(rounds);
  const quick = rounds.map(({ light }) => {
    const byKey = new Map();
    for (const x of light) (byKey.get(x.midi) ?? byKey.set(x.midi, []).get(x.midi)).push(x);
    return ({ midi, start }) => {
      const x = byKey.get(midi)?.find((y) => Math.abs(y.start - start) < HEARD);
      return x ? [1, x.amp ?? 0, Math.min(1, x.end - x.start)] : [0, 0, 0];
    };
  });
  return found.map((x, i) => {
    /** the likeliest strike of that key from `before` to `after` seconds around this one */
    const near = (midi, before, after) => {
      let best = NEVER;
      for (let j = i - 1; j >= 0 && x.start - found[j].start < before; j--) if (found[j].midi === midi) best = Math.max(best, found[j].mean);
      for (let j = i + 1; j < found.length && found[j].start - x.start < after; j++) if (found[j].midi === midi) best = Math.max(best, found[j].mean);
      return best;
    };
    let [busy, together] = [0, 0];
    const count = (y) => {
      if (y.mean <= LIKELY) return;
      busy++;
      if (Math.abs(y.start - x.start) < SAME) together++;
    };
    for (let j = i - 1; j >= 0 && x.start - found[j].start < AROUND; j--) count(found[j]);
    for (let j = i + 1; j < found.length && found[j].start - x.start < AROUND; j++) count(found[j]);
    const sung = (up, wide) => (line ? isSung({ midi: x.midi + up, start: x.start, end: x.start + HELD }, line, wide) : 0);
    const beside = (up) => near(x.midi + up, TOGETHER, TOGETHER);
    const high = (x.midi - 60) / 20;
    const facts = [
      ...x.each, ...quick[0](x), ...quick[1](x), x.by[0]?.amp ?? 0, x.by[1]?.amp ?? 0,
      sung(0), sung(0, 2.3), sung(-12), sung(12), sung(-19),
      beside(-12), beside(12), beside(-19), beside(-24), near(x.midi, 0.25, 0), near(x.midi, 0, 0.25),
      Math.max(beside(-1), beside(1)), near(x.midi - 12, 0.6, 0), together / 4, busy / 20, high, high ** 2, Number(x.midi < DEEP),
    ];
    for (const by of [x.by[0], x.by[1]]) for (let k = 0; k < FACTS; k++) facts.push(by?.facts[k] ?? 0);
    return { midi: x.midi, t: x.t, start: x.start, amp: x.amp, facts };
  });
}

/**
 * The strikes of both rounds, and how sure both together are of each.
 * @param {Heard[]} rounds the second one may still be missing
 * @param {Line|null} line
 * @param {{both:import('./judge.js').Judge, first:import('./judge.js').Judge}} judge
 */
export function weighedByBoth([one, two], line, judge) {
  const net = two ? judge.both : judge.first;
  const found = bothFacts([one, two ?? { strikes: [], light: [] }], line).map(({ facts, ...x }) => ({
    ...x,
    sure: chanceFrom(oddsOf(net, facts) - DOUBT * facts[SUNG] + (x.midi < DEEP ? BASS : 0)),
    heard: Math.max(facts[0], (facts[0] + facts[1]) / 2) >= odds(PLAYED), // by the rounds themselves
  }));
  return underChords(found).map(({ heard, ...x }) => x);
}

/** The bass of a full chord stays where the rounds heard it, also if the network doubts it. */
function underChords(strikes) {
  const byTime = [...strikes].sort((a, b) => a.start - b.start);
  const bass = new Set();
  let from = 0;
  for (const x of byTime) {
    if (x.midi >= DEEP || !x.heard || x.sure >= PLAYED) continue;
    while (byTime[from].start < x.start - TOGETHER) from++;
    const others = [];
    for (let i = from; i < byTime.length && byTime[i].start <= x.start + TOGETHER; i++) if (byTime[i] !== x) others.push(byTime[i]);
    const lower = others.some((y) => y.midi < x.midi && (y.sure >= PLAYED || y.heard));
    if (!lower && others.filter((y) => y.midi > x.midi && y.sure >= PLAYED).length >= FULL) bass.add(x);
  }
  return strikes.map((x) => (bass.has(x) ? { ...x, sure: PLAYED } : x));
}

/**
 * Their notes, with the lengths of the first round where it has the note: the piano alone often loses the end of one.
 * @template {{midi:number, start:number, end:number, rings:number}} N
 * @param {N[]} found @param {N[]} first @returns {N[]}
 */
export function notesOfBoth(found, first) {
  const byKey = new Map();
  for (const x of first) (byKey.get(x.midi) ?? byKey.set(x.midi, []).get(x.midi)).push(x);
  const until = new Map(); // where each key is struck again
  return found.map((_, i) => found[found.length - 1 - i]).map((x) => {
    const next = until.get(x.midi) ?? Infinity;
    until.set(x.midi, x.start);
    const long = byKey.get(x.midi)?.find((y) => Math.abs(y.start - x.start) < SAME) ?? x;
    return { ...x, end: Math.min(next, long.end), rings: Math.min(next, long.rings) };
  }).reverse();
}
