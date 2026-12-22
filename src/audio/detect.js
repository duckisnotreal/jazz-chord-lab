// Note detection with Basic Pitch (browser). Audio is processed in chunks
// (planChunks: 30 s + 2 s overlap) so long files keep the page responsive;
// notes heard twice in an overlap are kept once.
// The pure helpers (eventsToNotes, mergeChunkNotes) also run in node.

import { planChunks } from '../analysis/spans.js';
import { loadScript } from './load-script.js';

/** @typedef {import('../music/theory.js').Note} Note */

export const BP_SR = 22050;
const FFT_HOP = 256;
const FPS = BP_SR / FFT_HOP; // 86.13 model frames per second
const ONSET_THRESH = 0.5;
const FRAME_THRESH = 0.3;
/** Minimum note length 0.11 s in model frames (Basic Pitch drops notes of <= this many frames). */
export const MIN_NOTE_FRAMES = Math.round(0.11 * FPS);
const DEDUPE_SEC = 0.05;
const CHUNK_SEC = 30;
const CHUNK_OVERLAP = 2;

const clamp01 = (x) => Math.min(1, Math.max(0, x));

/**
 * Basic Pitch note events (noteFramesToTime output) to Notes.
 * amp = the event amplitude (mean frame activation), clamped to 0..1.
 * @param {{startTimeSeconds:number,durationSeconds:number,pitchMidi:number,amplitude:number}[]} events
 * @returns {Note[]}
 */
export function eventsToNotes(events) {
  return events.map((e) => ({
    start: e.startTimeSeconds,
    end: e.startTimeSeconds + e.durationSeconds,
    midi: e.pitchMidi,
    amp: clamp01(e.amplitude),
  }));
}

/**
 * Join per-chunk notes into one timeline. Each chunk's times are offset by
 * its start. Chunks overlap (chunk k ends `overlap` s after chunk k+1 starts),
 * so each chunk owns only the notes that start in its core: the boundary is
 * the middle of the overlap. A note the later chunk hears from its first
 * frames is the earlier note still sounding (not a new onset); it is
 * dropped, but extends the earlier note's end (which the earlier chunk may
 * have cut, or ended at a re-attack the later chunk owns). Finally, where
 * the same pitch starts twice within 0.05 s, the one with the higher amp is
 * kept.
 * @param {{offset:number, notes:Note[]}[]} chunks
 * @param {number} [overlap] seconds, as given to planChunks
 * @returns {Note[]}
 */
export function mergeChunkNotes(chunks, overlap = CHUNK_OVERLAP) {
  const sorted = [...chunks].sort((a, b) => a.offset - b.offset);
  const kept = []; // per chunk: owned notes in absolute time
  sorted.forEach(({ offset, notes }, k) => {
    const lo = k > 0 ? offset + overlap / 2 : -Infinity;
    const hi = k + 1 < sorted.length ? sorted[k + 1].offset + overlap / 2 : Infinity;
    const prev = kept[k - 1] ?? [];
    const own = [];
    for (const x of notes) {
      const note = { ...x, start: x.start + offset, end: x.end + offset };
      if (note.start >= hi) continue; // the next chunk owns it
      if (note.start >= lo) {
        own.push(note);
        continue;
      }
      // Starts in the earlier chunk's half of the overlap: the same sound still ringing.
      // Only the latest note of that pitch it touches can be the one ringing.
      let ringing = null;
      for (const e of prev) {
        if (e.midi === note.midi && e.start < note.end && note.start <= e.end + DEDUPE_SEC && (!ringing || e.start > ringing.start)) ringing = e;
      }
      if (ringing && note.end > ringing.end) ringing.end = note.end;
    }
    kept.push(own);
  });

  const all = kept.flat().sort((a, b) => a.start - b.start || a.midi - b.midi);
  const out = [];
  const lastByMidi = new Map(); // midi -> index in out
  for (const note of all) {
    const i = lastByMidi.get(note.midi);
    if (i !== undefined && Math.abs(note.start - out[i].start) < DEDUPE_SEC) {
      if (note.amp > out[i].amp) out[i] = note;
      continue;
    }
    lastByMidi.set(note.midi, out.length);
    out.push(note);
  }
  out.sort((a, b) => a.start - b.start || a.midi - b.midi);
  return out;
}

