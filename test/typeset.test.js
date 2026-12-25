import test from 'node:test';
import assert from 'node:assert/strict';
import { evenLines } from '../src/ui/typeset.js';

const lines = (widths, wide, parts) => {
  const starts = [0, ...evenLines(widths, () => wide, parts), widths.length];
  return starts.slice(1).map((to, i) => widths.slice(starts[i], to));
};
const sum = (a) => a.reduce((x, y) => x + y, 0);

test('evenLines: a simple bar is not stretched over a line of its own above crowded ones', () => {
  // Filling each line in turn gives [40, 40], [10], [90], [30, 30, 30], ...
  const got = lines([40, 40, 10, 90, 30, 30, 30, 10], 100);
  assert.ok(got.every((l) => sum(l) <= 100), JSON.stringify(got));
  assert.ok(!got.some((l) => l.length === 1 && l[0] === 10), JSON.stringify(got));
});

test('evenLines: every bar is there once, and bars alike are shared out evenly', () => {
  assert.deepEqual(lines(Array(12).fill(20), 100).map((l) => l.length), [4, 4, 4]);
  for (let seed = 1; seed < 60; seed++) {
    const widths = Array.from({ length: 1 + (seed * 7) % 40 }, (_, i) => 10 + ((seed * 31 + i * 17) % 53));
    const got = lines(widths, 100);
    assert.deepEqual(got.flat(), widths);
    assert.ok(got.every((l) => l.length && sum(l) <= 100));
  }
});

test('evenLines: a bar wider than the page gets its own line, a new key begins one, one bar and none are fine', () => {
  assert.deepEqual(lines([30, 140, 30, 30], 100), [[30], [140], [30, 30]]);
  assert.deepEqual(lines([20, 20, 20, 20, 20], 100, [true, false, true, false, false]), [[20, 20], [20, 20, 20]]);
  assert.deepEqual(evenLines([50], () => 100), []);
  assert.deepEqual(evenLines([], () => 100), []);
});
