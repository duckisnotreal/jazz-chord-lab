import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSpans, planChunks } from '../src/analysis/spans.js';
import { estimateTempo, tapTempo } from '../src/analysis/tempo.js';
import { arrange } from '../src/arrange/arrange.js';
import { handsOf } from '../src/arrange/hands.js';
import { pc } from '../src/music/theory.js';
import { chord, iiVI, n, seededRng } from './helpers.js';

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
  assert.deepEqual(estimateTempo([n(60, 0), n(64, 0.01)]), { bpm: 120, beats: [] }, 'one strike');
});

test('estimateTempo: two or three chords are enough, a whole number of beats apart', () => {
  const chords = (gap, count) => Array.from({ length: count }, (_, i) => [48, 64, 67, 71].map((m) => n(m + i, i * gap, gap * 0.9))).flat();
  for (const [gap, bpm] of [[2, 120], [2.4, 100], [0.5, 120]]) {
    for (const count of [2, 3]) {
      const got = estimateTempo(chords(gap, count));
      assert.ok(Math.abs(got.bpm - bpm) < 1e-6, `${count} chords ${gap} s apart: ${got.bpm}`);
      for (let i = 0; i < count; i++) assert.ok(got.beats.some((t) => Math.abs(t - i * gap) < 1e-6), 'each on a beat');
    }
  }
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

test('arrange: a tune outside the key and the chord is written as it was played', () => {
  const tune = [76, 78, 73, 75, 70, 71];
  const a = arrange([...iiVI().filter((x) => x.midi < 72), ...tune.map((m, i) => n(m, i, 0.95))], { bpm: 120 });
  assert.deepEqual(a.melody.map((x) => x.midi), tune);
});
test('arrange: a tune played with the pedal down is one line, also where it goes down', () => {
  const tune = [79, 77, 76, 74, 72, 71, 67, 69];
  const a = arrange([...iiVI().filter((x) => x.midi < 72 && x.start < 4), ...tune.map((m, i) => n(m, i / 2, 2.4))], { bpm: 120 });
  assert.deepEqual(a.melody.map((x) => x.midi), tune);
  for (let i = 1; i < a.melody.length; i++) assert.ok(a.melody[i].start >= a.melody[i - 1].end);
});

test('arrange: chords far under a held note of the tune are not the tune', () => {
  const a = arrange([n(36, 0, 4), n(84, 0, 4), ...[1, 2, 3].flatMap((t) => chord([64, 67, 72], t, 0.9))], { bpm: 120 });
  assert.deepEqual(a.melody.map((x) => x.midi), [84]);
  assert.equal(a.voicing.filter((x) => x.hand === 'R').length, 9);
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
  const notes = [n(48, 0, 2), n(55, 0, 2)]; // C3 + G3
  const low = arrange(notes, { bpm: 120 });
  assert.deepEqual([low.bass.map((x) => x.midi), low.voicing.map((x) => [x.midi, x.hand]), low.melody], [[48], [[55, 'L']], []]);
  const high = arrange(notes, { bpm: 120, split: 55 });
  assert.equal(high.split, 55);
  assert.deepEqual([high.bass.map((x) => x.midi), high.voicing, high.melody.map((x) => x.midi)], [[48], [], [55]]);
});

test('arrange: every note that was played is written once, and nothing else', () => {
  const rnd = seededRng(5);
  const pieces = [
    chord([65, 69, 72, 77], 0, 2), // no left hand
    [n(43, 0, 2), n(59, 0, 2), n(77, 0, 2)], // a thin chord
    [...chord([36, 37, 60, 61, 66, 71], 0, 2), ...chord([41, 54, 61, 68], 2, 2)], // out of every chord
    Array.from({ length: 80 }, () => n(30 + Math.floor(rnd() * 60), Math.floor(rnd() * 60) / 5, 0.1 + rnd(), 0.2 + rnd() * 0.8)),
  ];
  const key = (x) => `${x.midi}@${x.start}`;
  for (const notes of pieces) {
    const a = arrange(notes, { bpm: 120 });
    assert.deepEqual([...a.melody, ...a.voicing, ...a.bass].map(key).sort(), notes.map(key).sort());
  }
});

test('handsOf: each hand can reach its notes, and a tune under middle C stays in the right hand', () => {
  const comp = [0, 1, 2, 3].flatMap((t) => [n(36, t, 0.9), n(43, t + 0.5, 0.4)]);
  const low = [64, 62, 60, 59, 57, 59, 60, 62].map((m, i) => n(m, i / 2, 0.45));
  const hands = handsOf([...comp, ...low], 60);
  assert.deepEqual(new Set(low.map((x) => hands.get(x))), new Set(['R']));
  assert.deepEqual(new Set(comp.map((x) => hands.get(x))), new Set(['L']));
  const wide = chord([36, 48, 55, 64, 72, 76], 0, 1);
  const h = handsOf(wide, 60);
  assert.deepEqual(wide.map((x) => h.get(x)).join(''), 'LLLRRR');
  const rootless = [...chord([53, 57, 60, 64], 0, 1), n(74, 0, 1)]; // one chord for one hand
  const r = handsOf(rootless, 60);
  assert.deepEqual(rootless.map((x) => r.get(x)).join(''), 'LLLLR');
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

test('arrange: a voicing note held into the next chord keeps its length', () => {
  const notes = [n(36, 0, 2), n(43, 0, 4), ...chord([52, 59], 0, 2), n(76, 0, 2), ...chord([65, 69], 2, 2), n(77, 2, 2)];
  assert.equal(arrange(notes, { bpm: 120 }).voicing.find((x) => x.midi === 43).end, 4);
});
// ---- common textures (final review C2) ----

/** One 4/4 bar at 120 bpm: a chord held for the bar and four quarter-note melody notes. */
function bar(t0, chordMidis, mel) {
  const out = chordMidis.map((m) => n(m, t0, 1.98, 0.45));
  mel.forEach((m, i) => out.push(n(m, t0 + i * 0.5, 0.48, 0.7)));
  return out;
}
const barChords = (a) => a.chords.map((c) => `${c.start}:${c.chord.symbol}`).join(' ');

test('arrange: a triad with a stepwise melody holds one chord per bar (C | F | G | C)', () => {
  const notes = [
    ...bar(0, [36, 52, 55, 60], [74, 76, 77, 79]),
    ...bar(2, [41, 53, 57, 60], [81, 79, 77, 76]),
    ...bar(4, [43, 55, 59, 62], [74, 72, 71, 74]),
    ...bar(6, [36, 52, 55, 60], [72, 74, 72, 72]),
  ];
  const a = arrange(notes, { bpm: 120 });
  assert.equal(barChords(a), '0:C 2:F 4:G 6:C');
  assert.deepEqual(a.melody.map((x) => x.midi), [74, 76, 77, 79, 81, 79, 77, 76, 74, 72, 71, 74, 72, 74, 72, 72]);
});

test('arrange: Cmaj7 under a melody E D C A stays Cmaj7 (not Am9/C), ii-V-I named per bar', () => {
  const notes = [
    ...bar(0, [36, 52, 55, 59], [76, 74, 72, 69]),
    ...bar(2, [38, 53, 57, 60], [77, 76, 74, 72]),
    ...bar(4, [43, 53, 59, 64], [71, 72, 74, 76]),
    ...bar(6, [36, 52, 55, 59], [79, 77, 76, 74]),
  ];
  assert.equal(barChords(arrange(notes, { bpm: 120 })), '0:Cmaj7 2:Dm7 4:G13 6:Cmaj7');
});

test('arrange: a blue note (#9) in the melody over a dominant is kept', () => {
  // F7 (F2 Eb3 A3 D4 = F13) with melody C5 Eb5 F5 Ab5
  const a = arrange(bar(0, [41, 51, 57, 62], [72, 75, 77, 80]), { bpm: 120 });
  assert.equal(a.chords[0].chord.root, 5);
  assert.deepEqual(a.melody.map((x) => x.midi), [72, 75, 77, 80]);
});

test('makeSpans with a top line: a melody moving over a held chord does not split it', () => {
  const beats = [0, 0.5, 1, 1.5];
  const held = chord([48, 52, 55], 0, 2);
  const mel = [74, 76, 77, 79].map((m, i) => n(m, i * 0.5, 0.5));
  assert.ok(makeSpans([...held, ...mel], beats).length > 1); // without a top line the melody splits it
  const spans = makeSpans([...held, ...mel], beats, { top: new Set(mel) });
  assert.deepEqual(spans.map((s) => [s.start, s.end]), [[0, 2]]);
  // naming notes weight the top line down (x0.3); the span's notes keep their amps
  assert.ok(spans[0].naming.filter((x) => x.midi >= 74).every((x) => Math.abs(x.amp - 0.3) < 1e-9));
  assert.ok(spans[0].notes.every((x) => x.amp === 1));
});

test('estimateTempo: swing eighths at 160 with comping on 1 and 3 give 160 +/- 4, not 80', () => {
  const rng = seededRng(3);
  const b = 60 / 160;
  const notes = [];
  for (let bar = 0; bar < 16; bar++) {
    const t0 = 0.5 + bar * 4 * b;
    for (const beat of [0, 2]) for (const m of [38, 53, 57, 60]) notes.push(n(m + (bar % 2 ? 5 : 0), t0 + beat * b + (rng() - 0.5) * 0.02, 1.8 * b, 0.5));
    for (let e = 0; e < 8; e++) {
      const s = t0 + (Math.floor(e / 2) + (e % 2 ? 2 / 3 : 0)) * b + (rng() - 0.5) * 0.02;
      notes.push(n(72 + ((e * 2) % 7), s, 0.3 * b, 0.6));
    }
  }
  const { bpm } = estimateTempo(notes);
  assert.ok(Math.abs(bpm - 160) <= 4, `bpm ${bpm}`);
});

test('estimateTempo: quarter-note melody at 132 with a chord every 2 beats gives 132 +/- 4, not 66', () => {
  const rng = seededRng(7);
  const b = 60 / 132;
  const notes = [];
  for (let k = 0; k < 16; k++) {
    const t0 = 0.3 + k * 2 * b;
    for (const m of [38, 53, 60, 64, 69]) notes.push(n(m, t0 + (rng() - 0.5) * 0.03, 1.9 * b, 0.4 + rng() * 0.3));
    for (const beat of [0, 1]) notes.push(n(76 + (k % 3), t0 + beat * b + (rng() - 0.5) * 0.03, 0.9 * b, 0.6 + rng() * 0.3));
  }
  const { bpm } = estimateTempo(notes);
  assert.ok(Math.abs(bpm - 132) <= 4, `bpm ${bpm}`);
});

test('a chord repeated over many bars has bass and voicing at every strike', () => {
  const notes = [];
  for (let i = 0; i < 16; i++) notes.push(...chord([36, 51, 55, 58], i, 0.97, 0.5));
  [72, 74, 75, 77, 79, 77, 75, 74].forEach((m, i) => {
    for (let r = 0; r < 4; r++) notes.push(n(m, r * 4 + i / 2, 0.47, 0.7));
  });
  const a = arrange(notes, { bpm: 120 });
  assert.equal(a.chords.length, 1, a.chords.map((c) => c.chord.symbol).join(' '));
  for (let i = 0; i < 16; i++) {
    const at = (l) => l.filter((x) => Math.abs(x.start - i) < 0.01).length;
    assert.equal(at(a.bass), 1, `bass at ${i} s`);
    assert.ok(at(a.voicing) >= 2, `voicing at ${i} s`);
  }
});

test('a moving bass under a held chord name is kept', () => {
  const notes = [
    ...chord([36, 52, 55, 60], 0, 0.97, 0.5), ...chord([40, 55, 60], 1, 0.97, 0.5),
    ...chord([41, 53, 57, 60], 2, 0.97, 0.5), ...chord([45, 53, 57, 60], 3, 0.97, 0.5),
    ...[72, 74, 76, 77, 79, 77, 76, 74].map((m, i) => n(m, i / 2, 0.47, 0.7)),
  ];
  assert.deepEqual(arrange(notes, { bpm: 120 }).bass.map((x) => x.midi), [36, 40, 41, 45]);
});

test('chord changes over the same bass are kept', () => {
  const pairs = [
    [[36, 52, 55, 59, 62], [36, 52, 55, 58, 62], 'Cmaj9 C9'],
    [[36, 53, 55, 58, 62], [36, 52, 55, 58, 62], 'C9sus4 C9'],
    [[36, 51, 55, 58, 62], [36, 52, 55, 58, 62], 'Cm9 C9'],
  ];
  for (const [a, b, want] of pairs) {
    const notes = [...chord(a, 0, 0.98, 0.5), ...chord(b, 1, 0.98, 0.5), ...chord([41, 57, 60, 64], 2, 1.9, 0.5)];
    [72, 74, 72, 67, 72, 74, 72, 72].forEach((m, i) => notes.push(n(m, i / 4, 0.23, 0.7)));
    const got = arrange(notes, { bpm: 120 }).chords.filter((c) => c.start < 1.9).map((c) => c.chord.symbol).join(' ');
    assert.equal(got, want);
  }
});

/** One bar at 120 bpm with a quarter-note melody on top. */
const barWith = (...parts) => [...parts.flat(), ...[72, 74, 76, 79].map((m, i) => n(m, i / 2, 0.47, 0.7))];

test('a bass held under a restruck chord stays the only bass', () => {
  const a = arrange(barWith(n(36, 0, 1.97, 0.5), chord([52, 55, 59], 0, 0.97, 0.5), chord([52, 55, 59], 1, 0.97, 0.5)), { bpm: 120 });
  assert.deepEqual(a.bass.map((x) => [x.start, x.midi]), [[0, 36]]);
  assert.deepEqual(a.voicing.map((x) => [x.start, x.midi]), [[0, 52], [0, 55], [0, 59], [1, 52], [1, 55], [1, 59]]);
});

test('an inner note held through a restrike keeps its length, and nothing unplayed is added', () => {
  const a = arrange(barWith(chord([36, 52], 0, 1.97, 0.5), chord([55, 59], 0, 0.97, 0.5), chord([55, 59], 1, 0.97, 0.5)), { bpm: 120 });
  assert.deepEqual(a.voicing.map((x) => [x.start, x.end, x.midi]), [[0, 1.97, 52], [0, 0.97, 55], [0, 0.97, 59], [1, 1.97, 55], [1, 1.97, 59]]);
});

test('two-note comping over a held bass, or strikes off the beat grid, add no unplayed notes', () => {
  const thin = barWith(n(36, 0, 1.97, 0.5), ...[0, 0.5, 1, 1.5].map((t) => chord([52, 59], t, 0.45, 0.5)));
  const offGrid = [n(76, 0, 0.2, 0.5)];
  for (let i = 0; i < 8; i++) {
    offGrid.push(...chord([[38, 53, 57, 60], [43, 53, 59, 62], [36, 52, 55, 59], [45, 55, 60, 64]][i % 4], i * 2 + 0.2, 1.96, 0.5));
    offGrid.push(...[76, 74, 72, 71].map((m, q) => n(m, i * 2 + 0.2 + q / 2, 0.47, 0.7)));
  }
  for (const notes of [thin, offGrid]) {
    const a = arrange(notes, { bpm: 120 });
    const unplayed = [...a.bass, ...a.voicing].filter((x) => !notes.some((y) => y.midi === x.midi && Math.min(x.end, y.end) > Math.max(x.start, y.start)));
    assert.deepEqual(unplayed, []);
  }
});

