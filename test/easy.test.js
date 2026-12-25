import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arrange } from '../src/arrange/arrange.js';
import { easyVersion, handful } from '../src/arrange/easy.js';
import { engrave } from '../src/export/engrave.js';
import { toMusicXML } from '../src/export/musicxml.js';
import { CHORD_TYPES, chordTones } from '../src/music/chords.js';
import { beatNet, handsNet } from './beat-net-helper.js';
import { chordNet } from './chord-net-helper.js';

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

test('handful: every chord fits one hand, with its bass at the bottom and what makes it that chord', () => {
  assert.deepEqual(handful('C'), [48, 52, 55]);
  assert.deepEqual(handful('Dm7'), [50, 53, 60]);
  assert.deepEqual(handful('Bm7b5'), [47, 50, 53, 57]);
  assert.deepEqual(handful('Gsus4'), [55, 60, 62]);
  assert.deepEqual(handful('C7/E').slice(0, 1), [52]);
  assert.deepEqual(handful(''), []);
  for (const { quality } of CHORD_TYPES) {
    for (const [root, name] of NAMES.entries()) {
      for (const bass of ['', '/' + NAMES[(root + 4) % 12], '/' + NAMES[(root + 7) % 12]]) {
        const symbol = name + quality + bass;
        const notes = handful(symbol);
        assert.ok(notes.length >= 2 && notes.length <= 4, `${symbol}: ${notes}`);
        assert.ok(notes.at(-1) - notes[0] <= 12, `${symbol}: ${notes}`);
        assert.equal(notes[0] % 12, bass ? NAMES.indexOf(bass.slice(1)) : root, symbol);
        assert.ok(notes.every((m) => chordTones(symbol).includes(m % 12)), `${symbol}: ${notes}`);
        assert.ok(notes.every((m, i) => !i || m > notes[i - 1]), symbol);
      }
    }
  }
});

test('handful: stays under a low tune', () => {
  for (const ceiling of [70, 62, 57, 52]) assert.ok(Math.max(...handful('Fmaj7', ceiling)) < ceiling, `${ceiling}: ${handful('Fmaj7', ceiling)}`);
});

test('easyVersion: the tune alone over simple chords, in the same bars', () => {
  const { notes } = JSON.parse(readFileSync(new URL('../vendor/example/canon.json', import.meta.url), 'utf8'));
  const arr = arrange(notes, { net: chordNet(), beatNet: beatNet(), handsNet: handsNet(), heard: notes });
  const easy = easyVersion(arr);
  const [full, plain] = [engrave(arr), engrave(easy)];
  assert.equal(plain.measures, full.measures);
  assert.deepEqual(plain.chords.map((c) => c.div), full.chords.map((c) => c.div));
  assert.ok(plain.voices[1].every((e) => e.notes.length === 1 && !e.grace));
  assert.equal(plain.voices[2].length + plain.voices[6].length, 0, 'one voice in each hand');
  assert.ok(plain.voices[5].every((e) => e.startDiv % 24 === 0 && e.notes.length === 3));
  assert.equal(plain.voices[5].filter((e) => e.startDiv >= 16 * 48).length, 1, 'the last chord is held');
  assert.ok(easy.melody.length > 0.9 * arr.melody.length && easy.melody.length <= arr.melody.length);
  const top = plain.voices[1].map((e) => e.startDiv);
  assert.ok(full.tune.filter((e) => top.includes(e.startDiv)).length > 0.95 * top.length, 'where the notes stand in the full sheet');
  const xml = toMusicXML(easy);
  assert.ok(!xml.includes('<arpeggiate') && !xml.includes('<grace') && !xml.includes('con Ped.'));
});

test('easyVersion: very fast notes are thinned out, the strong ones stay', () => {
  const beat = 1; // s
  const tune = Array.from({ length: 8 }, (_, b) => Array.from({ length: b === 4 ? 8 : 2 }, (_, i, all = b === 4 ? 8 : 2) => ({ midi: 72 + ((b + i) % 5), start: b + i / all, end: b + (i + 0.95) / all, amp: 0.8 }))).flat();
  const bass = Array.from({ length: 8 }, (_, b) => ({ midi: 48, start: b, end: b + 0.9, amp: 0.6 }));
  const arr = { ...arrange([...tune, ...bass], { bpm: 60 / beat }), beats: Array.from({ length: 9 }, (_, i) => i), bpm: 60, bar: { perBar: 4, first: 0 } };
  const starts = easyVersion(arr).melody.map((x) => x.start).filter((t) => t >= 4 && t < 5);
  assert.ok(engrave(arr).tune.length > 20, 'eight notes in a beat are in the full sheet');
  assert.deepEqual(starts.map((t) => Math.round(t * 100) / 100), [4, 4.25, 4.5, 4.75]);
});
