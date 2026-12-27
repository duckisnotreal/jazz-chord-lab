import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterInJazz, afterInPop, afterInSong, keyAround, kindOf, passingChords } from '../src/music/chord-ideas.js';
import { MOVES } from '../src/music/chord-moves.js';
import { parseSymbol } from '../src/music/chords.js';
import { suggestVoicings } from '../src/music/voicings.js';

const C = { tonic: 0, mode: 'major' };
const Am = { tonic: 9, mode: 'minor' };
const Eb = { tonic: 3, mode: 'major' };
const names = (list) => list.map((x) => x.symbol);
const passing = (a, b, key) => passingChords(a, b, key).map((x) => x.chords.join(' '));

test('afterInPop: the chords that pop songs really go to, in the key', () => {
  assert.deepEqual(names(afterInPop('C', C)).slice(0, 3).sort(), ['Am', 'F', 'G']);
  assert.equal(afterInPop('Dm7', C)[0].symbol, 'G');
  assert.equal(afterInPop('Fm', Eb)[0].symbol, 'Bb', 'spelled as the key has it');
  assert.equal(names(afterInPop('Bm7b5', Am))[0][0], 'E', 'the two of a minor key goes to its five');
  for (const all of Object.values(MOVES)) for (const list of Object.values(all)) assert.ok(list.length && list.reduce((sum, [, share]) => sum + share, 0) <= 102 && list.every((x, i) => !i || x[1] <= list[i - 1][1]));
});

test('afterInSong: counted in the song that was chosen', () => {
  assert.deepEqual(afterInSong(['C', 'Am', 'F', 'G', 'C', 'C', 'Am', 'C', 'F'], 'C'), [{ symbol: 'Am', times: 2 }, { symbol: 'F', times: 1 }]);
  assert.deepEqual(afterInSong(['C', 'G'], 'G'), []);
});

test('afterInJazz: two-five-one, the tritone substitute and the back door', () => {
  assert.deepEqual(names(afterInJazz('Dm7', C)).slice(0, 2), ['G7', 'Db7']);
  assert.deepEqual(names(afterInJazz('G7', C)), ['Cmaj7', 'C7', 'Gbmaj7']);
  assert.equal(names(afterInJazz('E7', Am))[0], 'Am7');
  assert.deepEqual(names(afterInJazz('F', C)), ['Fm6', 'Bb7', 'Em7']);
  assert.deepEqual(names(afterInJazz('Bm7b5', Am)), ['E7b9', 'Cm7']);
});

test('passingChords: what a teacher would show between two chords', () => {
  const toAm = passing('C', 'Am', C);
  for (const x of ['G/B', 'E7', 'Bm7b5 E7b9', 'G#dim7', 'Bb7']) assert.ok(toAm.includes(x), `C to Am: ${x} in ${toAm}`);
  assert.ok(passing('C', 'Dm7', C).includes('C#dim7'));
  assert.ok(passing('C', 'Em', C).includes('Dm'));
  assert.ok(passing('Am', 'F', C).includes('Am/G'));
  assert.equal(passing('C', 'F', C)[0], 'C7', 'the first chord is the five already');
  assert.ok(!passing('C', 'F', C).includes('C'));
  assert.ok(passing('F', 'C', C).includes('Fm7 Bb7') && passing('F', 'C', C).includes('Fm6'), 'ways home');
  assert.ok(!passing('F', 'C', { tonic: 5, mode: 'major' }).includes('Fm7 Bb7'), 'C is not home there');
  assert.equal(new Set(toAm).size, toAm.length);
});

test('every suggestion can be read, has a voicing and is not a chord that is there already', () => {
  const roots = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B', 'C#', 'G#'];
  for (const a of roots) {
    for (const q of ['', 'm', '7', 'maj7', 'm7b5', 'dim7', 'sus4', '13', 'aug']) {
      const from = a + q;
      const key = keyAround(from);
      for (const { symbol } of [...afterInPop(from, key), ...afterInJazz(from, key)]) assert.ok(suggestVoicings(symbol).length, `${from}: ${symbol}`);
      for (const b of roots) {
        for (const to of [b, `${b}m7`]) {
          for (const { chords, why } of passingChords(from, to, key)) {
            assert.ok(why && chords.every((x) => parseSymbol(x) && suggestVoicings(x).length), `${from} to ${to}: ${chords}`);
            assert.ok(!chords.includes(to) && chords[0] !== from);
          }
        }
      }
    }
  }
});

test('keyAround and kindOf: a chord alone', () => {
  assert.deepEqual(keyAround('G7'), C);
  assert.deepEqual(keyAround('Am7'), Am);
  assert.deepEqual(keyAround('C'), C);
  assert.deepEqual(['', 'm7', '9', 'm7b5', 'dim7', '7sus4', 'sus4', '69'].map(kindOf), ['maj', 'min', 'dom', 'dim', 'dim', 'dom', 'maj', 'maj']);
});
