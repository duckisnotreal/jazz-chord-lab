// The desk of the concert grand: it keeps the recordings that arrived and works out the sound of a performance, one
// block after the other. It works beside the page (concert-worker.js); where that is not possible, in the page.
import { BLOCK, bodyFor, createConcert } from './concert.js';
import { LAYERS, brightnessOf, dampingOf, fileOf, layerFor, levelOf, loudnessOf, ratioOf, recordedFor } from './grand.js';
import { RECORDED } from './grand-levels.js';
import { octavesOf, widthOf } from './tone.js';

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

const ENOUGH = 60000; // samples a second: more is only work
const fewer = (rate) => (rate > 2 * ENOUGH ? 4 : rate > ENOUGH ? 2 : 1);

/** How many samples a block has at this rate. @param {number} rate */
export const blockFor = (rate) => BLOCK * fewer(rate);

/** Twice or four times as many samples: a smooth curve through the ones there are. It goes on from block to block. */
export function createWidener(by) {
  const last = [new Float32Array(3), new Float32Array(3)];
  return (sides) => sides.map((x, c) => {
    const n = x.length;
    const out = new Float32Array(n * by);
    const before = last[c];
    const at = (i) => (i < 0 ? before[i + 3] : x[i]);
    for (let i = 0; i < n; i++) {
      const [p, q, r, s] = [at(i - 3), at(i - 2), at(i - 1), x[i]];
      for (let k = 0; k < by; k++) {
        const t = k / by;
        out[i * by + k] = q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p)));
      }
    }
    before.set(x.subarray(n - 3));
    return out;
  });
}

const TUNE_UP = 400; // ms after a performance began: by then its first blocks are made
const TONE = { midi: 60, rate: 16000, seconds: 5, partials: [1, 0.45, 0.3, 0.14, 0.1, 0.05] };
let tone = null;
/** A simple string, for when no recording arrives: better than silence. @returns {import('./concert.js').Recording} */
function simple() {
  if (tone) return tone;
  const n = TONE.rate * TONE.seconds;
  const left = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / TONE.rate;
    const w = 2 * Math.PI * 440 * 2 ** ((TONE.midi - 69) / 12) * t;
    let sum = 0;
    TONE.partials.forEach((strong, k) => (sum += strong * Math.exp(-t * (0.9 + 0.7 * k)) * Math.sin(w * (k + 1))));
    left[i] = 2600 * sum * Math.min(1, t / 0.003) * Math.min(1, TONE.seconds - t);
  }
  return (tone = { left, right: left, rate: TONE.rate, begins: 0 });
}

/**
 * What it understands: {do:'warm', rate} get ready; {do:'sound', file, left, right, rate, begins} a recording; {do:'forget', files};
 * {do:'open', id, rate, strikes, feet, from, level, tune} a performance; {do:'more', id} its next block; {do:'close'};
 * {do:'compare', id, strikes, at, level, tune, pcm, rate} how strong the octaves are in a piece of a recording and when the piano plays it.
 * @param {(message:{id:number, left?:Float32Array, right?:Float32Array, ours?:number[], wide?:number, theirs?:number[]}, give?:ArrayBuffer[])=>void} answer
 * @returns {(message:any)=>void}
 */
export function createDesk(answer) {
  const sounds = new Map(); // file -> recording
  let open = null;
  let later;
  /** The strings of the piano, when there is time for them. */
  const tuneUp = (rate, wait) => {
    clearTimeout(later);
    later = setTimeout(() => bodyFor(rate), wait);
  };
  /** Who plays a strike. */
  const voices = (level, tune) => (x) => {
    const found = choose(x, (file) => sounds.has(file));
    if (!found) return { recording: simple(), ratio: tune * 2 ** ((x.midi - TONE.midi) / 12), gain: level * 10 ** (loudnessOf(x.touch) / 20), bright: 0 };
    return {
      recording: sounds.get(fileOf(found.from, found.layer)),
      ratio: tune * ratioOf(found.from, x.midi),
      gain: level * levelOf(found.from, found.layer, x.touch),
      bright: brightnessOf(found.layer, x.touch),
    };
  };
  const work = {
    warm({ rate }) {
      bodyFor(rate / fewer(rate), false);
      tuneUp(rate / fewer(rate), 0);
    },
    sound: ({ file, left, right, rate, begins }) => sounds.set(file, { left, right, rate, begins }),
    forget: ({ files }) => files.forEach((file) => sounds.delete(file)),
    open({ id, rate, strikes, feet, from, level = 1, tune = 1 }) {
      const by = fewer(rate);
      open = { id, concert: createConcert({ rate: rate / by, strikes, feet, from, voiceFor: voices(level, tune), dampingOf }), widen: by > 1 ? createWidener(by) : (x) => x };
      tuneUp(rate / by, TUNE_UP);
    },
    more({ id }) {
      if (open?.id !== id) return;
      const [left, right] = open.widen(open.concert.next());
      answer({ id, left, right }, [left.buffer, right.buffer]);
    },
    close() {
      open = null;
      clearTimeout(later);
    },
    compare({ id, strikes, at, level = 1, tune = 1, pcm, rate }) {
      // Twice the rate: or the highest tones would fold back.
      const concert = createConcert({ rate: 2 * rate, strikes, feet: [], from: at, voiceFor: voices(level, tune), dampingOf, plain: true });
      const sides = [new Float32Array(2 * pcm.length), new Float32Array(2 * pcm.length)];
      for (let i = 0; i < sides[0].length; i += BLOCK) concert.next().forEach((x, c) => sides[c].set(x.subarray(0, sides[c].length - i), i));
      const [left, right] = sides;
      answer({ id, ours: octavesOf(left.map((x, i) => (x + right[i]) / 2), 2 * rate), wide: widthOf(left, right), theirs: octavesOf(pcm, rate) });
    },
  };
  return (message) => work[message.do](message);
}
