// A small jazz drum kit made from scratch: every drum is noise and a few sine
// waves that die away. Pure code, so there is nothing to download.
import { DRUM, random } from './parts.js';

const SECONDS = { [DRUM.kick]: 0.35, [DRUM.rim]: 0.09, [DRUM.snare]: 0.28, [DRUM.hat]: 0.09, [DRUM.pedal]: 0.07, [DRUM.crash]: 1.8, [DRUM.ride]: 1.1 };
/** How loud each drum is next to the others. */
const LEVEL = { [DRUM.kick]: 0.9, [DRUM.rim]: 0.5, [DRUM.snare]: 0.6, [DRUM.hat]: 0.4, [DRUM.pedal]: 0.45, [DRUM.crash]: 0.5, [DRUM.ride]: 0.42 };
const CYMBAL = [3140, 4210, 5330, 6470, 7390, 8820, 10150]; // Hz, no simple ratios: metal

const TAU = 2 * Math.PI;

/** One-pole filters: what passes above or below a frequency. */
function above(x, hz, sr) {
  const a = Math.exp((-TAU * hz) / sr);
  let low = 0;
  return x.map((v) => {
    low = (1 - a) * v + a * low;
    return v - low;
  });
}
function below(x, hz, sr) {
  const a = Math.exp((-TAU * hz) / sr);
  let low = 0;
  return x.map((v) => (low = (1 - a) * v + a * low));
}

/**
 * The sound of one drum.
 * @param {number} midi one of DRUM
 * @param {number} sr sample rate
 * @returns {Float32Array} at most 1 loud, starting at once and ending in silence
 */
export function drumSound(midi, sr) {
  const n = Math.round(SECONDS[midi] * sr);
  const r = random(midi);
  const noise = Float32Array.from({ length: n }, () => 2 * r() - 1);
  const time = (i) => i / sr;
  const fade = (t60) => (i) => Math.exp((-6.9 * time(i)) / t60);
  let out;
  if (midi === DRUM.kick) {
    let phase = 0;
    const body = fade(0.3);
    out = noise.map((v, i) => {
      phase += (TAU * (48 + 70 * Math.exp(-time(i) / 0.025))) / sr;
      return Math.sin(phase) * body(i) + 0.12 * v * Math.exp(-time(i) / 0.004);
    });
    out = below(out, 2500, sr);
  } else if (midi === DRUM.rim) {
    const body = fade(0.05);
    out = noise.map((v, i) => (0.7 * Math.sin(TAU * 1720 * time(i)) + 0.5 * Math.sin(TAU * 830 * time(i)) + 0.25 * v) * body(i));
  } else if (midi === DRUM.snare) {
    // Brushes: a soft swish over a quiet drum.
    const swish = above(below(noise, 6500, sr), 900, sr);
    const [body, skin] = [fade(0.24), fade(0.12)];
    out = swish.map((v, i) => v * body(i) * Math.min(1, time(i) / 0.004) + 0.3 * Math.sin(TAU * 190 * time(i)) * skin(i));
  } else {
    const t60 = SECONDS[midi];
    const hiss = above(above(noise, 5500, sr), 3500, sr);
    const [body, ping] = [fade(t60), fade(midi === DRUM.ride ? 0.5 : t60)];
    const metal = midi === DRUM.ride ? 0.16 : 0.05;
    out = hiss.map((v, i) => 0.8 * v * body(i) + metal * CYMBAL.reduce((s, hz, k) => s + Math.sin(TAU * hz * time(i) + k), 0) * ping(i));
    if (midi === DRUM.ride) out = out.map((v, i) => v + 0.5 * hiss[i] * Math.exp(-time(i) / 0.006)); // the stick
  }
  const last = Math.round(0.01 * sr);
  const top = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  return out.map((v, i) => (v / top) * LEVEL[midi] * Math.min(1, (n - 1 - i) / last));
}
