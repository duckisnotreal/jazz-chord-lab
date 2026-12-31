import test from 'node:test';
import assert from 'node:assert/strict';
import { chordOf } from '../src/music/chords.js';
import { together } from '../src/ui/keys-below.js';

test('a chord under the fingers has a name when every key belongs to it', () => {
  const named = {
    C: [60, 64, 67], 'C/E': [52, 60, 67], 'C/G': [55, 60, 64], Cmaj7: [60, 64, 67, 71], Dm7: [62, 65, 69, 72], Am7: [57, 60, 64, 67], C6: [60, 64, 67, 69],
    C7: [60, 64, 70], Em7b5: [64, 67, 70, 74], C9: [60, 64, 67, 70, 74], Cadd9: [60, 64, 67, 74], Csus4: [60, 65, 67], Ab: [56, 60, 63], Db: [61, 65, 68], Fmaj9: [53, 57, 60, 64, 67],
  };
  for (const [symbol, midis] of Object.entries(named)) assert.equal(chordOf(midis), symbol);
  assert.equal(chordOf([72, 67, 64, 60]), 'C', 'in any order, and with a key twice');
});

test('keys that make no chord get no name', () => {
  for (const midis of [[], [60], [60, 64], [60, 72, 84], [60, 61, 62], [60, 61, 64, 65, 67]]) assert.equal(chordOf(midis), '');
});

test('keys that follow each other soon make one chord', () => {
  const at = (midi, seconds) => ({ midi, at: seconds * 1000 });
  assert.deepEqual(together([at(60, 0), at(64, 0.5), at(67, 1)], 1000), [67, 64, 60]);
  assert.deepEqual(together([at(50, 0), at(60, 5), at(64, 5.5)], 5500), [64, 60], 'after a pause a new one begins');
  assert.deepEqual(together([at(60, 0)], 9000), []);
  assert.deepEqual(together([], 0), []);
});
