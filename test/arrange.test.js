import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSpans, planChunks } from '../src/analysis/spans.js';
import { estimateTempo, tapTempo } from '../src/analysis/tempo.js';
import { arrange } from '../src/arrange/arrange.js';
import { pc } from '../src/music/theory.js';
import { chord, n } from './helpers.js';

// ii-V-I in C, 2 s per chord: bass in the left hand, chord tones in the
// middle, and a top melody line E5 D5 E5 that changes on each chord.
const iiVI = () => [
  ...chord([38, 53, 57, 60], 0, 2), // Dm9: D2 F3 A3 C4 (+ E5 on top)
  n(76, 0, 2), // E5
  ...chord([43, 53, 57, 59, 64], 2, 2), // G13: G2 F3 A3 B3 E4
  n(74, 2, 2), // D5
  ...chord([36, 48, 52, 55, 59, 62], 4, 2), // Cmaj9: C2 C3 E3 G3 B3 D4
  n(76, 4, 2), // E5
];

/** The chord span a note starts in. */
const spanAt = (chords, t) => chords.find((s) => t >= s.start && t < s.end);

test('planChunks(600): 20 chunks of at most 32 s, covering 0-600 contiguously', () => {
  const chunks = planChunks(600);
  assert.equal(chunks.length, 20);
  assert.equal(chunks[0].start, 0);
  assert.equal(chunks.at(-1).end, 600);
  for (const c of chunks) assert.ok(c.end - c.start <= 32 && c.end > c.start);
  for (let i = 1; i < chunks.length; i++) assert.ok(chunks[i].start <= chunks[i - 1].end);
});

test('planChunks: short and empty durations', () => {
  assert.deepEqual(planChunks(10), [{ start: 0, end: 10 }]);
  assert.deepEqual(planChunks(0), []);
});

test('tapTempo([0,0.5,1,1.5]) === 120', () => {
  assert.equal(tapTempo([0, 0.5, 1, 1.5]), 120);
});

test('estimateTempo: eighth notes at 100 bpm give 100 +/- 3 with beats on the onsets', () => {
  const notes = Array.from({ length: 32 }, (_, i) => n(60 + (i % 5), 1 + i * 0.3, 0.25, i % 2 ? 0.6 : 1));
  const { bpm, beats } = estimateTempo(notes);
  assert.ok(Math.abs(bpm - 100) <= 3, `bpm ${bpm}`);
  assert.ok(beats.length > 10);
  // each beat lies on an onset (within 30 ms)
  for (const b of beats.filter((t) => t < 10)) {
    assert.ok(notes.some((x) => Math.abs(x.start - b) < 0.03), `beat ${b}`);
  }
});

test('estimateTempo on empty or tiny input returns 120 and no beats', () => {
  assert.deepEqual(estimateTempo([]), { bpm: 120, beats: [] });
  assert.deepEqual(estimateTempo([n(60, 0), n(62, 1)]), { bpm: 120, beats: [] });
});

test('makeSpans merges beats while the pitch-class set is unchanged', () => {
  const beats = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5];
  const spans = makeSpans([...chord([48, 52, 55], 0, 2), ...chord([53, 57, 60], 2, 2)], beats);
  assert.deepEqual(spans.map((s) => [s.start, s.end]), [[0, 2], [2, 4]]);
  // notes are clipped to the span (overlap duration)
  for (const s of spans) for (const x of s.notes) assert.ok(x.start >= s.start && x.end <= s.end);
});

test('makeSpans without beats falls back to 0.5 s windows', () => {
  const spans = makeSpans([n(60, 0, 0.5), n(67, 0.5, 0.5)], []);
  assert.deepEqual(spans.map((s) => [s.start, s.end]), [[0, 0.5], [0.5, 1]]);
});

