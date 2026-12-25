// What a grand piano and its hall add to the notes that are struck, as answers for echo.js: all the strings that
// ring along while the pedal is down, and the room. Worked out from how strings and walls behave.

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
const PARTIALS = 18; // of one string
/** How stiff a string is: its overtones are a little too high. (Rauhala, Valimaki: the usual curve of a grand.) */
const stiffness = (midi) => Math.exp(-0.0702 * midi - 6.93) + Math.exp(0.0926 * midi - 13.64);

/**
 * All the strings of a piano without dampers, struck by nothing but the sound of the others.
 * @param {number} rate
 * @param {{seconds?:number, ring?:number, tilt?:number, seed?:number}} [how] ring: s until a low string has lost 60 dB; tilt: how much
 *   sooner high tones are gone
 * @returns {[Float32Array, Float32Array]} each side has the energy 1
 */
export function strings(rate, { seconds = 5, ring = 16, tilt = 1, seed = 88 } = {}) {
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
      const strong = (f / (f + 70)) / (1 + (f / 2600) ** 2);
      const side = 0.5 + 0.3 * (place - 0.5) + 0.25 * (random() - 0.5);
      const turn = 2 * Math.PI * random();
      const apart = 1.6 * (random() - 0.5); // the two sides do not hear quite the same
      const [aL, aR] = [strong * Math.cos((side * Math.PI) / 2), strong * Math.sin((side * Math.PI) / 2)];
      const [cL, sL, cR, sR] = [aL * Math.cos(turn), -aL * Math.sin(turn), aR * Math.cos(turn + apart), -aR * Math.sin(turn + apart)];
      const step = Math.exp(-6.908 / (fade * LOW_RATE));
      const c = step * Math.cos((2 * Math.PI * f) / LOW_RATE);
      const s = step * Math.sin((2 * Math.PI * f) / LOW_RATE);
      let x = 1;
      let y = 0;
      const [left, right] = low;
      for (let i = 0; i < n; i++) {
        left[i] += cL * x + sL * y;
        right[i] += cR * x + sR * y;
        const next = x * c - y * s;
        y = x * s + y * c;
        x = next;
      }
    }
  }
  const out = low.map((side) => faster(side, rate));
  const end = 0.45 * out[0].length;
  return level(out.map((side) => {
    for (let i = 0; i < side.length; i++) {
      const left = (side.length - i) / end;
      side[i] *= (left < 1 ? left * left * (3 - 2 * left) : 1) * Math.min(1, i / (0.004 * rate));
    }
    return side;
  }));
}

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
