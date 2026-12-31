import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWaiter, handsIn, handsOf, partsOf, roundOf, stepsOf } from '../src/practice/parts.js';
import { comingKeys, countOf, inSight, keysFor } from '../src/practice/fall.js';
import { learnedOf } from '../src/practice/learned.js';
import { joined, pathOf } from '../src/practice/path.js';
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

test('roundOf: what is heard is not always what is played', () => {
  const round = (hear, hands = 'right') => roundOf(sheet, second, { hands, speed: 1, hear });
  const midis = (list) => list.map((x) => x.midi);
  assert.deepEqual([midis(round('mine').notes), midis(round('other').notes), midis(round('both').notes), midis(round('beat').notes)], [[67, 72], [50], [67, 50, 72], []]);
  for (const hear of ['mine', 'other', 'both', 'beat']) assert.deepEqual(midis(round(hear).show), [67, 72], 'the notes that fall are those to play');
  assert.deepEqual(round('beat').feet, [], 'no pedal without notes');
  assert.deepEqual(midis(round('other', 'both').notes), [67, 50, 72], 'both hands have no other one');
  assert.deepEqual(handsIn(sheet, second), { left: true, right: true });
  assert.deepEqual(handsIn(sheet, partsOf(sheet, 1)[3]), { left: false, right: false });
});

test('pathOf: each hand, both, faster, and with the part before', () => {
  const ids = (hands, before) => pathOf(hands, before).map((s) => s.id).join(' ');
  assert.equal(ids({ left: true, right: true }, false), 'right left slowly faster');
  assert.equal(ids({ left: true, right: true }, true), 'right left slowly faster join');
  assert.equal(ids({ left: false, right: true }, true), 'slowly faster join', 'one hand has no other');
  assert.ok(pathOf({ left: true, right: true }, true).every((s) => s.speed < s.top && s.top <= 100));
  const [a, b] = partsOf(sheetOf(8), 4);
  assert.deepEqual(joined(a, b), { from: 0, to: 8, start: 0, end: 16 });
});

test('inSight: notes come from above and lie on the keys when they sound', () => {
  const fall = { show: [{ midi: 60, start: 0, end: 1 }, { midi: 64, start: 2, end: 3, cls: 'lh' }], beats: [0, 1, 2, 3], perBar: 4, seconds: 4 };
  const at = (t, rounds = [{ fall, from: 0 }]) => inSight(rounds, t, 4).notes.map((x) => [x.midi, x.low, x.high, x.now]);
  assert.deepEqual(at(-2), [[60, 0.5, 0.75, false]], 'counted in: the first one is on its way, the second not yet in sight');
  assert.deepEqual(at(0.5), [[60, 0, 0.125, true], [64, 0.375, 0.625, false]]);
  assert.deepEqual(at(1.5), [[64, 0.125, 0.375, false]], 'what is over is gone');
  assert.deepEqual(at(3.5, [{ fall, from: 0 }, { fall, from: 4 }]), [[60, 0.125, 0.375, false], [64, 0.625, 0.875, false]], 'the next round is seen coming');
  assert.deepEqual(inSight([{ fall, from: 0 }], 0, 4).beats, [{ at: 0, first: true }, { at: 0.25, first: false }, { at: 0.5, first: false }, { at: 0.75, first: false }]);
  assert.deepEqual([comingKeys([{ fall, from: 0 }], 0.9, 1), comingKeys([{ fall, from: 0 }], 0.9, 2)], [[60], [60, 64]]);
});

test('countOf: 1 2 3 4, and off it goes', () => {
  assert.deepEqual([-2, -1.9, -1.4, -0.9, -0.1, 0, 1].map((t) => countOf(t, 0.5, 4)), [1, 1, 2, 3, 4, null, null]);
  assert.equal(countOf(-5, 0.5, 4), 1);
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
  assert.deepEqual(again.bars, [0, 1, 2, 3]);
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

test('keysFor: whole octaves where there is room, on a phone only the keys that are needed', () => {
  const whites = ({ low, high }) => Array.from({ length: high - low + 1 }, (_, i) => low + i).filter((m) => ![1, 3, 6, 8, 10].includes(m % 12)).length;
  assert.deepEqual(keysFor([45, 64, 69, 72], 1072), { low: 36, high: 84 });
  assert.deepEqual(keysFor([45, 64, 69, 72], 398), { low: 41, high: 76 }); // F2 to E5: 21 white keys instead of 29
  assert.equal(whites(keysFor([45, 64, 69, 72], 398)), 21);
  assert.deepEqual(keysFor([], 398), { low: 60, high: 84 }, 'nothing to play: two octaves from middle C');
  for (let least = 21; least <= 108; least++) {
    for (let most = least; most <= 108; most++) {
      for (const room of [0, 288, 398, 1072]) {
        const { low, high } = keysFor([most, least], room);
        const what = `${least} to ${most} in ${room} px: ${low} to ${high}`;
        assert.ok(low <= least && high >= most && low >= 21 && high <= 108, what);
        assert.ok(![1, 3, 6, 8, 10].includes(low % 12) && ![1, 3, 6, 8, 10].includes(high % 12), `${what} ends with white keys`);
        assert.ok(whites({ low, high }) >= 14, what);
      }
    }
  }
});
