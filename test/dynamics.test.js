import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dynamics, touchOf } from '../src/arrange/dynamics.js';
import { toMusicXML } from '../src/export/musicxml.js';

const BAR = 2; // s
/** Four chords of three notes and a tune in each bar; touches by bar, 1 to 127. */
const song = (touches) =>
  touches.flatMap((v, bar) => [0, 0.5, 1, 1.5].flatMap((at) => [
    { start: bar * BAR + at, end: bar * BAR + at + 0.5, midi: 72 + (at * 4) % 5, amp: v / 127 },
    ...[48, 52, 55].map((midi) => ({ start: bar * BAR + at, end: bar * BAR + at + 0.5, midi, amp: (v - 20) / 127 })),
  ]));
const marks = (touches) => dynamics(touches.map((v) => (v === null ? [] : [v, v - 20, v - 20, v - 20].map((x) => x / 127)))).map(({ bar, mark }) => `${bar}${mark}`).join(' ');
const bars = (n, v) => Array(n).fill(v);

test('dynamics: one mark for a song that is played evenly, whatever small changes there are', () => {
  assert.equal(marks(bars(16, 64)).split(' ').length, 1);
  assert.equal(marks(Array.from({ length: 24 }, (_, i) => 64 + (i % 4) - (i % 3))).split(' ').length, 1);
  assert.match(marks(bars(8, 40)), /^0(p|mp)$/);
  assert.match(marks(bars(8, 90)), /^0(mf|f)$/);
});

test('dynamics: a loud chorus and a soft end get their marks at the bar where they begin', () => {
  const got = marks([...bars(8, 55), ...bars(8, 78), ...bars(4, 40)]).split(' ');
  assert.equal(got.length, 3);
  assert.match(got[1], /^8(f|mf)$/);
  assert.match(got[2], /^16(p|pp)$/);
  assert.notEqual(got[0].slice(1), got[1].slice(1));
});

test('dynamics: a single hard bar is an accent, no mark; silence before the song has none', () => {
  assert.equal(marks([...bars(6, 60), 80, ...bars(6, 60)]).split(' ').length, 1);
  assert.match(marks([null, null, ...bars(8, 60)]), /^2m[pf]$/);
  assert.equal(marks([null, null]), '');
  assert.match(marks([...bars(6, 50), null, ...bars(6, 85)]), /^0(pp|p|mp) 7(mf|f)$/, 'after a silent bar the mark stands where the music goes on');
  assert.equal(marks([...bars(6, 60), null, null, ...bars(6, 60)]).split(' ').length, 1);
  assert.equal(touchOf([]), null);
  assert.equal(Math.round(touchOf([0.5, 0.5, 0.1, 0.1])), 64, 'what fills in does not count');
});

test('the sheet file has the marks at the first note of their bar, and only when the touches are known', () => {
  const notes = song([...bars(6, 50), ...bars(6, 85)]);
  const arr = {
    bpm: 120, beats: Array.from({ length: 49 }, (_, i) => i / 2), bar: { perBar: 4, first: 0 }, key: { tonic: 0, mode: 'major' }, split: 60,
    chords: Array.from({ length: 12 }, (_, i) => ({ start: 2 * i, end: 2 * i + 2, notes: [], chord: { symbol: 'C', root: 0, quality: '', bass: null, tones: [0, 4, 7], score: 1 }, candidates: [], unsure: false })),
    melody: notes.filter((x) => x.midi > 60), voicing: notes.filter((x) => x.midi > 48 && x.midi < 60), bass: notes.filter((x) => x.midi === 48),
  };
  const xml = toMusicXML({ ...arr, touched: true });
  const inBar = xml.split('<measure ').slice(1).map((m) => [...m.matchAll(/<dynamics><(\w+)\/>/g)].map((x) => x[1]).join());
  assert.equal(inBar.filter(Boolean).length, 2);
  assert.ok(inBar[0] && inBar[6] && inBar[0] !== inBar[6]);
  assert.ok(xml.split('<measure ')[7].indexOf('<dynamics>') < xml.split('<measure ')[7].indexOf('<note>'), 'before the first note');
  assert.ok(!toMusicXML(arr).includes('<dynamics>'));
  // The pedal: one word at the start, when it is down for a good part of the music.
  const feet = Array.from({ length: 12 }, (_, i) => ({ start: 2 * i + 0.1, end: 2 * i + 2 }));
  const words = (pedal) => [...toMusicXML({ ...arr, pedal }).matchAll(/con Ped\./g)].length;
  assert.deepEqual([words(feet), words(feet.slice(0, 2)), words([]), words(undefined)], [1, 0, 0, 0]);
});
