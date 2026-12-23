// Offline additive render of notes to PCM (pure, no Web Audio). Used to
// compare an arrangement with the recording.

/** @typedef {import('../music/theory.js').Note} Note */

const HARMONICS = [1, 0.5, 0.25]; // fundamental, 2nd and 3rd harmonic
const ATTACK = 0.01; // s
const RELEASE = 0.01; // s, linear fade at the note end (no click)
const DECAY = 1.0; // s, exponential decay time constant
const GAIN = 0.2;

/**
 * Render notes as additive sines: fundamental + 2 harmonics at 0.5 / 0.25,
 * 10 ms attack, exponential decay. Notes may start before 0 (only the part
 * from 0 on is written).
 * @param {Note[]} notes
 * @param {number} [sr]
 * @param {number} [dur] seconds; default the last note end
 * @returns {Float32Array}
 */
export function renderNotes(notes, sr = 22050, dur) {
  const total = dur ?? Math.max(0, ...notes.map((x) => x.end));
  const out = new Float32Array(Math.ceil(total * sr - 1e-9));
  for (const note of notes) {
    const i0 = Math.max(0, Math.round(note.start * sr));
    const i1 = Math.min(out.length, Math.round(note.end * sr));
    if (i1 <= i0) continue;
    const f0 = 440 * 2 ** ((note.midi - 69) / 12);
    const decayStep = Math.exp(-1 / (DECAY * sr));
    // Oscillators by rotation (cos/sin recurrence), one per harmonic below Nyquist.
    const osc = [];
    for (let h = 0; h < HARMONICS.length; h++) {
      const f = f0 * (h + 1);
      if (f >= sr / 2) break;
      const w = (2 * Math.PI * f) / sr;
      const phase = w * (i0 - note.start * sr);
      osc.push({ a: HARMONICS[h], c: Math.cos(w), s: Math.sin(w), x: Math.cos(phase), y: Math.sin(phase) });
    }
    let env = GAIN * note.amp * Math.exp(-Math.max(0, i0 / sr - note.start) / DECAY);
    const endT = note.end;
    for (let i = i0; i < i1; i++) {
      const t = i / sr - note.start;
      let g = env;
      if (t < ATTACK) g *= t / ATTACK;
      const left = endT - i / sr;
      if (left < RELEASE) g *= left / RELEASE;
      let v = 0;
      for (const o of osc) {
        v += o.a * o.y;
        const x = o.x * o.c - o.y * o.s;
        o.y = o.y * o.c + o.x * o.s;
        o.x = x;
      }
      out[i] += g * v;
      env *= decayStep;
    }
  }
  return out;
}
