import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestVoicings } from '../src/music/voicings.js';
import { CHORD_TYPES, chordTones } from '../src/music/chords.js';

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
        const floor = ['Rootless A', 'Rootless B', 'Quartal'].includes(v.name) ? 52 : 60;
        assert.ok(v.rh[0] >= floor, `${sym} ${v.name} rh low`);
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

test('G7b13 rootless uses the b13, not the natural 13', () => {
  const v = suggestVoicings('G7b13');
  for (const name of ['Rootless A', 'Rootless B']) {
    const p = pcs(byName(v, name).rh);
    assert.ok(p.includes(3), name);
    assert.ok(!p.includes(4), name); // no natural 13 (E)
  }
});

test('rootless and quartal voicings are present for the common qualities in every key', () => {
  for (let r = 0; r < 12; r++) {
    for (const q of ['m7', '7', 'maj7', 'm7b5', '9', '13', 'm9']) {
      const names = suggestVoicings(NAMES[r] + q).map((v) => v.name);
      assert.ok(names.includes('Rootless A') && names.includes('Rootless B'), NAMES[r] + q);
    }
    for (const q of ['m7', 'm9', 'm11', '7sus4']) {
      assert.ok(suggestVoicings(NAMES[r] + q).some((v) => v.name === 'Quartal'), NAMES[r] + q);
    }
  }
});

test('every right-hand pitch class belongs to the chord or an allowed extension', () => {
  const DOMINANT = ['7', '9', '13', '13sus4', '7sus4', '7b9', '7#9', '7#11', '7b13', '7alt', '9sus4', '7#5', '9#11', '13#11', '13b9'];
  for (let r = 0; r < 12; r++) {
    for (const t of CHORD_TYPES) {
      const sym = NAMES[r] + t.quality;
      const ok = new Set(chordTones(sym));
      if (DOMINANT.includes(t.quality)) ok.add((r + 9) % 12); // 13
      if (t.quality === 'm7b5' || t.quality === 'm11') ok.add((r + 5) % 12); // 11
      ok.add((r + 2) % 12); // natural 9 is an allowed extension
      if (t.quality === '7b13' || t.quality === '7alt' || t.quality === '7#5') ok.delete((r + 9) % 12);
      for (const v of suggestVoicings(sym)) {
        const allowed = v.name === 'Quartal' ? new Set([...ok, (r + 5) % 12]) : ok; // quartal stacks reach the 11
        for (const m of v.rh) assert.ok(allowed.has(m % 12), `${sym} ${v.name} has stray pc ${m % 12}`);
      }
    }
  }
});
