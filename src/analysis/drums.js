// Where a drummer keeps the beat. The snare drum sounds between 2 and 6 kHz, where a piano has little, and in most songs
// it strikes on the beats 2 and 4. In a recording made to a click that tells which lines of its grid are beats, also
// where the long chords of the piano fall between them.

const LOW = 2000; // Hz
const HIGH = 6000;
const HOP = 0.005; // s
const BEFORE = 3; // hops: louder than so long ago
const AROUND = 6; // hops beside its line a stroke may be
const QUIET = 1e-3; // of the usual loudness
const SHORT = 0.85; // s from one stroke of the snare to the next: two beats
const LONG = 2.6;
const FEW = 8; // strokes
const MIDDLE = 60; // midi: higher strings are heard more up there
const LOUDER = 0.5; // times the usual rise of the sound, on top of what the piano explains
const SURE = 10; // standard errors: what is no drum reaches 8

/** A filter of the second order. @param {Float32Array} x @param {number} f of the sample rate @param {boolean} high */
function pass(x, f, high) {
  const w = 2 * Math.PI * f;
  const c = Math.cos(w);
  const a = Math.sin(w) / Math.SQRT2;
  const b1 = high ? -(1 + c) : 1 - c;
  const b0 = Math.abs(b1) / 2;
  const out = new Float32Array(x.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b0 * x2 + 2 * c * y1 - (1 - a) * y2) / (1 + a);
    [x2, x1, y2, y1] = [x1, x[i], y1, y];
    out[i] = y;
  }
  return out;
}

/** How much louder it gets between 2 and 6 kHz, every 5 ms. @param {Float32Array} pcm @param {number} sr */
export function strokes(pcm, sr) {
  const x = pass(pass(pass(pcm, LOW / sr, true), LOW / sr, true), Math.min(0.45, HIGH / sr), false);
  const size = Math.round(HOP * sr);
  const loud = new Float32Array(Math.floor(x.length / size));
  for (let k = 0; k < loud.length; k++) {
    let sum = 0;
    for (let i = k * size; i < (k + 1) * size; i++) sum += x[i] * x[i];
    loud[k] = Math.sqrt(sum / size);
  }
  const usual = loud.reduce((s, v) => s + v, 0) / Math.max(1, loud.length);
  return { hop: size / sr, rise: loud.map((v, k) => Math.max(0, Math.log((v + QUIET * usual) / ((loud[k - BEFORE] ?? 0) + QUIET * usual))) * Math.min(1, v / usual)) };
}

/** Least squares: what each column has to do with y. @param {ArrayLike<number>[]} columns @returns {{by:number[], error:number[]}|null} */
function fit(columns, y) {
  const m = columns.length;
  const n = y.length;
  // [X'X | 1], turned into [1 | its inverse]
  const rows = columns.map((a, r) => [...columns.map((b) => dot(a, b)), ...columns.map((_, c) => (c === r ? 1 : 0))]);
  for (let c = 0; c < m; c++) {
    const pivot = rows[c][c];
    if (Math.abs(pivot) < 1e-9) return null;
    rows[c] = rows[c].map((v) => v / pivot);
    for (let r = 0; r < m; r++) if (r !== c) rows[r] = rows[r].map((v, k) => v - rows[r][c] * rows[c][k]);
  }
  const inverse = rows.map((row) => row.slice(m));
  const to = columns.map((a) => dot(a, y));
  const by = inverse.map((row) => dot(row, to));
  let left = 0;
  for (let l = 0; l < n; l++) left += (y[l] - columns.reduce((sum, a, c) => sum + by[c] * a[l], 0)) ** 2;
  return { by, error: inverse.map((row, r) => Math.sqrt((row[r] * left) / Math.max(1, n - m))) };
}
const dot = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};

/**
 * The strokes of the snare drum on the grid of a click.
 * @param {{hop:number, rise:Float32Array}} heard from strokes
 * @param {{gap:number, first:number}} click from clickOf
 * @param {{start:number, midi:number, amp:number}[]} notes of the piano: its strikes are heard up there as well
 * @returns {{first:number, every:number, sure:number}|null} in seconds; null where no drum keeps the beat
 */
export function snareOf({ hop, rise }, { gap, first }, notes) {
  const from = Math.ceil(-first / gap);
  const n = Math.floor((rise.length * hop - first) / gap) - from;
  if (n < FEW) return null;
  const heard = new Float32Array(n);
  const piano = [new Float32Array(n).fill(1), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let l = 0; l < n; l++) {
    const k = Math.round((first + (from + l) * gap) / hop);
    for (let i = Math.max(0, k - AROUND); i <= k + AROUND && i < rise.length; i++) heard[l] = Math.max(heard[l], rise[i]);
  }
  for (const x of notes) {
    const l = Math.round((x.start - first) / gap) - from;
    if (l < 0 || l >= n) continue;
    piano[x.midi < MIDDLE ? 1 : 2][l] += x.amp;
    piano[3][l] = 1;
  }
  const usual = dot(heard, piano[0]) / n;
  let best = null;
  for (let every = Math.ceil(SHORT / gap); every * gap <= LONG; every++) {
    for (let at = 0; at < every; at++) {
      if (Math.floor((n - at) / every) < FEW) continue;
      const snare = Float32Array.from(heard, (_, l) => (l % every === at ? 1 : 0));
      const found = fit([...piano, snare], heard);
      if (!found) continue;
      const louder = found.by[4] / usual;
      const sure = found.by[4] / found.error[4];
      if (louder > LOUDER && sure > (best?.sure ?? SURE)) best = { first: first + (from + at) * gap, every: every * gap, sure, louder };
    }
  }
  return best;
}
