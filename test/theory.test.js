import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pc, spellPc, noteName, prettySymbol, usesFlats } from '../src/music/theory.js';
import { n, chord } from './helpers.js';

test('pc wraps midi to pitch class', () => {
  assert.equal(pc(60), 0);
  assert.equal(pc(70), 10);
  assert.equal(pc(21), 9);
});

test('spellPc follows the key', () => {
  assert.equal(spellPc(10, { tonic: 10, mode: 'major' }), 'Bb');
  assert.equal(spellPc(3, { tonic: 3, mode: 'major' }), 'Eb');
  assert.equal(spellPc(8, { tonic: 3, mode: 'major' }), 'Ab');
  assert.equal(spellPc(6, { tonic: 7, mode: 'major' }), 'F#');
  assert.equal(spellPc(6, { tonic: 6, mode: 'major' }), 'F#');
  assert.equal(spellPc(1, { tonic: 2, mode: 'major' }), 'C#');
});

test('spellPc with no key uses Db Eb F# Ab Bb', () => {
  assert.deepEqual([1, 3, 6, 8, 10].map((p) => spellPc(p)), ['Db', 'Eb', 'F#', 'Ab', 'Bb']);
  assert.equal(spellPc(0), 'C');
  assert.equal(spellPc(12), 'C');
  assert.equal(spellPc(-1), 'B');
});

test('C major and A minor spell black keys with the default names', () => {
  const names = [1, 3, 6, 8, 10];
  assert.deepEqual(names.map((p) => spellPc(p, { tonic: 0, mode: 'major' })), ['Db', 'Eb', 'F#', 'Ab', 'Bb']);
  assert.deepEqual(names.map((p) => spellPc(p, { tonic: 9, mode: 'minor' })), ['Db', 'Eb', 'F#', 'Ab', 'Bb']);
  assert.equal(spellPc(10, { tonic: 0, mode: 'major' }), 'Bb');
  assert.equal(noteName(70, { tonic: 0, mode: 'major' }), 'Bb4');
  // other sharp keys keep sharps
  assert.equal(spellPc(10, { tonic: 7, mode: 'major' }), 'A#');
  assert.equal(spellPc(1, { tonic: 4, mode: 'minor' }), 'C#');
});

test('usesFlats: majors and relative-major minors', () => {
  for (const t of [5, 10, 3, 8, 1]) assert.equal(usesFlats({ tonic: t, mode: 'major' }), true, `maj ${t}`);
  for (const t of [0, 7, 2, 9, 4, 11, 6]) assert.equal(usesFlats({ tonic: t, mode: 'major' }), false, `maj ${t}`);
  assert.equal(usesFlats({ tonic: 2, mode: 'minor' }), true); // Dm -> F
  assert.equal(usesFlats({ tonic: 7, mode: 'minor' }), true); // Gm -> Bb
  assert.equal(usesFlats({ tonic: 9, mode: 'minor' }), false); // Am -> C
  assert.equal(usesFlats({ tonic: 4, mode: 'minor' }), false); // Em -> G
  assert.equal(usesFlats({ tonic: 11, mode: 'minor' }), false); // Bm -> D
  assert.equal(usesFlats({ tonic: 6, mode: 'minor' }), false); // F#m -> A
  assert.equal(usesFlats({ tonic: 5, mode: 'minor' }), true); // Fm -> Ab
  assert.equal(usesFlats(undefined), true);
});

test('noteName', () => {
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(21), 'A0');
  assert.equal(noteName(108), 'C8');
  assert.equal(noteName(70, { tonic: 5, mode: 'major' }), 'Bb4');
  assert.equal(noteName(70, { tonic: 2, mode: 'major' }), 'A#4');
  assert.equal(noteName(58, { tonic: 10, mode: 'major' }), 'Bb3');
});

test('prettySymbol', () => {
  assert.equal(prettySymbol('G7b9'), 'G7♭9');
  assert.equal(prettySymbol('F#m7b5'), 'F♯m7♭5');
  assert.equal(prettySymbol('Bb7'), 'B♭7');
  assert.equal(prettySymbol('Ebmaj7'), 'E♭maj7');
  assert.equal(prettySymbol('Abm7/Eb'), 'A♭m7/E♭');
  assert.equal(prettySymbol('Bbdim7'), 'B♭dim7');
  assert.equal(prettySymbol('Db13b9'), 'D♭13♭9');
  assert.equal(prettySymbol('Bsus4'), 'Bsus4');
  assert.equal(prettySymbol('Cmaj7#11'), 'Cmaj7♯11');
  assert.equal(prettySymbol('G7alt'), 'G7alt');
  assert.equal(prettySymbol('Bm7b5'), 'Bm7♭5');
  assert.equal(prettySymbol('F/A'), 'F/A');
});

test('helpers build notes', () => {
  assert.deepEqual(n(60, 1, 2, 0.5), { start: 1, end: 3, midi: 60, amp: 0.5 });
  assert.deepEqual(n(60), { start: 0, end: 1, midi: 60, amp: 1 });
  assert.equal(chord([60, 64, 67]).length, 3);
  assert.deepEqual(chord([60, 64], 2, 1).map((x) => x.start), [2, 2]);
});
