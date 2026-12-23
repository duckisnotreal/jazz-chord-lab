// "Check twice": render the arrangement, compare it with the recording span
// by span, re-name mismatching spans once from the source notes, and mark
// anything that still mismatches "unsure".
import { pc } from '../music/theory.js';
import { nameChord } from '../music/chords.js';
import { chromagram } from '../analysis/chroma.js';
import { renderNotes } from '../audio/render.js';
import { voiceChord, fallbackBass, strikeSlices, topLine, TOP_LINE_WEIGHT as MELODY_WEIGHT } from './arrange.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */
/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const MATCH = 0.75; // cosine similarity below this is a mismatch
const HOP = 2048;
const SILENT = 1e-6;
const GATE = 0.02; // a span quieter than 2% of the loud frames is silence or noise
const GATE_PERCENTILE = 0.95;

const overlaps = (x, s) => Math.min(x.end, s.end) > Math.max(x.start, s.start);

/** Mean chroma of the frames whose centre lies in the span (else the nearest frame). */
function spanChroma(frames, span, sr) {
  const m = new Array(12).fill(0);
  if (!frames.length) return m;
  const first = Math.max(0, Math.ceil((span.start * sr) / HOP));
  const last = Math.min(frames.length - 1, Math.ceil((span.end * sr) / HOP) - 1);
  let lo = first;
  let hi = last;
  if (hi < lo) {
    lo = hi = Math.min(frames.length - 1, Math.max(0, Math.round(((span.start + span.end) / 2) * sr / HOP)));
  }
  for (let i = lo; i <= hi; i++) for (let p = 0; p < 12; p++) m[p] += frames[i][p] / (hi - lo + 1);
  return m;
}

