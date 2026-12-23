import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evenBars, findBars } from '../src/analysis/bars.js';
import { barClues } from '../src/analysis/bar-net.js';
import { DATA, HIDDEN, MEAN, SCALE, WIDE } from '../src/analysis/bar-weights.js';

const half = (list) => list.map((b) => b * 0.5);
const steps = (n) => half(Array.from({ length: n }, (_, i) => i));

test('evenBars: a beat too many moves the barline back, everything else stays', () => {
  // The player waits a beat before the fifth bar.
  const ones = [0, 4, 8, 12, 17, 21, 25, 29];
  const { beats, first } = evenBars(steps(34), ones, half(ones), half(ones));
  assert.equal(beats.length, 33);
  assert.equal(first, 0);
  for (const t of half(ones)) assert.equal(beats.indexOf(t) % 4, 0, `a bar starts at ${t}`);
});

test('evenBars: of a beat too many, the emptiest one goes', () => {
  // The bar from 8 to 13 is full of notes, only between 10 and 12 nothing moves.
  const ones = [0, 4, 8, 13, 17];
  const { beats } = evenBars(steps(22), ones, half(ones), half([8, 8.5, 9, 9.5, 10, 12, 12.5]));
  assert.deepEqual(beats.slice(8, 13), [4, 4.5, 5, 6, 6.5]);
});

test('evenBars: a bar of two beats is filled up without moving its notes', () => {
  const ones = [0, 4, 8, 12, 14, 18];
  const { beats } = evenBars(steps(22), ones, half(ones), []);
  assert.equal(beats.length, 24);
  assert.deepEqual(beats.slice(12, 14), [6, 6.5]);
  assert.ok(beats[14] > 6.9 && beats[15] < 7 && beats[16] === 7);
});

test('evenBars: any count gives rising beats and bars of four', () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let run = 0; run < 300; run++) {
    const ones = [random(5)];
    while (ones.at(-1) < 60) ones.push(ones.at(-1) + 1 + random(9));
    ones.push(ones.at(-1) + 4); // a last beat 1 that is no single beat
    const source = steps(ones.at(-1) + 3);
    const { beats, first } = evenBars(source, ones, half(ones.filter(() => random(2))), half(ones));
    assert.ok(beats.every((t, i) => !i || t > beats[i - 1]), `rising: ${ones}`);
    assert.equal(beats.indexOf(source[ones.at(-1)]) % 4, first % 4, `the last bar starts on beat 1: ${ones}`);
  }
});

/** Chords of a ii-V-I in quarters, with bass and a tune; `lead` beats of melody before them. */
function song({ lead = 0, per = 4, bars = 12, wait = null } = {}) {
  const names = [['Dm7', 2], ['G7', 7], ['Cmaj7', 0], ['A7', 9]];
  const beats = [];
  let t = 0.5;
  for (let i = 0; i < lead + per * bars + 1; i++) {
    beats.push(t);
    t += 0.5;
    if (wait !== null && i === lead + wait) beats.push((t += 0.5) - 0.5);
  }
  // The beat the player waits is no beat of the music.
  const music = wait === null ? beats : beats.filter((_, i) => i !== lead + wait + 1);
  const x = (a, b, midi, amp = 0.6) => ({ start: music[a], end: music[b] - 0.02, midi, amp });
  const chords = [];
  const bass = [];
  const melody = Array.from({ length: lead + per * bars }, (_, i) => x(i, i + 1, 72 + ((i * 5) % 7), 0.7));
  const inner = [];
  for (let b = 0; b < bars; b++) {
    const [symbol, root] = names[b % 4];
    const at = lead + b * per;
    chords.push({ start: music[at], end: music[at + per], chord: { symbol, root } });
    bass.push(x(at, at + per, 36 + root, 0.7));
    for (const up of [16, 22]) inner.push(x(at, at + per, 36 + root + up));
  }
  return { beats, music, first: lead, played: { chords, bass, melody, notes: [...bass, ...inner, ...melody] } };
}

test('findBars: a steady song keeps its beats, and beat 1 is where the chords change', () => {
  const s = song();
  const out = findBars(s.beats, 120, s.played);
  assert.equal(out.beats, s.beats);
  assert.deepEqual(out.bar, { perBar: 4, first: 0 });
});

test('findBars: a pickup of two beats', () => {
  const s = song({ lead: 2 });
  assert.deepEqual(findBars(s.beats, 120, s.played).bar, { perBar: 4, first: 2 });
});

test('findBars: where the player waits a beat, the bars after it start on their chords', () => {
  const s = song({ wait: 19 });
  const { beats, bar } = findBars(s.beats, 120, s.played);
  const lines = beats.filter((_, i) => i % 4 === bar.first);
  for (const c of s.played.chords) assert.ok(lines.some((t) => Math.abs(t - c.start) < 1e-6), `a bar starts at ${c.start}`);
});

test('findBars: a waltz stays a waltz; nothing breaks without chords or beats', () => {
  const s = song({ per: 3, bars: 16 });
  const out = findBars(s.beats, 120, s.played);
  assert.equal(out.bar.perBar, 3);
  assert.equal(out.beats, s.beats);
  const none = { chords: [], bass: [], melody: [], notes: [] };
  assert.deepEqual(findBars([], 120, none), { beats: [] });
  assert.ok(findBars(steps(30), 120, none).beats.length >= 28);
});

test('the clues of a beat fit the weights', () => {
  const s = song();
  const clues = barClues(s.beats, s.played, 0);
  assert.equal(clues.length, s.beats.length * MEAN.length);
  assert.equal(SCALE.length, MEAN.length);
  // one layer over WIDE beats, two passes with three gates each, one row for each place in the bar
  const near = HIDDEN * MEAN.length * WIDE + HIDDEN;
  const pass = 3 * (2 * HIDDEN * HIDDEN + 2 * HIDDEN);
  assert.equal(atob(DATA).length, 2 * (near + 2 * pass + 4 * 2 * HIDDEN + 4));
  assert.ok(clues.every(Number.isFinite));
});
