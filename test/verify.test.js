import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromagram } from '../src/analysis/chroma.js';
import { renderNotes } from '../src/audio/render.js';
import { verifyArrangement } from '../src/arrange/verify.js';
import { arrange } from '../src/arrange/arrange.js';
import { nameChord } from '../src/music/chords.js';
import { pc } from '../src/music/theory.js';
import { chord, n } from './helpers.js';

const SR = 22050;

// ii-V-I in C, 2 s per chord (the same source as the arrange tests).
const iiVI = () => [
  ...chord([38, 53, 57, 60], 0, 2), n(76, 0, 2), // Dm9 + E5
  ...chord([43, 53, 57, 59, 64], 2, 2), n(74, 2, 2), // G13 + D5
  ...chord([36, 48, 52, 55, 59, 62], 4, 2), n(76, 4, 2), // Cmaj9 + E5
];

const mean = (frames) => {
  const m = new Array(12).fill(0);
  for (const f of frames) for (let p = 0; p < 12; p++) m[p] += f[p] / frames.length;
  return m;
};

test('renderNotes: length covers the notes, silent outside them, sound inside', () => {
  const pcm = renderNotes([n(69, 0.5, 0.5)]);
  assert.ok(pcm instanceof Float32Array);
  assert.equal(pcm.length, SR); // default dur = last note end (1 s)
  assert.equal(pcm[Math.floor(0.25 * SR)], 0);
  let peak = 0;
  for (let i = Math.floor(0.55 * SR); i < Math.floor(0.95 * SR); i++) peak = Math.max(peak, Math.abs(pcm[i]));
  assert.ok(peak > 0.01, `peak ${peak}`);
  assert.equal(renderNotes([], SR, 2).length, 2 * SR);
  assert.equal(renderNotes([]).length, 0);
});

test('chromagram(renderNotes(C4,E4,G4 2 s)): three largest mean bins are pcs {0,4,7}', () => {
  const frames = chromagram(renderNotes(chord([60, 64, 67], 0, 2)), SR);
  assert.ok(frames.length > 10);
  for (const f of frames) assert.equal(f.length, 12);
  const m = mean(frames);
  const top = m.map((v, p) => [v, p]).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]).sort((a, b) => a - b);
  assert.deepEqual(top, [0, 4, 7]);
});

test('chromagram frames are L2-normalised, silent frames are all zero', () => {
  const pcm = new Float32Array(SR * 2);
  pcm.set(renderNotes([n(57, 0, 1)], SR, 1)); // A3 for 1 s, then silence
  const frames = chromagram(pcm, SR);
  const norm = (f) => Math.hypot(...f);
  assert.ok(Math.abs(norm(frames[3]) - 1) < 1e-6);
  assert.ok(frames.at(-1).every((v) => v === 0));
});

test('chromagram handles 60 s of audio in under 3 s', () => {
  const pcm = new Float32Array(SR * 60);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin((2 * Math.PI * 261.63 * i) / SR) + 0.1 * Math.sin(i * 0.37);
  const t0 = performance.now();
  const frames = chromagram(pcm, SR);
  const ms = performance.now() - t0;
  assert.ok(frames.length >= 640);
  assert.ok(ms < 3000, `${ms.toFixed(0)} ms`);
});

test('verify: a correct ii-V-I arrangement checked against its own render has no unsure span', () => {
  const notes = iiVI();
  const a = arrange(notes, { bpm: 120 });
  const v = verifyArrangement(a, renderNotes(notes), SR, notes);
  assert.deepEqual(v.chords.map((c) => c.chord.symbol), ['Dm9', 'G13', 'Cmaj9']);
  assert.deepEqual(v.chords.map((c) => c.unsure), [false, false, false]);
});

test('verify: a middle chord wrongly set to Ab7 is fixed to a G chord or marked unsure', () => {
  const notes = iiVI();
  const good = arrange(notes, { bpm: 120 });
  const wrong = structuredClone(good);
  const mid = wrong.chords[1];
  const ab7 = [56, 60, 63, 66]; // Ab3 C4 Eb4 Gb4
  const { best, candidates } = nameChord(ab7.map((m) => n(m, mid.start, mid.end - mid.start)), wrong.key);
  assert.equal(best.symbol, 'Ab7');
  mid.chord = best;
  mid.candidates = candidates;
  wrong.voicing = [
    ...wrong.voicing.filter((x) => x.start < mid.start || x.start >= mid.end),
    ...ab7.map((m) => n(m, mid.start, mid.end - mid.start, 0.5)),
  ];
  const before = structuredClone(wrong);

  const v = verifyArrangement(wrong, renderNotes(notes), SR, notes);
  const s = v.chords[1];
  assert.ok(s.chord.root === 7 || s.unsure, `${s.chord.symbol} unsure=${s.unsure}`);
  assert.ok(!(s.chord.symbol === 'Ab7' && !s.unsure));
  assert.equal(s.chord.symbol, 'G13');
  assert.equal(s.unsure, false);
  // the re-voiced span holds G13 tones only, between bass and melody
  const inMid = v.voicing.filter((x) => x.start >= s.start && x.start < s.end);
  assert.ok(inMid.length >= 2);
  for (const x of inMid) assert.ok(s.chord.tones.includes(pc(x.midi)) && x.midi > 43 && x.midi < 74, `${x.midi}`);
  // the other spans are untouched
  assert.deepEqual(v.chords[0], wrong.chords[0]);
  assert.deepEqual(v.chords[2], wrong.chords[2]);
  // input not mutated
  assert.deepEqual(wrong, before);
});

