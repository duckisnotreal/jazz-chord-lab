import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arrange } from '../src/arrange/arrange.js';
import { easyVersion } from '../src/arrange/easy.js';
import { moveNotes, SHIFTS, transpose } from '../src/arrange/transpose.js';
import { engrave } from '../src/export/engrave.js';
import { toMusicXML } from '../src/export/musicxml.js';
import { pc, shortKey } from '../src/music/theory.js';
import { beatNet, handsNet } from './beat-net-helper.js';
import { chordNet } from './chord-net-helper.js';
import { checkScore } from './helpers.js';

const { notes: canon } = JSON.parse(readFileSync(new URL('../vendor/example/canon.json', import.meta.url), 'utf8'));
const arr = arrange(canon, { net: chordNet(), beatNet: beatNet(), handsNet: handsNet(), heard: canon });
const names = (x, n = 8) => x.chords.slice(0, n).map((s) => s.chord.symbol).join(' ');

test('SHIFTS: every key once, by the shorter way', () => {
  assert.deepEqual([...new Set(SHIFTS.map(pc))].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.ok(SHIFTS.every((by, i) => Math.abs(by) <= 6 && (!i || by === SHIFTS[i - 1] - 1)));
});

test('transpose: the chords have the names of the new key', () => {
  assert.equal(transpose(arr, 0), arr);
  assert.equal(names(arr), 'D A Bm F#m G D G A');
  assert.equal(names(transpose(arr, 2)), 'E B C#m G#m A E A B');
  assert.equal(names(transpose(arr, -2)), 'C G Am Em F C F G');
  assert.equal(names(transpose(arr, 1)), 'Eb Bb Cm Gm Ab Eb Ab Bb');
  assert.equal(names(transpose(arr, -1)), 'Db Ab Bbm Fm Gb Db Gb Ab');
  assert.equal(names(transpose(arr, 4)), 'Gb Db Ebm Bbm Cb Gb Cb Db');
});

test('transpose: every note moves, in the same hand and at the same time, and the rhythm on the sheet stays', () => {
  const own = engrave(arr);
  const rhythm = (x) => Object.entries(x.voices).map(([voice, events]) => [voice, events.map((e) => [e.startDiv, e.durDiv, e.notes.length, e.grace?.length ?? 0, e.roll])]);
  for (const by of SHIFTS) {
    const moved = transpose(arr, by);
    for (const part of ['melody', 'voicing', 'bass']) {
      assert.deepEqual(moved[part].map((x) => x.midi - by), arr[part].map((x) => x.midi));
      assert.deepEqual(moved[part].map(({ midi, ...rest }) => rest), arr[part].map(({ midi, ...rest }) => rest));
    }
    moved.chords.forEach(({ chord, notes, start, end }, i) => {
      const was = arr.chords[i];
      assert.deepEqual([start, end, chord.quality], [was.start, was.end, was.chord.quality]);
      assert.equal(chord.root, pc(was.chord.root + by));
      assert.deepEqual(chord.tones, was.chord.tones.map((p) => pc(p + by)));
      assert.deepEqual(notes.map((x) => x.midi - by), was.notes.map((x) => x.midi));
    });
    const written = engrave(moved);
    assert.deepEqual(rhythm(written), rhythm(own), `${by}`);
    checkScore(toMusicXML(moved));
    checkScore(toMusicXML(easyVersion(moved)));
  }
});

test('transpose: the signature and the name of each key', () => {
  const fifths = (by) => Number(/<fifths>(-?\d+)/.exec(toMusicXML(transpose(arr, by)))[1]);
  assert.deepEqual([...SHIFTS].reverse().map((by) => [shortKey(transpose(arr, by).key), fifths(by)]), [
    ['A', 3], ['Bb', -2], ['B', 5], ['C', 0], ['Db', -5], ['D', 2], ['Eb', -3], ['E', 4], ['F', -1], ['Gb', -6], ['G', 1], ['Ab', -4],
  ]);
  const minor = { ...arr, key: { tonic: 9, mode: 'minor' }, keys: undefined };
  assert.deepEqual([...SHIFTS].reverse().map((by) => shortKey(transpose(minor, by).key)), ['Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm', 'Cm', 'C#m', 'Dm', 'Ebm']);
});

test('transpose: there and back is the song as it was', () => {
  for (const by of SHIFTS) {
    const back = transpose(transpose(arr, by), -by);
    assert.equal(names(back, 99), names(arr, 99), `${by}`);
    for (const part of ['melody', 'voicing', 'bass']) assert.deepEqual(back[part], arr[part]);
    assert.equal(back.split, arr.split);
  }
});

test('transpose: basses under a chord, a song that changes its key, and a place without a chord', () => {
  const at = (start, symbol, root, quality, tones, bass = null) => ({ start, end: start + 2, notes: [], unsure: false, chord: { symbol, root, quality, bass, tones, score: 1 }, candidates: [] });
  const song = {
    bpm: 120, beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], split: 60, melody: [], voicing: [], bass: [],
    key: { tonic: 5, mode: 'major' },
    keys: [{ start: 0, key: { tonic: 5, mode: 'major' } }, { start: 4, key: { tonic: 6, mode: 'major', sharps: true } }],
    chords: [at(0, 'F/A', 5, '', [5, 9, 0], 9), at(2, '', 0, '', []), at(4, 'F#maj7', 6, 'maj7', [6, 10, 1, 5]), at(6, 'C#7', 1, '7', [1, 5, 8, 11])],
  };
  const up = transpose(song, 2);
  assert.equal(names(up), 'G/B  Abmaj7 Eb7');
  assert.deepEqual(up.keys.map((k) => [k.start, shortKey(k.key)]), [[0, 'G'], [4, 'Ab']]);
  assert.equal(names(transpose(song, -5)), 'C/E  Dbmaj7 Ab7');
  assert.equal(transpose(song, 1).keys[0].key.sharps, undefined, 'Gb, as charts have it');
});

test('moveNotes: what the piano does not have sounds an octave nearer', () => {
  const at = (...list) => list.map((midi) => ({ midi, start: 0 }));
  assert.deepEqual(moveNotes(at(21, 24, 26, 60, 103), -5), at(28, 31, 21, 55, 98));
  assert.deepEqual(moveNotes(at(21, 60, 102, 103, 108), 6), at(27, 66, 108, 97, 102));
  const same = at(60);
  assert.equal(moveNotes(same, 0), same);
});
