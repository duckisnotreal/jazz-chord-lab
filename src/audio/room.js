// A room around the sound (browser), and what keeps it from distorting.

const FIRST = 0.009; // s until the first wall answers
const WALLS = [[0, 0.9, 0.35], [0.007, 0.3, 0.75], [0.012, 0.6, 0.25], [0.019, 0.2, 0.5], [0.027, 0.4, 0.2], [0.036, 0.15, 0.35]]; // s, left, right

/**
 * What the room answers to a clap: a few walls, then more and more of them, the high tones gone first.
 * @param {number} rate
 * @param {number} seconds until it is quiet
 * @param {()=>number} [random]
 * @returns {[Float32Array, Float32Array]}
 */
export function answer(rate, seconds, random = Math.random) {
  const n = Math.round((FIRST + seconds) * rate);
  const first = Math.round(FIRST * rate);
  const sides = [new Float32Array(n), new Float32Array(n)];
  sides.forEach((out, side) => {
    let smooth = 0;
    for (let i = first; i < n; i++) {
      const t = (i - first) / (n - first);
      smooth += (0.12 + 0.55 * (1 - t) ** 3) * (random() * 2 - 1 - smooth);
      out[i] = smooth * Math.exp(-6.9 * t) * Math.min(1, (i - first) / (0.03 * rate)) * (1 - t);
    }
    for (const [t, ...level] of WALLS) out[first + Math.round(t * rate)] += level[side];
  });
  return [sides[0], sides[1]];
}

const rooms = new WeakMap(); // context -> {seconds: AudioBuffer}
/** The room as a part of the sound: what goes in comes out as its echo. */
export function createRoom(ctx, seconds) {
  const mine = rooms.get(ctx) ?? rooms.set(ctx, {}).get(ctx);
  if (!mine[seconds]) {
    const sides = answer(ctx.sampleRate, seconds);
    mine[seconds] = ctx.createBuffer(2, sides[0].length, ctx.sampleRate);
    sides.forEach((side, i) => mine[seconds].copyToChannel(side, i));
  }
  const node = ctx.createConvolver();
  node.buffer = mine[seconds];
  return node;
}

/** The last step before the speakers: only what is too loud is held back. */
export function createLimiter(ctx) {
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -5;
  limiter.knee.value = 5;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  return limiter;
}

/**
 * A place for sound to go in: it comes out at `to` with the room around it.
 * @param {{level:number, wet:number, seconds:number}} how level and wet are factors
 * @returns {GainNode}
 */
export function createStage(ctx, to, { level, wet, seconds }) {
  const input = ctx.createGain();
  input.gain.value = level;
  const echo = ctx.createGain();
  echo.gain.value = wet;
  input.connect(to);
  input.connect(createRoom(ctx, seconds)).connect(echo).connect(to);
  return input;
}

const HEARD = 0.02; // of the loudest moment
const BEFORE = 0.002; // s
/** Where the sound begins in a recording: some browsers put a little silence before an MP3. @returns {number} s */
export const firstSound = (buffer) => beginOf(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), buffer.sampleRate);
/** The same for its sides. @param {Float32Array[]} sides @param {number} rate @returns {number} s */
export function beginOf(sides, rate) {
  const n = Math.min(sides[0].length, Math.round(0.4 * rate));
  let peak = 0;
  for (const side of sides) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(side[i]));
  let i = 0;
  while (i < n && !sides.some((side) => Math.abs(side[i]) > HEARD * peak)) i++;
  return i < n ? Math.max(0, i / rate - BEFORE) : 0;
}
