// The picture of a sound, for Clear sound: how loud it is in each column, over the middle and under it.
import { calm } from './motion.js';

const TALL = 0.8; // power that a column shows its loudness with: soft places can be seen as well
const AHEAD = 0.55; // how strong the part is that was not heard yet
const TURN = 420; // ms from before to after

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{up:ArrayLike<number>, down:ArrayLike<number>, ink:[string,string], top:number, played:number}} what up, down: loudness of each column;
 *   ink: their colours; top: the loudness that fills it; played: 0..1
 */
export function drawWave(canvas, { up, down, ink, top, played }) {
  const { clientWidth: w, clientHeight: h } = canvas;
  if (!w) return;
  const scale = Math.min(3, devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * scale)) canvas.width = Math.round(w * scale);
  if (canvas.height !== Math.round(h * scale)) canvas.height = Math.round(h * scale);
  const c = canvas.getContext('2d');
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, w, h);
  const tall = (v) => Math.min(1, v / top) ** TALL * (h / 2 - 2);
  const edge = played * w;
  for (const [from, to, strength] of [[0, edge, 1], [edge, w, AHEAD]]) {
    if (to <= from) continue;
    c.save();
    c.beginPath();
    c.rect(from, 0, to - from, h);
    c.clip();
    c.globalAlpha = strength;
    for (const [list, way, name] of /** @type {const} */ ([[up, -1, ink[0]], [down, 1, ink[1]]])) {
      c.fillStyle = name;
      c.beginPath();
      c.moveTo(0, h / 2);
      for (let i = 0; i < list.length; i++) c.lineTo(((i + 0.5) / list.length) * w, h / 2 + way * Math.max(0.5, tall(list[i])));
      c.lineTo(w, h / 2);
      c.fill();
    }
    c.restore();
  }
}

/** The colour `name` of the page, as far as `shown` (0..1) goes; the rest is the grey of before. @param {HTMLElement} root */
export const inkOf = (root, name, shown) => {
  const look = getComputedStyle(root);
  const colour = (x) => look.getPropertyValue(x).trim();
  return `color-mix(in srgb, ${colour(name)} ${Math.round(100 * shown)}%, ${colour('--muted')})`;
};

/** Glides from before (0) to after (1) and back. @param {(shown:number)=>void} draw */
export function createTurn(draw, shown = 1) {
  let running = 0;
  return {
    get shown() {
      return shown;
    },
    jump(to) {
      cancelAnimationFrame(running);
      shown = to;
    },
    to(goal) {
      cancelAnimationFrame(running);
      const from = shown;
      const begin = performance.now();
      const go = (now) => {
        const f = calm() ? 1 : Math.min(1, Math.max(0, now - begin) / TURN);
        shown = from + (goal - from) * (1 - (1 - f) ** 3);
        draw(shown);
        if (f < 1) running = requestAnimationFrame(go);
      };
      running = requestAnimationFrame(go);
    },
  };
}
