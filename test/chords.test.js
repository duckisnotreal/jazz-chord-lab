import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHORD_TYPES, pcWeights, nameChord, chordTones, parseSymbol } from '../src/music/chords.js';
import { chord, n } from './helpers.js';

const sym = (midis, key) => nameChord(chord(midis), key).best.symbol;
const BB_MAJOR = { tonic: 10, mode: 'major', score: 1 };

test('dictionary has the jazz qualities with intervals and required tones', () => {
  const byQ = Object.fromEntries(CHORD_TYPES.map((t) => [t.quality, t]));
  assert.equal(CHORD_TYPES.length, 38);
  assert.deepEqual(byQ['add9'].intervals, [0, 4, 7, 2]);
  assert.deepEqual(byQ['maj13'].intervals, [0, 4, 7, 11, 2, 9]);
  assert.deepEqual(byQ['m13'].intervals, [0, 3, 7, 10, 2, 9]);
  assert.deepEqual(byQ['9sus4'].intervals, [0, 5, 7, 10, 2]);
  assert.deepEqual(byQ['7#5'].intervals, [0, 4, 8, 10]);
  assert.deepEqual(byQ['maj7#5'].intervals, [0, 4, 8, 11]);
  assert.deepEqual(byQ['9#11'].intervals, [0, 4, 7, 10, 2, 6]);
  assert.deepEqual(byQ['13#11'].intervals, [0, 4, 7, 10, 2, 6, 9]);
  assert.deepEqual(byQ['13b9'].intervals, [0, 4, 7, 10, 1, 9]);
  assert.deepEqual(byQ['add9'].required, [4]);
  assert.deepEqual(byQ['9sus4'].required, [5, 10]);
  assert.deepEqual(byQ['m11'].intervals, [0, 3, 7, 10, 2, 5]);
  assert.deepEqual(byQ['7alt'].intervals, [0, 4, 10, 1, 3, 8]);
  assert.deepEqual(byQ[''].required, [4]);
  assert.deepEqual(byQ['m7'].required, [3, 10]);
  assert.deepEqual(byQ['13'].required, [4, 10]);
  assert.deepEqual(byQ['7sus4'].required, [5, 10]);
  assert.deepEqual(byQ['69'].required, [4, 9]);
  assert.deepEqual(byQ['dim7'].required, [3, 9]);
});

test('pcWeights: duration x amp, normalised to max 1', () => {
  const w = pcWeights([n(60, 0, 2, 1), n(72, 0, 1, 1), n(67, 0, 1, 0.5)]);
  assert.equal(w.length, 12);
  assert.equal(w[0], 1);
  assert.equal(w[7], 0.5 / 3);
  assert.equal(w[1], 0);
  assert.deepEqual(pcWeights([]), new Array(12).fill(0));
});

test('D2 F3 A3 C4 E4 G4 -> Dm11', () => {
  assert.equal(sym([38, 53, 57, 60, 64, 67]), 'Dm11');
});

test('G2 F3 B3 E4 A4 -> G13', () => {
  assert.equal(sym([43, 53, 59, 64, 69]), 'G13');
});

test('G2 B3 F4 Ab4 -> G7b9, unchanged in Bb major', () => {
  assert.equal(sym([43, 59, 65, 68]), 'G7b9');
  assert.equal(sym([43, 59, 65, 68], BB_MAJOR), 'G7b9');
});

test('C3 E4 G4 B4 D5 -> Cmaj9', () => {
  assert.equal(sym([48, 64, 67, 71, 74]), 'Cmaj9');
});

test('A2 C4 F4 -> F/A', () => {
  const { best } = nameChord(chord([45, 60, 65]));
  assert.equal(best.symbol, 'F/A');
  assert.equal(best.root, 5);
  assert.equal(best.quality, '');
  assert.equal(best.bass, 9);
});

test('Bb2 D4 Ab4 in Bb -> Bb7 (not A#7)', () => {
  assert.equal(sym([46, 62, 68], BB_MAJOR), 'Bb7');
});

test('rootless E4 G4 B4 D5 -> Cmaj9 or Em7 in the top 2', () => {
  const { candidates } = nameChord(chord([64, 67, 71, 74]));
  const top2 = candidates.slice(0, 2).map((c) => c.symbol);
  assert.ok(top2.includes('Cmaj9') || top2.includes('Em7'), top2.join(','));
});

test('C3 E3 G3 stays a triad: C', () => {
  assert.equal(sym([48, 52, 55]), 'C');
});

test('nameChord([]) -> empty best, no throw', () => {
  const r = nameChord([]);
  assert.equal(r.best.symbol, '');
  assert.equal(r.best.score, 0);
  assert.deepEqual(r.candidates, []);
});

test('candidates: at most 5, sorted by score desc, ChordGuess shape', () => {
  const { best, candidates } = nameChord(chord([38, 53, 57, 60, 64, 67]));
  assert.ok(candidates.length <= 5 && candidates.length > 1);
  assert.equal(candidates[0], best);
  for (let i = 1; i < candidates.length; i++) assert.ok(candidates[i - 1].score >= candidates[i].score);
  assert.equal(best.root, 2);
  assert.equal(best.quality, 'm11');
  assert.equal(best.bass, null);
  assert.deepEqual(best.tones, [2, 5, 9, 0, 4, 7]);
  assert.equal(typeof best.score, 'number');
});

