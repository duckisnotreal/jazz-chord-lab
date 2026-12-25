import test from 'node:test';
import assert from 'node:assert/strict';
import { apart, evenLines, fillPages, placed } from '../src/ui/typeset.js';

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

test('apart: chord names do not touch, stay inside the line, and move no more than they must', () => {
  const ends = (names, end) => apart(names, 0, end).map((by, i) => [names[i].at + by, names[i].at + by + names[i].width]);
  assert.deepEqual(apart([{ at: 0, width: 3 }, { at: 10, width: 3 }], 0, 50), [0, 0]);
  const close = ends([{ at: 0, width: 5 }, { at: 3, width: 5 }, { at: 20, width: 4 }], 50);
  assert.ok(close[1][0] > close[0][1] && close[2][0] === 20);
  const late = ends([{ at: 0, width: 4 }, { at: 40, width: 6 }, { at: 47, width: 6 }], 50);
  assert.ok(late[2][1] <= 50 && late[1][1] < late[2][0] && late[0][0] === 0);
  assert.deepEqual(apart([], 0, 50), []);
  const full = ends([0, 5, 10, 15].map((at) => ({ at, width: 12 })), 40); // more than there is room for
  assert.ok(full[0][0] >= -1e-9 && full.at(-1)[1] <= 40 + 1e-9);
  assert.ok(full.every(([at], i) => !i || at > full[i - 1][0]));
});

test('fillPages: every page is filled, the last one is like the others', () => {
  assert.deepEqual(fillPages([{ lines: 5, free: 8 }, { lines: 4, free: 12 }, { lines: 2, free: 60 }]), [2, 4, 3]);
  assert.deepEqual(fillPages([{ lines: 5, free: 8 }, { lines: 5, free: 2 }]), [2, 0.5], 'there is no more room than that');
  assert.deepEqual(fillPages([{ lines: 3, free: 90 }, { lines: 1, free: 90 }]), [9, 0], 'not torn apart');
  assert.deepEqual(fillPages([{ lines: 3, free: 40 }]), [0], 'a short song stays at the top');
  assert.deepEqual(fillPages([{ lines: 5, free: -1 }, { lines: 5, free: 3 }]), [0, 0]);
});

test('placed: a chord name in the middle of a long note gets a place of its own', () => {
  const name = (offset) => `<harmony><root/>${offset ? `<offset>${offset}</offset>` : ''}<staff>1</staff></harmony>`;
  const there = `<forward><duration>12</duration></forward>${name(12)}<backup><duration>12</duration></backup>`;
  assert.equal(placed(`${name(0)}${name(12)}<note/>${name(12)}`), `${name(0)}${there}<note/>${there}`);
  assert.equal(placed(`${name(0)}<note/>${name(0)}<direction><offset>6</offset></direction>`), `${name(0)}<note/>${name(0)}<direction><offset>6</offset></direction>`);
});
