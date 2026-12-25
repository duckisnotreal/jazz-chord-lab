import test from 'node:test';
import assert from 'node:assert/strict';
import { moments, pullFor, settle, spread } from '../src/ui/spacing.js';

const HEAD = 1.2; // the width of a note
const note = (at, lasts, staff = 0, left = 0, right = HEAD) => ({ at, lasts, staff, left, right });
const even = (n, lasts, staff = 0, left = 0) => Array.from({ length: n }, (_, i) => note(i * lasts, lasts, staff, left));
const gaps = (places) => places.slice(1).map((x, i) => x - places[i]);
const near = (a, b, by = 0.02) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);

test('a longer note gets more room, but not twice as much for twice the time', () => {
  const bar = moments([note(0, 2), note(2, 1), note(3, 0.5), note(3.5, 0.5)], 4);
  const [half, quarter, eighth] = gaps(spread(bar, 1).places);
  near(half / quarter, Math.SQRT2);
  near(quarter / eighth, Math.SQRT2);
});

test('the notes of a bar fill it to the end', () => {
  const bar = moments(even(8, 0.5), 4);
  const places = settle(bar, 40);
  const apart = gaps(places);
  for (const gap of apart) near(gap, apart[0]);
  near(places.at(-1) + apart[0], 40);
});

test('no sign touches the next one of its staff, and the last one keeps away from the barline', () => {
  const signs = [...even(16, 0.25, 0, 1.1), note(0, 1, 1), note(1, 3, 1, 4)];
  const bar = moments(signs, 4);
  const { places, width } = spread(bar, 0);
  bar.forEach(({ reach }, i) => {
    for (const { staff, left } of reach) {
      const before = bar.slice(0, i).findLastIndex((m) => m.reach.some((r) => r.staff === staff));
      const end = before < 0 ? 0 : places[before] + HEAD;
      assert.ok(places[i] - left >= end + 0.4, `staff ${staff}, moment ${i}: ${places[i] - left} after ${end}`);
    }
  });
  assert.ok(width >= places.at(-1) + HEAD + 1);
});

test('an accidental of one hand may stand under a note of the other', () => {
  const alone = spread(moments([note(0, 1), note(1, 1)], 2), 0).places[1];
  const both = spread(moments([note(0, 1), note(1, 1, 1, 1.5)], 2), 0).places[1];
  assert.ok(both < alone + 0.01 + 1.5 && both >= 1.5 + 0.6, `${both}, ${alone}`);
});

test('triplets stay even above two eighths', () => {
  const third = 1 / 3;
  const bar = moments([...even(3, third), ...even(2, 0.5, 1)], 1);
  assert.deepEqual(bar.map((m) => +m.at.toFixed(2)), [0, 0.33, 0.5, 0.67]);
  const { places } = spread(bar, 3);
  near(places[1] - places[0], places[3] - places[1]);
  near(places[2], (places[1] + places[3]) / 2);
});

test('bars of a line get the same pull, so that a crowded one is wider', () => {
  const slow = moments(even(4, 1), 4);
  const fast = moments(even(16, 0.25), 4);
  const wide = [slow, fast].map((bar) => (pull) => spread(bar, pull).width);
  const pull = pullFor(wide, 90);
  near(wide[0](pull) + wide[1](pull), 90, 0.05);
  assert.ok(wide[1](pull) > 1.5 * wide[0](pull));
});

test('where nothing fits, all come closer and stay in order', () => {
  const bar = moments(even(16, 0.25, 0, 1), 4);
  assert.equal(pullFor([(pull) => spread(bar, pull).width], 20), 0);
  const places = settle(bar, 20);
  assert.ok(places.at(-1) < 20);
  for (const gap of gaps(places)) assert.ok(gap > 0);
});

test('a line of bars with nothing but rests has an end too', () => {
  const pull = pullFor([(p) => spread([], p).width, (p) => spread([], p).width], 100);
  near(spread([], pull).width, 50, 0.05);
  assert.deepEqual(settle([], 30), []);
});
