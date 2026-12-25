// What a grand piano and its hall add to the notes that are struck, as answers for echo.js: all the strings that
// ring along while the pedal is down, and the room. Worked out from how strings and walls behave.
import { atOnce } from './echo.js';

/** Random numbers that are the same every time: the same hall for everybody. @param {number} seed */
export function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LOW_RATE = 12000; // the strings are worked out at this rate: they answer up to 5000 Hz
const HIGHEST = 5000; // Hz
const PARTIALS = 70; // of one string
const HEARD = 0.85; // of the time a tone takes to lose 60 dB
/** How stiff a string is: its overtones are a little too high. (Rauhala, Valimaki: the usual curve of a grand.) */
const stiffness = (midi) => Math.exp(-0.0702 * midi - 6.93) + Math.exp(0.0926 * midi - 13.64);

/**
 * All the strings of a piano without dampers, struck by nothing but the sound of the others. How long and how bright they
 * ring was fitted to a real grand: 18 notes of a Steinway B, each with and without the pedal (VCSL, public domain).
 * One step for each key: it is much work.
 * @param {number} rate
 * @param {{seconds?:number, ring?:number, tilt?:number, high?:number, tone?:number, seed?:number}} [how] ring: s until a low string has
 *   lost 60 dB; tilt: how much sooner high tones are gone; high: how weak the high partials of a string are; tone: how bright all of it is
 * @returns {Generator<void, [Float32Array, Float32Array]>} each side has the energy 1
 */
export function* stringsInSteps(rate, { seconds = 6.5, ring = 17, tilt = 0.6, high = 1.1, tone = -0.4, seed = 88 } = {}) {
  const random = dice(seed);
  const n = Math.round(seconds * LOW_RATE);
  const low = [new Float32Array(n), new Float32Array(n)];
  for (let midi = 21; midi <= 108; midi++) {
    const f0 = 440 * 2 ** ((midi - 69) / 12);
    const B = stiffness(midi);
    const place = (midi - 21) / 87; // the bass is on the left
    for (let k = 1; k <= PARTIALS; k++) {
      const f = k * f0 * Math.sqrt(1 + B * k * k) * (1 + 0.0004 * (random() - 0.5));
      if (f > HIGHEST) break;
      const fade = ring / (1 + (f / 700) ** tilt); // s for 60 dB
      const strong = (k ** -high * (f / 500) ** tone * f) / (f + 40);
      const side = 0.5 + 0.3 * (place - 0.5) + 0.25 * (random() - 0.5);
      const turn = 2 * Math.PI * random();
      const apart = (6 * (random() - 0.5) * f) / (f + 900); // the two sides do not hear quite the same, high tones least
      const [aL, aR] = [strong * Math.cos((side * Math.PI) / 2), strong * Math.sin((side * Math.PI) / 2)];
      const step = Math.exp(-6.908 / (fade * LOW_RATE));
      const w = (2 * Math.PI * f) / LOW_RATE;
      // Every sample of a tone that dies away follows from the two before it.
      const [b1, b2] = [2 * step * Math.cos(w), -step * step];
      let [l1, l2] = [(aL * Math.cos(turn - w)) / step, (aL * Math.cos(turn - 2 * w)) / step / step];
      let [r1, r2] = [(aR * Math.cos(turn + apart - w)) / step, (aR * Math.cos(turn + apart - 2 * w)) / step / step];
      const [left, right] = low;
      const last = Math.min(n, Math.round(HEARD * fade * LOW_RATE));
      for (let i = 0; i < last; i++) {
        const l = b1 * l1 + b2 * l2;
        const r = b1 * r1 + b2 * r2;
        left[i] += l;
        right[i] += r;
        l2 = l1;
        l1 = l;
        r2 = r1;
        r1 = r;
      }
    }
    yield;
  }
  const out = low.map((side) => faster(side, rate));
  const end = 0.35 * out[0].length;
  return level(out.map((side) => {
    for (let i = 0; i < side.length; i++) {
      const left = (side.length - i) / end;
      side[i] *= (left < 1 ? left * left * (3 - 2 * left) : 1) * Math.min(1, i / (0.004 * rate));
    }
    return side;
  }));
}

/** The same at once. @param {number} rate @param {any} [how] */
export const strings = (rate, how) => atOnce(stringsInSteps(rate, how));

