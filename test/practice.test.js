import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWaiter, handsOf, partsOf, roundOf, stepsOf } from '../src/practice/parts.js';
import { learnedOf } from '../src/practice/learned.js';
import { pressed } from '../src/practice/midi-in.js';

const note = (midi, start, end, cls = '') => ({ midi, start, end, until: end + 0.5, amp: 0.6, cls });
/** Bars of two seconds in 4/4. */
const sheetOf = (count, notes = []) => ({ bars: Array.from({ length: count }, (_, i) => 2 * i), length: 2 * count, perBar: 4, notes, feet: [{ start: 0, end: 1.8 }, { start: 2, end: 3.8 }] });
const cuts = (count, size) => partsOf(sheetOf(count), size).map((p) => [p.from, p.to]);

test('partsOf: every bar once, and no short rest at the end', () => {
  assert.deepEqual(cuts(12, 4), [[0, 4], [4, 8], [8, 12]]);
  assert.deepEqual(cuts(13, 4), [[0, 4], [4, 8], [8, 13]]);
  assert.deepEqual(cuts(15, 4), [[0, 4], [4, 8], [8, 12], [12, 15]]);
  assert.deepEqual(cuts(5, 2), [[0, 2], [2, 5]]);
  assert.deepEqual(cuts(3, 8), [[0, 3]]);
  assert.deepEqual(cuts(7, Infinity), [[0, 7]]);
  assert.deepEqual(cuts(0, 4), []);
  assert.deepEqual(partsOf(sheetOf(6), 4).map((p) => [p.start, p.end]), [[0, 12]]);
});

const sheet = sheetOf(4, [note(48, 0, 2, 'lh'), note(64, 0, 0.5), note(67, 1.96, 3), note(50, 2, 4, 'lh'), note(72, 3.5, 5), note(74, 3.97, 4.5)]);
const [, second] = [...partsOf(sheet, 1)];

test('roundOf: one bar at half the speed, with one hand', () => {
  const both = roundOf(sheet, second, { hands: 'both', speed: 0.5 });
  assert.equal(both.seconds, 4);
  assert.deepEqual(both.notes.map((x) => x.midi), [67, 50, 72], 'a note just before the bar belongs to it, one just before the next does not');
  assert.deepEqual(both.notes.map((x) => [x.start, x.end]), [[0, 2], [0, 4], [3, 4]], 'nothing is held into the next round');
  assert.ok(both.notes.every((x) => x.until >= x.end && x.until <= 4.4));
  assert.deepEqual(both.beats, [0, 1, 2, 3]);
  assert.deepEqual(both.feet, [{ start: 0, end: 3.5999999999999996 }]);
  assert.deepEqual(roundOf(sheet, second, { hands: 'left', speed: 1 }).notes.map((x) => x.midi), [50]);
  assert.deepEqual(roundOf(sheet, second, { hands: 'right', speed: 1 }).notes.map((x) => x.midi), [67, 72]);
  assert.deepEqual(handsOf(sheet), { left: true, right: true });
  assert.deepEqual(handsOf({ ...sheet, notes: [note(60, 0, 1)] }), { left: false, right: true });
});

test('stepsOf and createWaiter: a chord waits for all of its keys, a wrong key is counted', () => {
  const chord = sheetOf(1, [note(60, 0, 1), note(64, 0.04, 1), note(67, 0.08, 1), note(48, 0, 1, 'lh'), note(72, 1, 2)]);
  const [part] = partsOf(chord, 4);
  const steps = stepsOf(chord, part, 'both');
  assert.deepEqual(steps.map((s) => s.keys.map((k) => k.midi)), [[60, 48, 64, 67], [72]]);
  assert.deepEqual(stepsOf(chord, part, 'left').map((s) => s.keys.map((k) => k.midi)), [[48]]);
  const waiter = createWaiter(steps);
  assert.deepEqual([64, 60, 61, 64, 48].map(waiter.press), ['more', 'more', 'wrong', 'more', 'more']);
  assert.deepEqual(waiter.missing, [67]);
  assert.equal(waiter.press(67), 'next');
  assert.deepEqual([waiter.done, waiter.wrong], [1, 1]);
  waiter.skip();
  assert.equal(waiter.step, null);
  waiter.skip();
  assert.deepEqual([waiter.done, waiter.press(60)], [2, 'wrong']);
  assert.equal(createWaiter([]).step, null);
});

test('learnedOf: bars that are learned stay learned, however the piece is cut', () => {
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const mine = learnedOf('song full', 8, store);
  mine.set({ from: 0, to: 4 }, true);
  const again = learnedOf('song full', 8, store);
  assert.ok(again.has({ from: 0, to: 2 }) && again.has({ from: 0, to: 4 }) && !again.has({ from: 0, to: 8 }));
  assert.equal(again.share, 0.5);
  again.set({ from: 2, to: 4 }, false);
  assert.equal(learnedOf('song full', 8, store).share, 0.25);
  assert.equal(learnedOf('song full', 9, store).share, 0, 'written anew with other bars');
  assert.equal(learnedOf('song easy', 8, store).share, 0);
  kept.set('noctave-learned', 'not json');
  assert.equal(learnedOf('song full', 8, store).share, 0);
  const closed = { getItem() { throw new Error(); }, setItem() { throw new Error(); } };
  const here = learnedOf('song', 4, closed);
  here.set({ from: 0, to: 4 }, true);
  assert.equal(here.share, 1);
});

test('pressed: only a key that goes down', () => {
  assert.equal(pressed([0x90, 60, 80]), 60);
  assert.equal(pressed([0x93, 61, 1]), 61, 'on any channel');
  assert.equal(pressed([0x90, 60, 0]), null, 'let go');
  assert.equal(pressed([0x80, 60, 64]), null);
  assert.equal(pressed([0xb0, 64, 127]), null, 'the pedal');
  assert.equal(pressed([0xfe]), null);
});
