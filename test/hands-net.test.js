import test from 'node:test';
import assert from 'node:assert/strict';
import { handsOf, strikesOf } from '../src/arrange/hands.js';
import { handClues } from '../src/arrange/hands-net.js';
import { arrange } from '../src/arrange/arrange.js';
import { handsNet } from './beat-net-helper.js';

const n = (midi, start, dur, amp = 0.6) => ({ midi, start, end: start + dur, amp });
const side = (notes, split = 60) => {
  const hands = handsOf(notes, split, handsNet());
  return (x) => hands.get(x);
};

// A ballad: the left hand runs up over middle C under a slow tune.
const run = [0, 1, 2, 3].flatMap((bar) => [36, 43, 48, 52, 55, 60, 55, 52].map((m, i) => n(m + [0, -3, 5, 7][bar], bar * 2 + i / 4, 0.3)));
const tune = [0, 1, 2, 3].flatMap((bar) => [n(76, bar * 2, 0.9), n(74, bar * 2 + 1, 0.9)]);

test('hands network: a run of the left hand stays in the left hand, over middle C as well', () => {
  const hand = side([...run, ...tune]);
  assert.deepEqual(new Set(run.map(hand)), new Set(['L']));
  assert.deepEqual(new Set(tune.map(hand)), new Set(['R']));
});

test('hands network: every note gets a hand, and no hand gets more than it can play', () => {
  let seed = 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const notes = Array.from({ length: 60 }, (_, i) => Array.from({ length: 1 + Math.floor(rnd() * 7) }, () => n(30 + Math.floor(rnd() * 60), i / 3, 0.3))).flat();
  const hand = side(notes);
  for (const strike of strikesOf(notes)) {
    const l = strike.notes.filter((x) => hand(x) === 'L');
    const r = strike.notes.filter((x) => hand(x) === 'R');
    assert.equal(l.length + r.length, strike.notes.length);
    assert.ok(l.length <= 5 && r.length <= 5);
    if (l.length && r.length) assert.ok(l.at(-1).midi <= r[0].midi);
  }
  assert.equal(handsOf([], 60, handsNet()).size, 0);
});

test('hands network: the split of the user still counts', () => {
  const notes = [...run, ...tune, ...run.map((x) => n(x.midi + 12, x.start + 8, 0.3))];
  const left = [48, 55, 60, 65, 72, 84].map((split) => notes.map(side(notes, split)).filter((h) => h === 'L').length);
  assert.deepEqual(left, [...left].sort((a, b) => a - b));
  assert.ok(left[0] < left[2] && left[2] < left[5], left.join());
  const high = side(notes, 84);
  assert.ok(notes.filter((x) => x.midi < 72).every((x) => high(x) === 'L'));
});

test('hands network: what it sees of a note', () => {
  const strikes = strikesOf([n(48, 0, 1), n(60, 0.5, 0.5), n(64, 0.5, 0.5), n(72, 5, 1)]);
  const rows = handClues(strikes);
  assert.equal(rows.length, 4 * 14);
  const near = (got, want) => got.forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 1e-6, `${i}: ${x} and ${want[i]}`));
  near([...rows.slice(14, 28)], [0, Math.log(0.5), Math.log(2), Math.log(0.5), 0, 1 / 3, 0, 4 / 12, -1, -1, 0, 0, 1, -1]);
});

test('arrange: the network for the hands is used, and nothing is lost', () => {
  const notes = [...run, ...tune];
  const a = arrange(notes, { bpm: 120, handsNet: handsNet() });
  assert.deepEqual(a.melody.map((x) => x.midi), tune.map((x) => x.midi));
  assert.equal(a.melody.length + a.voicing.length + a.bass.length, notes.length);
  assert.ok(a.voicing.every((x) => x.hand === 'L'));
});
