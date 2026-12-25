import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pc, spellNote, spellPc, spellRoot, noteName, prettySymbol, usesFlats } from '../src/music/theory.js';
import { chordTones, parseSymbol } from '../src/music/chords.js';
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
  assert.equal(spellPc(6, { tonic: 6, mode: 'major' }), 'Gb');
  assert.equal(spellPc(11, { tonic: 6, mode: 'major' }), 'Cb');
  assert.equal(spellPc(11, { tonic: 3, mode: 'minor' }), 'Cb');
  assert.equal(spellPc(6, { tonic: 6, mode: 'major', sharps: true }), 'F#');
  assert.equal(spellPc(3, { tonic: 3, mode: 'minor', sharps: true }), 'D#');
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
  for (const t of [5, 10, 3, 8, 1, 6]) assert.equal(usesFlats({ tonic: t, mode: 'major' }), true, `maj ${t}`);
  for (const t of [0, 7, 2, 9, 4, 11]) assert.equal(usesFlats({ tonic: t, mode: 'major' }), false, `maj ${t}`);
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

const K = (tonic, mode = 'major') => ({ tonic, mode });

test('spellRoot: chromatic roots are flat, except the raised 4th', () => {
  assert.equal(spellRoot(3, K(7)), 'Eb'); // bVI in G
  assert.equal(spellRoot(10, K(2)), 'Bb'); // in D
  assert.equal(spellRoot(8, K(7)), 'Ab'); // tritone sub of D7 in G
  assert.equal(spellRoot(1, K(0)), 'Db');
  assert.equal(spellRoot(6, K(0)), 'F#');
  assert.equal(spellRoot(1, K(7)), 'C#');
  assert.equal(spellRoot(8, K(2)), 'G#');
  // notes of the key stay as the key has them
  assert.equal(spellRoot(8, K(4)), 'G#');
  assert.equal(spellRoot(6, K(1)), 'Gb');
  assert.equal(spellRoot(8, K(9, 'minor'), 'dim7'), 'G#');
  assert.equal(spellRoot(8, K(9, 'minor'), '7'), 'Ab');
});

test('spellNote: chord tones are intervals of the spelled root', () => {
  const names = (symbol, key) => {
    const c = { ...parseSymbol(symbol), symbol, tones: chordTones(symbol) };
    return c.tones.map((p) => spellNote(p, key, c)).join(' ');
  };
  assert.equal(names('A7', K(0)), 'A C# E G');
  assert.equal(names('E7', K(9, 'minor')), 'E G# B D');
  assert.equal(names('F#m', K(0)), 'F# A C#');
  assert.equal(names('Ebmaj7', K(7)), 'Eb G Bb D');
  assert.equal(names('Db7', K(0)), 'Db F Ab Cb');
  assert.equal(names('C7alt', K(5)), 'C E Bb Db D# Ab');
  assert.equal(names('C7#11', K(5)), 'C E G Bb F#');
  assert.equal(names('Cm7b5', K(10)), 'C Eb Gb Bb');
  assert.equal(names('Caug', K(0)), 'C E G#');
  assert.equal(names('Cdim7', K(0)), 'C Eb Gb A'); // no double flats
});

test('spellNote: other notes follow the key, chromatic ones the chord', () => {
  const g = { ...parseSymbol('G7'), symbol: 'G7', tones: chordTones('G7') };
  assert.equal(spellNote(9, K(0), g), 'A');
  assert.equal(spellNote(8, K(0), g), 'Ab'); // b9
  assert.equal(spellNote(1, K(0), g), 'C#'); // #11
  assert.equal(spellNote(10, K(7), null), 'A#'); // no chord: the key alone
});

test('noteName: Cb and B# keep the octave of their letter', () => {
  const c = { ...parseSymbol('Db7'), symbol: 'Db7', tones: chordTones('Db7') };
  assert.equal(noteName(71, K(0), c), 'Cb5');
});

test('spellRoot: major chords on B and E have a flat name where that needs fewer accidentals', () => {
  assert.equal(spellRoot(11, K(8), '6'), 'Cb'); // in Ab: Cb Eb Gb Ab, not B D# F# G#
  assert.equal(spellRoot(11, K(3), 'maj7'), 'Cb');
  assert.equal(spellRoot(4, K(8), ''), 'Fb');
  assert.equal(spellRoot(4, K(10), 'maj7'), 'E'); // two flats: no gain
  assert.equal(spellRoot(11, K(8), '7'), 'B'); // Cb7 would need a double flat
  assert.equal(spellRoot(4, K(8), 'm7'), 'E');
  assert.equal(spellRoot(11, K(7), '6'), 'B');
  assert.equal(spellRoot(11, K(8)), 'B'); // a single note
});