test('C major spells the chord root with default names (Bb, not A#)', () => {
  assert.equal(sym([46, 62, 68], { tonic: 0, mode: 'major', score: 1 }), 'Bb7');
});

test('chordTones parses symbols', () => {
  assert.deepEqual(chordTones('Dm11'), [2, 5, 9, 0, 4, 7]);
  assert.deepEqual(chordTones('Bb7'), [10, 2, 5, 8]);
  assert.deepEqual(chordTones('F#m7b5'), [6, 9, 0, 4]);
  assert.deepEqual(chordTones('G7b9'), [7, 11, 2, 5, 8]);
  assert.deepEqual(chordTones('F/A'), [5, 9, 0]);
  assert.deepEqual(chordTones('C/D'), [0, 4, 7, 2]);
  assert.deepEqual(chordTones('Ebmaj7/Bb'), [3, 7, 10, 2]);
  assert.deepEqual(chordTones('C'), [0, 4, 7]);
  assert.deepEqual(chordTones(''), []);
  assert.deepEqual(chordTones('H7'), []);
});

test('parseSymbol splits root, quality and slash bass', () => {
  assert.deepEqual(parseSymbol('F/A'), { root: 5, quality: '', bass: 9 });
  assert.deepEqual(parseSymbol('Bb7b9'), { root: 10, quality: '7b9', bass: null });
  assert.deepEqual(parseSymbol('F#m7b5/C'), { root: 6, quality: 'm7b5', bass: 0 });
  assert.equal(parseSymbol(''), null);
  assert.equal(parseSymbol('Cxyz'), null);
  assert.equal(parseSymbol('H7'), null);
});

// A candidate whose root is absent must not come close to one whose root is the sustained bass.
for (const [midis, want, absent] of [
  [[36, 64, 67, 71, 76], 'Cmaj7', 'Am9/C'],
  [[36, 64, 67, 71, 74, 76], 'Cmaj9', 'Am11/C'],
]) {
  test(`C2 + ${midis.slice(1).join(' ')} -> ${want}, ${absent} well behind`, () => {
    const { best, candidates } = nameChord(chord(midis), { tonic: 4, mode: 'minor', score: 1 });
    assert.equal(best.symbol, want);
    const rival = candidates.find((c) => c.symbol === absent);
    // more than any transition bonus (fifth fall + both diatonic = 0.5)
    if (rival) assert.ok(best.score - rival.score > 0.6, `${best.score} vs ${rival.score}`);
  });
}

// ---- common textures (final review C2) ----

test('Cmaj13 (C2 | E3 B3 D4 A4) is Cmaj13, not D13/C', () => {
  assert.equal(sym([36, 52, 59, 62, 69]), 'Cmaj13');
});

test('C triad + D on top -> C or Cadd9, not D13sus4/C', () => {
  assert.match(sym([36, 52, 55, 60, 74], { tonic: 0, mode: 'major', score: 1 }), /^C(add9)?$/);
});

test('Cmaj7 + A on top -> a C major-seventh or sixth chord, not Am9/C', () => {
  const best = nameChord(chord([36, 52, 55, 59, 69]), { tonic: 0, mode: 'major', score: 1 }).best;
  assert.equal(best.root, 0);
  assert.match(best.quality, /^(maj7|maj9|maj13|6|69)$/);
});

test('new jazz qualities are named: 9sus4, 13b9, 7#5, maj7#5, m13, 9#11', () => {
  assert.equal(sym([36, 58, 62, 65]), 'C9sus4'); // Bb/C
  assert.equal(sym([43, 53, 59, 64, 68]), 'G13b9');
  assert.equal(sym([36, 52, 56, 58]), 'C7#5');
  assert.equal(sym([36, 52, 56, 59]), 'Cmaj7#5');
  assert.equal(sym([38, 53, 60, 64, 71]), 'Dm13');
  assert.equal(sym([36, 52, 58, 62, 66]), 'C9#11');
});

test('a faint pitch class (under 15% of the strongest) neither adds a tension nor counts as foreign', () => {
  // C triad held 2 s, a D passing by for 0.1 s at low amp
  const notes = [...chord([36, 52, 55, 60], 0, 2, 0.5), n(74, 0.5, 0.1, 0.5)];
  assert.equal(nameChord(notes).best.symbol, 'C');
});

test('chord symbols: chromatic roots are flat in sharp keys, slash basses follow the chord', () => {
  assert.match(sym([39, 55, 58, 62], { tonic: 7, mode: 'major', score: 1 }), /^Ebmaj7$/);
  assert.equal(sym([46, 62, 68], { tonic: 2, mode: 'major', score: 1 }), 'Bb7');
  assert.equal(sym([49, 57, 64, 67], { tonic: 0, mode: 'major', score: 1 }), 'A7/C#');
});
