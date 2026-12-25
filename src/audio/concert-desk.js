// The desk of the concert grand: it keeps the recordings that arrived and works out the sound of a performance, one
// block after the other. It works beside the page (concert-worker.js); where that is not possible, in the page.
import { bodyFor, createConcert } from './concert.js';
import { LAYERS, brightnessOf, dampingOf, fileOf, layerFor, levelOf, ratioOf, recordedFor } from './grand.js';
import { RECORDED } from './grand-levels.js';

/**
 * The recording that plays a note: the right one, or the nearest that is here by now.
 * @param {{midi:number, touch:number}} strike @param {(file:string)=>boolean} has
 * @returns {{from:number, layer:number}|null}
 */
export function choose({ midi, touch }, has) {
  const right = { from: recordedFor(midi), layer: layerFor(touch) };
  if (has(fileOf(right.from, right.layer))) return right;
  let best = null;
  let least = Infinity;
  for (const from of RECORDED) {
    for (const layer of LAYERS) {
      const far = 12 * Math.max(0, Math.abs(from - midi) - 1) + Math.abs(layer - touch); // another strength sounds better than another string
      if (far < least && has(fileOf(from, layer))) [best, least] = [{ from, layer }, far];
    }
  }
  return best;
}

/**
 * What it understands: {do:'warm', rate} get ready; {do:'sound', file, left, right, rate, begins} a recording; {do:'forget', files};
 * {do:'open', id, rate, strikes, feet, from, level, tune} a performance; {do:'more', id} its next block; {do:'close'}.
 * @param {(message:{id:number, left:Float32Array, right:Float32Array}, give:ArrayBuffer[])=>void} answer
 * @returns {(message:any)=>void}
 */
export function createDesk(answer) {
  const sounds = new Map(); // file -> recording
  let open = null;
  const work = {
    warm: ({ rate }) => bodyFor(rate),
    sound: ({ file, left, right, rate, begins }) => sounds.set(file, { left, right, rate, begins }),
    forget: ({ files }) => files.forEach((file) => sounds.delete(file)),
    open({ id, rate, strikes, feet, from, level = 1, tune = 1 }) {
      const voiceFor = (x) => {
        const found = choose(x, (file) => sounds.has(file));
        if (!found) return null;
        return {
          recording: sounds.get(fileOf(found.from, found.layer)),
          ratio: tune * ratioOf(found.from, x.midi),
          gain: level * levelOf(found.from, found.layer, x.touch),
          bright: brightnessOf(found.layer, x.touch),
        };
      };
      open = { id, concert: createConcert({ rate, strikes, feet, from, voiceFor, dampingOf }) };
    },
    more({ id }) {
      if (open?.id !== id) return;
      const [left, right] = open.concert.next();
      answer({ id, left, right }, [left.buffer, right.buffer]);
    },
    close() {
      open = null;
    },
  };
  return (message) => work[message.do](message);
}
