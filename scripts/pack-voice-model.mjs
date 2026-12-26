// Make the networks that take a singer and a band out of a recording, from Spleeter (Deezer, MIT). Of its two networks for
// "2 stems" the one that hears the instruments: vendor/voice-model. And its four networks for "4 stems": vendor/parts. In
// one channel instead of two, batch normalisation folded into two numbers, large tables in 8 bits.
// Run: node scripts/pack-voice-model.mjs <folder of the checkpoint for 2 stems> <the same for 4 stems>
//   https://github.com/deezer/spleeter/releases/download/v1.4.0/2stems.tar.gz and 4stems.tar.gz
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pack } from './pack-pocket-ear.mjs';

const TINY = 1e-3; // of the batch normalisation
const DEPTH = 6;

/** A number of 7 bits a byte. @returns {[number, number]} it, and where the next thing is */
function varint(b, i) {
  for (let value = 0, by = 1; ; by *= 128) {
    const c = b[i++];
    value += (c & 127) * by;
    if (c < 128) return [value, i];
  }
}

/** The fields of a protocol buffer. @returns {Map<number, any[]>} */
function fields(b) {
  const out = new Map();
  for (let i = 0; i < b.length; ) {
    let [tag, value] = [0, 0];
    [tag, i] = varint(b, i);
    if ((tag & 7) === 0) [value, i] = varint(b, i);
    else if ((tag & 7) === 2) {
      let n;
      [n, i] = varint(b, i);
      value = b.subarray(i, (i += n));
    } else value = b.subarray(i, (i += 4));
    out.set(tag >> 3, [...(out.get(tag >> 3) ?? []), value]);
  }
  return out;
}

/** The entries of a block of the index, which is a table of LevelDB. */
function block(b, at, size) {
  const d = b.subarray(at, at + size);
  const end = d.length - 4 * (d.readUInt32LE(d.length - 4) + 1);
  const out = [];
  let key = Buffer.alloc(0);
  for (let i = 0; i < end; ) {
    let [shared, own, n] = [0, 0, 0];
    [shared, i] = varint(d, i);
    [own, i] = varint(d, i);
    [n, i] = varint(d, i);
    key = Buffer.concat([key.subarray(0, shared), d.subarray(i, (i += own))]);
    out.push([key.toString(), d.subarray(i, (i += n))]);
  }
  return out;
}

/** The tables of a TensorFlow checkpoint by name. */
export function readCheckpoint(dir) {
  const index = readFileSync(join(dir, 'model.index'));
  const data = readFileSync(join(dir, 'model.data-00000-of-00001'));
  const place = (b, i = 0) => {
    const [at, next] = varint(b, i);
    const [size, after] = varint(b, next);
    return [at, size, after];
  };
  const foot = index.subarray(-48);
  const [at, size] = place(foot, place(foot)[2]);
  const tables = {};
  for (const [, where] of block(index, at, size)) {
    for (const [name, entry] of block(index, ...place(where).slice(0, 2))) {
      const is = name && fields(entry);
      if (!is || is.get(1)?.[0] !== 1) continue; // only 32-bit floats
      const shape = (is.has(2) ? fields(is.get(2)[0]).get(2) ?? [] : []).map((d) => fields(d).get(1)?.[0] ?? 0);
      const from = is.get(4)?.[0] ?? 0;
      tables[name] = { shape, data: Float32Array.from({ length: shape.reduce((x, y) => x * y, 1) }, (_, i) => data.readFloatLE(from + 4 * i)) };
    }
  }
  return tables;
}

/** One of the networks of a checkpoint. The second (which = 1): conv2d_7 to _13, conv2d_transpose_6 to _11, batch_normalization_12 to _23. */
export function chosen(all, which) {
  const out = {};
  const numbered = (name, i) => (i ? `${name}_${i}` : name);
  const layer = (name, conv, norm) => {
    const { shape, data } = all[`${conv}/kernel`];
    out[`${name}.filter`] = { shape, data };
    out[`${name}.bias`] = all[`${conv}/bias`];
    if (norm === null) return;
    const [gamma, beta, mean, variance] = ['gamma', 'beta', 'moving_mean', 'moving_variance'].map((x) => all[`${numbered('batch_normalization', norm)}/${x}`].data);
    const by = gamma.map((g, i) => g / Math.sqrt(variance[i] + TINY));
    out[`${name}.by`] = { shape: [by.length], data: by };
    out[`${name}.plus`] = { shape: [by.length], data: beta.map((b, i) => b - mean[i] * by[i]) };
  };
  for (let i = 0; i < DEPTH; i++) {
    layer(`down${i}`, numbered('conv2d', 7 * which + i), 12 * which + i);
    layer(`up${i}`, numbered('conv2d_transpose', 6 * which + i), 12 * which + 6 + i);
  }
  layer('mask', numbered('conv2d', 7 * which + 6), null);
  // Both channels hear the same: their filters are added up.
  const { shape: [h, w, , depth], data } = out['down0.filter'];
  out['down0.filter'] = { shape: [h, w, 1, depth], data: Float32Array.from({ length: h * w * depth }, (_, i) => data[(i - (i % depth)) * 2 + (i % depth)] + data[(i - (i % depth)) * 2 + depth + (i % depth)]) };
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [two, four] = process.argv.slice(2).map(readCheckpoint);
  const networks = [[two, 1, 'voice-model'], ...['voice', 'drums', 'bass', 'rest'].map((part, i) => [four, i, `parts/${part}`])];
  for (const [all, which, folder] of networks) {
    const to = new URL(`../vendor/${folder}/`, import.meta.url);
    mkdirSync(to, { recursive: true });
    const { index, bytes } = pack(chosen(all, which));
    writeFileSync(new URL('weights.bin', to), bytes);
    writeFileSync(new URL('weights.json', to), JSON.stringify(index));
    console.log(`vendor/${folder}: ${(bytes.length / 1e6).toFixed(1)} MB`);
  }
}