/** From LOW_RATE to another rate: four points, a smooth curve through them. */
function faster(x, rate) {
  const out = new Float32Array(Math.floor(((x.length - 3) * rate) / LOW_RATE));
  const step = LOW_RATE / rate;
  for (let i = 0, at = 1; i < out.length; i++, at += step) {
    const j = Math.floor(at);
    const t = at - j;
    const [a, b, c, d] = [x[j - 1], x[j], x[j + 1] ?? 0, x[j + 2] ?? 0];
    out[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }
  return out;
}

/** Both sides together get the energy 2. */
function level(sides) {
  let sum = 0;
  for (const side of sides) for (const v of side) sum += v * v;
  const f = Math.sqrt(2 / (sum || 1));
  for (const side of sides) for (let i = 0; i < side.length; i++) side[i] *= f;
  return /** @type {[Float32Array, Float32Array]} */ (sides);
}

const HALL = [18, 11.5, 7.5]; // m
const PIANO = [6, 5, 1.3];
const EARS = [[10.5, 5.9, 1.8], [10.5, 6.5, 1.8]]; // left, right
const WALL = 0.8; // of the sound comes back from a wall
const SOUND = 343; // m/s
/** The late echo in bands: Hz, s until it has lost 60 dB, strength (low tones would make mud), and how much both ears hear
 * the same: long waves are the same on both sides of a head. */
const LATE = [[110, 1.9, 0.35, 0.95], [220, 2, 0.75, 0.8], [440, 1.95, 1, 0.45], [880, 1.8, 1, 0.15], [1760, 1.5, 0.85, 0], [3520, 1.1, 0.6, 0], [7040, 0.7, 0.32, 0]];
const LATE_FROM = 0.03; // s
const LATE_FULL = 0.09;
const LATE_PART = 0.55; // of the energy
const CARRIED = 0.45; // times the rate: no higher tone fits into so few samples

/**
 * A hall for chamber music: first the walls one by one, then an echo from everywhere that loses its high tones first.
 * @param {number} rate
 * @param {{seconds?:number, seed?:number}} [how]
 * @returns {[Float32Array, Float32Array]} each side has the energy 1
 */
export function hall(rate, { seconds = 2.3, seed = 17 } = {}) {
  const random = dice(seed);
  const n = Math.round(seconds * rate);
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const direct = distance(PIANO, EARS[0]);
  // The walls are mirrors: every mirrored piano is an echo.
  const early = [0, 1].map(() => [1, 2, 3].map(() => new Float32Array(n)));
  const mirrored = (axis, i) => (i % 2 ? HALL[axis] * (i + 1) - PIANO[axis] : HALL[axis] * i + PIANO[axis]);
  for (let x = -2; x <= 2; x++) {
    for (let y = -2; y <= 2; y++) {
      for (let z = -2; z <= 2; z++) {
        const walls = Math.abs(x) + Math.abs(y) + Math.abs(z);
        if (!walls || walls > 3) continue;
        const from = [mirrored(0, x), mirrored(1, y), mirrored(2, z)];
        EARS.forEach((ear, side) => {
          const d = distance(from, ear);
          const at = Math.round(((d - direct) / SOUND + 0.004) * rate);
          if (at < n) early[side][walls - 1][at] += ((direct / d) * WALL ** walls) * (z ? 0.8 : 1);
        });
      }
    }
  }
  const sides = early.map((byWalls) => {
    const out = new Float32Array(n);
    byWalls.forEach((x, i) => { // every wall takes some of the high tones
      const k = 1 - Math.exp((-2 * Math.PI * [7500, 4800, 3200][i]) / rate);
      let low = 0;
      for (let t = 0; t < n; t++) out[t] += low += k * (x[t] - low);
    });
    return level1(out, 1 - LATE_PART);
  });
  const late = [new Float32Array(n), new Float32Array(n)];
  for (const [hz, fade, strong, same] of LATE) {
    if (hz > CARRIED * rate) continue;
    const w = (2 * Math.PI * hz) / rate; // a band one octave wide
    const a = Math.sin(w) * 0.35;
    const [b0, a1, a2] = [a / (1 + a), (-2 * Math.cos(w)) / (1 + a), (1 - a) / (1 + a)];
    const step = Math.exp(-6.908 / (fade * rate));
    // Three noises: one for both sides, one for each.
    [[Math.sqrt(same), Math.sqrt(same)], [Math.sqrt(1 - same), 0], [0, Math.sqrt(1 - same)]].forEach(([toLeft, toRight]) => {
      if (!toLeft && !toRight) return;
      let [x1, x2, y1, y2, g] = [0, 0, 0, 0, strong / Math.sqrt(w)]; // as strong in every band
      for (let t = 0; t < n; t++) {
        const x = random() * 2 - 1;
        const y = b0 * (x - x2) - a1 * y1 - a2 * y2;
        [x2, x1, y2, y1] = [x1, x, y1, y];
        late[0][t] += toLeft * g * y;
        late[1][t] += toRight * g * y;
        g *= step;
      }
    });
  }
  const [from, full, end] = [LATE_FROM * rate, LATE_FULL * rate, 0.25 * n];
  late.forEach((side, c) => {
    for (let t = 0; t < n; t++) side[t] *= Math.min(1, Math.max(0, (t - from) / (full - from))) ** 2 * Math.min(1, (n - t) / end);
    level1(side, LATE_PART);
    for (let t = 0; t < n; t++) sides[c][t] += side[t];
  });
  return level(sides);
}

/** Give one side this energy. */
function level1(x, energy) {
  let sum = 0;
  for (const v of x) sum += v * v;
  const f = Math.sqrt(energy / (sum || 1));
  for (let i = 0; i < x.length; i++) x[i] *= f;
  return x;
}
