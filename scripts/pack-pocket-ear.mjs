// Make vendor/pocket-ear from Magenta's "Onsets and Frames" for the browser
// (onsets_frames_uni_q2, Apache-2.0): only the parts the site uses, batch
// normalisation folded into the filters, large tables in 8 bits with one scale
// per output. Run: node scripts/pack-pocket-ear.mjs <folder of the checkpoint>
//   https://storage.googleapis.com/magentadata/js/checkpoints/transcription/onsets_frames_uni_q2/
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const LARGE = 20_000; // numbers; smaller tables stay exact
const CELL = 'cudnn_lstm/rnn/multi_rnn_cell/cell_0/cudnn_compatible_lstm_cell';

/** The checkpoint's tables by name. */
export function readCheckpoint(dir) {
  const w = {};
  for (const group of JSON.parse(readFileSync(join(dir, 'weights_manifest.json'), 'utf8'))) {
    const b = Buffer.concat(group.paths.map((p) => readFileSync(join(dir, p))));
    let at = 0;
    for (const { name, shape, quantization: q } of group.weights) {
      const data = new Float32Array(shape.reduce((x, y) => x * y, 1));
      const size = !q ? 4 : q.dtype === 'uint16' ? 2 : 1;
      for (let i = 0; i < data.length; i++) {
        const o = at + i * size;
        data[i] = !q ? b.readFloatLE(o) : (size === 2 ? b.readUInt16LE(o) : b[o]) * q.scale + q.min;
      }
      at += data.length * size;
      w[name] = { shape, data };
    }
  }
  return w;
}

/** The tables the site needs, with short names. */
export function chosen(w) {
  const out = {};
  for (const [scope, to] of [['onsets', 'onset'], ['frame', 'frame']]) {
    for (let i = 0; i < 3; i++) {
      const get = (n) => w[`${scope}/conv${i}/${n}`];
      const [kernel, beta, mean, variance] = ['weights', 'BatchNorm/beta', 'BatchNorm/moving_mean', 'BatchNorm/moving_variance'].map(get);
      const n = beta.data.length;
      const scale = Float32Array.from(variance.data, (v) => 1 / Math.sqrt(v + 1e-3));
      out[`${to}.conv${i}.filter`] = { shape: kernel.shape, data: Float32Array.from(kernel.data, (v, j) => v * scale[j % n]) };
      out[`${to}.conv${i}.bias`] = { shape: [n], data: Float32Array.from(beta.data, (b, j) => b - mean.data[j] * scale[j]) };
    }
    const dense = (from, name) => ['weights', 'biases'].forEach((k, i) => (out[`${to}.${name}.${['m', 'b'][i]}`] = w[`${scope}/${from}/${k}`]));
    dense('fc_end', 'wide');
    if (to === 'frame') dense('activation_probs', 'keys');
    out[`${to}.memory.m`] = w[`${scope}/${CELL}/kernel`];
    out[`${to}.memory.b`] = w[`${scope}/${CELL}/bias`];
    dense(to === 'onset' ? 'onset_probs' : 'frame_probs', 'out');
  }
  return out;
}

/** One file: 8-bit tables ({scale}: where their scales are, one per column), the rest as 32-bit floats. */
export function pack(tables) {
  const parts = [];
  let at = 0;
  const put = (bytes) => {
    const from = at;
    parts.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
    at += bytes.length + parts.at(-1).length;
    return from;
  };
  const weights = Object.entries(tables).map(([name, { shape, data }]) => {
    if (data.length < LARGE) return { name, shape, at: put(Buffer.from(Float32Array.from(data).buffer)) };
    const columns = shape.at(-1);
    const scale = new Float32Array(columns);
    data.forEach((v, i) => (scale[i % columns] = Math.max(scale[i % columns], Math.abs(v) / 127)));
    const small = Int8Array.from(data, (v, i) => Math.round(v / (scale[i % columns] || 1)));
    return { name, shape, scale: put(Buffer.from(scale.buffer)), at: put(Buffer.from(small.buffer)) };
  });
  const bytes = Buffer.concat(parts);
  const version = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  return { index: { type: 'i8', bytes: at, version, weights }, bytes };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const to = new URL('../vendor/pocket-ear/', import.meta.url);
  mkdirSync(to, { recursive: true });
  const { index, bytes } = pack(chosen(readCheckpoint(process.argv[2])));
  writeFileSync(new URL('weights.bin', to), bytes);
  writeFileSync(new URL('weights.json', to), JSON.stringify(index));
  console.log(`vendor/pocket-ear: ${(bytes.length / 1e6).toFixed(1)} MB`);
}
