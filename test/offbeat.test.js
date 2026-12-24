import test from 'node:test';
import assert from 'node:assert/strict';
import { onTheBeat } from '../src/analysis/offbeat.js';
import { arrange } from '../src/arrange/arrange.js';
import { chordNet } from './chord-net-helper.js';

const NAMES = ['C', 'Am', 'F', 'G'];
const grid = (n, from = 0, step = 0.5) => Array.from({ length: n }, (_, i) => from + i * step);
/** A chord a bar and a bass note on beats 1 and 3, at 120: `at(bar)` is when the bar starts. */
const song = (bars, at) => ({
  chords: Array.from({ length: bars }, (_, k) => ({ start: at(k), chord: { symbol: NAMES[k % 4] } })),
  notes: Array.from({ length: bars }, (_, k) => [0, 1].map((h) => ({ midi: 36 + k % 4, start: at(k) + h, end: at(k) + h + 0.9, amp: 0.6 }))).flat(),
});
const near = (list, t) => Math.min(...list.map((b) => Math.abs(b - t)));

test('onTheBeat: beats that sit on the "and" all the way are moved to where the chords change', () => {
  const { chords, notes } = song(16, (k) => 0.25 + 2 * k);
  const beats = onTheBeat(grid(66), chords, notes);
  for (const c of chords) assert.ok(near(beats, c.start) < 1e-9, `a beat at ${c.start}`);
  for (let i = 1; i < beats.length; i++) assert.ok(Math.abs(beats[i] - beats[i - 1] - 0.5) < 1e-9, 'evenly spaced');
  assert.ok(beats[0] <= 0.25);
});

test('onTheBeat: only the part that is off is moved', () => {
  // The player waits half a beat after bar 12; the tracker went on counting.
  const at = (k) => 2 * k + (k >= 12 ? 0.25 : 0);
  const { chords, notes } = song(28, at);
  const beats = onTheBeat(grid(114), chords, notes);
  for (const c of chords) assert.ok(near(beats, c.start) < 1e-9, `a beat at ${c.start}`);
  for (let i = 1; i < beats.length; i++) assert.ok(beats[i] - beats[i - 1] > 0.37 && beats[i] - beats[i - 1] < 0.8, `${beats[i - 1]} to ${beats[i]}`);
});

test('onTheBeat: right beats stay, also when some chords come early', () => {
  const beats = grid(66);
  const steady = song(16, (k) => 2 * k);
  assert.equal(onTheBeat(beats, steady.chords, steady.notes), beats, 'steady');
  const pushed = song(16, (k) => 2 * k - (k >= 5 && k < 9 ? 0.25 : 0));
  assert.equal(onTheBeat(beats, pushed.chords, pushed.notes), beats, 'four bars pushed');
  const alternating = song(16, (k) => 2 * k - (k % 2 ? 0.25 : 0));
  assert.equal(onTheBeat(beats, alternating.chords, alternating.notes), beats, 'every other bar pushed');
});

/** Solo jazz piano at 120: a full chord a bar with its bass, struck early where `early(bar)`; `and` = where the "and" is. */
const jazz = (bars, early, tune, and = 0.5) => {
  const held = [[38, 53, 57, 60, 64], [43, 53, 57, 59, 64], [36, 52, 55, 59, 62], [45, 55, 58, 61, 64]];
  const at = (k) => 0.5 + 0.5 * (4 * k - (k && k < bars && early(k) ? 1 - and : 0));
  return Array.from({ length: bars }, (_, k) => [
    ...held[k % 4].map((midi, h) => ({ midi, start: at(k), end: at(k + 1) - 0.03, amp: h ? 0.5 : 0.7 })),
    ...tune.map((q, h) => ({ midi: 72 + ((3 * k + 2 * h) % 7), start: 0.5 + 0.5 * (4 * k + q), end: 0.5 + 0.5 * (4 * k + q + 0.45), amp: 0.8 })),
  ]).flat().sort((a, b) => a.start - b.start);
};
const barsRight = (notes, bars, start, bar) => {
  const arr = arrange(notes, { net: chordNet() });
  const lines = arr.beats.filter((_, i) => (((i - arr.bar.first) % arr.bar.perBar) + arr.bar.perBar) % arr.bar.perBar === 0);
  return Array.from({ length: bars }, (_, k) => start + k * bar).filter((t) => near(lines, t) < 0.06).length;
};

