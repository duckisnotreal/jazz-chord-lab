// Note detection with Basic Pitch (browser). Audio is processed in chunks
// (planChunks: 30 s + 2 s overlap) so long files keep the page responsive;
// notes heard twice in an overlap are kept once.
// The pure helpers (eventsToNotes, mergeChunkNotes) also run in node.

import { planChunks } from '../analysis/spans.js';
import { download, within } from '../hear/download.js';
import { loadScript } from './load-script.js';

/** @typedef {import('../music/theory.js').Note} Note */

export const BP_SR = 22050;
const FFT_HOP = 256;
const FPS = BP_SR / FFT_HOP; // 86.13 model frames per second
const ONSET_THRESH = 0.5;
const FRAME_THRESH = 0.3;
/** Minimum note length 0.11 s in model frames (Basic Pitch drops notes of <= this many frames). */
export const MIN_NOTE_FRAMES = Math.round(0.11 * FPS);
const BACK = 90; // frames, about 1 s: a note may have begun before the last ones
const DEDUPE_SEC = 0.05;
const CHUNK_SEC = 30;
const CHUNK_OVERLAP = 2;
const LIB_LIMIT = 30_000; // ms for a few small files
const LIB_FILES = ['basic-pitch/index.js', 'basic-pitch/inference.js', 'basic-pitch/toMidi.js', 'tf-shim.js', 'midi-stub.js'];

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
 * Play a recording slower (or faster) so that it sounds `tune` times lower:
 * a recording tuned sharp comes out at A = 440 Hz.
 * @param {Float32Array} pcm
 * @param {number} tune
 * @returns {Float32Array} pcm.length * tune samples (cubic interpolation)
 */
export function retune(pcm, tune) {
  const out = new Float32Array(Math.floor(pcm.length * tune));
  for (let i = 0; i < out.length; i++) {
    const t = i / tune;
    const k = Math.floor(t);
    const f = t - k;
    const a = pcm[k - 1] ?? 0;
    const b = pcm[k] ?? 0;
    const c = pcm[k + 1] ?? 0;
    const d = pcm[k + 2] ?? 0;
    out[i] = b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
  }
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
export function loadEngine() {
  if (!engine) {
    engine = (async () => {
      await loadScript(new URL('../../vendor/tf.min.js', import.meta.url));
      // First as plain downloads, which can be tried again: a browser never asks
      // again for a module whose request hangs.
      await Promise.all(LIB_FILES.map((f) => download(new URL(`../../vendor/${f}`, import.meta.url))));
      const lib = await within(import('../../vendor/basic-pitch/index.js'), LIB_LIMIT);
      if (!lib) throw new Error('The download stopped');
      const fetchFunc = async (url) => new Response(await download(url), { headers: { 'content-type': String(url).endsWith('.json') ? 'application/json' : 'application/octet-stream' } });
      const model = globalThis.tf.loadGraphModel(new URL('../../vendor/basic-pitch-model/model.json', import.meta.url).href, { fetchFunc });
      const bp = new lib.BasicPitch(model);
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
 * `opts.tune` = pitch of the recording against A = 440 Hz (estimateTuning): the
 * model only knows notes near the keys of a piano in tune.
 * @param {Float32Array} pcm22k
 * @param {(f:number)=>void} [onProgress] fraction 0..1
 * `opts.onLines` gets the tones that the model follows, on three lines for each key, stretch by stretch (hear/singing.js).
 * `opts.onNotes` gets what was found every few seconds, for somebody who watches: a note may come again, and longer. The list
 * that is returned is the one to work with.
 * @param {{shouldStop?:()=>boolean, engine?:any, tune?:number, onLines?:(rows:number[][])=>void, onNotes?:(notes:Note[])=>void}} [opts]
 * @returns {Promise<Note[]>}
 */
export async function detectNotes(pcm22k, onProgress = () => {}, opts = {}) {
  const shouldStop = opts.shouldStop ?? (() => false);
  const tune = opts.tune ?? 1;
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
    const heard = pcm22k.subarray(Math.round(start * BP_SR), Math.round(end * BP_SR));
    const slice = tune === 1 ? heard : retune(heard, tune);
    const frames = [];
    const onsets = [];
    let told = 0; // frames
    const tell = (offset) => {
      const from = Math.max(0, told - BACK);
      told = frames.length;
      const found = outputToNotesPoly(frames.slice(from), onsets.slice(from), ONSET_THRESH, FRAME_THRESH, MIN_NOTE_FRAMES);
      const events = noteFramesToTime(found.map((x) => ({ ...x, startFrame: x.startFrame + from })));
      opts.onNotes(eventsToNotes(events).map((x) => ({ ...x, start: x.start / tune + offset, end: x.end / tune + offset })));
    };
    // Basic Pitch does not dispose its tensors; scope each chunk so long files don't leak.
    tf.engine().startScope();
    try {
      await bp.evaluateModel(
        slice,
        (f, o, lines) => {
          frames.push(...f);
          onsets.push(...o);
          opts.onLines?.(lines);
          if (opts.onNotes) tell(start);
        },
        (p) => onProgress((k + p) / chunks.length),
      );
    } finally {
      tf.engine().endScope();
    }
    const events = frames.length
      ? noteFramesToTime(outputToNotesPoly(frames, onsets, ONSET_THRESH, FRAME_THRESH, MIN_NOTE_FRAMES))
      : [];
    const notes = eventsToNotes(events).map((x) => ({ ...x, start: x.start / tune, end: x.end / tune }));
    results.push({ offset: start, notes });
    await new Promise((r) => setTimeout(r, 0)); // let the page breathe between chunks
  }
  onProgress(1);
  return mergeChunkNotes(results, CHUNK_OVERLAP);
}
