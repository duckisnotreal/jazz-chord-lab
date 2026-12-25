// The desk of the concert grand: it keeps the recordings that arrived and works out the sound of a performance, one
// block after the other. It works beside the page (concert-worker.js); where that is not possible, in the page.
import { BLOCK, bodyFor, createConcert, stringUp } from './concert.js';
import { LAYERS, brightnessOf, dampingOf, fileOf, layerFor, levelOf, loudnessOf, ratioOf, recordedFor } from './grand.js';
import { RECORDED } from './grand-levels.js';
import { beginOf } from './room.js';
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

const END = 0.03; // s to fade a recording that is cut
/** A recording as it is kept: as whole numbers, no longer than it is heard. @returns {import('./concert.js').Recording} */
function kept({ left, right, rate, seconds }) {
  const begins = Math.round(beginOf([left, right], rate) * rate);
  const [l, r] = [left, right].map((x) => {
    const n = Math.min(x.length, begins + Math.ceil(seconds * rate));
    const out = new Int16Array(n);
    const fade = n < x.length ? END * rate : 0;
    for (let i = 0; i < n; i++) {
      const v = 32767 * x[i] * (n - i < fade ? (n - i) / fade : 1);
      out[i] = v < -32767 ? -32767 : v > 32767 ? 32767 : Math.round(v);
    }
    return out;
  });
  return { left: l, right: r, rate, begins };
}

const TUNE_UP = 400; // ms after a performance began: by then its first blocks are made
const SLICE = 12; // ms of other work, then whoever asks for sound has his turn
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
 * What it understands: {do:'warm', rate} get ready; {do:'sound', file, left, right, rate, seconds} a recording (numbers from -1
 * to 1) and how much of it is heard; {do:'forget', files};
 * {do:'open', id, rate, strikes, feet, from, level, tune} a performance (there may be some at a time); {do:'more', id} its
 * next block; {do:'close', id};
 * {do:'compare', id, strikes, at, level, tune, pcm, rate} how strong the octaves are in a piece of a recording and when the piano plays it.
 * After each message it answers {done}, what the message was.
 * @param {(message:{id?:number, done?:string, left?:Float32Array, right?:Float32Array, ours?:number[], wide?:number, theirs?:number[]}, give?:ArrayBuffer[])=>void} answer
 * @returns {(message:any)=>void}
 */
export function createDesk(answer) {
  const sounds = new Map(); // file -> recording
  const playing = new Map(); // id -> performance
  let later;
  /** The strings of the piano, when there is time for them. */
  const tuneUp = (rate, wait) => {
    clearTimeout(later);
    later = setTimeout(() => {
      const until = performance.now() + SLICE;
      while (performance.now() < until) if (!stringUp(rate)) return;
      tuneUp(rate, 0);
    }, wait);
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
      bodyFor(rate / fewer(rate));
      tuneUp(rate / fewer(rate), 0);
    },
    sound: ({ file, ...sound }) => sounds.set(file, kept(sound)),
    forget: ({ files }) => files.forEach((file) => sounds.delete(file)),
    open({ id, rate, strikes, feet, from, level = 1, tune = 1 }) {
      const by = fewer(rate);
      const concert = createConcert({ rate: rate / by, strikes, feet, from, voiceFor: voices(level, tune), dampingOf });
      playing.set(id, { concert, widen: by > 1 ? createWidener(by) : (x) => x });
      tuneUp(rate / by, TUNE_UP);
    },
    more({ id }) {
      const mine = playing.get(id);
      if (!mine) return;
      const [left, right] = mine.widen(mine.concert.next());
      answer({ id, left, right }, [left.buffer, right.buffer]);
    },
    close: ({ id }) => playing.delete(id),
    compare({ id, strikes, at, level = 1, tune = 1, pcm, rate }) {
      // Twice the rate: or the highest tones would fold back.
      const concert = createConcert({ rate: 2 * rate, strikes, feet: [], from: at, voiceFor: voices(level, tune), dampingOf, plain: true });
      const sides = [new Float32Array(2 * pcm.length), new Float32Array(2 * pcm.length)];
      for (let i = 0; i < sides[0].length; i += BLOCK) concert.next().forEach((x, c) => sides[c].set(x.subarray(0, sides[c].length - i), i));
      const [left, right] = sides;
      answer({ id, ours: octavesOf(left.map((x, i) => (x + right[i]) / 2), 2 * rate), wide: widthOf(left, right), theirs: octavesOf(pcm, rate) });
    },
  };
  return (message) => {
    work[message.do](message);
    answer({ done: message.do }); // busy for long perhaps, but alive
  };
}
