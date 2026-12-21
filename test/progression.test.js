import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateKey } from '../src/music/key.js';
import { smoothChords, transition } from '../src/music/progression.js';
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

const g = (root, quality, symbol = 'x') => ({ symbol, root, quality, bass: null, tones: [], score: 0 });
const SILENCE = g(0, '', '');

test('transition: same chord +0.3 (non-diatonic roots isolate it)', () => {
  assert.ok(Math.abs(transition(g(1, 'm7'), g(1, 'm7'), C_MAJOR) - 0.3) < 1e-9);
});

test('transition: root falls a 5th +0.4, plus 0.1 when both diatonic', () => {
  assert.ok(Math.abs(transition(g(1, 'm7'), g(6, 'm7'), C_MAJOR) - 0.4) < 1e-9); // Db -> Gb
  assert.ok(Math.abs(transition(g(2, 'm7'), g(7, '7'), C_MAJOR) - 0.5) < 1e-9); // D -> G
});

test('transition: tritone sub needs a dominant and a half-step drop', () => {
  assert.ok(Math.abs(transition(g(1, '7'), g(0, 'maj7'), { tonic: 6, mode: 'major', score: 1 }) - 0.25) < 1e-9);
  assert.equal(transition(g(1, 'maj7'), g(0, 'maj7'), { tonic: 6, mode: 'major', score: 1 }), 0);
});

test('transition: both diatonic +0.1, otherwise 0', () => {
  assert.ok(Math.abs(transition(g(0, 'maj7'), g(4, 'm7'), C_MAJOR) - 0.1) < 1e-9);
  assert.equal(transition(g(0, 'maj7'), g(1, 'maj7'), C_MAJOR), 0);
});

test('transition: silence gives no bonus either way', () => {
  assert.equal(transition(g(7, '7'), SILENCE, C_MAJOR), 0);
  assert.equal(transition(SILENCE, g(7, '7'), C_MAJOR), 0);
});

test('smoothChords estimates the key when none is given', () => {
  const out = smoothChords([span(0, [48, 52, 55, 59])]);
  assert.equal(out.length, 1);
});

test('smoothChords: a short tail span does not turn Cmaj7 into Am9/C', () => {
  const key = { tonic: 4, mode: 'minor', score: 1 };
  const spans = [
    { start: 0, end: 2, notes: chord([36, 64, 67, 71, 76], 0, 2) },
    { start: 2, end: 2.012, notes: [n(76, 2, 0.012)] },
  ];
  assert.equal(smoothChords(spans, key)[0].chord.symbol, 'Cmaj7');
});

test('smoothChords: progression bonuses cannot overturn a lead over 0.3 (Ebmaj9 in G stays Eb)', () => {
  const G = { tonic: 7, mode: 'major', score: 1 };
  const spans = [
    span(0, [43, 54, 59, 62, 69]), // Gmaj9
    span(1, [39, 55, 58, 62, 65]), // Ebmaj9 (bVI)
    span(2, [45, 55, 60, 64]), // Am7
  ];
  const out = smoothChords(spans, G);
  assert.equal(out[1].chord.root, 3);
  assert.match(out[1].chord.quality, /^maj(7|9)$/);
});

test('smoothChords: same chord over the same bass is held across spans', () => {
  // C triad, then the same with a faint D (Cadd9 alone, by under 0.3): one chord on C for both
  const second = [...chord([36, 52, 55, 60], 1, 1), n(74, 1, 1, 0.32)];
  assert.equal(nameChord(second, C_MAJOR).best.symbol, 'Cadd9');
  const spans = [span(0, [36, 52, 55, 60]), { start: 1, end: 2, notes: second }];
  const out = smoothChords(spans, C_MAJOR);
  assert.equal(out[0].chord.root, 0);
  assert.equal(out[0].chord.symbol, out[1].chord.symbol);
});
