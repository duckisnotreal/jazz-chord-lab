import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeChunkNotes, eventsToNotes, MIN_NOTE_FRAMES, BP_SR, detectNotes } from '../src/audio/detect.js';
import { n } from './helpers.js';

test('mergeChunkNotes: offsets each chunk by its start and sorts', () => {
  const out = mergeChunkNotes([
    { offset: 30, notes: [n(64, 1, 1, 0.5)] },
    { offset: 0, notes: [n(60, 2, 1, 0.8)] },
  ]);
  assert.deepEqual(out, [n(60, 2, 1, 0.8), n(64, 31, 1, 0.5)]);
});

test('mergeChunkNotes: same onset heard by both chunks at the ownership boundary is kept once (higher amp)', () => {
  // Chunks 0-32 s and 30-62 s: the boundary is 31 s. Both chunks catch the
  // onsets near it, 0.02 s apart.
  const out = mergeChunkNotes([
    { offset: 0, notes: [n(60, 30.99, 1, 0.4), n(67, 30.99, 1, 0.9)] },
    { offset: 30, notes: [n(60, 1.01, 1, 0.7), n(67, 1.01, 1, 0.6)] },
  ]);
  assert.equal(out.length, 2);
  const c = out.find((x) => x.midi === 60);
  const g = out.find((x) => x.midi === 67);
  assert.equal(c.amp, 0.7);
  assert.ok(Math.abs(c.start - 31.01) < 1e-9);
  assert.equal(g.amp, 0.9);
  assert.equal(g.start, 30.99);
});

test('mergeChunkNotes: keeps repeated notes 0.05 s or more apart, and other pitches', () => {
  const out = mergeChunkNotes([
    { offset: 0, notes: [n(60, 1, 0.2), n(60, 1.06, 0.2), n(61, 1, 0.2)] },
  ]);
  assert.equal(out.length, 3);
});

test('mergeChunkNotes: a chord held across a chunk join is kept once, not re-struck at the next chunk start', () => {
  // Chunk 1 covers 0-32 s, chunk 2 30-62 s. A C-E chord sounds 29.5-31.5 s.
  // Chunk 2 hears it as starting at its own 0 s (30 s) plus a spurious 48.
  const out = mergeChunkNotes([
    { offset: 0, notes: [n(60, 29.5, 2, 0.7), n(64, 29.5, 2, 0.7)] },
    { offset: 30, notes: [n(60, 0.02, 1.48, 0.66), n(64, 0.02, 1.48, 0.76), n(48, 0, 0.13, 0.38)] },
  ]);
  assert.deepEqual(out, [n(60, 29.5, 2, 0.7), n(64, 29.5, 2, 0.7)]);
});

test('mergeChunkNotes: a held note continues to the later chunk\'s end (cut at chunk end, or at a re-attack the later chunk owns)', () => {
  // Chunk 1 cuts the note at 32 s; chunk 2 hears it from 30 s to 33.5 s.
  const out = mergeChunkNotes([
    { offset: 0, notes: [n(60, 30.5, 1.5, 0.8)] },
    { offset: 30, notes: [n(60, 0, 3.5, 0.6)] },
  ]);
  assert.deepEqual(out, [{ start: 30.5, end: 33.5, midi: 60, amp: 0.8 }]);
  // Chunk 1 hears 29.5-31.17 then a re-attack at 31.17 (chunk 2's half);
  // chunk 2 hears one note to 31.5.
  const held = mergeChunkNotes([
    { offset: 0, notes: [n(60, 29.5, 1.67, 0.7), n(60, 31.17, 0.35, 0.6)] },
    { offset: 30, notes: [n(60, 0.02, 1.48, 0.66)] },
  ]);
  assert.deepEqual(held, [{ start: 29.5, end: 31.5, midi: 60, amp: 0.7 }]);
});

test('mergeChunkNotes: notes in the second half of an overlap come from the later chunk', () => {
  const out = mergeChunkNotes([
    { offset: 0, notes: [n(67, 31.5, 0.5, 0.5)] }, // cut at chunk 1's end
    { offset: 30, notes: [n(67, 1.5, 1, 0.5)] }, // full note
  ]);
  assert.deepEqual(out, [n(67, 31.5, 1, 0.5)]);
});

