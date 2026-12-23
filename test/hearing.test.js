import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNotes } from '../src/analysis/clean.js';
import { strikeRise } from '../src/analysis/strikes.js';
import { segmentChords } from '../src/analysis/segment.js';
import { withoutMelodyColour, nameChord } from '../src/music/chords.js';
import { arrange } from '../src/arrange/arrange.js';
import { renderNotes } from '../src/audio/render.js';
import { chord, n } from './helpers.js';

const SR = 22050;
const beats = (count, len = 0.5) => Array.from({ length: count + 1 }, (_, i) => i * len);
const names = (a) => a.chords.map((c) => c.chord.symbol).join(' ');

test('a note that is only ringing is not written again; a real repeat is', () => {
  const played = [n(60, 0.5, 2, 0.8), n(64, 0.5, 1, 0.8), n(64, 1.5, 1, 0.8)];
  const pcm = renderNotes(played, SR, 3);
  assert.ok(strikeRise(n(64, 1.5, 1), pcm, SR) > strikeRise(n(60, 1.5, 1), pcm, SR));
  const heard = [n(60, 0.5, 1, 0.8), n(60, 1.5, 1, 0.8), n(64, 0.5, 1, 0.8), n(64, 1.5, 1, 0.8)];
  const out = cleanNotes(heard, { pcm, sr: SR });
  assert.deepEqual(out.filter((x) => x.midi === 60).map((x) => [x.start, x.end]), [[0.5, 2.5]]);
  assert.equal(out.filter((x) => x.midi === 64).length, 2);
});

test('a bass and the chord struck after it are one chord (stride)', () => {
  const bar = (t, b1, b2, v) => [n(b1, t, 0.45), ...chord(v, t + 0.5, 0.4, 0.6), n(b2, t + 1, 0.45), ...chord(v, t + 1.5, 0.4, 0.6)];
  const notes = [...bar(0, 38, 45, [53, 57, 60]), ...bar(2, 43, 38, [53, 55, 59]), ...bar(4, 36, 43, [52, 55, 59])];
  assert.deepEqual(segmentChords(notes, beats(12)).map((s) => s.start), [0, 2, 4]);
  assert.equal(names(arrange(notes, { bpm: 120 })), 'Dm7 G7 Cmaj7'); // not G7/D
});

test('segmentChords: a waltz changes every three beats', () => {
  const bar = (t, b, v) => [n(b, t, 0.45), ...chord(v, t + 0.5, 0.4, 0.6), ...chord(v, t + 1, 0.4, 0.6)];
  const notes = [...bar(0, 36, [52, 55, 59]), ...bar(1.5, 38, [53, 57, 60]), ...bar(3, 43, [53, 55, 59]), ...bar(4.5, 36, [52, 55, 59])];
  assert.deepEqual(segmentChords(notes, beats(12)).map((s) => s.start), [0, 1.5, 3, 4.5]);
  assert.deepEqual(segmentChords([], []), []);
});

test('fingers of one chord landing 25 ms apart keep the bass and full lengths', () => {
  const notes = [...chord([53, 57, 60, 64], 0, 2), n(38, 0.01, 1.9), ...chord([53, 59, 64, 69], 1.99, 2), n(43, 2.015, 1.9), ...chord([52, 55, 59, 62], 4, 2), n(36, 4.02, 1.9)];
  const a = arrange(notes, { bpm: 120 });
  assert.deepEqual(a.bass.map((x) => x.midi), [38, 43, 36]);
  for (const x of [...a.voicing, ...a.bass, ...a.melody]) assert.ok(x.end - x.start > 1.5, `${x.midi} at ${x.start} lasts ${x.end - x.start}`);
});

test('ringing after the last chord adds no bar', () => {
  const notes = [...chord([38, 53, 57, 60, 64], 0, 2), ...chord([43, 53, 59, 64], 2, 2), ...chord([36, 52, 55, 59, 62], 4, 2.6)];
  const a = arrange(notes, { bpm: 120, heard: [...notes, ...chord([60, 65, 69], 6.1, 0.4, 0.3)] });
  assert.equal(a.chords.length, 3);
});

test('faint chord notes that are not written still name the chord', () => {
  const written = [...chord([36, 52, 55], 0, 2), ...chord([43, 55, 59], 2, 2)];
  const heard = [...written, n(59, 0, 2, 0.35), n(53, 2, 2, 0.35)];
  assert.equal(names(arrange(written, { bpm: 120, heard })), 'Cmaj7 G7');
  assert.ok(!arrange(written, { bpm: 120, heard }).voicing.some((x) => x.midi === 53));
});

test('withoutMelodyColour drops sung 9ths, keeps played ones and the 7th', () => {
  const under = chord([36, 52, 55, 59]);
  const { best } = nameChord([...under, n(74)]);
  assert.equal(best.symbol, 'Cmaj9');
  assert.equal(withoutMelodyColour(best, under).symbol, 'Cmaj7');
  assert.equal(withoutMelodyColour(best, [...under, n(62)]).symbol, 'Cmaj9');
});

test('one beat of the same notes with no bass of its own is not a new chord', () => {
  const bar = (t, b1, b2, v) => [n(b1, t, 0.45), ...chord(v, t + 0.5, 0.4, 0.6), n(b2, t + 1, 0.45), ...chord(v, t + 1.5, 0.4, 0.6)];
  const notes = [...bar(0, 36, 43, [52, 58, 62, 69]), ...bar(2, 41, 48, [55, 57, 62]), n(81, 3.75, 0.2)];
  assert.equal(arrange(notes, { bpm: 120 }).chords.length, 2);
});