function cosine(a, b) {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let p = 0; p < 12; p++) {
    ab += a[p] * b[p];
    aa += a[p] * a[p];
    bb += b[p] * b[p];
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

const isSilent = (c) => Math.hypot(...c) < SILENT;

/** RMS of pcm[i0, i1). */
function rms(pcm, i0, i1) {
  let s = 0;
  for (let i = i0; i < i1; i++) s += pcm[i] * pcm[i];
  return i1 > i0 ? Math.sqrt(s / (i1 - i0)) : 0;
}

/** The 95th-percentile RMS of HOP-sample frames of the whole source. */
function loudRms(pcm) {
  const frames = [];
  for (let i = 0; i < pcm.length; i += HOP) frames.push(rms(pcm, i, Math.min(pcm.length, i + HOP)));
  if (!frames.length) return 0;
  frames.sort((a, b) => a - b);
  return frames[Math.min(frames.length - 1, Math.floor(GATE_PERCENTILE * frames.length))];
}

/** Relative noise gate: the span's source RMS is under 2% of the loud-frame RMS. */
function isQuiet(pcm, span, sr, loud) {
  const i0 = Math.max(0, Math.round(span.start * sr));
  const i1 = Math.min(pcm.length, Math.round(span.end * sr));
  return rms(pcm, i0, i1) < GATE * loud;
}

/** Chroma of the whole arrangement rendered over the recording's length. */
function renderedChroma(arr, length, sr) {
  return chromagram(renderNotes([...arr.melody, ...arr.voicing, ...arr.bass], sr, length / sr), sr, HOP);
}

/**
 * How well notes account for a recording, 0..1: they are played back and
 * compared second by second, the loud seconds counting most.
 * @param {Note[]} notes
 * @param {Float32Array} pcm
 * @param {number} sr
 * @param {number} [tune]
 */
export function soundMatch(notes, pcm, sr, tune = 1) {
  const src = chromagram(pcm, sr, HOP, tune);
  const ren = chromagram(renderNotes(notes, sr, pcm.length / sr), sr, HOP);
  const loud = loudRms(pcm);
  let sum = 0;
  let all = 0;
  for (let start = 0; start < pcm.length / sr; start += 1) {
    const span = { start, end: Math.min(pcm.length / sr, start + 1) };
    if (isQuiet(pcm, span, sr, loud)) continue;
    const weight = Math.sqrt(rms(pcm, Math.round(span.start * sr), Math.round(span.end * sr)));
    sum += weight * cosine(spanChroma(src, span, sr), spanChroma(ren, span, sr));
    all += weight;
  }
  return all ? sum / all : 0;
}

/**
 * Check an arrangement against the recording. Per chord span, cosine of the
 * mean source chroma and the mean rendered-arrangement chroma. Below 0.75 the
 * span is re-named once with nameChord on its source notes (each amp times
 * 1 + source chroma at its pitch class, the melody line times 0.3) and its voicing rebuilt; if it is
 * still below 0.75 it is marked unsure. Silent spans are kept as they are:
 * no chroma, or a source RMS under 2% of the whole source's 95th-percentile
 * frame RMS (quiet noise, a fade, the wrong tab).
 * Returns a new Arrangement; the input is not changed.
 * @param {Arrangement} arr
 * @param {Float32Array} sourcePcm
 * @param {number} sr
 * @param {Note[]} sourceNotes
 * @param {number} [tune] pitch of the recording against A = 440 Hz
 * @param {{rename?:boolean}} [opts] rename false: chords that do not match are only marked
 * @returns {Arrangement}
 */
export function verifyArrangement(arr, sourcePcm, sr, sourceNotes, tune = 1, { rename = true } = {}) {
  const out = structuredClone(arr);
  if (!out.chords.length) return out;
  const src = chromagram(sourcePcm, sr, HOP, tune);
  const ren = renderedChroma(out, sourcePcm.length, sr);
  const loud = loudRms(sourcePcm);
  const top = topLine(sourceNotes, out.split);

  const renamed = [];
  for (const s of out.chords) {
    if (s.chord.symbol === '') continue;
    const want = spanChroma(src, s, sr);
    if (isSilent(want) || isQuiet(sourcePcm, s, sr, loud) || cosine(want, spanChroma(ren, s, sr)) >= MATCH) continue;
    if (!rename) {
      s.unsure = true;
      continue;
    }

    // Re-name from the source notes, weighted by what the recording shows.
    const heardSrc = sourceNotes.filter((x) => overlaps(x, s));
    const heard = heardSrc.map((x) => ({ start: Math.max(x.start, s.start), end: Math.min(x.end, s.end), midi: x.midi, amp: x.amp }));
    // The melody line weighs less, as in arrange(), so it does not rename the chord.
    const isMelody = (x) => out.melody.some((m) => m.midi === x.midi && Math.abs(m.start - x.start) < 1e-6);
    const weighted = heard.map((x, i) => ({
      ...x,
      amp: x.amp * (1 + want[pc(x.midi)]) * (isMelody(heardSrc[i]) ? MELODY_WEIGHT : 1),
    }));
    const { best, candidates } = nameChord(weighted, out.key);
    if (best.symbol === '') {
      s.unsure = true; // the recording sounds here but no source notes name a chord
      continue;
    }
    const old = s.chord;
    s.chord = best;
    s.candidates = candidates;

    // Bass: a filled-in bass follows the new chord; a heard bass stays.
    const strikes = strikeSlices(s, sourceNotes, top);
    for (const slice of strikes) {
      const oldFill = fallbackBass(slice, old);
      const i = out.bass.findIndex(
        (x) => x.start === slice.start && x.end === slice.end && x.midi === oldFill.midi && x.amp === oldFill.amp,
      );
      if (i >= 0) out.bass[i] = fallbackBass(slice, best);
    }
    if (!out.bass.some((x) => overlaps(x, s))) out.bass.push(...strikes.map((slice) => fallbackBass(slice, best)));
    let bassMidi = fallbackBass(s, best).midi;
    const slices = strikes.map((slice) => {
      const here = out.bass.filter((x) => overlaps(x, slice));
      if (here.length) bassMidi = Math.min(...here.map((x) => x.midi));
      return { ...slice, bassMidi };
    });

    // Voicing: rebuilt from the heard notes that are not the bass.
    const isBass = (x) => out.bass.some((m) => m.midi === x.midi && Math.abs(m.start - x.start) < 1e-6);
    const { voicing } = voiceChord(s, best, slices, out.melody, heard.filter((x, i) => !isBass(heardSrc[i])));
    out.voicing = [...out.voicing.filter((v) => v.start < s.start || v.start >= s.end), ...voicing];
    renamed.push({ span: s, want });
  }
  if (!renamed.length) return out;

  out.voicing.sort((a, b) => a.start - b.start || a.midi - b.midi);
  out.bass.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const again = renderedChroma(out, sourcePcm.length, sr);
  for (const { span, want } of renamed) {
    if (cosine(want, spanChroma(again, span, sr)) < MATCH) span.unsure = true;
  }
  return out;
}