test('verify: a span still mismatching after the re-name is marked unsure', () => {
  // Arrangement says C major; the recording plays an F# major triad.
  const arrNotes = [n(36, 0, 2), ...chord([52, 55, 60], 0, 2), n(72, 0, 2)];
  const a = arrange(arrNotes, { bpm: 120 });
  const heard = [n(42, 0, 2), ...chord([54, 58, 61], 0, 2), n(73, 0, 2)];
  // Source notes passed to verify are the arrangement's (as if detection was wrong),
  // so the re-name cannot recover and the recording still disagrees.
  const v = verifyArrangement(a, renderNotes(heard), SR, arrNotes);
  assert.equal(v.chords.length, 1);
  assert.equal(v.chords[0].unsure, true);
});

test('verify: silent spans are kept unchanged and not marked unsure', () => {
  const notes = iiVI();
  const a = arrange(notes, { bpm: 120 });
  const silent = new Float32Array(6 * SR);
  const v = verifyArrangement(a, silent, SR, notes);
  assert.deepEqual(v.chords, a.chords);
  assert.deepEqual(v.voicing, a.voicing);
});

test('verify: an empty arrangement returns a valid empty copy', () => {
  const a = arrange([]);
  const v = verifyArrangement(a, new Float32Array(0), SR, []);
  assert.deepEqual(v, a);
  assert.notEqual(v, a);
});

test('verify: a filled-in bass follows the re-named chord', () => {
  // F major heard with no left hand: arrange fills the bass with F2 (41).
  const notes = [...chord([65, 69, 72], 0, 2), n(77, 0, 2)];
  const good = arrange(notes, { bpm: 120 });
  assert.deepEqual(good.bass.map((b) => b.midi), [41]);
  const wrong = structuredClone(good);
  const s = wrong.chords[0];
  s.chord = nameChord(chord([59, 63, 66], 0, 2), wrong.key).best; // B major
  assert.equal(s.chord.root, 11);
  wrong.bass = [{ ...wrong.bass[0], midi: 47 }]; // its fill: B2
  wrong.voicing = chord([59, 63, 66], 0, 2, 0.5);
  const v = verifyArrangement(wrong, renderNotes(notes), SR, notes);
  assert.equal(v.chords[0].chord.root, 5);
  assert.equal(v.chords[0].unsure, false);
  assert.deepEqual(v.bass.map((b) => b.midi), [41]);
});

test('verify: a span of quiet noise (1% amplitude) next to a loud chord is not marked unsure', () => {
  // The arrangement holds C then G7; the recording has the C chord, then only quiet noise.
  const arrNotes = [n(36, 0, 2), ...chord([52, 55, 60], 0, 2), n(72, 0, 2), n(43, 2, 2), ...chord([53, 59, 62], 2, 2), n(71, 2, 2)];
  const a = arrange(arrNotes, { bpm: 120 });
  assert.equal(a.chords.length, 2);
  const pcm = renderNotes(arrNotes.filter((x) => x.start < 2), SR, 4);
  let peak = 0;
  for (const v of pcm) peak = Math.max(peak, Math.abs(v));
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 2 * SR; i < pcm.length; i++) pcm[i] = 0.01 * peak * rand();
  const v = verifyArrangement(a, pcm, SR, arrNotes);
  assert.equal(v.chords[1].unsure, false);
  assert.deepEqual(v.chords[1], a.chords[1]);
});

test('a renamed chord struck several times keeps bass and voicing at every strike', () => {
  const source = [0, 1, 2, 3].flatMap((t) => chord([36, 52, 55, 58], t, 0.97, 0.6));
  const arr = arrange(source, { bpm: 120 });
  const wrong = nameChord(chord([47, 59, 63, 66]), arr.key).best; // B: shares no note with C7
  arr.chords = [{ ...arr.chords[0], start: 0, end: 3.97, chord: wrong }];
  arr.bass = [0, 1, 2, 3].map((t) => ({ start: t, end: t === 3 ? 3.97 : t + 1, midi: 36 + (wrong.bass ?? wrong.root), amp: 0.5 }));
  arr.voicing = [0, 1, 2, 3].flatMap((t) => chord([59, 63, 66], t, 0.97, 0.5));
  const out = verifyArrangement(arr, renderNotes(source, SR, 4), SR, source);
  assert.equal(out.chords[0].chord.symbol, 'C7');
  assert.deepEqual(out.bass.map((x) => [x.start, x.midi]), [[0, 36], [1, 36], [2, 36], [3, 36]]);
  for (let t = 0; t < 4; t++) assert.ok(out.voicing.filter((x) => x.start === t).length >= 2, `voicing at ${t} s`);
});

test('a renamed chord keeps a held bass once, and never writes a note as both bass and voicing', () => {
  const source = [n(36, 0, 3.97, 0.6), ...[0, 1, 2, 3].flatMap((t) => chord([52, 55, 58], t, 0.97, 0.6))];
  const arr = arrange(source, { bpm: 120 });
  arr.chords[0].chord = nameChord(chord([47, 59, 63, 66]), arr.key).best;
  arr.voicing = [0, 1, 2, 3].flatMap((t) => chord([59, 63, 66], t, 0.97, 1));
  const out = verifyArrangement(arr, renderNotes(source, SR, 4), SR, source);
  assert.equal(out.chords[0].chord.symbol, 'C7');
  assert.deepEqual(out.bass.map((x) => x.midi), [36]);
  assert.deepEqual(out.voicing.map((x) => x.midi), [0, 1, 2, 3].flatMap(() => [52, 55, 58]));
});