/**
 * Resample mono PCM to 22050 Hz (Basic Pitch's rate) with OfflineAudioContext.
 * @param {Float32Array} pcm
 * @param {number} sr
 * @returns {Promise<Float32Array>}
 */
export async function toBasicPitchRate(pcm, sr) {
  if (sr === BP_SR) return pcm;
  if (pcm.length === 0) return new Float32Array(0);
  const len = Math.max(1, Math.ceil((pcm.length * BP_SR) / sr));
  const ctx = new OfflineAudioContext(1, len, BP_SR);
  const buf = ctx.createBuffer(1, pcm.length, sr);
  buf.copyToChannel(pcm, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  return out.getChannelData(0);
}

let engine; // Promise<{bp, tf, outputToNotesPoly, noteFramesToTime}>

/** Load TensorFlow.js, Basic Pitch and the model once (vendored, no CDN). */
function loadEngine() {
  if (!engine) {
    engine = (async () => {
      await loadScript(new URL('../../vendor/tf.min.js', import.meta.url));
      const lib = await import('../../vendor/basic-pitch/index.js');
      const bp = new lib.BasicPitch(new URL('../../vendor/basic-pitch-model/model.json', import.meta.url).href);
      await bp.model;
      return { bp, tf: globalThis.tf, outputToNotesPoly: lib.outputToNotesPoly, noteFramesToTime: lib.noteFramesToTime };
    })();
    engine.catch(() => (engine = undefined)); // allow a retry after a failed load
  }
  return engine;
}

function aborted() {
  const err = new Error('Note detection was stopped');
  err.name = 'AbortError';
  return err;
}

/**
 * Detect notes in 22050 Hz mono PCM.
 * `opts.shouldStop` is checked before each chunk (and after the model loads);
 * when it returns true, detection rejects with an AbortError. A chunk that has
 * started runs to its end. `opts.engine` replaces the loaded model (tests).
 * @param {Float32Array} pcm22k
 * @param {(f:number)=>void} [onProgress] fraction 0..1
 * @param {{shouldStop?:()=>boolean, engine?:any}} [opts]
 * @returns {Promise<Note[]>}
 */
export async function detectNotes(pcm22k, onProgress = () => {}, opts = {}) {
  const shouldStop = opts.shouldStop ?? (() => false);
  const chunks = planChunks(pcm22k.length / BP_SR, CHUNK_SEC, CHUNK_OVERLAP);
  if (chunks.length === 0) {
    onProgress(1);
    return [];
  }
  if (shouldStop()) throw aborted();
  const { bp, tf, outputToNotesPoly, noteFramesToTime } = opts.engine ?? (await loadEngine());
  const results = [];
  for (let k = 0; k < chunks.length; k++) {
    if (shouldStop()) throw aborted();
    const { start, end } = chunks[k];
    const slice = pcm22k.subarray(Math.round(start * BP_SR), Math.round(end * BP_SR));
    const frames = [];
    const onsets = [];
    // Basic Pitch does not dispose its tensors; scope each chunk so long files don't leak.
    tf.engine().startScope();
    try {
      await bp.evaluateModel(
        slice,
        (f, o) => {
          frames.push(...f);
          onsets.push(...o);
        },
        (p) => onProgress((k + p) / chunks.length),
      );
    } finally {
      tf.engine().endScope();
    }
    const events = frames.length
      ? noteFramesToTime(outputToNotesPoly(frames, onsets, ONSET_THRESH, FRAME_THRESH, MIN_NOTE_FRAMES))
      : [];
    results.push({ offset: start, notes: eventsToNotes(events) });
    await new Promise((r) => setTimeout(r, 0)); // let the page breathe between chunks
  }
  onProgress(1);
  return mergeChunkNotes(results, CHUNK_OVERLAP);
}
