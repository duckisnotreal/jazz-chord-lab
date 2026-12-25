// One hand as written voices. A hand is written in one voice, the way pianists
// read it: each strike lasts until the next. Only where one line is really held
// while the hand plays on under or over it does it get a second voice.
import { DIVISIONS } from '../analysis/rhythm.js';
import { crushedIn } from '../arrange/rolls.js';
import { cuts } from './pieces.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {{startDiv:number, durDiv:number, notes:{midi:number,amp:number}[], grace?:{midi:number,amp:number,same?:boolean}[], roll?:number, joins?:boolean}} Event grace: same = struck together with the one before; roll = a rolled chord, after so many notes in the other hand; joins = a note of the second voice that is written in the first one */
/** @typedef {{t:number, div:number, lead?:Note, notes:Note[], roll?:number}} Strike lead = its note of the tune (right hand) or the bass (left hand) */

const HALF = 2 * DIVISIONS;
const TOGETHER = 0.035; // s
const NEIGHBOUR = 2; // semitones: this close, one after the other, can be an ornament
const LET_GO = 0.12; // s
const LATE = 2 / 3; // of a held note: what is played so late under it does not need a voice of its own
const ROLL = 0.07; // s, the fingers of a rolled chord follow each other faster than this

const bare = (x) => ({ midi: x.midi, amp: x.amp ?? 1 });

/**
 * Strikes written at the same place: one chord, with the quick note before its
 * neighbour as a grace note. A rolled chord with a second in it is still a
 * chord: its notes are held, and it goes on upwards.
 */
function oneChord(strikes) {
  let main = [];
  const grace = [];
  const top = Math.max(...strikes.flatMap((s) => s.notes.map((x) => x.midi)));
  for (const { t, notes } of strikes) {
    const before = (x) => {
      if (t - x.t <= TOGETHER) return false;
      const to = notes.find((y) => y.midi !== x.midi && Math.abs(y.midi - x.midi) <= NEIGHBOUR);
      if (!to) return false;
      const alone = main.length === 1 && notes.length === 1;
      const intoTop = to.midi === top && t - x.t > ROLL && x.midi === Math.max(...main.map((y) => y.midi));
      return x.end - t < LET_GO || alone || intoTop;
    };
    grace.push(...main.filter(before));
    main = [...main.filter((x) => !before(x)), ...notes.map((x) => ({ ...x, t }))];
  }
  const crushed = crushedIn(main);
  grace.push(...crushed);
  main = main.filter((x) => !crushed.includes(x));
  const by = new Map();
  for (const x of main) by.set(x.midi, { ...bare(x), amp: Math.max(x.amp ?? 1, by.get(x.midi)?.amp ?? 0), end: Math.max(x.end, by.get(x.midi)?.end ?? 0) });
  const all = [...by.values()].sort((a, b) => a.midi - b.midi);
  const small = grace.map((x, i) => ({ ...bare(x), ...(i && x.t - grace[i - 1].t <= TOGETHER ? { same: true } : {}) }));
  return { end: Math.max(...all.map((x) => x.end)), notes: all.map(bare), grace: small };
}

/**
 * Strikes as events that never overlap: each rings until the next one. A gap of
 * a beat or less is not written as a rest, and a note that stops earlier is
 * written to the end of a beat.
 * @param {Strike[]} strikes
 * @param {(seconds:number)=>number} place where a time is, in divisions
 * @param {number} [until] nothing lasts longer than this
 * @returns {Event[]}
 */
export function toEvents(strikes, place, until = Infinity) {
  const at = new Map();
  for (const s of strikes) at.set(s.div, [...(at.get(s.div) ?? []), s]);
  const divs = [...at.keys()].sort((a, b) => a - b);
  return divs.map((div, i) => {
    const next = divs[i + 1] ?? until;
    const { end: seconds, notes, grace } = oneChord(at.get(div).sort((a, b) => a.t - b.t));
    // Written to the nearest beat after it starts; a short last stub is dropped.
    const beat = Math.round(place(seconds) / DIVISIONS) * DIVISIONS;
    let end = beat > div ? beat : (Math.floor(div / DIVISIONS) + 1) * DIVISIONS;
    if (next - end <= DIVISIONS || end > next) end = next;
    if (end === Infinity) end = beat > div ? beat : div + DIVISIONS;
    const roll = at.get(div).find((s) => s.roll !== undefined)?.roll;
    return { startDiv: div, durDiv: end - div, notes, ...(grace.length ? { grace } : {}), ...(roll === undefined ? {} : { roll }) };
  });
}

/** The grace notes of an event, those struck together in one group. @param {Event['grace']} [grace] */
export function graceStrikes(grace = []) {
  const out = [];
  for (const x of grace) {
    if (x.same && out.length) out.at(-1).push(x);
    else out.push([x]);
  }
  return out;
}

