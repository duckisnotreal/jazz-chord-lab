import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barAt, moveBars, startOf } from '../src/analysis/move-bars.js';
import { engrave } from '../src/export/engrave.js';
import { squareOff } from '../src/analysis/bars.js';
import { n } from './helpers.js';

const BEAT = 0.5;
const span = (symbol, root, start, end) => ({ start, end, notes: [], candidates: [], chord: { root, symbol, quality: '', pcs: [root] } });

/** Quarters over a new chord every four beats; `lead` beats come before the first chord, `half` = the bar with two beats only. */
function song({ lead = 0, bars = 10, half = -1, perBar = 4, first = 0 } = {}) {
  const starts = [];
  let at = lead;
  for (let b = 0; b < bars; b++) {
    starts.push(at);
    at += b === half ? 2 : perBar;
  }
  const beats = Array.from({ length: at + 1 }, (_, i) => 1 + i * BEAT);
  const t = (b) => beats[b] ?? 1 + b * BEAT;
  return {
    starts: starts.map(t),
    arr: {
      bpm: 120, beats, split: 60, key: { tonic: 0, mode: 'major' }, bar: { perBar, first },
      chords: starts.map((b, i) => span(['C', 'F', 'G'][i % 3], [0, 5, 7][i % 3], t(b), t(starts[i + 1] ?? at))),
      melody: Array.from({ length: at }, (_, i) => n(72 + ((i * 5) % 7), t(i), t(i) + 0.45, 0.8)),
      voicing: [],
      bass: starts.map((b, i) => n([36, 41, 43][i % 3], t(b), t(b) + 0.9, 0.7)),
    },
  };
}
/** Where in its bar each chord is written, in beats. */
const places = (arr) => {
  const { chords, measure } = engrave(arr);
  return chords.map((c) => (c.div % measure) / 12);
};

test('moveBars: the whole song one or more beats later, and back again', () => {
  for (const lead of [1, 2, 3]) {
    const { arr } = song({ lead });
    assert.ok(places(arr).every((p) => p === lead), 'wrong before');
    const moved = moveBars(arr, new Map([[0, lead]]));
    assert.ok(places(moved).every((p) => p === 0), `${lead} later: ${places(moved)}`);
    assert.deepEqual(moved.beats, arr.beats, 'no beat is lost');
    assert.ok(places(moveBars(arr, new Map([[0, lead - 4]]))).every((p) => p === 0), `${4 - lead} earlier`);
    assert.deepEqual(moveBars(arr, new Map([[0, 0]])), arr);
  }
});

test('moveBars: from the bar after a half bar on', () => {
  const { arr, starts } = song({ half: 4 });
  assert.deepEqual(places(arr), [0, 0, 0, 0, 0, 2, 2, 2, 2, 2]);
  const bar = barAt(arr, new Map(), starts[5]);
  for (const by of [2, -2]) {
    const moved = moveBars(arr, new Map([[bar, by]]));
    const from = by > 0 ? 0 : 1; // two beats earlier or later: one of them also moves the bar of the tap
    assert.ok(places(moved).slice(5 + from).every((p) => p === 0), `${by}: ${places(moved)}`);
    assert.deepEqual(places(moved).slice(0, 4), [0, 0, 0, 0], 'the bars before stay');
    assert.ok(moved.beats.every((t, i) => !i || t > moved.beats[i - 1]), 'the beats rise');
  }
});

test('moveBars: a tap on a moved bar finds the same bar, so that moves add up', () => {
  const { arr } = song({ half: 4 });
  for (const by of [-3, -2, -1, 1, 2, 3]) {
    const moves = new Map([[6, by]]);
    assert.equal(barAt(arr, moves, startOf(arr, moves, 6)), 6, `${by}`);
    assert.equal(barAt(arr, moves, startOf(arr, moves, 3)), 3);
  }
  assert.equal(barAt(arr, new Map(), -5), 0, 'a tap on the pickup is the whole song');
});

test('moveBars: three beats in a bar, and any moves keep every note', () => {
  const waltz = song({ perBar: 3, lead: 1 }).arr;
  assert.ok(places(moveBars(waltz, new Map([[0, 1]]))).every((p) => p === 0));
  let seed = 11;
  const random = (k) => (seed = (seed * 16807) % 2147483647) % k;
  const count = (arr) => Object.values(engrave(arr).voices).flat().reduce((a, e) => a + (e.notes?.length ?? 0), 0);
  for (let run = 0; run < 200; run++) {
    const { arr } = song({ lead: random(4), half: random(9), perBar: 3 + random(2), first: random(3) });
    const moves = new Map(Array.from({ length: 1 + random(3) }, () => [random(10), random(9) - 4]));
    const moved = moveBars(arr, moves);
    const told = JSON.stringify([...moves]);
    assert.ok(moved.beats.every((t, i) => !i || t > moved.beats[i - 1]), `rising: ${told}`);
    assert.ok(moved.bar.first >= 0 && moved.bar.first < moved.bar.perBar, told);
    assert.equal(count(moved), count(arr), `notes: ${told}`);
    assert.deepEqual([moved.melody, moved.bass, moved.chords], [arr.melody, arr.bass, arr.chords]);
  }
});

test('moveBars: a bar that was cut short or stretched by mistake comes back whole', () => {
  // Twelve plain bars; the finder took the fifth for one of 2, 3 or 5 beats.
  for (const wrong of [2, 3, 5]) {
    const { arr } = song({ bars: 12 });
    const starts = [0, 4, 8, 12, 16];
    for (let b = 16 + wrong; b < arr.beats.length; b += 4) starts.push(b);
    const { beats, ...bar } = squareOff(arr.beats, starts, [], 4);
    const found = { ...arr, beats, bar: { perBar: 4, ...bar } };
    assert.notDeepEqual(places(found).slice(5, 9), [0, 0, 0, 0], `${wrong}: wrong before`);
    const moved = moveBars(found, new Map([[5, 4 - wrong]]));
    assert.deepEqual(moved.beats, arr.beats, `${wrong}: the beats as they were played`);
    assert.ok(places(moved).every((p) => p === 0), `${wrong}: ${places(moved)}`);
  }
});