test('mergeChunkNotes: empty input', () => {
  assert.deepEqual(mergeChunkNotes([]), []);
  assert.deepEqual(mergeChunkNotes([{ offset: 0, notes: [] }]), []);
});

test('eventsToNotes: maps Basic Pitch events and clamps amp to 0..1', () => {
  const out = eventsToNotes([
    { startTimeSeconds: 0.5, durationSeconds: 0.25, pitchMidi: 60, amplitude: 1.3 },
    { startTimeSeconds: 1, durationSeconds: 1, pitchMidi: 64, amplitude: -0.1 },
    { startTimeSeconds: 2, durationSeconds: 1, pitchMidi: 67, amplitude: 0.42 },
  ]);
  assert.deepEqual(out, [
    { start: 0.5, end: 0.75, midi: 60, amp: 1 },
    { start: 1, end: 2, midi: 64, amp: 0 },
    { start: 2, end: 3, midi: 67, amp: 0.42 },
  ]);
});

test('MIN_NOTE_FRAMES: 0.11 s at 22050 / 256 frames per second', () => {
  assert.equal(MIN_NOTE_FRAMES, 9);
});

// A fake engine: detectNotes' chunk loop runs in node without TF.
function fakeEngine(calls) {
  return {
    bp: {
      async evaluateModel(slice, onFrames, onProgress) {
        calls.push(slice.length);
        onFrames([], []);
        onProgress(1);
      },
    },
    tf: { engine: () => ({ startScope() {}, endScope() {} }) },
    outputToNotesPoly: () => [],
    noteFramesToTime: () => [],
  };
}

test('detectNotes: shouldStop is checked between chunks and stops with an AbortError', async () => {
  const pcm = new Float32Array(70 * BP_SR); // 3 chunks
  const calls = [];
  await assert.rejects(
    detectNotes(pcm, () => {}, { engine: fakeEngine(calls), shouldStop: () => calls.length >= 1 }),
    { name: 'AbortError' },
  );
  assert.equal(calls.length, 1);
});

test('detectNotes: without shouldStop every chunk runs (old two-argument call still works)', async () => {
  const calls = [];
  const progress = [];
  const notes = await detectNotes(new Float32Array(70 * BP_SR), (f) => progress.push(f), { engine: fakeEngine(calls) });
  assert.deepEqual(notes, []);
  assert.equal(calls.length, 3);
  assert.equal(progress.at(-1), 1);
});

test('mergeChunkNotes: a note ringing into the next chunk extends only the latest earlier note of its pitch', () => {
  // Two C4s in chunk 1 (28-30, 30.02-30.4); chunk 2 (from 30 s) hears the second one ring to 31.5.
  const out = mergeChunkNotes([
    { offset: 0, notes: [n(60, 28, 2, 0.7), n(60, 30.02, 0.38, 0.6)] },
    { offset: 30, notes: [n(60, 0.02, 1.48, 0.6)] },
  ]);
  assert.deepEqual(out.map((x) => [x.start, x.end]), [[28, 30], [30.02, 31.5]]);
});

test('detectNotes: tells what it finds while it listens, in s of the song', async () => {
  const quiet = () => new Array(88).fill(0);
  const engine = {
    ...fakeEngine([]),
    bp: {
      async evaluateModel(slice, onFrames) {
        for (let i = 0; i < 3; i++) onFrames(Array.from({ length: 170 }, quiet), Array.from({ length: 170 }, quiet));
      },
    },
    // One note 100 frames after where it begins to look.
    outputToNotesPoly: (frames) => [{ startFrame: Math.min(100, frames.length), durationFrames: 20, pitchMidi: 60, amplitude: 0.5 }],
    noteFramesToTime: (found) => found.map((x) => ({ ...x, startTimeSeconds: x.startFrame / 100, durationSeconds: 0.2 })),
  };
  const told = [];
  await detectNotes(new Float32Array(40 * BP_SR), undefined, { engine, tune: 1, onNotes: (notes) => told.push(notes[0].start) });
  // The first stretch begins at 0; it looks again from about 1 s before what is new.
  assert.deepEqual(told.slice(0, 3).map((t) => +t.toFixed(2)), [1, 1.8, 3.5]);
  assert.ok(told.length === 6 && told[3] > 20, 'the second stretch begins later in the song');
});
