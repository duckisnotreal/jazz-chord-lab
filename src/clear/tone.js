// Muffled or booming? Compares how a recording sounds on the whole with clear pianos and singers, and says how much to turn each tone
// up or down. Only what is well outside of what clear recordings do is changed, and never by much.
import { BINS, SIZE } from './noise.js';

/** The middle of each band, half an octave wide. */
export const MIDDLE = Array.from({ length: 17 }, (_, i) => 50 * 2 ** (i / 2));
/** dB in these bands, next to what there is between 140 Hz and 1.6 kHz: the median of eight clear recordings each. */
const PIANO = [-37, -29, -23, -21, -11, -9, -6, -7, -8, -13, -17, -22, -29, -37, -48, -59, -66];
const VOICE = [-37, -36, -15, -9, -8, -10, -7, -6, -10, -14, -17, -24, -27, -29, -25, -31, -49];
const FREE = [9, 9, 7, 5, 4, 3, 3, 3, 3, 4, 4, 5, 6, 8, 10, 12, 12]; // dB that clear recordings differ by, from song to song
const SHARE = 0.8; // of what is too much or too little
const [MOST_UP, MOST_DOWN] = [7, 4]; // dB
const AIR = 6000; // Hz: nothing above is turned down, clear recordings differ too much there
const RUMBLE = 30; // Hz: nothing a piano or a voice does is below
const [HIDDEN, PLAIN] = [0, 10]; // dB over the noise: from here on a tone may be turned up, and from there on fully

const db = (x) => 10 * Math.log10(x + 1e-14);
const between = (x, a, b) => Math.min(b, Math.max(a, x));

/** dB of a picture of tones in every band. */
function inBands(power, rate) {
  return MIDDLE.map((f) => {
    let sum = 0;
    const [from, to] = [f * 2 ** -0.25, f * 2 ** 0.25].map((x) => (x * SIZE) / rate);
    for (let k = Math.ceil(from); k < Math.min(BINS, to); k++) sum += power[k];
    return db(sum);
  });
}

/**
 * @param {{music:Float32Array, passages:Float32Array[]}} found what findNoise says
 * @param {number} rate samples in a second
 * @param {number} [sung] how much of the music is the singer, 0..1
 * @returns {{gains:Float32Array, bands:number[]}} what every tone is multiplied by, and the same in dB for each band
 */
export function findTone({ music, passages }, rate, sung = 0) {
  const have = inBands(music, rate);
  const noise = passages.map((x) => inBands(x, rate)).reduce((all, x) => all.map((v, i) => v + x[i] / passages.length), MIDDLE.map(() => 0));
  const want = PIANO.map((v, i) => db((1 - sung) * 10 ** (v / 10) + sung * 10 ** (VOICE[i] / 10)));
  // As loud as each other where most of the music is: each of these bands counts the same, so that one loud key does not decide.
  const middle = [4, 5, 6, 7, 8, 9].map((i) => have[i] - want[i]).sort((a, b) => a - b);
  const level = (middle[2] + middle[3]) / 2;
  const raw = MIDDLE.map((f, i) => {
    const off = want[i] + level - have[i];
    const over = Math.sign(off) * Math.max(0, Math.abs(off) - FREE[i]) * SHARE;
    return between(over > 0 ? over * between((have[i] - noise[i] - HIDDEN) / (PLAIN - HIDDEN), 0, 1) : over, f > AIR ? 0 : -MOST_DOWN, MOST_UP);
  });
  const at = (list, i) => list[between(i, 0, list.length - 1)];
  const bands = raw.map((v, i) => (at(raw, i - 1) + 2 * v + at(raw, i + 1)) / 4);
  const gains = new Float32Array(BINS);
  for (let k = 0; k < BINS; k++) {
    const f = (k * rate) / SIZE;
    const where = between(2 * Math.log2(Math.max(f, 1) / MIDDLE[0]), 0, MIDDLE.length - 1);
    const i = Math.min(MIDDLE.length - 2, Math.floor(where));
    gains[k] = 10 ** ((bands[i] + (where - i) * (bands[i + 1] - bands[i])) / 20) * between((f - RUMBLE / 2) / (RUMBLE / 2), 0, 1);
  }
  return { gains, bands };
}
