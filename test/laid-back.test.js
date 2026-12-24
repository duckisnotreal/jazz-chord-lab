import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onTime } from '../src/analysis/laid-back.js';
import { arrange } from '../src/arrange/arrange.js';
import { engrave } from '../src/export/engrave.js';
import { chordNet } from './chord-net-helper.js';
import { n } from './helpers.js';

const CHORDS = [[38, 53, 57, 60, 64], [43, 53, 59, 64], [36, 52, 55, 59, 62], [45, 55, 61, 64]];
const TUNE = [[0, 74], [1, 77], [2, 76], [2.5, 74], [3, 72]];
/** Sixteen bars: chords on 1 and 3, the tune `late` seconds behind them. */
function song(late, bpm = 120, wobble = 0) {
  const beat = 60 / bpm;
  return Array.from({ length: 16 }, (_, bar) => [
    ...[0, 2].flatMap((at) => CHORDS[bar % 4].map((m) => n(m, 0.5 + (4 * bar + at) * beat, 0.5 + (4 * bar + at + 1.9) * beat, 0.5))),
    ...TUNE.map(([at, m], i) => {
      const start = 0.5 + (4 * bar + at) * beat + late + (i % 2 ? wobble : -wobble);
      return n(m + (bar % 3), start, start + 0.45 * beat, 0.8);
    }),
  ]).flat().sort((a, b) => a.start - b.start || a.midi - b.midi);
}

test('onTime: a tune behind the beat is put on it, the rest stays', () => {
  for (const late of [0.04, 0.07, 0.1]) {
    const played = song(late, 120, 0.008);
    const steady = onTime(played);
    assert.equal(steady.length, played.length);
    const starts = (list, low) => list.filter((x) => (low ? x.midi < 70 : x.midi >= 70)).map((x) => x.start);
    assert.deepEqual(starts(steady, true), starts(played, true), 'the left hand');
    const back = starts(played, false).map((t, i) => t - starts(steady, false)[i]);
    assert.ok(back.every((d) => Math.abs(d - late) < 0.02), `${late}: ${Math.min(...back)} to ${Math.max(...back)}`);
  }
});

test('onTime: a tune on the beat, a rolled chord or too few notes change nothing', () => {
  const same = (notes) => assert.equal(onTime(notes), notes);
  same([]);
  same(song(0));
  same(song(0.015));
  same(song(0.07).slice(0, 12));
  same(Array.from({ length: 24 }, (_, i) => [48, 55, 60, 64, 67].map((m, k) => n(m, i + k * 0.02, i + 0.9, 0.6))).flat());
});

test('onTime: arpeggios, tremolos, rolled chords and broken octaves are played as written', () => {
  const chord = (i) => [[48, 55, 60, 64, 67], [45, 52, 57, 60, 64], [41, 48, 53, 57, 60], [43, 50, 55, 59, 62]][i % 4].map((m) => m + 7);
  /** The notes of each beat one after the other, `step` seconds apart. */
  const run = (beat, step, notes) => Array.from({ length: 32 }, (_, i) => notes(i).map((m, k) => n(m, i * beat + k * step(beat), i * beat + (k + 1) * step(beat), 0.6))).flat();
  for (const bpm of [60, 104, 120, 138, 176, 200]) {
    const beat = 60 / bpm;
    const patterns = {
      arpeggio: run(beat, (b) => b / 5, chord),
      tremolo: run(beat, (b) => b / 4, () => [60, 72, 60, 72]),
      rolled: run(beat, () => 0.03, chord),
      'bass, then 16ths': run(beat, (b) => b / 4, () => [52, 79, 76, 72]),
      'bass, then triplets': run(beat, (b) => b / 3, () => [52, 76, 72]),
      octaves: run(beat, (b) => b / 4, (i) => [55 + (i % 5), 67 + (i % 5), 57 + (i % 5), 69 + (i % 5)]),
    };
    for (const [name, notes] of Object.entries(patterns)) assert.equal(onTime(notes), notes, `${name} at ${bpm}`);
  }
});

test('arrange: a tune behind the beat is written on the beat, in the tempo that is played', () => {
  for (const bpm of [80, 92, 104, 140]) {
    const { bpm: found, ...arr } = arrange(song(0.08, bpm), { net: chordNet() });
    assert.ok(Math.abs(found / bpm - 1) < 0.03, `${bpm} read as ${found}`);
    const { voices, measure } = engrave({ bpm: found, ...arr });
    const quarter = measure / 4;
    const tune = Object.values(voices).flat().filter((e) => e.notes?.some((x) => x.midi >= 70));
    const right = tune.filter((e) => [0, quarter, 2 * quarter, 2.5 * quarter, 3 * quarter].includes(e.startDiv % measure));
    assert.ok(right.length >= 0.95 * tune.length, `${bpm}: ${right.length} of ${tune.length}`);
  }
});