test('arrange: chords struck early in most bars do not move the beat', () => {
  const eighths = [0, 0.5, 1, 2, 2.5, 3];
  assert.ok(barsRight(jazz(32, (k) => k % 4, eighths), 32, 0.5, 2) >= 30, 'three of four bars');
  assert.ok(barsRight(jazz(32, (k) => k % 3, eighths), 32, 0.5, 2) >= 30, 'two of three bars');
  assert.ok(barsRight(jazz(16, () => true, [0, 1, 2, 3]), 16, 0.5, 2) >= 15, 'every bar, under a tune in quarters');
});

test('arrange: in swing chords struck early do not move the beat, however many', () => {
  const swung = [0, 0.667, 1, 2, 2.667, 3];
  assert.ok(barsRight(jazz(32, () => true, swung, 0.667), 32, 0.5, 2) >= 30);
});

test('arrange: a tune played behind the beat over a light swing does not move the beat', () => {
  // 60 ms late at 170 with the "and" at 0.6, and three of four chords struck early.
  const beat = 60 / 170;
  const played = jazz(32, (k) => k % 4, [0, 0.6, 1, 2, 2.6, 3], 0.6).map((n) => {
    const late = n.midi >= 72 && n.amp === 0.8 ? 0.06 : 0;
    return { ...n, start: 0.5 + (n.start - 0.5) * 2 * beat + late, end: 0.5 + (n.end - 0.5) * 2 * beat + late };
  });
  const { beats } = arrange(played, { net: chordNet() });
  const on = beats.filter((t) => {
    const at = (t - 0.5) / beat;
    return Math.abs(at - Math.round(at)) < 0.3;
  });
  assert.ok(on.length > 0.8 * beats.length, `${on.length} of ${beats.length} beats`);
});

test('onTheBeat: too little to go by', () => {
  assert.deepEqual(onTheBeat([], [], []), []);
  assert.deepEqual(onTheBeat([0, 1], [], []), [0, 1]);
  const beats = grid(12);
  assert.equal(onTheBeat(beats, [], []), beats);
  const { chords, notes } = song(2, (k) => 0.25 + 2 * k);
  assert.equal(onTheBeat(beats, chords, notes), beats, 'two chords prove nothing');
});

test('arrange: loud chords and a tune between the beats do not become the beat', () => {
  const beat = 60 / 100;
  const triads = [[48, 55, 60, 64], [45, 57, 60, 64], [41, 57, 60, 65], [43, 55, 59, 62]];
  const notes = Array.from({ length: 16 }, (_, k) => {
    const t = 0.5 + 4 * k * beat;
    const [bass, ...rest] = triads[k % 4];
    return [
      ...[0, 2].map((q) => ({ midi: bass - 12, start: t + q * beat, end: t + (q + 1.9) * beat, amp: 0.35 })),
      ...rest.map((midi) => ({ midi, start: t, end: t + 0.45 * beat, amp: 0.3 })),
      ...[0.5, 1.5, 2.5, 3.5].flatMap((q) => rest.map((midi) => ({ midi, start: t + q * beat, end: t + (q + 0.8) * beat, amp: 0.9 }))),
      ...[0.5, 1, 1.5, 2, 2.5, 3.5].map((q) => ({ midi: 76 + ((k + 2 * q) % 5), start: t + q * beat, end: t + (q + 0.45) * beat, amp: 0.9 })),
    ];
  }).flat().sort((a, b) => a.start - b.start);
  const right = barsRight(notes, 16, 0.5, 4 * beat);
  assert.ok(right >= 14, `${right} of 16 bars start where the chord changes`);
});
