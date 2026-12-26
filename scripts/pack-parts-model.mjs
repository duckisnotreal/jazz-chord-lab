// Make vendor/parts-model from the tables that scripts/convert-demucs.py wrote: the large ones in 8 bits, in files that
// every server takes. Run: node scripts/pack-parts-model.mjs <folder of the tables>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pack } from './pack-pocket-ear.mjs';

const LARGEST = 22_000_000; // bytes

const folder = process.argv[2];
const raw = readFileSync(join(folder, 'tables.bin'));
const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const tables = Object.fromEntries(JSON.parse(readFileSync(join(folder, 'tables.json'), 'utf8')).map(({ name, shape, at }) => [name, { shape, data: all.subarray(at, at + shape.reduce((a, b) => a * b, 1)) }]));
const { index, bytes } = pack(tables);
const to = new URL('../vendor/parts-model/', import.meta.url);
mkdirSync(to, { recursive: true });
index.files = [];
for (let at = 0; at < bytes.length; at += LARGEST) {
  index.files.push(`weights-${index.files.length + 1}.bin`);
  writeFileSync(new URL(index.files.at(-1), to), bytes.subarray(at, at + LARGEST));
}
writeFileSync(new URL('weights.json', to), JSON.stringify(index));
console.log(`vendor/parts-model: ${(bytes.length / 1e6).toFixed(1)} MB in ${index.files.length} files`);
