// The concert grand: works out the sound of a whole performance ahead of time, block by block. Every note comes from a
// recording of a real grand, struck as hard as it was played; while the pedal is down all other strings ring along;
// when a damper falls the string dies away as it does; and all of it stands in a hall. Pure numbers, no browser.
import { answerInSteps, createEcho, prepareAnswer } from './echo.js';
import { hall, stringsInSteps } from './resonance.js';

/** @typedef {{left:Int16Array, right:Int16Array, rate:number, begins:number}} Recording begins: the first sample of the sound */
/** @typedef {{recording:Recording, ratio:number, gain:number, bright:number}} Voice ratio: how much faster it is played; bright: dB of its high tones */
/** @typedef {{midi:number, start:number, until:number, touch:number}} Strike until: when the damper falls, s */

export const BLOCK = 32768; // samples
const TAPS = 8;
const PHASES = 512;
const HALF = 32768; // the largest number in a recording
const BRIGHT_FROM = 2500; // Hz
const HIGHS_SOONER = 2.6; // times: a damper takes the high tones first
const FADE_IN = 0.02; // s, for a string that rings already
const SILENT = 3e-5; // of full loudness
const FOOT = 0.012; // s until the pedal is down
/** How loud the strings that ring along and the hall are, in dB against the notes: as in recordings of concert grands. */
const MIX = { strings: -24, hall: -20 };

/** Between the samples: a sinc cut to eight points (Kaiser window), for 512 places from one sample to the next. */
const between = (() => {
  const bessel = (x) => {
    let [sum, term] = [1, 1];
    for (let k = 1; k < 20; k++) sum += term *= (x / (2 * k)) ** 2;
    return sum;
  };
  const table = new Float32Array((PHASES + 1) * TAPS);
  for (let p = 0; p <= PHASES; p++) {
    let sum = 0;
    for (let k = 0; k < TAPS; k++) {
      const x = k - (TAPS / 2 - 1) - p / PHASES;
      const y = 0.94 * Math.PI * x;
      const window = Math.abs(x) >= TAPS / 2 ? 0 : bessel(5.5 * Math.sqrt(1 - (x / (TAPS / 2)) ** 2)) / bessel(5.5);
      sum += table[p * TAPS + k] = (Math.abs(x) < 1e-9 ? 1 : Math.sin(y) / y) * window;
    }
    for (let k = 0; k < TAPS; k++) table[p * TAPS + k] /= sum;
  }
  return table;
})();

/**
 * Add a string that sounds to the block. The state of the voice moves on.
 * @param {any} v @param {Float32Array} outL @param {Float32Array} outR @param {number} from @param {number} to samples of the block
 * @param {number} fade what the loudness is multiplied by from sample to sample @param {number} fadeHigh the same for the high tones
 */
function ring(v, outL, outR, from, to, fade, fadeHigh) {
  const { left, right, step, k } = v;
  const last = left.length - TAPS;
  let { at, gain, high, lowL, lowR } = v;
  for (let i = from; i < to; i++) {
    const j = at | 0;
    if (j >= last) {
      gain = 0;
      break;
    }
    const h = (((at - j) * PHASES) | 0) * TAPS;
    const a = left[j] * between[h] + left[j + 1] * between[h + 1] + left[j + 2] * between[h + 2] + left[j + 3] * between[h + 3]
      + left[j + 4] * between[h + 4] + left[j + 5] * between[h + 5] + left[j + 6] * between[h + 6] + left[j + 7] * between[h + 7];
    const b = right[j] * between[h] + right[j + 1] * between[h + 1] + right[j + 2] * between[h + 2] + right[j + 3] * between[h + 3]
      + right[j + 4] * between[h + 4] + right[j + 5] * between[h + 5] + right[j + 6] * between[h + 6] + right[j + 7] * between[h + 7];
    lowL += k * (a - lowL);
    lowR += k * (b - lowR);
    outL[i] += gain * (lowL + high * (a - lowL));
    outR[i] += gain * (lowR + high * (b - lowR));
    gain *= fade;
    high *= fadeHigh;
    at += step;
  }
  v.at = at;
  v.gain = gain;
  v.high = high;
  v.lowL = lowL;
  v.lowR = lowR;
}

let body = null; // what the piano and the hall answer
/** Worked out once: the hall at once, the strings when there is time: see stringUp(). @param {number} rate */
export function bodyFor(rate) {
  if (body?.rate !== rate) body = { rate, hall: prepareAnswer(hall(rate), BLOCK), strings: null, rest: [], work: stringing(rate) };
  return body;
}
function* stringing(rate) {
  return yield* answerInSteps(yield* stringsInSteps(rate), BLOCK);
}

/**
 * Do a little of the work on the strings that ring along: half a second in all, on a slow phone some seconds. They may come
 * a little later than the first notes. @param {number} rate @returns {boolean} whether there is more to do
 */
export function stringUp(rate) {
  const mine = bodyFor(rate);
  if (mine.strings) return false;
  const { done, value } = mine.work.next();
  if (done) mine.strings = value;
  return !done;
}

