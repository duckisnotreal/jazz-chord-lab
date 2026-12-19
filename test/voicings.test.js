import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestVoicings } from '../src/music/voicings.js';
import { CHORD_TYPES } from '../src/music/chords.js';

const byName = (list, name) => list.find((v) => v.name === name);
const pcs = (midis) => [...new Set(midis.map((m) => m % 12))].sort((a, b) => a - b);
const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

test('Dm9 rootless A and B', () => {
  const v = suggestVoicings('Dm9');
  assert.deepEqual(pcs(byName(v, 'Rootless A').rh), [0, 4, 5, 9]);
  assert.deepEqual(pcs(byName(v, 'Rootless B').rh), [0, 4, 5, 9]);
  assert.deepEqual(byName(v, 'Rootless A').rh.map((m) => m % 12), [5, 9, 0, 4]); // F A C E
  assert.deepEqual(byName(v, 'Rootless B').rh.map((m) => m % 12), [0, 4, 5, 9]); // C E F A
});

test('G13 rootless A uses 13 for the 5th', () => {
  assert.deepEqual(pcs(byName(suggestVoicings('G13'), 'Rootless A').rh), [4, 5, 9, 11]);
});

test('Dm11 rootless uses 11 for the 3rd', () => {
  const v = suggestVoicings('Dm11');
  assert.deepEqual(byName(v, 'Rootless A').rh.map((m) => m % 12), [7, 9, 0, 4]); // G A C E
  assert.ok(!byName(v, 'Rootless A').rh.some((m) => m % 12 === 5)); // no F
});

test('m7b5 rootless uses the 11th, not the 9th', () => {
  const a = byName(suggestVoicings('Bm7b5'), 'Rootless A');
  assert.deepEqual(pcs(a.rh), [2, 4, 5, 9]); // D F A E
  assert.ok(!a.rh.some((m) => m % 12 === 1)); // no C#
});

test('altered dominants use the altered 9th', () => {
  assert.deepEqual(pcs(byName(suggestVoicings('G7b9'), 'Rootless A').rh), [4, 5, 8, 11]); // B E F Ab
});

test('Shell of Cmaj7: root in the left hand, 3rd and 7th on top', () => {
  const s = byName(suggestVoicings('Cmaj7'), 'Shell');
  assert.deepEqual(pcs(s.lh), [0]);
  assert.ok(s.lh[0] >= 36 && s.lh[0] <= 47);
  assert.deepEqual(s.rh.map((m) => m % 12), [4, 11]);
  assert.ok(s.rh[0] >= 60);
  const below = byName(suggestVoicings('Cmaj7'), 'Shell (7 below)');
  assert.deepEqual(below.rh.map((m) => m % 12), [11, 4]);
  assert.ok(below.rh[0] < below.rh[1]);
});

test('Quartal is absent for G7b9 and present for m7 style chords', () => {
  assert.equal(byName(suggestVoicings('G7b9'), 'Quartal'), undefined);
  const q = byName(suggestVoicings('Dm7'), 'Quartal');
  assert.deepEqual(q.rh.map((m) => m % 12), [4, 9, 2, 7]); // E A D G
  assert.deepEqual(q.rh.slice(1).map((m, i) => m - q.rh[i]), [5, 5, 5]);
  assert.deepEqual(byName(suggestVoicings('C6'), 'Quartal').rh.map((m) => m % 12), [4, 9, 2, 7]);
});

test('Drop 2 drops the second-from-top note an octave', () => {
  const d = byName(suggestVoicings('Cmaj7'), 'Drop 2');
  assert.deepEqual(d.rh.map((m) => m % 12), [7, 0, 4, 11]); // G C E B
  assert.equal(d.rh.length, 4);
  assert.ok(d.rh[0] >= 60);
  assert.deepEqual(d.rh, [...d.rh].sort((a, b) => a - b));
});

test('triads get only Shell and Drop 2', () => {
  for (const sym of ['C', 'Am', 'Bdim', 'Eaug', 'Dsus2', 'Gsus4']) {
    assert.deepEqual(suggestVoicings(sym).map((v) => v.name), ['Shell', 'Drop 2'], sym);
  }
  assert.deepEqual(byName(suggestVoicings('C'), 'Shell').rh.map((m) => m % 12), [4, 7]);
  assert.deepEqual(byName(suggestVoicings('Gsus4'), 'Shell').rh.map((m) => m % 12), [0, 2]);
});

test('dim7 gets only Shell and Drop 2', () => {
  assert.deepEqual(suggestVoicings('Bdim7').map((v) => v.name), ['Shell', 'Drop 2']);
});

test('slash chord voices the chord over the slash bass', () => {
  const v = suggestVoicings('F/A');
  assert.ok(v.length > 0);
  for (const x of v) assert.deepEqual(x.lh.map((m) => m % 12), [9]);
  assert.deepEqual(pcs(byName(v, 'Drop 2').rh), [0, 5, 9]);
});

test('empty or unparseable symbols give no voicings', () => {
  assert.deepEqual(suggestVoicings(''), []);
  assert.deepEqual(suggestVoicings('Hxyz'), []);
  assert.deepEqual(suggestVoicings(undefined), []);
});

test('flat roots parse', () => {
  assert.deepEqual(pcs(byName(suggestVoicings('Bb7'), 'Shell').lh), [10]);
});

test('every voicing for every root and quality is playable', () => {
  const opts = { low: 36, high: 84 };
  for (let r = 0; r < 12; r++) {
    for (const t of CHORD_TYPES) {
      const sym = NAMES[r] + t.quality;
      const list = suggestVoicings(sym, opts);
      const names = list.map((v) => v.name);
      assert.ok(names.includes('Shell') && names.includes('Drop 2'), `${sym} has Shell and Drop 2`);
      for (const v of list) {
        assert.equal(v.lh.length, 1, sym);
        assert.ok(v.lh[0] >= 36 && v.lh[0] <= 47, `${sym} ${v.name} lh`);
        assert.ok(v.rh[0] >= 60, `${sym} ${v.name} rh low`);
        for (const m of [...v.lh, ...v.rh]) assert.ok(m >= 36 && m <= 84, `${sym} ${v.name} range`);
        assert.deepEqual(v.rh, [...v.rh].sort((a, b) => a - b));
        assert.equal(new Set(v.rh).size, v.rh.length);
      }
    }
  }
});

test('low and high options bound every note', () => {
  for (const v of suggestVoicings('Dm9', { low: 40, high: 80 })) {
    for (const m of [...v.lh, ...v.rh]) assert.ok(m >= 40 && m <= 80);
  }
});
