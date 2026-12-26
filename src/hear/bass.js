// The part of a bass player, from what the pocket ear hears in the bass alone. A bass plays one note at a time, so of
// everything that was heard only one strong line stays.

/** @typedef {{midi:number, start:number, end:number, amp:number}} Heard */

const SR = 22050; // of the recordings here
const LOWEST = 23; // B0, the open string of a five-string bass
const HIGHEST = 62;
const WINDOW = 4096; // samples: long enough for the lowest tones
const PARTIALS = 3;
const STRIKE = 0.02; // s after which a string sounds
const BEFORE = 0.04; // s between the sound before a strike and the strike
const LOUD = 0.25; // of all notes: they tell how strong this bass is
const FAINT = 0.6; // powers of ten below them: not the bass any more
const SHORT = 0.05; // s
const TOGETHER = 0.09; // s: only one of these is played
const NOTHING = 1e-6;

const LOW = 250; // Hz: up to here a bass has most of its sound
// Of all that is low so much is a bass, where somebody plays one. The small network takes up to 0.24 of a left hand for a
// bass, the large one next to nothing.
const LEADS = { small: 0.3, large: 0.1 };

const hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));

/** How strong a tone and its first overtones are, from a sample on. */
function strength(pcm, hz, from) {
  let sum = NOTHING;
  for (let k = 1; k <= PARTIALS; k++) {
    const turn = (2 * Math.PI * k * hz) / SR;
    let [re, im] = [0, 0];
    for (let i = 0; i < WINDOW; i++) {
      const v = (pcm[from + i] ?? 0) * hann[i];
      re += v * Math.cos(turn * i);
      im += v * Math.sin(turn * i);
    }
    sum += re * re + im * im;
  }
  return Math.log10(sum);
}

/**
 * @param {Heard[]} notes what was heard in the bass alone
 * @param {Float32Array} pcm the bass alone, at 22050 Hz
 * @param {number} [tune] the pitch of the recording, see detectNotes
 * @returns {Heard[]} one line
 */
export function bassLine(notes, pcm, tune = 1) {
  const all = notes
    .filter((x) => x.midi >= LOWEST && x.midi <= HIGHEST && x.end - x.start > SHORT)
    .map((x) => {
      const hz = 440 * tune * 2 ** ((x.midi - 69) / 12);
      const from = Math.round((x.start + STRIKE) * SR);
      const loud = strength(pcm, hz, from);
      return { x, loud, grows: loud > strength(pcm, hz, from - WINDOW - Math.round(BEFORE * SR)) };
    });
  if (!all.length) return [];
  const usual = all.map((a) => a.loud).sort((a, b) => b - a)[Math.floor(all.length * LOUD)];
  const line = [];
  for (const a of all.filter((a) => a.grows && a.loud > usual - FAINT).sort((a, b) => a.x.start - b.x.start)) {
    const last = line.at(-1);
    if (!last || a.x.start - last.x.start >= TOGETHER) line.push(a);
    // The lower one, unless the other is much stronger: the overtones of a string are heard as notes, too.
    else if (a.loud > last.loud + (a.x.midi > last.x.midi ? FAINT : -FAINT)) line[line.length - 1] = a;
  }
  return line.map(({ x }, i) => ({ midi: x.midi, start: x.start, end: Math.min(x.end, line[i + 1]?.x.start ?? Infinity), amp: x.amp }));
}

/** How strong everything under LOW is in a recording: two low-pass filters in a row. */
function lowSound(pcm) {
  const turn = (2 * Math.PI * LOW) / SR;
  const filters = [0.5412, 1.3066].map((q) => { // Butterworth, 4th order
    const alpha = Math.sin(turn) / (2 * q);
    const all = 1 + alpha;
    return { b: (1 - Math.cos(turn)) / 2 / all, a1: (-2 * Math.cos(turn)) / all, a2: (1 - alpha) / all, x1: 0, x2: 0, y1: 0, y2: 0 };
  });
  let sum = 0;
  for (let v of pcm) {
    for (const f of filters) {
      const y = f.b * (v + 2 * f.x1 + f.x2) - f.a1 * f.y1 - f.a2 * f.y2;
      [f.x2, f.x1, f.y2, f.y1, v] = [f.x1, v, f.y1, y, y];
    }
    sum += v * v;
  }
  return sum;
}

/** Whether somebody plays a bass. @param {Float32Array} pcm @param {Float32Array} bass what a network leaves of it @param {'small'|'large'} [network] */
export const hasBass = (pcm, bass, network = 'small') => lowSound(bass) > LEADS[network] * lowSound(pcm);
