import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentChord } from '../src/analysis/live.js';
import { chord, n } from './helpers.js';

const C = { tonic: 0, mode: 'major', score: 1 };
const Dm9 = [38, 53, 57, 60, 64];
const G13 = [43, 53, 59, 64, 69];
const Cmaj9 = [36, 52, 55, 59, 62];

test('currentChord names only the newest chord, wherever the change falls in the window', () => {
  for (const at of [0.9, 1, 1.4, 2, 2.6, 3, 3.3, 3.5]) {
    const a = currentChord([...chord(Dm9, 0, at, 0.5), ...chord(G13, at, 4 - at, 0.5)], C);
    assert.equal(a.chord.symbol, 'G13', `Dm9 -> G13 at ${at}`);
    assert.ok(Math.abs(a.start - at) < 0.01, `span starts at the change: ${a.start}`);
    const b = currentChord([...chord(G13, 0, at, 0.5), ...chord(Cmaj9, at, 4 - at, 0.5)], C);
    assert.equal(b.chord.symbol, 'Cmaj9', `G13 -> Cmaj9 at ${at}`);
  }
});

test('currentChord: a melody over a held chord does not rename it', () => {
  const mel = [74, 76, 77, 79].map((m, i) => n(m, i, 1, 0.7));
  assert.equal(currentChord([...chord([36, 52, 55, 60], 0, 4, 0.5), ...mel], C).chord.symbol, 'C');
});

test('currentChord: no notes, no chord', () => {
  assert.equal(currentChord([], C), null);
});