test('arrange: ii-V-I gives Dm9 G13 Cmaj9, melody E5 D5 E5, low bass, chord-tone voicing', () => {
  const a = arrange(iiVI(), { bpm: 120 });
  assert.deepEqual(a.chords.map((c) => c.chord.symbol), ['Dm9', 'G13', 'Cmaj9']);
  assert.deepEqual(a.melody.map((x) => x.midi), [76, 74, 76]);
  assert.deepEqual(a.bass.map((x) => x.midi), [38, 43, 36]);
  for (const b of a.bass) assert.ok(b.midi < 60);
  assert.ok(a.voicing.length >= 6);
  for (const v of a.voicing) {
    const s = spanAt(a.chords, v.start);
    assert.ok(s.chord.tones.includes(pc(v.midi)), `${v.midi} in ${s.chord.symbol}`);
    assert.ok(v.midi > a.bass.find((b) => b.start === s.start).midi);
  }
  assert.equal(a.bpm, 120);
  assert.equal(a.split, 60);
  assert.equal(a.key.tonic, 0);
});

test('arrange: a stray non-key, non-chord F#5 at 0.05 s is not in the melody', () => {
  const a = arrange([...iiVI(), n(78, 0.05, 0.2)], { bpm: 120 });
  assert.ok(!a.melody.some((x) => x.midi === 78));
  assert.deepEqual(a.melody.map((x) => x.midi), [76, 74, 76]);
  assert.equal(a.melody[0].end, 2); // the E5 is not cut short by the stray
});

test('arrange: melody drops notes shorter than 0.08 s and keeps one line', () => {
  const a = arrange([...iiVI(), n(79, 1, 0.05)], { bpm: 120 });
  assert.deepEqual(a.melody.map((x) => x.midi), [76, 74, 76]);
  for (let i = 1; i < a.melody.length; i++) assert.ok(a.melody[i].start >= a.melody[i - 1].end);
});

test('arrange: a short chromatic passing tone between in-key steps is kept', () => {
  // E5 (2 s), Eb5 for 0.2 s, D5: Eb is outside C major and not a tone of Dm9/G13.
  const notes = [
    ...chord([38, 53, 57, 60], 0, 2), n(76, 0, 1.8),
    n(75, 1.8, 0.2),
    ...chord([43, 53, 59], 2, 2), n(74, 2, 2),
  ];
  const a = arrange(notes, { bpm: 120 });
  assert.deepEqual(a.melody.map((x) => x.midi), [76, 75, 74]);
});

test('arrange([]) gives an empty arrangement at 120 bpm without throwing', () => {
  const a = arrange([]);
  assert.deepEqual(
    { chords: a.chords, melody: a.melody, voicing: a.voicing, bass: a.bass, bpm: a.bpm },
    { chords: [], melody: [], voicing: [], bass: [], bpm: 120 },
  );
  assert.equal(a.split, 60);
});

test('arrange works on a short input without a tempo (0.5 s windows)', () => {
  const a = arrange([...chord([48, 52, 55], 0, 0.4), n(72, 0, 0.4)]);
  assert.equal(a.bpm, 120);
  assert.ok(a.chords.length >= 1);
  assert.deepEqual(a.melody.map((x) => x.midi), [72]);
});

test('arrange(notes,{split:55}) moves a G3 (55) from the left hand to the right', () => {
  const notes = [n(36, 0, 2), n(55, 0, 2)]; // C2 + G3
  const lh = (a) => [...a.bass, ...a.voicing, ...a.melody].filter((x) => x.midi < a.split).map((x) => x.midi);
  const rh = (a) => [...a.melody, ...a.voicing].filter((x) => x.midi >= a.split).map((x) => x.midi);
  const low = arrange(notes, { bpm: 120 });
  assert.ok(lh(low).includes(55));
  assert.ok(!low.melody.some((x) => x.midi === 55));
  const high = arrange(notes, { bpm: 120, split: 55 });
  assert.equal(high.split, 55);
  assert.deepEqual(high.melody.map((x) => x.midi), [55]);
  assert.ok(rh(high).includes(55));
  assert.ok(!lh(high).includes(55));
  assert.deepEqual(high.bass.map((x) => x.midi), [36]);
});

test('arrange: missing bass falls back to the chord root at 36 + pc', () => {
  // Only upper notes (all >= 60): an F major chord with no left-hand note.
  const a = arrange([...chord([65, 69, 72], 0, 2), n(77, 0, 2)], { bpm: 120 });
  assert.equal(a.bass.length, a.chords.length);
  const s = a.chords[0];
  assert.equal(a.bass[0].midi, 36 + (s.chord.bass ?? s.chord.root));
  assert.equal(a.bass[0].start, s.start);
  assert.equal(a.bass[0].end, s.end);
});