/**
 * Without the strings that ring along when they are not worked out yet: see stringUp(). Plain: the struck strings only.
 * @param {{rate:number, strikes:Strike[], feet:{start:number, end:number}[], from?:number, voiceFor:(x:Strike)=>Voice|null, dampingOf:(midi:number)=>number, mix?:{strings:number, hall:number}, plain?:boolean}} what
 *   strikes and feet in the order of time; from: where it begins, s; voiceFor: the recording for a strike, null when there is none
 */
export function createConcert({ rate, strikes, feet, from = 0, voiceFor, dampingOf, mix = MIX, plain = false }) {
  const body = plain ? { hall: null, strings: null, rest: [] } : bodyFor(rate);
  const [STRINGS, HALL] = [10 ** (mix.strings / 20), 10 ** (mix.hall / 20)];
  const room = body.hall && createEcho(body.hall);
  let voices = [];
  let next = 0;
  let foot = 0;
  let pedals = []; // the times the pedal is or was down and still sounds
  let block = 0;
  const dry = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  const gated = [new Float32Array(BLOCK), new Float32Array(BLOCK)];

  const begin = (x, t0) => {
    const found = voiceFor(x);
    if (!found) return;
    const { recording, ratio, gain, bright } = found;
    const step = (recording.rate * ratio) / rate;
    const first = Math.max(0, Math.ceil((x.start - t0) * rate - 1e-6)); // of this block
    const since = first / rate + t0 - x.start;
    const damp = dampingOf(x.midi);
    voices.push({
      left: recording.left,
      right: recording.right,
      step,
      at: Math.max(0, recording.begins - (TAPS / 2 - 1)) + since * recording.rate * ratio,
      gain: gain / HALF,
      high: 10 ** (bright / 20),
      k: 1 - Math.exp((-2 * Math.PI * BRIGHT_FROM) / rate),
      lowL: 0,
      lowR: 0,
      first,
      rising: since > 0.01 ? Math.round(FADE_IN * rate) : 0,
      until: x.until,
      fade: Math.exp(-1 / (damp * rate)),
      fadeHigh: Math.exp(-(HIGHS_SOONER - 1) / (damp * rate)),
    });
  };

  const strike = (v, t0) => {
    const [L, R] = dry;
    let i = v.first;
    v.first = 0;
    if (v.rising) { // seldom: only where playing starts inside a note
      const full = v.gain;
      const to = Math.min(BLOCK, i + v.rising);
      for (let s = i; s < to; s += 16) {
        v.gain = (full * (s - i)) / v.rising;
        ring(v, L, R, s, Math.min(to, s + 16), 1, 1);
      }
      v.gain = full;
      v.rising = 0;
      i = to;
    }
    const down = Math.min(BLOCK, Math.max(i, Math.round((v.until - t0) * rate)));
    if (down > i) ring(v, L, R, i, down, 1, 1);
    if (down < BLOCK && v.gain) ring(v, L, R, down, BLOCK, v.fade, v.fadeHigh);
    return v.gain * HALF > SILENT;
  };

  return {
    /** Where the next block begins, s. */
    get time() {
      return from + (block * BLOCK) / rate;
    },
    /** Whether anything still sounds or is to come. */
    get goesOn() {
      return next < strikes.length || voices.length > 0 || pedals.length > 0 || Boolean(room?.rings);
    },
    /** The next block of sound. @returns {[Float32Array, Float32Array]} new arrays: they may be given away */
    next() {
      const t0 = from + (block * BLOCK) / rate;
      const t1 = t0 + BLOCK / rate;
      const [L, R] = dry;
      L.fill(0);
      R.fill(0);
      for (; next < strikes.length && strikes[next].start < t1; next++) if (strikes[next].until > t0 + 0.05 || strikes[next].start >= t0) begin(strikes[next], t0);
      voices = voices.filter((v) => strike(v, t0));

      const out = /** @type {[Float32Array, Float32Array]} */ ([Float32Array.from(L), Float32Array.from(R)]);
      for (; foot < feet.length && feet[foot].start < t1; foot++) if (feet[foot].end > t0 && body.strings) pedals.push({ ...feet[foot], echo: body.rest.pop() ?? createEcho(body.strings), after: 1 });
      pedals = pedals.filter((p) => {
        const down = (p.start - t0) * rate;
        const up = Math.min(BLOCK, Math.max(0, Math.round((p.end - t0) * rate)));
        const [gL, gR] = gated;
        for (let i = 0; i < BLOCK; i++) {
          const g = i >= up ? 0 : Math.min(1, Math.max(0, (i - down) / (FOOT * rate)));
          gL[i] = g * L[i];
          gR[i] = g * R[i];
        }
        const fade = Math.exp(-1 / (0.11 * rate)); // all the dampers fall
        p.echo.through(gL, gR, (a, b) => {
          for (let i = 0; i < BLOCK; i++) {
            if (i >= up) p.after *= fade;
            out[0][i] += STRINGS * p.after * a[i];
            out[1][i] += STRINGS * p.after * b[i];
          }
        });
        if (p.after > 1e-3 && (p.end > t1 || p.echo.rings)) return true;
        p.echo.clear();
        body.rest.push(p.echo);
        return false;
      });

      room?.through(out[0], out[1], (a, b) => {
        for (let i = 0; i < BLOCK; i++) {
          out[0][i] += HALL * a[i];
          out[1][i] += HALL * b[i];
        }
      });
      block++;
      return out;
    },
  };
}
