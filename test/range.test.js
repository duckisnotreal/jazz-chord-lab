import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clefs, ledgerLines, octaveShifts } from '../src/export/range.js';
import { toMusicXML } from '../src/export/musicxml.js';

const BAR = 48;
/** A quarter note (or a longer one) at a beat. */
const e = (beat, midi, beats = 1) => ({ startDiv: 12 * beat, durDiv: 12 * beats, notes: [].concat(midi).map((m) => ({ midi: m, amp: 0.5 })) });
const row = (from, pitches) => pitches.map((midi, i) => e(from + i, midi));
const treble = () => 'G';

test('ledger lines: as counted on paper', () => {
  assert.deepEqual([60, 64, 77, 79, 81, 84, 88, 91, 96].map((m) => ledgerLines(m, 'G')), [1, 0, 0, 0, 1, 2, 3, 4, 5]);
  assert.deepEqual([40, 43, 57, 60, 64, 67, 36].map((m) => ledgerLines(m, 'F')), [1, 0, 0, 1, 2, 3, 2]);
});

test('8va: over a passage that stays high, not over a single high note or notes that are easy to read', () => {
  assert.deepEqual(octaveShifts([...row(0, [72, 74, 76, 77]), ...row(4, [91, 93, 95, 96]), ...row(8, [76, 74, 72, 71])], treble), [{ from: BAR, to: 2 * BAR, by: 12 }]);
  assert.deepEqual(octaveShifts(row(0, [72, 76, 91, 76, 72, 74]), treble), []);
  assert.deepEqual(octaveShifts(row(0, [79, 81, 84, 81, 79, 84]), treble), []);
  assert.deepEqual(octaveShifts([], treble), []);
});

test('8va: a held note is never cut, and low notes of the same hand keep it away', () => {
  const held = [e(0, 72, 6), ...row(4, [95, 96, 95, 96])];
  for (const { from } of octaveShifts(held, treble)) assert.ok(from === 0 || from >= 72, 'not while the low note sounds');
  assert.deepEqual(octaveShifts(row(0, [[55, 88], [55, 89], [55, 88], [55, 89]]), treble), [], 'a wide chord is no easier an octave lower');
  assert.deepEqual(octaveShifts([...row(0, [48, 43]), ...row(2, [24, 26, 28, 24]), ...row(6, [43, 48])], () => 'F'), [{ from: 24, to: 72, by: -12 }], 'low notes of the left hand');
  assert.deepEqual(octaveShifts(row(0, [36, 43, 33, 43]), () => 'F'), [], 'a few ledger lines are no trouble');
});

test('clefs: the other one for bars that stay there, the usual one for the rest', () => {
  const low = row(0, [43, 48, 52, 48]);
  const high = [4, 8, 12].flatMap((beat) => row(beat, [[67, 71, 76], [69, 72, 77], [71, 74, 79], [69, 72, 76]]));
  assert.deepEqual(clefs([...low, ...high, ...row(16, [43, 48, 52, 48])], { measures: 5, measure: BAR, home: 'F' }), ['F', 'G', 'G', 'G', 'F']);
  assert.deepEqual(clefs([...low, e(4, [60, 64, 67])], { measures: 2, measure: BAR, home: 'F' }), ['F', 'F']);
  assert.deepEqual(clefs([], { measures: 2, measure: BAR, home: 'G' }), ['G', 'G']);
});

test('the sheet file: 8va begins before its first and ends after its last note, a clef stands at its bar, the last bar ends the piece', () => {
  const at = (bar, beat, midi) => ({ start: bar * 2 + beat / 2, end: bar * 2 + beat / 2 + 0.5, midi, amp: 0.5 });
  const beats = [0, 1, 2, 3];
  const arr = {
    bpm: 120, beats: Array.from({ length: 33 }, (_, i) => i / 2), bar: { perBar: 4, first: 0 }, key: { tonic: 0, mode: 'major' }, split: 60, chords: [], voicing: [],
    melody: Array.from({ length: 8 }, (_, bar) => beats.map((b) => at(bar, b, bar === 2 ? [91, 93, 95, 96][b] : 72 + b))).flat(),
    bass: Array.from({ length: 8 }, (_, bar) => beats.map((b) => at(bar, b, bar >= 4 && bar < 7 ? 74 + b : 45 + b))).flat(),
  };
  const xml = toMusicXML(arr);
  const bars = xml.split('<measure ').slice(1);
  assert.deepEqual(bars.map((b) => /octave-shift type="down"/.test(b)), [false, false, true, false, false, false, false, false]);
  const sounding = bars[2];
  assert.ok(sounding.indexOf('type="down"') < sounding.indexOf('<note>'));
  assert.ok(sounding.indexOf('type="stop"') > sounding.indexOf('<step>C</step><octave>7'), 'after the last high note');
  assert.ok(sounding.indexOf('type="stop"') < sounding.indexOf('<backup>'));
  assert.match(sounding, /<octave>7<\/octave>/, 'the file says what sounds');
  const clef = (b) => /<clef number="2"><sign>(\w)/.exec(b)?.[1] ?? '';
  assert.equal(bars.map(clef).join(), 'F,,,,G,,,F');
  assert.match(bars.at(-1), /light-heavy<\/bar-style><\/barline><\/measure>/);
  assert.equal([...xml.matchAll(/light-heavy/g)].length, 1);
});
