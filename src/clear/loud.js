// How loud a recording is for the ear (ITU-R BS.1770), and how to make it as loud as other music without tearing the loud places.

/** One filter of second order, with its memory. */
function filter([b0, b1, b2, a1, a2]) {
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return (x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

/** What the head does to a sound (high tones are louder), and what the ear leaves out (the deepest ones), for any rate. */
function earOf(rate) {
  const shelf = () => {
    const k = Math.tan((Math.PI * 1681.974450955533) / rate);
    const [q, high] = [0.7071752369554196, 10 ** (3.999843853973347 / 20)];
    const mid = high ** 0.4996667741545416;
    const a0 = 1 + k / q + k * k;
    return [(high + (mid * k) / q + k * k) / a0, (2 * (k * k - high)) / a0, (high - (mid * k) / q + k * k) / a0, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  const low = () => {
    const k = Math.tan((Math.PI * 38.13547087602444) / rate);
    const q = 0.5003270373238773;
    const a0 = 1 + k / q + k * k;
    return [1, -2, 1, (2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0];
  };
  const [one, two] = [filter(shelf()), filter(low())];
  return (x) => two(one(x));
}

export const LOUD = -14; // LUFS: as loud as music on YouTube or Spotify
const BLOCK = 0.4; // s, and a new one begins every quarter of it
const QUIET = -70; // LUFS: silence does not count
const UNDER = 10; // LU under the rest: quiet places do not count either

/**
 * @param {ArrayLike<number>[]} channels
 * @param {number} rate
 * @returns {number} LUFS; -Infinity for silence
 */
export function loudness(channels, rate) {
  const step = Math.round((BLOCK / 4) * rate);
  const many = Math.ceil(channels[0].length / step);
  const steps = new Float64Array(many);
  for (const c of channels) {
    const ear = earOf(rate);
    for (let i = 0; i < c.length; i++) steps[Math.floor(i / step)] += ear(c[i]) ** 2 / step;
  }
  const blocks = [];
  for (let i = 0; i + 4 <= many; i++) blocks.push((steps[i] + steps[i + 1] + steps[i + 2] + steps[i + 3]) / 4);
  if (!blocks.length) blocks.push(steps.reduce((a, b) => a + b, 0) / many);
  const lufs = (x) => -0.691 + 10 * Math.log10(x);
  const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
  const heard = blocks.filter((x) => lufs(x) > QUIET);
  const line = lufs(mean(heard)) - UNDER;
  return lufs(mean(heard.filter((x) => lufs(x) > line)));
}

const AHEAD = 0.005; // s the limiter looks ahead
const BACK = 0.12; // s until it has let go again

/**
 * Keeps the loudest moments under `top`, without a crack: it turns down before they come. So what goes in comes out `late` samples later.
 * @param {number} many channels
 * @param {number} rate
 * @param {number} top the loudest a sample may be
 * @returns {{late:number, run:(channels:Float32Array[])=>void}} run: the next piece of the sound, changed in place
 */
export function createLimiter(many, rate, top) {
  const ahead = Math.max(1, Math.round(AHEAD * rate));
  const need = new Float32Array(ahead).fill(1); // a ring: the gain each of the next samples needs
  const back = Math.exp(-1 / (BACK * rate));
  const waiting = Array.from({ length: many }, () => new Float32Array(ahead));
  // The smallest of the needs to come, kept as a rising row of places, then evened out over the same time.
  const row = new Float64Array(ahead + 1);
  let [first, last] = [0, 0]; // of the row, as counters
  let held = 1;
  const even = new Float32Array(ahead).fill(1);
  let sum = ahead;
  let now = 0;
  return {
    late: ahead,
    run(channels) {
      for (let i = 0; i < channels[0].length; i++, now++) {
        const at = now % ahead;
        let peak = 0;
        for (const c of channels) peak = Math.max(peak, Math.abs(c[i]));
        const mine = peak > top ? top / peak : 1;
        need[at] = mine;
        while (last > first && need[row[(last - 1) % row.length] % ahead] >= mine) last--;
        row[last++ % row.length] = now;
        while (row[first % row.length] <= now - ahead) first++;
        const least = need[row[first % row.length] % ahead];
        held = Math.min(least, 1 - (1 - held) * back);
        sum += held - even[at];
        even[at] = held;
        const gain = Math.min(1, sum / ahead);
        for (let j = 0; j < many; j++) {
          const x = waiting[j][at] * gain;
          waiting[j][at] = channels[j][i];
          channels[j][i] = Math.min(top, Math.max(-top, x));
        }
      }
    },
  };
}
