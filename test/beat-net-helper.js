// The trained beat network, read from disk.
import { readFileSync } from 'node:fs';
import { unpackBeatNet } from '../src/analysis/beat-model.js';

let net;
export function beatNet() {
  if (!net) {
    const read = (name) => readFileSync(new URL(`../src/analysis/${name}`, import.meta.url));
    const bin = read('beat-model.bin');
    net = unpackBeatNet(JSON.parse(read('beat-model.json')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length));
  }
  return net;
}
