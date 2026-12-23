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

// Block chords with no melody of their own: the chord's top note is part of the chord.
const BLOCKS = [[36, [60, 64, 67]], [45, [60, 64, 69]], [41, [60, 65, 69]], [43, [59, 62, 67]]];

test('plain chords change where they are struck, once a bar or on every beat', () => {
  for (const hits of [1, 4]) {
    const notes = BLOCKS.flatMap(([b, v], i) => [n(b, i * 2, 1.94), ...Array.from({ length: hits }, (_, k) => chord(v, i * 2 + (k * 2) / hits, 1.8 / hits, 0.6)).flat()]);
    const a = arrange(notes, { bpm: 120, heard: notes });
    assert.equal(names(a), 'C Am F G');
    a.chords.forEach((c, i) => assert.ok(Math.abs(c.start - i * 2) < 0.05, `chord ${i} at ${c.start}`));
  }
});

test('a short chord does not reach into the silence around it, and no bass is made up', () => {
  const notes = [[38, [53, 57, 60]], [43, [53, 59, 62]], [36, [52, 59, 64]], [45, [55, 60, 64]]].flatMap(([b, v], i) => [n(b, i * 2, 0.4), ...chord(v, i * 2, 0.4, 0.6)]);
  const a = arrange(notes, { bpm: 120, heard: notes });
  assert.deepEqual(a.chords.filter((c) => c.chord.symbol).map((c) => Math.round(c.start * 10) / 10), [0, 2, 4, 6]);
  assert.equal(a.bass.length, 4);
});

test('faint noise before the music is not a chord', () => {
  const tune = [...chord([36, 52, 55, 59], 6, 2), ...chord([41, 53, 57, 60], 8, 2)];
  const noise = [n(37, 1, 0.4, 0.2), n(65, 1.1, 0.3, 0.2), n(68, 2, 0.5, 0.25), n(61, 3.2, 0.4, 0.2)];
  const a = arrange(tune, { bpm: 120, heard: [...noise, ...tune] });
  assert.ok(a.chords.every((c) => c.start > 5.9 || c.chord.symbol === ''), names(a));
  assert.ok([...a.bass, ...a.voicing].every((x) => x.start > 5.9));
});

test('a melody note played again while it rings stays; a fading one does not come back', () => {
  const again = Array.from({ length: 6 }, (_, i) => n(72, 0.5 + i * 0.25, 0.25, 0.7));
  const pcm = renderNotes(again, SR, 3);
  assert.equal(cleanNotes(again, { pcm, sr: SR }).length, 6);
  const held = renderNotes([n(72, 0.5, 1.5, 0.7)], SR, 3);
  assert.equal(cleanNotes(again, { pcm: held, sr: SR }).length, 1);
});

test('a tune with chord notes close under it is still a tune', () => {
  const bars = [[36, [60, 64, 67]], [38, [62, 65, 69]], [41, [60, 65, 69]], [43, [59, 62, 67]]];
  const tune = [[76, 74, 72, 74], [77, 76, 74, 72], [72, 74, 76, 77], [74, 76, 74, 71]];
  const notes = bars.flatMap(([b, v], i) => [n(b, i * 2, 1.9), ...tune[i].flatMap((m, k) => [n(m, i * 2 + k * 0.5, 0.45, 0.8), ...v.filter((x) => x < m).slice(-2).map((x) => n(x, i * 2 + k * 0.5, 0.45, 0.6))])]);
  const roots = arrange(notes, { bpm: 120, heard: notes }).chords.map((c) => c.chord.root);
  assert.deepEqual(roots, [0, 2, 5, 7]);
});

test('a line on its own gets no chords nobody played', () => {
  const line = [76, 74, 72, 71, 69, 71, 72, 74, 76, 77, 79, 77].map((m, i) => n(m, 2 + i * 0.5, 0.45, 0.7));
  const notes = [...chord([36, 52, 55, 59], 0, 2), ...line, ...chord([38, 53, 57, 60], 8, 2), ...chord([43, 53, 59, 62], 10, 2)];
  const a = arrange(notes, { bpm: 120, heard: notes });
  assert.deepEqual(a.chords.map((c) => c.chord.root), [0, 2, 7]);
  assert.equal(a.bass.filter((x) => x.start > 2.5 && x.start < 7.9).length, 0);
});
