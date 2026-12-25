import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heardNotes, performanceOf, recordingLevel, sheetNotes } from '../src/audio/sheet-player.js';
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

test('sheetNotes: every note knows the hand that plays it', () => {
  const { notes } = sheetNotes(song());
  assert.ok(notes.filter((x) => x.midi >= 72).every((x) => x.cls === ''));
  assert.ok(notes.some((x) => x.cls === 'lh'));
  assert.ok(notes.filter((x) => x.cls === 'lh').every((x) => x.midi < 72));
});

test('heardNotes: every note at its own time, held by the pedal, struck as hard as it was heard', () => {
  const notes = [{ start: 1.013, end: 1.2, midi: 64, amp: 0.3 }, { start: 0.991, end: 1.4, midi: 48, amp: 0.6 }, { start: 3, end: 3.1, midi: 64, amp: 0.45 }];
  const heard = heardNotes(notes, [{ start: 1.1, end: 2.5 }]);
  assert.deepEqual(heard.notes.map((x) => [x.start, x.until]), [[0.991, 2.5], [1.013, 2.5], [3, 3.1]]);
  const { strikes, feet, tune, level } = performanceOf(heard, 1.01);
  assert.equal(tune, 1.01);
  assert.equal(feet.length, 1);
  assert.ok(level > 0 && strikes[0].touch > strikes[2].touch && strikes[2].touch > strikes[1].touch);
  assert.deepEqual(heardNotes([]).notes, []);
});
