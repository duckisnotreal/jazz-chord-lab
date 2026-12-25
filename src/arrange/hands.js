// Which hand plays what: each strike is shared between the hands so that both
// can reach their notes and neither jumps about.

import { rollsIn } from './rolls.js';

/** @typedef {import('../music/theory.js').Note} Note */

const STRIKE = 0.035; // s, notes this close are struck together
const REACH = 12; // semitones, an octave is easy for one hand
const TOO_FAR = 16; // beyond a tenth
const FINGERS = 5;
const HOME = 9; // semitones from the split to where each hand likes to be
const TORN = 0.2; // dividing a chord elsewhere than at its widest gap, per semitone
const FORGET = 1.5; // s, after which a hand may be anywhere
const BEAM = 16;

/** Notes in groups struck together, in time order, each from low to high. */
export function strikesOf(notes) {
  const out = [];
  for (const x of [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi)) {
    const last = out.at(-1);
    if (last && x.start - last.t < STRIKE) last.notes.push(x);
    else out.push({ t: x.start, notes: [x] });
  }
  for (const s of out) s.notes.sort((a, b) => a.midi - b.midi);
  return out;
}

/** How hard some notes are for one hand. */
function grip(ms) {
  if (!ms.length) return 0;
  const span = ms.at(-1) - ms[0];
  return Math.max(0, span - REACH) * 0.25 + Math.max(0, span - TOO_FAR) * 1.5 + Math.max(0, ms.length - FINGERS) * 4;
}

const middle = (ms) => (ms[0] + ms.at(-1)) / 2;

const least = (x) => (x > 0 ? x + Math.log1p(Math.exp(-x)) : Math.log1p(Math.exp(x))); // -log of the chance against x

/** With the network: what it says of each note, as far as two hands can play it. A rolled chord is held like any other. */
function heardHands(strikes, said) {
  const hands = new Map();
  const all = strikes.flatMap((s) => s.notes);
  const isLeft = new Map(all.map((x, i) => [x, said[i]])); // how sure it is, below 0: the right hand
  const rolls = rollsIn(all);
  for (const { notes: struck } of strikes) {
    if (hands.has(struck[0])) continue; // it was in a rolled chord
    const notes = [...(rolls.get(struck[0])?.notes ?? struck)].sort((a, b) => a.midi - b.midi);
    const ms = notes.map((x) => x.midi);
    let best = { cost: Infinity, low: 0 };
    for (let low = 0; low <= ms.length; low++) {
      let cost = grip(ms.slice(0, low)) + grip(ms.slice(low));
      notes.forEach((x, k) => (cost += least(k < low ? -isLeft.get(x) : isLeft.get(x))));
      if (cost < best.cost) best = { cost, low };
    }
    notes.forEach((x, k) => hands.set(x, k < best.low ? 'L' : 'R'));
  }
  return hands;
}

/**
 * The hand of every note.
 * @param {Note[]} notes
 * @param {number} split where the hands usually meet
 * @param {ReturnType<import('./hands-net.js').createHandsNet>|null} [net] without it, rules decide
 * @returns {Map<Note, 'L'|'R'>}
 */
export function handsOf(notes, split, net = null) {
  const strikes = strikesOf(notes);
  if (net && notes.length) return heardHands(strikes, net(strikes, split));
  let beam = [{ cost: 0, L: null, R: null, from: null, low: 0 }];
  for (const { t, notes: group } of strikes) {
    const ms = group.map((x) => x.midi);
    const next = [];
    const widest = Math.max(0, ...ms.slice(1).map((m, i) => m - ms[i]));
    for (let low = 0; low <= ms.length; low++) {
      const l = ms.slice(0, low);
      const r = ms.slice(low);
      let own = grip(l) + grip(r);
      if (l.length && r.length) own += (widest - (r[0] - l.at(-1))) * TORN;
      // A note on the other side of the split is possible, but a hand stays home if it can.
      for (const m of l) own += Math.max(0, m - split + 1) ** 1.3 * 0.12;
      for (const m of r) own += Math.max(0, split - m) ** 1.3 * 0.12;
      for (const s of beam) {
        let cost = s.cost + own;
        for (const [hand, was, home] of [[l, s.L, split - HOME], [r, s.R, split + HOME]]) {
          if (!hand.length) continue;
          const near = was ? Math.max(0, 1 - (t - was.t) / FORGET) : 0;
          // Moves within reach cost little, leaps more.
          if (near) cost += near * Math.max(0, Math.abs(middle(hand) - was.at) - 5) * 0.12;
          cost += Math.max(0, Math.abs(middle(hand) - home) - HOME) * 0.02;
        }
        // Hands do not cross: a note under the other hand's last strike belongs to that hand.
        if (l.length && s.R && t - s.R.t < FORGET / 2) cost += Math.max(0, l.at(-1) - s.R.low) * 0.2;
        if (r.length && s.L && t - s.L.t < FORGET / 2) cost += Math.max(0, s.L.high - r[0]) * 0.2;
        next.push({
          cost,
          L: l.length ? { t, at: middle(l), high: l.at(-1) } : s.L,
          R: r.length ? { t, at: middle(r), low: r[0] } : s.R,
          from: s,
          low,
        });
      }
    }
    beam = next.sort((a, b) => a.cost - b.cost).slice(0, BEAM);
  }
  const hands = new Map();
  for (let i = strikes.length - 1, s = beam[0]; i >= 0; i--, s = s.from) strikes[i].notes.forEach((x, k) => hands.set(x, k < s.low ? 'L' : 'R'));
  return hands;
}
