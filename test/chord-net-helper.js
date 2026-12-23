// The trained chord network, read from disk.
import { readFileSync } from 'node:fs';
import { unpackChordNet } from '../src/music/chord-model.js';

let net;
export function chordNet() {
  if (!net) {
    const read = (name) => readFileSync(new URL(`../src/music/${name}`, import.meta.url));
    const bin = read('chord-model.bin');
    net = unpackChordNet(JSON.parse(read('chord-model.json')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length));
  }
  return net;
}
