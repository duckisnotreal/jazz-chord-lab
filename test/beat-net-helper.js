// The trained small networks, read from disk.
import { readFileSync } from 'node:fs';
import { createBeatNet } from '../src/analysis/beat-net.js';
import { unpackModel } from '../src/analysis/recurrent-model.js';
import { createHandsNet } from '../src/arrange/hands-net.js';

function reader(path, create) {
  let net;
  return () => {
    if (!net) {
      const read = (end) => readFileSync(new URL(`../src/${path}${end}`, import.meta.url));
      const bin = read('.bin');
      net = create(unpackModel(JSON.parse(read('.json')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length)));
    }
    return net;
  };
}
export const beatNet = reader('analysis/beat-model', createBeatNet);
export const handsNet = reader('arrange/hands-model', createHandsNet);
