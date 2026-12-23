// Was a note really struck? A strike makes its pitch louder at that moment; a
// held note the model hears a second time, or an overtone ringing on, does not.

/** @typedef {import('../music/theory.js').Note} Note */

const LOW = 48;
const LOW_WINDOW = 0.12; // s, low pitches need a longer look
const WINDOW = 0.08; // s
const PARTIALS = 3;
const MIN_RISE = 0.2; // octaves of loudness (log2); 98 in 100 real strikes rise more
const TOGETHER = 0.04; // s
const LATE = 0.6; // s, how late the model may notice a chord note
const LATE_RISE = 1.5;
const LATE_MIN_DUR = 0.5; // s
const OVERTONES = [12, 19, 24, 28, 31, 34, 36];
const JOIN_GAP = 0.05; // s
// A melody note played again while it still rings gets hardly louder, but a held one fades.
const MELODY_LOW = 60;
const AGAIN_RISE = -0.05;
const AGAIN_SHARE = 0.75; // of the note before

/** Loudness of one frequency in a Hann window from t0, by an oscillator recurrence. */
function loudness(pcm, sr, freq, t0, len) {
  const n = Math.round(len * sr);
  const first = Math.round(t0 * sr);
  const w = (2 * Math.PI * freq) / sr;
  const hann = (2 * Math.PI) / n;
  const [cw, sw, ch, sh] = [Math.cos(w), Math.sin(w), Math.cos(hann), Math.sin(hann)];
  let [c, s, hc, hs] = [1, 0, 1, 0];
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const v = (pcm[first + i] ?? 0) * (0.5 - 0.5 * hc);
    re += v * c;
    im += v * s;
    [c, s] = [c * cw - s * sw, s * cw + c * sw];
    [hc, hs] = [hc * ch - hs * sh, hs * ch + hc * sh];
  }
  return Math.hypot(re, im) / n;
}

/** How much louder (log2) a note's pitch is just after its start than just before. `tune`: see estimateTuning. */
export function strikeRise(note, pcm, sr, tune = 1) {
  const f0 = 440 * tune * 2 ** ((note.midi - 69) / 12);
  const len = note.midi < LOW ? LOW_WINDOW : WINDOW;
  let before = 0;
  let after = 0;
  for (let h = 1; h <= PARTIALS && f0 * h < sr * 0.45; h++) {
    before += loudness(pcm, sr, f0 * h, note.start - len - 0.015, len);
    after += Math.max(loudness(pcm, sr, f0 * h, note.start + 0.01, len), loudness(pcm, sr, f0 * h, note.start + 0.04, len));
  }
  return Math.log2((after + 1e-6) / (before + 1e-6));
}

/** Whether a note is only an overtone (octave, twelfth, two octaves) of a louder one struck with it. */
export function isOvertone(note, notes) {
  return notes.some((y) => [12, 19, 24].includes(note.midi - y.midi) && Math.abs(y.start - note.start) < TOGETHER && note.amp < 0.7 * y.amp);
}

/**
 * A long note that was not struck where it starts may belong to the chord
 * just before: the model noticed it late. Its start is moved to that chord.
 * @returns {Note|null}
 */
function heardLate(note, struck, prev, pcm, sr, tune) {
  if (note.end - note.start < LATE_MIN_DUR) return null;
  const before = struck.filter((y) => y.start < note.start - TOGETHER && y.start > note.start - LATE);
  const at = before.at(-1)?.start;
  if (at === undefined || (prev && prev.end > at)) return null;
  const chord = before.filter((y) => at - y.start < TOGETHER);
  if (chord.length < 3 || chord.some((y) => OVERTONES.includes(note.midi - y.midi))) return null;
  const moved = { ...note, start: at };
  return strikeRise(moved, pcm, sr, tune) >= LATE_RISE ? moved : null;
}

/**
 * Drop notes that were not struck; one that carries on the same pitch is
 * joined to the note before it.
 * @param {Note[]} notes in time order
 * @param {Float32Array} pcm the recording
 * @param {number} sr
 * @param {number} [tune] pitch of the recording against A = 440 Hz
 * @returns {Note[]} new notes; the input is not changed
 */
export function onlyStruck(notes, pcm, sr, tune = 1) {
  const last = new Map();
  const out = [];
  for (const note of notes) {
    const prev = last.get(note.midi);
    const rise = strikeRise(note, pcm, sr, tune);
    const joins = prev && note.start - prev.end < JOIN_GAP;
    const again = joins && note.midi >= MELODY_LOW && rise >= AGAIN_RISE && note.amp >= AGAIN_SHARE * prev.amp;
    if (rise < MIN_RISE && !again) {
      if (joins) {
        if (!isOvertone(note, notes)) prev.end = Math.max(prev.end, note.end);
        continue;
      }
      const moved = heardLate(note, out, prev, pcm, sr, tune);
      if (moved) {
        last.set(moved.midi, moved);
        out.push(moved);
      }
      continue;
    }
    const x = { ...note };
    last.set(x.midi, x);
    out.push(x);
  }
  return out.sort((a, b) => a.start - b.start || a.midi - b.midi);
}
