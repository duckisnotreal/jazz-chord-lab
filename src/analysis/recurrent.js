// The small trained networks that read a row of events (strikes, notes) in both directions: one plain layer, two gated
// recurrent ones, one plain layer.
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** The sum of a[i] * b[i] over `n` numbers from places `p` and `q`; four at a time is three times as fast. */
function dot(a, p, b, q, n) {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let i = 0;
  for (; i + 3 < n; i += 4) {
    s0 += a[p + i] * b[q + i];
    s1 += a[p + i + 1] * b[q + i + 1];
    s2 += a[p + i + 2] * b[q + i + 2];
    s3 += a[p + i + 3] * b[q + i + 3];
  }
  for (; i < n; i++) s0 += a[p + i] * b[q + i];
  return s0 + s1 + s2 + s3;
}

/**
 * @param {{width:number, tensors:Record<string, Float32Array>}} model
 * @param {number} INPUTS numbers about each event
 * @param {number} OUT numbers that come out for it
 * @returns {(rows:Float32Array)=>Float64Array}
 */
export function createRecurrent({ width: H, tensors }, INPUTS, OUT) {
  const W = Object.fromEntries(Object.entries(tensors).map(([name, a]) => [name, Float64Array.from(a)])); // faster than single precision here
  /** One direction of a gated recurrent layer, over rows of `inputs` numbers. */
  const recurrent = (x, inputs, n, name, backward, out, at) => {
    const wi = W[`${name}.i`];
    const wh = W[`${name}.h`];
    const bi = W[`${name}.bi`];
    const bh = W[`${name}.bh`];
    const h = new Float64Array(H);
    const own = new Float64Array(3 * H);
    const past = new Float64Array(3 * H);
    for (let step = 0; step < n; step++) {
      const r = backward ? n - 1 - step : step;
      for (let j = 0; j < 3 * H; j++) {
        own[j] = bi[j] + dot(wi, j * inputs, x, r * inputs, inputs);
        past[j] = bh[j] + dot(wh, j * H, h, 0, H);
      }
      for (let j = 0; j < H; j++) {
        const reset = sigmoid(own[j] + past[j]);
        const keep = sigmoid(own[H + j] + past[H + j]);
        const fresh = Math.tanh(own[2 * H + j] + reset * past[2 * H + j]);
        h[j] = (1 - keep) * fresh + keep * h[j];
        out[r * 2 * H + at + j] = h[j];
      }
    }
  };
  return (seen) => {
    const n = seen.length / INPUTS;
    const rows = Float64Array.from(seen, (v, i) => (v - W.mean[i % INPUTS]) / W.std[i % INPUTS]);
    let x = new Float64Array(n * H);
    for (let r = 0; r < n; r++) for (let j = 0; j < H; j++) x[r * H + j] = Math.max(0, W.inb[j] + dot(W.in, j * INPUTS, rows, r * INPUTS, INPUTS));
    let inputs = H;
    for (const layer of ['a', 'b']) {
      const y = new Float64Array(n * 2 * H);
      recurrent(x, inputs, n, `${layer}f`, false, y, 0);
      recurrent(x, inputs, n, `${layer}b`, true, y, H);
      x = y;
      inputs = 2 * H;
    }
    const out = new Float64Array(n * OUT);
    for (let r = 0; r < n; r++) for (let j = 0; j < OUT; j++) out[r * OUT + j] = W.outb[j] + dot(W.out, j * 2 * H, x, r * 2 * H, 2 * H);
    return out;
  };
}
