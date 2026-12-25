import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handsOf } from '../src/arrange/hands.js';
import { parts } from '../src/arrange/parts.js';
import { crushedIn, rolledChords, rollsIn } from '../src/arrange/rolls.js';
import { sheetNotes } from '../src/audio/sheet-player.js';
import { engrave } from '../src/export/engrave.js';
import { toMusicXML } from '../src/export/musicxml.js';
import { n } from './helpers.js';

/** Notes struck one after the other, held until the same time. */
const rolled = (ms, start, step, end) => ms.map((m, i) => n(m, start + i * step, end - start - i * step));
const midis = (notes) => notes.map((x) => x.midi);
const groups = (rolls) => [...new Set(rolls.values())].map((r) => midis(r.notes));

test('rollsIn: held notes from the bottom up are one chord', () => {
  assert.deepEqual(groups(rollsIn(rolled([60, 63, 68], 1, 0.06, 2))), [[60, 63, 68]]);
  assert.deepEqual(groups(rollsIn(rolled([60, 63, 68], 1, 0.085, 2))), [[60, 63, 68]], 'slowly');
  assert.deepEqual(groups(rollsIn(rolled([60, 68], 1, 0.05, 2))), [[60, 68]]);
  assert.deepEqual(groups(rollsIn(rolled([60, 68], 1, 0.085, 2))), [], 'two notes are only a chord when they are close');
  assert.deepEqual(groups(rollsIn([...rolled([68, 63, 60], 1, 0.06, 2), n(72, 2.5, 1)])), [], 'downwards');
  assert.deepEqual(groups(rollsIn(rolled([60, 62, 64, 65], 1, 0.06, 2))), [], 'a scale');
  assert.deepEqual(groups(rollsIn([60, 64, 67, 72].map((m, i) => n(m, 1 + i * 0.08, 0.1)))), [], 'a run: each note is let go');
  assert.deepEqual(groups(rollsIn([...rolled([48, 55, 64], 1, 0.05, 2), n(72, 1.18, 0.1)])), [[48, 55, 64]], 'what comes after it is not held');
  assert.equal(rollsIn([]).size, 0);
});

test('rolledChords: from the left hand on to the right', () => {
  const [a, b, c, d] = rolled([32, 44, 58, 60], 1, 0.05, 2);
  assert.deepEqual(groups(rolledChords([a, b], [c, d])), [[32, 44, 58, 60]]);
  const tune = n(79, 1, 1); // struck with the first note of the left hand
  assert.deepEqual(groups(rolledChords([a, b], [tune])), [[32, 44]]);
});

test('rollsIn: the last chord may be rolled down, a chord before that may not', () => {
  const down = (at) => [65, 60, 57, 53].map((m, i) => n(m, at + i * 0.09, 1.5));
  assert.equal(new Set(rollsIn([n(60, 0, 0.4), n(62, 0.5, 0.4), ...down(1)]).values()).size, 1);
  assert.equal(rollsIn([...down(1), n(60, 2, 0.4)]).size, 0);
});

test('rolledChords: a big chord over both hands, the lowest notes let go before the last one is struck for long', () => {
  const left = [38, 45, 50, 54].map((m, i) => n(m, i * 0.05, 0.36 - i * 0.02));
  const right = [n(69, 0.19, 2), n(74, 0.215, 0.3), n(78, 0.275, 2)]; // two of them nearly together
  const [roll, ...more] = new Set(rolledChords(left, right).values());
  assert.equal(more.length, 0);
  assert.equal(roll.notes.length, 7);
});

test('parts: only the top of a rolled chord is the tune', () => {
  const notes = [n(77, 0, 0.9), ...rolled([73, 77, 80, 85], 0.85, 0.05, 2), n(46, 1, 1), n(84, 2, 1)];
  const { melody, voicing } = parts(notes, 60);
  assert.deepEqual(midis(melody), [77, 85, 84]);
  assert.deepEqual(voicing.map((x) => [x.midi, x.hand]), [[73, 'R'], [77, 'R'], [80, 'R']]);
});

test('handsOf: no hand holds more of a rolled chord than it can reach', () => {
  const notes = rolled([32, 44, 58, 60], 1, 0.05, 2);
  const left = (strikes) => strikes.flatMap((s) => s.notes.map(() => 2)); // the network takes them all for the left hand
  const hands = handsOf(notes, 60, left);
  assert.deepEqual(notes.map((x) => hands.get(x)), ['L', 'L', 'R', 'R']);
  const near = rolled([44, 51, 56], 1, 0.05, 2);
  assert.deepEqual([...handsOf(near, 60, left).values()], ['L', 'L', 'L']);
});

