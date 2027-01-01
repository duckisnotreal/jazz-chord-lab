// The clean parts put together again, the way the sliders ask for it. What is heard on the page and what goes into the file come out
// of the same mixer.
import { createLimiter, LOUD } from './loud.js';

const MOST = 30; // dB that a quiet recording is turned up
const TOP = 10 ** (-1 / 20); // the loudest sample: a little room is left for the encoder
const LIFT = 0.6; // of the way to the piano that a singer who is hard to hear is brought nearer,
const MOST_LIFT = 4; // dB, at the most
const OTHER = 2; // dB that the one part comes up while the other goes
const PIVOT = 900; // Hz between warm and bright
const TILT = [3, 6]; // dB that the deep and the high tones move, at the most
const SETTLE = 4096; // samples until the filters and the limiter know the sound
const SLIDE = 1024; // samples from the old setting to the new one
const SILENT = -69; // LUFS

const gain = (dB) => 10 ** (dB / 20);
const between = (x, a, b) => Math.min(b, Math.max(a, x));

/** How much each part and each side of the tone is turned up. @param {import('./parts.js').Parts} parts @param {{balance?:number, tone?:number}} wish */
export function heard({ loud, level, voice }, { balance = 0, tone = 0 }) {
  const side = (x) => (x < 0 ? 1 + x : gain(OTHER * x)); // all the way to one side only that part is left
  const sung = voice ? side(balance) * gain(between(-level * LIFT, 0, MOST_LIFT)) : 0;
  const piano = voice ? side(-balance) : 1;
  const power = (lufs, by) => 10 ** (lufs / 10) * by * by;
  const now = 10 * Math.log10(power(loud.piano, piano) + power(loud.voice, sung) + 1e-12);
  const up = now < SILENT ? 1 : gain(Math.min(MOST, LOUD - now));
  return { piano: piano * up, voice: sung * up, deep: gain(-TILT[0] * tone), high: gain(TILT[1] * tone) };
}

/**
 * @param {import('./parts.js').Parts} parts
 * @param {{balance?:number, tone?:number}} [wish] balance: -1 only the piano, 1 only the voice; tone: -1 warm, 1 bright
 */
export function createMixer(parts, wish = {}) {
  const { whole, voice, unit, rate, length } = parts;
  let want = heard(parts, wish);
  let now = want;
  let next = NaN; // the place where the last piece ended
  let limiter = createLimiter(whole.length, rate, TOP);
  const late = limiter.late;
  const deep = new Float64Array(whole.length);
  const soft = 1 - Math.exp((-2 * Math.PI * PIVOT) / rate);

  function run(from, count) {
    const out = whole.map(() => new Float32Array(count));
    const slide = Math.min(SLIDE, count);
    const step = (name) => (want[name] - now[name]) / slide;
    const [dPiano, dVoice, dDeep, dHigh] = [step('piano'), step('voice'), step('deep'), step('high')];
    for (let c = 0; c < whole.length; c++) {
      const all = whole[c];
      let { piano, voice: sung, deep: under, high: over } = now;
      let low = deep[c];
      for (let i = 0; i < count; i++) {
        if (i < slide) {
          piano += dPiano;
          sung += dVoice;
          under += dDeep;
          over += dHigh;
        }
        const at = from + i;
        let x = 0;
        if (at >= 0 && at < length) {
          const v = voice ? voice[at] : 0;
          x = ((all[at] - v) * piano + v * sung) * unit;
        }
        low += soft * (x - low);
        out[c][i] = low * under + (x - low) * over;
      }
      deep[c] = low;
    }
    now = want;
    limiter.run(out);
    return out;
  }

  return {
    rate,
    length,
    channels: whole.length,
    set: (wishes) => void (want = heard(parts, wishes)),
    /** A piece of the sound; fastest when asked for one after the other. @param {number} from @param {number} count */
    pull(from, count) {
      if (from !== next) {
        limiter = createLimiter(whole.length, rate, TOP);
        deep.fill(0);
        now = want;
        run(from - SETTLE, SETTLE + late);
      }
      next = from + count;
      return run(from + late, count);
    },
  };
}

/** The recording as it was, in the same manner. @param {{rate:number, length:number, whole:Int16Array[], unit:number}} was */
export const asItWas = ({ rate, length, whole, unit }) => ({
  rate,
  length,
  channels: whole.length,
  pull: (from, count) => whole.map((x) => Float32Array.from({ length: count }, (_, i) => (x[from + i] ?? 0) * unit)),
});