/** Accompaniment that rings only a beat or less into the next bar stops at the barline. */
function cutAtBars(events, measure) {
  for (const e of events) {
    const bar = (Math.floor(e.startDiv / measure) + 1) * measure;
    const over = e.startDiv + e.durDiv - bar;
    if (over > 0 && over <= DIVISIONS && bar - e.startDiv >= DIVISIONS) e.durDiv = bar - e.startDiv;
  }
}

/** An offbeat chord stops at the middle of the bar rather than being tied a little past it. */
function plainOffbeats(events, measure) {
  for (const e of events) {
    if (e.startDiv % DIVISIONS === 0) continue;
    const bar = Math.floor(e.startDiv / measure) * measure;
    const mid = bar + Math.min(measure, (Math.floor((e.startDiv - bar) / HALF) + 1) * HALF);
    const over = e.startDiv + e.durDiv - mid;
    if (over > 0 && over < DIVISIONS && mid - e.startDiv >= DIVISIONS) e.durDiv = mid - e.startDiv;
  }
}

/**
 * A second voice with a single note in it is hard to read. Where the held note is cut and tied anyway, what is struck
 * at that moment joins it in one chord. One note under a short tune note, or late under a long one, follows it instead.
 * @param {Event} held
 * @param {Event[]} inner what is played while it is held
 */
function simpler(held, inner, measure, line, compound) {
  const starts = new Set(cuts(held.startDiv, held.startDiv + held.durDiv, measure, undefined, compound).map((x) => x.at));
  const plain = inner.every((x) => !x.grace && x.roll === undefined && !x.notes.some((n) => held.notes.some((h) => h.midi === n.midi)));
  if (plain && inner.every((x) => starts.has(x.startDiv))) return 'joins';
  const late = inner[0].startDiv - held.startDiv >= LATE * held.durDiv;
  return line === 'tune' && inner.length === 1 && (late || held.durDiv <= DIVISIONS) ? 'follows' : '';
}

/**
 * One hand in one voice, or two where needed.
 * @param {Strike[]} strikes in time order
 * @param {(seconds:number)=>number} place
 * @param {number} measure divisions in a bar
 * @param {'tune'|'bass'} line what the lead notes are
 * @param {boolean} [compound] in compound time
 * @returns {[Event[], Event[]]}
 */
export function handVoices(strikes, place, measure, line, compound = false) {
  const main = [];
  const under = [];
  for (let i = 0; i < strikes.length; ) {
    // A lead note and what the hand plays until the next one.
    let j = i + 1;
    while (j < strikes.length && !strikes[j].lead) j++;
    const [first, ...rest] = strikes.slice(i, j).filter((s, k, all) => k === 0 || s.div !== all[0].div);
    const same = strikes.slice(i, j).filter((s) => s !== first && s.div === first.div);
    main.push(first, ...same);
    const last = rest.at(-1);
    const next = strikes[j]?.div ?? Infinity;
    const heldTo = first.lead ? place(first.lead.end) : -Infinity;
    // Under a held note of the tune the hand plays on; over a held bass it plays chords.
    const chords = rest.filter((s) => s.notes.length > 1).length * 2 > rest.length;
    const held = last && last.div < next && heldTo - last.div >= DIVISIONS / 4 && (line === 'tune' || (chords && heldTo - rest[0].div > DIVISIONS));
    if (held) under.push({ strikes: rest, until: next });
    else main.push(...rest);
    i = j;
  }
  const one = toEvents(main, place);
  let two = under.flatMap((u) => toEvents(u.strikes, place, u.until));
  // While the other voice plays on, the held note lasts as long as it does.
  for (const u of under) {
    const e = one.findLast((x) => x.startDiv < u.strikes[0].div);
    const inner = two.filter((x) => x.startDiv >= e.startDiv && x.startDiv < u.until);
    const end = Math.max(...inner.map((x) => x.startDiv + x.durDiv));
    e.durDiv = Math.min(one.find((x) => x.startDiv > e.startDiv)?.startDiv ?? Infinity, Math.max(e.startDiv + e.durDiv, end)) - e.startDiv;
    u.held = e;
    u.inner = inner;
  }
  if (line === 'bass') {
    cutAtBars(one, measure);
    plainOffbeats(one, measure);
  }
  // Now that it is known how long the held notes are.
  for (const { held, inner } of under) {
    const how = simpler(held, inner, measure, line, compound);
    if (how === 'joins') for (const x of inner) x.joins = true;
    if (how === 'follows') {
      held.durDiv = inner[0].startDiv - held.startDiv;
      one.splice(one.indexOf(held) + 1, 0, inner[0]);
      two = two.filter((x) => x !== inner[0]);
    }
  }
  cutAtBars(two, measure);
  plainOffbeats(two, measure);
  return [one, two];
}
