import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyAt, keyChanges, spellChord } from '../src/music/key-changes.js';
import { chordTones, parseSymbol } from '../src/music/chords.js';
import { toMusicXML } from '../src/export/musicxml.js';

const C = { tonic: 0, mode: 'major' };
/** Chords of two seconds each. */
const spans = (text, from = 0) =>
  text.split(' ').map((symbol, i) => {
    const { root, quality } = parseSymbol(symbol);
    return { start: from + 2 * i, end: from + 2 * i + 2, notes: [], chord: { symbol, root, quality, bass: null, tones: chordTones(symbol) } };
  });
const inC = 'C Am7 Dm7 G7 C Am7 Dm7 G7 Em7 Am7 Dm7 G7';
const inDb = 'Db Bbm7 Ebm7 Ab7 Db Bbm7 Ebm7 Ab7 Fm7 Bbm7 Ebm7 Ab7 Db';

test('keyChanges: a last chorus half a step up', () => {
  const keys = keyChanges([], [...spans(inC), ...spans(inDb, 24)], C);
  assert.deepEqual(keys, [{ start: 0, key: C }, { start: 24, key: { tonic: 1, mode: 'major' } }]);
});

test('keyChanges: borrowed chords and dominants of other chords change nothing', () => {
  assert.equal(keyChanges([], spans('C A7 Dm7 G7 C E7 Am7 D7 Dm7 G7 C C7 F Fm6 C A7 D7 G7 C'), C).length, 1);
});

test('keyChanges: the bridge of a jazz tune comes home again', () => {
  const bridge = spans('Ebm7 Ab7 Db Bbm7 Ebm7 Ab7 Db Db', 24);
  assert.equal(keyChanges([], [...spans(inC), ...bridge, ...spans(inC, 40)], C).length, 1);
});

test('keyChanges: the relative minor has the same signature', () => {
  assert.equal(keyChanges([], [...spans(inC), ...spans('Am7 Dm7 E7 Am7 Am7 Dm7 E7 Am7 Am7 Dm7 E7 Am7', 24)], C).length, 1);
});

test('spellChord: the names of the key', () => {
  const [seven, slash] = ['Ab7', 'E'].map((s) => spans(s)[0].chord);
  assert.equal(spellChord(seven, { tonic: 1, mode: 'major' }).symbol, 'Ab7');
  assert.equal(spellChord({ ...slash, bass: 8 }, { tonic: 4, mode: 'major' }).symbol, 'E/G#');
  assert.equal(spellChord({ ...seven, symbol: 'G#7' }, { tonic: 1, mode: 'major' }).symbol, 'Ab7');
});

test('the sheet changes its key signature at the bar where the new key starts', () => {
  const chords = [...spans(inC), ...spans(inDb, 24)];
  const keys = keyChanges([], chords, C);
  const note = (s) => ({ start: s.start, end: s.end, midi: 60 + s.chord.root, amp: 0.7 });
  const arr = { bpm: 120, beats: Array.from({ length: 101 }, (_, i) => i / 2), key: C, keys, split: 60, chords, melody: chords.map(note), voicing: [], bass: [] };
  const bars = toMusicXML(arr).split('<measure ').slice(1);
  assert.match(bars[0], /<fifths>0</);
  assert.deepEqual(bars.flatMap((b, i) => (i && b.includes('<fifths>') ? [i] : [])), [12]);
  assert.match(bars[12], /<fifths>-5</);
  assert.match(bars[13], /<step>B<\/step><alter>-1</);
  assert.deepEqual(keyAt(arr, 23.9), C);
  assert.equal(keyAt(arr, 24).tonic, 1);
});
