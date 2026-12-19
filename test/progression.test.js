import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateKey } from '../src/music/key.js';
import { smoothChords } from '../src/music/progression.js';
import { nameChord } from '../src/music/chords.js';
import { chord, n } from './helpers.js';

const C_MAJOR = { tonic: 0, mode: 'major', score: 1 };
const span = (start, midis) => ({ start, end: start + 1, notes: chord(midis, start, 1) });

test('estimateKey finds C major from a scale with heavy C/E/G', () => {
  const scale = [60, 62, 64, 65, 67, 69, 71].map((m, i) => n(m, i, 1, 0.5));
  const heavy = [60, 64, 67].map((m) => n(m, 8, 3));
  const key = estimateKey([...scale, ...heavy]);
  assert.equal(key.tonic, 0);
  assert.equal(key.mode, 'major');
  assert.ok(key.score > 0.5);
});

test('estimateKey finds Bb major (tonic 10)', () => {
  const scale = [58, 60, 62, 63, 65, 67, 69].map((m, i) => n(m, i, 1, 0.5));
  const heavy = [58, 62, 65].map((m) => n(m, 8, 3));
  assert.equal(estimateKey([...scale, ...heavy]).tonic, 10);
});

test('estimateKey finds a minor key and handles empty input', () => {
  const scale = [57, 59, 60, 62, 64, 65, 68].map((m, i) => n(m, i, 1, 0.5));
  const heavy = [57, 60, 64].map((m) => n(m, 8, 3));
  const key = estimateKey([...scale, ...heavy]);
  assert.deepEqual([key.tonic, key.mode], [9, 'minor']);
  assert.deepEqual(estimateKey([]), { tonic: 0, mode: 'major', score: 0 });
});

test('an ii-V-I passes through unchanged', () => {
  const spans = [
    span(0, [50, 53, 57, 60, 64]), // Dm9
    span(1, [43, 53, 57, 59, 64]), // G13
    span(2, [48, 52, 55, 59, 62]), // Cmaj9
  ];
  const out = smoothChords(spans, C_MAJOR);
  assert.deepEqual(out.map((s) => s.chord.symbol), ['Dm9', 'G13', 'Cmaj9']);
});

test('an ambiguous middle span resolves to G between Dm9 and Cmaj9', () => {
  const mid = span(1, [50, 55, 60, 65]); // D G C F: Dm11 alone, G7sus4/D in context
  assert.equal(nameChord(mid.notes, C_MAJOR).best.symbol, 'Dm11');
  const spans = [span(0, [50, 53, 57, 60, 64]), mid, span(2, [48, 52, 55, 59, 62])];
  const out = smoothChords(spans, C_MAJOR);
  assert.equal(out[1].chord.root, 7);
  assert.match(out[1].chord.symbol, /^G(7|13)sus4/);
});

test('smoothChords fills candidates, unsure:false, timing and notes', () => {
  const spans = [span(0, [48, 52, 55, 59])];
  const [s] = smoothChords(spans, C_MAJOR);
  assert.equal(s.unsure, false);
  assert.equal(s.candidates.length, 5);
  assert.equal(s.start, 0);
  assert.equal(s.end, 1);
  assert.equal(s.notes, spans[0].notes);
  assert.ok(s.candidates.includes(s.chord));
});

test('smoothChords handles empty spans list and silent spans', () => {
  assert.deepEqual(smoothChords([], C_MAJOR), []);
  const out = smoothChords([{ start: 0, end: 1, notes: [] }, span(1, [48, 52, 55])], C_MAJOR);
  assert.equal(out.length, 2);
  assert.equal(out[0].chord.symbol, '');
  assert.deepEqual(out[0].candidates, []);
});