test('engrave: a rolled chord is written on the beat it passes, with its sign', () => {
  const [a, b, c, d] = rolled([32, 44, 58, 60], 1.84, 0.055, 3.9);
  const arr = {
    bpm: 60, beats: [0, 1, 2, 3, 4, 5, 6, 7, 8], bar: { perBar: 4, first: 0 }, key: { tonic: 8, mode: 'major' }, chords: [], split: 60,
    melody: [n(72, 0, 1.8), d], voicing: [{ ...b, hand: 'L' }, { ...c, hand: 'R' }], bass: [n(44, 0, 1.8), a],
  };
  const { voices } = engrave(arr);
  assert.deepEqual(voices[5].map((e) => [e.startDiv, midis(e.notes), e.roll]), [[0, [44], undefined], [24, [32, 44], 0]]);
  assert.deepEqual(voices[1].map((e) => [e.startDiv, midis(e.notes), e.roll]), [[0, [72], undefined], [24, [58, 60], 2]]);
  assert.equal(toMusicXML(arr).match(/<arpeggiate\/>/g).length, 4);
  // And it is played one note after the other, over both hands.
  const at = sheetNotes(arr).notes.filter((x) => x.start > 1).map((x) => [x.midi, +(x.start - 2).toFixed(2)]);
  assert.deepEqual(at, [[32, 0], [44, 0.04], [58, 0.08], [60, 0.12]]);
});

test('engrave: a chord that is only struck unevenly has no sign', () => {
  const notes = rolled([48, 55, 64], 1.98, 0.02, 3.9);
  const { voices } = engrave({
    bpm: 60, beats: [0, 1, 2, 3, 4, 5], bar: { perBar: 4, first: 0 }, key: { tonic: 0, mode: 'major' }, chords: [], split: 60,
    melody: [n(72, 0, 3)], voicing: notes.slice(1).map((x) => ({ ...x, hand: 'L' })), bass: [n(36, 0, 1.9), notes[0]],
  });
  assert.deepEqual(voices[5].at(-1), { startDiv: 24, durDiv: 24, notes: midis(notes).map((midi) => ({ midi, amp: notes[0].amp })) });
});

test('crushedIn: a semitone let go at once is no part of the chord', () => {
  const [brush, stays] = [n(83, 1, 0.05), n(84, 1.01, 0.4)];
  assert.deepEqual(crushedIn([n(76, 1, 0.4), brush, stays]), [brush]);
  assert.deepEqual(crushedIn([n(57, 1, 0.06), n(58, 1, 0.08)]), [], 'a short chord');
  assert.deepEqual(crushedIn([n(83, 1, 0.4), n(84, 1, 0.4)]), [], 'both are held');
  assert.deepEqual(crushedIn([n(82, 1, 0.05), n(84, 1, 0.4)]), [], 'a whole tone');
});

test('a crushed note is a grace note, also when it is the higher one', () => {
  const notes = [n(80, 1, 0.06), n(79, 1.005, 0.9), n(72, 2, 0.9), n(48, 1, 1.9)];
  const { melody, voicing, bass } = parts(notes, 60);
  assert.deepEqual(midis(melody), [79, 72]);
  const { voices } = engrave({ bpm: 60, beats: [0, 1, 2, 3, 4], bar: { perBar: 4, first: 0 }, key: { tonic: 0, mode: 'major' }, chords: [], split: 60, melody, voicing, bass });
  assert.deepEqual(voices[1].map((e) => [e.startDiv, midis(e.grace ?? []), midis(e.notes)]), [[12, [80], [79]], [24, [], [72]]]);
});

test('rollsIn: a fast broken chord that rings in the pedal is a run, not rolled chords', () => {
  const up = [36, 43, 48, 52, 55, 60, 64, 67, 72, 76, 79, 84].map((midi, i) => n(midi, i * 0.08, 2));
  assert.equal(rollsIn(up).size, 0);
  const alone = [48, 55, 64, 72].map((midi, i) => n(midi, 3 + i * 0.05, 2));
  assert.equal(rollsIn([...up, ...alone]).size, 4, 'one that stands alone is rolled');
});
