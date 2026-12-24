import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyAt, keyChanges, mainKey, spellChord } from '../src/music/key-changes.js';
import { songForBand } from '../src/band/from-song.js';
import { arrangeBand } from '../src/band/parts.js';
import { bandToMusicXML } from '../src/band/score.js';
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

test('keyChanges: All the Things You Are keeps its four flats, also in one chorus', () => {
  const chart = 'Fm7 Bbm7 Eb7 Abmaj7 Dbmaj7 G7 Cmaj7 Cmaj7 Cm7 Fm7 Bb7 Ebmaj7 Abmaj7 D7 Gmaj7 Gmaj7 Am7 D7 Gmaj7 Gmaj7 F#m7b5 B7 Emaj7 C7#5 Fm7 Bbm7 Eb7 Abmaj7 Dbmaj7 Gb7 Cm7 Bdim7 Bbm7 Eb7 Abmaj7 Abmaj7';
  for (const bpm of [60, 100, 130, 170, 220]) {
    const bar = 240 / bpm;
    const chords = spans(chart).map((s, i) => ({ ...s, start: i * bar, end: (i + 1) * bar }));
    const keys = keyChanges([], chords, { tonic: 8, mode: 'major' }, { bpm });
    assert.deepEqual(keys, [{ start: 0, key: { tonic: 8, mode: 'major' } }], `at ${bpm}`);
  }
});

test('mainKey: the key of the longest part', () => {
  const [a, b] = [{ tonic: 0, mode: 'major' }, { tonic: 1, mode: 'major' }];
  assert.equal(mainKey([{ start: 0, key: a }, { start: 30, key: b }], 50), a);
  assert.equal(mainKey([{ start: 0, key: a }, { start: 30, key: b }], 80), b);
});

test('the band changes key with the song', () => {
  const chords = [...spans(inC), ...spans(inDb, 24)];
  const keys = keyChanges([], chords, C);
  const note = (s) => ({ start: s.start, end: s.end, midi: 60 + s.chord.root, amp: 0.7 });
  const arr = { bpm: 120, beats: Array.from({ length: 101 }, (_, i) => i / 2), key: C, keys, split: 60, chords, melody: chords.map(note), voicing: [], bass: [] };
  const { song } = songForBand(arr, 'Up');
  assert.deepEqual(song.keys.map((k) => [k.div / 48, k.key.tonic]), [[0, 0], [12, 1]]);
  const piano = bandToMusicXML(song, arrangeBand(song, { style: 'swing' })).split('<part ').at(-2).split('<measure ').slice(1);
  assert.deepEqual(piano.flatMap((b, i) => (b.includes('<fifths>') ? [[i, /<fifths>(-?\d)/.exec(b)[1]]] : [])), [[0, '0'], [12, '-5']]);
});

test('keyChanges: a slow song that goes back and forth between two keys, counted slow or fast', () => {
  const chord = (root, kind) => ({ symbol: kind ? 'Fm' : 'F', root, tones: kind === 'm' ? [root, (root + 3) % 12, (root + 7) % 12] : [root, (root + 4) % 12, (root + 7) % 12] });
  const flat = [[8, ''], [1, ''], [3, ''], [5, 'm']]; // Ab Db Eb Fm
  const plain = [[5, ''], [10, ''], [0, ''], [2, 'm']]; // F Bb C Dm
  const spans = [];
  for (const [seconds, chords] of [[100, flat], [52, plain], [34, flat], [120, plain]]) {
    const from = spans.at(-1)?.end ?? 0;
    for (let k = 0; k < seconds / 2; k++) spans.push({ start: from + 2 * k, end: from + 2 * k + 2, chord: chord(...chords[k % 4]) });
  }
  const notes = spans.flatMap((s) => s.chord.tones.map((p) => ({ start: s.start, end: s.end, midi: 60 + p, amp: 0.6 })));
  for (const bpm of [56, 112]) {
    const keys = keyChanges(notes, spans, { tonic: 8, mode: 'major' }, { bpm });
    assert.deepEqual(keys.map((k) => [k.start, k.key.tonic]), [[0, 8], [100, 5], [152, 8], [186, 5]], `at ${bpm}`);
  }
});

test('keyChanges: the last chorus a step up keeps its signature at half and at twice the tempo', () => {
  const tones = (root, minor) => [root, (root + (minor ? 3 : 4)) % 12, (root + 7) % 12];
  const spans = Array.from({ length: 52 }, (_, i) => {
    const [step, minor] = [[0, false], [9, true], [5, false], [7, false]][i % 4];
    const root = (step + (i >= 40 ? 2 : 0)) % 12;
    return { start: 2 * i, end: 2 * i + 2, chord: { symbol: minor ? 'Am' : 'C', root, tones: tones(root, minor) } };
  });
  const notes = spans.flatMap((s) => s.chord.tones.map((p) => ({ start: s.start, end: s.end, midi: 60 + p, amp: 0.6 })));
  for (const bpm of [60, 120, 240]) {
    const keys = keyChanges(notes, spans, { tonic: 0, mode: 'major' }, { bpm });
    // The chord before it fits both keys.
    assert.deepEqual(keys.map((k) => [k.start, k.key.tonic]), [[0, 0], [78, 2]], `at ${bpm}`);
  }
});
