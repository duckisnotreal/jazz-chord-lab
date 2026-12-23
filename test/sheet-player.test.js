import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordingLevel, sheetNotes } from '../src/audio/sheet-player.js';
import { barlines, steadyBars } from '../src/analysis/bars.js';
import { beatClock, beatTime } from '../src/analysis/rhythm.js';

const near = (a, b, off = 1e-6) => assert.ok(Math.abs(a - b) <= off, `${a} is not ${b}`);
const chord = (start, end, symbol) => ({ start, end, notes: [], chord: { symbol, root: 0, bass: null } });

/** Four bars at 120: a chord, its bass and a tune in quarters. `late` moves everything as a player would. */
function song(time = (beat) => beat * 0.5) {
  const names = ['Dm7', 'G7', 'Cmaj7', 'A7'];
  const roots = [38, 43, 36, 45];
  const x = (a, b, midi) => ({ start: time(a), end: time(b), midi, amp: 0.7 });
  return {
    bpm: 120,
    beats: Array.from({ length: 17 }, (_, i) => time(i)),
    key: { tonic: 0, mode: 'major' },
    split: 60,
    chords: names.map((s, i) => chord(time(4 * i), time(4 * i + 4), s)),
    bass: roots.map((m, i) => x(4 * i, 4 * i + 4, m)),
    voicing: roots.flatMap((m, i) => [x(4 * i, 4 * i + 4, m + 15), x(4 * i, 4 * i + 4, m + 19)]),
    melody: Array.from({ length: 16 }, (_, i) => x(i, i + 1, 72 + (i % 5))),
  };
}

test('beatTime is the way back of beatClock', () => {
  const beats = [1, 1.5, 2.1, 2.5, 3.2];
  const there = beatClock(beats, 120, 1);
  const back = beatTime(beats, 120, 1);
  for (const t of [0.2, 1, 1.3, 2.4, 3.2, 5]) near(back(there(t)), t);
});

test('sheetNotes: the written notes sound when the player played them, also when the pulse moves', () => {
  const rubato = (beat) => 1 + beat * 0.5 + 0.004 * beat * beat; // slower and slower
  const { notes, bars, length } = sheetNotes(song(rubato));
  assert.equal(bars.length, 4);
  bars.forEach((t, i) => near(t, rubato(4 * i), 0.01));
  const tune = notes.filter((x) => x.midi >= 72);
  assert.equal(tune.length, 16);
  tune.forEach((x, i) => near(x.start, rubato(i), 0.01));
  near(length, rubato(16), 0.05);
});

test('sheetNotes: a key is struck once at a time', () => {
  const { notes } = sheetNotes(song());
  const open = new Map();
  for (const x of notes) {
    assert.ok((open.get(x.midi) ?? 0) <= x.start + 1e-9, `${x.midi} at ${x.start} is still held`);
    open.set(x.midi, x.end);
  }
});

test('sheetNotes: swung eighths are heard swung', () => {
  const arr = song();
  arr.melody = Array.from({ length: 16 }, (_, i) => [0, 0.66].map((off, k) => ({ start: (i + off) * 0.5, end: (i + (k ? 1 : 0.66)) * 0.5, midi: 72 + ((2 * i + k) % 7), amp: 0.7 }))).flat();
  const tune = sheetNotes(arr).notes.filter((x) => x.midi >= 72).map((x) => x.start / 0.5);
  near(tune[1], 0.66, 0.02);
});

test('sheetNotes: nothing written, nothing to play', () => {
  assert.deepEqual(sheetNotes({ bpm: 120, beats: [], chords: [], bass: [], voicing: [], melody: [], split: 60, key: { tonic: 0, mode: 'major' } }).notes, []);
});

test('recordingLevel: a quiet recording is made louder, but never distorts', () => {
  const tone = (level) => Float32Array.from({ length: 22050 }, (_, i) => level * Math.sin(i / 9));
  const quiet = recordingLevel(tone(0.02));
  assert.ok(quiet > 5 && quiet * 0.02 < 1);
  assert.ok(recordingLevel(tone(0.9)) < 1);
  assert.equal(recordingLevel(new Float32Array(100)), 1);
});

test('steadyBars: a beat too many moves the barline back, everything else stays', () => {
  // Eight chords of four beats; the player waits a beat before the fifth.
  const starts = [0, 4, 8, 12, 17, 21, 25, 29];
  const beats = Array.from({ length: 34 }, (_, i) => i * 0.5);
  const played = {
    chords: starts.map((b, i) => chord(b * 0.5, ((starts[i + 1] ?? 33) * 0.5), `C${i}`)),
    bass: starts.map((b) => ({ start: b * 0.5, end: b * 0.5 + 1.5, midi: 36, amp: 0.7 })),
  };
  const out = steadyBars(beats, 120, played);
  assert.equal(out.length, beats.length - 1);
  const { perBar, first } = barlines(played, beatClock(out, 120, 0));
  assert.deepEqual([perBar, first], [4, 0]);
  for (const s of played.chords) assert.ok(out.some((t, i) => i % 4 === 0 && Math.abs(t - s.start) < 1e-6), `a bar starts at ${s.start}`);
  assert.ok(out.every((t, i) => !i || t > out[i - 1]), 'in order');
});

test('steadyBars: of a beat too many, the emptiest one goes', () => {
  const starts = [0, 4, 8, 13, 17, 21, 25, 29];
  const beats = Array.from({ length: 34 }, (_, i) => i * 0.5);
  const played = { chords: starts.map((b, i) => chord(b * 0.5, (starts[i + 1] ?? 33) * 0.5, `C${i}`)), bass: starts.map((b) => ({ start: b * 0.5, end: b * 0.5 + 1.5 })) };
  // The bar from 8 to 13 is full of notes, only between 10 and 12 nothing moves.
  const strikes = [8, 8.5, 9, 9.5, 10, 12, 12.5].map((b) => b * 0.5);
  const out = steadyBars(beats, 120, played, strikes);
  assert.deepEqual(out.slice(8, 13), [4, 4.5, 5, 6, 6.5]);
});

test('steadyBars: a bar of two beats is filled up without moving its notes', () => {
  const starts = [0, 4, 8, 12, 14, 18, 22, 26, 30];
  const beats = Array.from({ length: 35 }, (_, i) => i * 0.5);
  const played = { chords: starts.map((b, i) => chord(b * 0.5, (starts[i + 1] ?? 34) * 0.5, `C${i}`)), bass: starts.map((b) => ({ start: b * 0.5, end: b * 0.5 + 1 })) };
  const out = steadyBars(beats, 120, played);
  assert.equal(out.length, 37);
  assert.deepEqual(out.slice(12, 14), [6, 6.5]);
  assert.ok(out[14] > 6.9 && out[15] < 7 && out[16] === 7);
});

test('steadyBars: a steady song stays as it is', () => {
  const arr = song();
  const beats = Array.from({ length: 17 }, (_, i) => i * 0.5);
  assert.equal(steadyBars(beats, 120, arr), beats);
});
