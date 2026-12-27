import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bassLine, hasBass } from '../src/hear/bass.js';
import { linePart, moveLine } from '../src/arrange/line-part.js';
import { lineToMidi, lineToMusicXML } from '../src/export/line-sheet.js';
import { engrave } from '../src/export/engrave.js';
import { playedMidi } from '../src/export/midi.js';
import { bassLineOf } from '../src/audio/bassist.js';

const SR = 22050;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
/** Plucked tones with two overtones. */
const plucked = (notes, seconds) => {
  const out = new Float32Array(seconds * SR);
  for (const { midi, start, end, amp = 0.3 } of notes) {
    for (let i = Math.round(start * SR); i < Math.round(end * SR); i++) {
      const t = i / SR - start;
      for (let k = 1; k <= 3; k++) out[i] += (amp / k) * Math.exp(-2 * t) * Math.min(1, t / 0.005) * Math.sin(2 * Math.PI * k * hz(midi) * t);
    }
  }
  return out;
};
const note = (midi, start, end, amp = 0.5) => ({ midi, start, end, amp });

test('bassLine: one strong line, without overtones, echoes and what is hardly there', () => {
  const played = [note(36, 0.5, 1.4), note(43, 1.5, 2.4), note(41, 2.5, 3.4)];
  const pcm = plucked(played, 4);
  const heard = [...played, note(48, 0.51, 1.2), note(55, 1.52, 2), note(50, 3, 3.3), note(24, 2.5, 3), note(70, 0.5, 1), note(43, 2.2, 2.22)];
  assert.deepEqual(bassLine(heard, pcm).map((x) => x.midi), [36, 43, 41]);
  assert.deepEqual(bassLine([], pcm), []);
  const line = bassLine([note(36, 0.5, 2), note(43, 1.5, 2.4)], pcm);
  assert.equal(line[0].end, 1.5, 'a bass plays one note at a time');
});

test('hasBass: whether most of what is low is left', () => {
  const bass = plucked([note(36, 0, 2)], 2);
  const piano = plucked([note(60, 0, 2), note(48, 0, 2)], 2);
  const both = bass.map((v, i) => v + piano[i]);
  assert.ok(hasBass(both, bass));
  assert.ok(!hasBass(both, bass.map((v) => v * 0.7)));
  assert.ok(hasBass(both, bass.map((v) => v * 0.7), 'large') && !hasBass(both, bass.map((v) => v * 0.1), 'large'), 'the large network makes fewer mistakes');
});

const chord = (start, end, root, symbol) => ({ start, end, notes: [], chord: { symbol, root, quality: '', bass: null, tones: [root], score: 1 }, unsure: false });
const song = {
  bpm: 120, beats: Array.from({ length: 17 }, (_, i) => i / 2), bar: { perBar: 4, first: 0 }, key: { tonic: 0, mode: 'major', score: 1 }, split: 60,
  chords: [chord(0, 2, 0, 'C'), chord(2, 4, 5, 'F'), chord(4, 8, 0, 'C')],
  melody: Array.from({ length: 16 }, (_, i) => note(72 + (i % 3), i / 2, i / 2 + 0.4)), voicing: [], bass: [note(48, 0, 2), note(41, 2, 4), note(48, 4, 8)],
};
const line = [note(36, 0.01, 0.95), note(43, 1, 1.4), note(41, 2, 3.9), note(36, 4, 4.45), note(35, 4.75, 4.98), note(36, 5, 6)];

test('linePart, bass: the bars of the sheet, and only the bass', () => {
  const part = linePart('bass', song, line);
  const [sheet, bass] = [engrave(song), engrave(part)];
  assert.equal(bass.measures, sheet.measures);
  assert.equal(bass.shift + 0, sheet.shift + 0);
  assert.equal(bass.seconds(sheet.measure), sheet.seconds(sheet.measure));
  assert.deepEqual(bass.voices[5].map((e) => [e.startDiv, e.notes[0].midi]), [[0, 36], [24, 43], [48, 41], [96, 36], [114, 35], [120, 36]]);
  assert.equal(bass.voices[1].length + bass.voices[2].length + bass.voices[6].length, 0);
  assert.equal(bass.voices[5][0].durDiv, 24, 'a short gap is no rest');
});

test('linePart, bass: what begins before the sheet gets a bar of its own', () => {
  const later = { ...song, chords: song.chords.slice(1), melody: song.melody.slice(4), bass: song.bass.slice(1) };
  const part = engrave(linePart('bass', later, line));
  assert.equal(part.measures, engrave(later).measures + 1);
  assert.equal(part.voices[5][0].startDiv, 0);
});

test('moveLine: a line that was on the strings stays on them', () => {
  assert.deepEqual(moveLine('bass', [note(28, 0, 1), note(40, 1, 2), note(26, 2, 3)], -2).map((x) => x.midi), [38, 38, 24]);
  assert.equal(moveLine('bass', line, 0), line);
});

test('lineToMusicXML and lineToMidi: one staff, an octave higher on paper, with the chords', () => {
  const part = linePart('bass', song, line);
  const xml = lineToMusicXML(part, { title: 'Test (bass)' });
  assert.match(xml, /<octave-change>-1<\/octave-change>/);
  assert.match(xml, /<sign>F<\/sign>/);
  assert.ok(!xml.includes('<staves>') && !xml.includes('<staff>2</staff>'));
  assert.equal((xml.match(/<harmony/g) ?? []).length, 3);
  assert.equal((xml.match(/<measure /g) ?? []).length, engrave(part).measures);
  assert.match(xml, /<step>C<\/step><octave>3<\/octave>/, 'C2 is written as C3');
  for (const [, bar] of xml.matchAll(/<measure [^>]*>(.*?)<\/measure>/gs)) assert.equal([...bar.matchAll(/<note>(?:(?!<\/note>).)*?<duration>(\d+)/gs)].reduce((sum, m) => sum + Number(m[1]), 0), 48);
  const midi = Buffer.from(lineToMidi(part));
  assert.ok(midi.includes(Buffer.from([0xc0, 32])) && midi.includes(Buffer.from([0x90, 36])));
  assert.ok(Buffer.from(playedMidi(line, [], { name: 'Bass', program: 32 })).includes(Buffer.from([0xc0, 32])));
});

test('bassLineOf: times stay, loudness only hints', () => {
  const { strikes, by } = bassLineOf([note(36, 0, 1, 0.2), note(38, 1, 2, 0.8)], 1.01);
  assert.equal(by, 'bass');
  assert.deepEqual(strikes.map((x) => [x.start, x.until]), [[0, 1], [1, 2]]);
  assert.ok(strikes[0].touch >= 0.7 && strikes[1].touch <= 1.3 && strikes[0].touch < strikes[1].touch);
});