test('arrange: voicing is filled from Rootless A when fewer than 2 notes are detected', () => {
  // G7 heard as bass G2, one inner B3 and a melody F5: Rootless A fills in under the melody.
  const a = arrange([n(43, 0, 2), n(59, 0, 2), n(77, 0, 2)], { bpm: 120 });
  const s = a.chords[0];
  assert.equal(s.chord.symbol, 'G7');
  assert.ok(a.voicing.length >= 2 && a.voicing.length <= 4);
  const allowed = [...s.chord.tones, ...[2, 5, 9].map((i) => pc(s.chord.root + i))];
  const fills = a.voicing.filter((v) => v.amp === 0.5);
  assert.ok(fills.length >= 1);
  for (const v of a.voicing) {
    assert.ok(allowed.includes(pc(v.midi)), `${v.midi}`);
    assert.ok(v.midi > 43 && v.midi < 77, `${v.midi} between bass and melody`);
  }
  for (const v of fills) {
    assert.equal(v.start, s.start);
    assert.equal(v.end, s.end);
  }
});

test('arrange: the melody is the highest note of an onset even if it starts a little late', () => {
  // E5 starts 12 ms after the chord: it is still the top of the same onset.
  const notes = [n(36, 0, 2), ...chord([64, 67, 71, 74], 0, 2), n(76, 0.012, 2)];
  const a = arrange(notes, { bpm: 120 });
  assert.deepEqual(a.melody.map((x) => x.midi), [76]);
  assert.ok(!a.voicing.some((x) => x.midi === 76));
  assert.ok(a.voicing.some((x) => x.midi === 74));
});

test('arrange: a note tail just past the last beat makes no extra span', () => {
  // Cmaj7 for 2 s, melody released at 2.02
  const notes = [...chord([36, 64, 67, 71], 0, 2), n(76, 0, 2.02)];
  const a = arrange(notes, { bpm: 120 });
  assert.deepEqual(a.chords.map((c) => c.chord.symbol), ['Cmaj7']);
  assert.deepEqual(a.bass.map((x) => x.midi), [36]);
  assert.ok(!a.voicing.some((x) => x.amp === 0.5));
});

test('makeSpans: ignores slivers under 40 ms and merges a short final interval', () => {
  const beats = [0, 0.5, 1, 1.5, 2];
  const spans = makeSpans([...chord([48, 52, 55], 0, 2), n(72, 0, 2.03), n(74, 1.98, 0.3)], beats);
  assert.equal(spans.at(-1).end, 2.28);
  // D5 (1.98-2.28) starts a new span only from 2; the 20 ms before 2 does not split [0,2)
  assert.deepEqual(spans.map((s) => s.start), [0, 2]);
  assert.ok(!spans[1].notes.some((x) => x.midi === 72), 'C5 30 ms tail is a sliver');
  const tail = makeSpans([...chord([48, 52, 55], 0, 2), n(72, 0, 2.02)], beats);
  assert.deepEqual(tail.map((s) => [s.start, s.end]), [[0, 2.02]]);
});

test('arrange: a voicing note held into the next span is not reused as its bass', () => {
  const notes = [
    n(36, 0, 2), n(43, 0, 4), // C2, G2 held 0-4
    ...chord([52, 59], 0, 2), n(76, 0, 2), // E3 B3, E5
    ...chord([65, 69], 2, 2), n(77, 2, 2), // F4 A4, F5
  ];
  const a = arrange(notes, { bpm: 120 });
  const inBoth = a.bass.filter((b) => a.voicing.some((v) => v.midi === b.midi && v.start === b.start));
  assert.deepEqual(inBoth, []);
});

test('arrange: voicing notes end at their span end', () => {
  const notes = [n(36, 0, 2), n(43, 0, 4), ...chord([52, 59], 0, 2), n(76, 0, 2), ...chord([65, 69], 2, 2), n(77, 2, 2)];
  const a = arrange(notes, { bpm: 120 });
  for (const v of a.voicing) {
    const s = a.chords.find((c) => v.start >= c.start && v.start < c.end);
    assert.ok(v.end <= s.end, `${v.midi} ends ${v.end} after span end ${s.end}`);
  }
});
