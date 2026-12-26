// A recording made to a click, or by a machine: its strikes lie on one even grid from the first to the last. Nobody plays
// like that by chance, over minutes not at all, so such a grid proves itself.

const COARSE = 0.7; // s: the widest grid that is looked for, and the finest
const FINE = 0.085;
const MANY = 40; // strikes
const LASTS = 25; // s
const STEADY = 0.5; // strength; people reach 0.2 to 0.3 over minutes, machines 0.95, and with ornaments on top still 0.6

/**
 * @param {ArrayLike<number>} times of the strikes, in order, in seconds
 * @returns {{gap:number, first:number, strength:number}|null} the lines are at first + k * gap; strength: 1 when every
 *   strike is on a line, 0 when they are anywhere
 */
export function clickOf(times) {
  const n = times.length;
  const start = times[0];
  const length = times[n - 1] - start;
  if (n < MANY || length < LASTS) return null;
  /** Each strike is a hand of a clock that turns `speed` times a second: do they all point the same way? */
  const look = (speed) => {
    let x = 0;
    let y = 0;
    for (let i = 0; i < n; i++) {
      const angle = 2 * Math.PI * speed * (times[i] - start);
      x += Math.cos(angle);
      y += Math.sin(angle);
    }
    return { speed, strength: Math.hypot(x, y) / n, angle: Math.atan2(y, x) };
  };
  const better = (a, b) => (b.strength > a.strength ? b : a);
  const step = 0.2 / length; // a peak is ten times as wide
  let best = look(1 / COARSE);
  for (let speed = 1 / COARSE + step; speed < 1 / FINE; speed += step) best = better(best, look(speed));
  if (best.strength < STEADY) return null;
  for (let d = step / 2; d > step / 500; d /= 2) best = [best.speed - d, best.speed + d].map(look).reduce(better, best);
  return { gap: 1 / best.speed, first: start + best.angle / (2 * Math.PI * best.speed), strength: best.strength };
}
