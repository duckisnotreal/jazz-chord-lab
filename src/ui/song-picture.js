// A song as a small picture of its own notes: high ones high, the right hand blue, the left one violet (browser).
import { colour, onTheme } from './theme.js';

const LEAST = 24; // half tones from the lower to the upper edge, at least
const MIDDLE = 60;

/** From which key to which the picture goes: what the song uses, without the few outermost notes. @param {{midi:number}[]} notes */
export function rangeOf(notes) {
  const all = notes.map((x) => x.midi).sort((a, b) => a - b);
  const at = (share) => all[Math.round((all.length - 1) * share)] ?? MIDDLE;
  const [low, high] = [at(0.01), at(0.99)];
  const more = Math.max(0, LEAST - (high - low)) / 2;
  return { low: low - more, high: high + more };
}

const drawn = new WeakMap(); // what is on each canvas
onTheme(() => {
  for (const canvas of document.querySelectorAll('canvas[data-drawn]')) if (drawn.has(canvas)) drawSong(/** @type {any} */ (canvas), ...drawn.get(canvas));
});

/** @param {HTMLCanvasElement} canvas in the page, with its size from styles.css @param {{midi:number, start:number, end:number}[]} notes @param {number} seconds */
export function drawSong(canvas, notes, seconds) {
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  if (!w || !h || !notes.length || !(seconds > 0)) return;
  const fine = Math.min(3, window.devicePixelRatio || 1);
  [canvas.width, canvas.height] = [Math.round(w * fine), Math.round(h * fine)];
  const pen = canvas.getContext('2d');
  const [right, left] = [colour('rh'), colour('lh')];
  const { low, high } = rangeOf(notes);
  pen.scale(fine, fine);
  pen.globalAlpha = Math.max(0.35, Math.min(0.9, (w * 3) / notes.length)); // many notes: lighter, or it is one block
  for (const { midi, start, end } of notes) {
    if (midi < low || midi > high) continue;
    pen.fillStyle = midi < MIDDLE ? left : right;
    pen.fillRect((start / seconds) * w, (1 - (midi - low) / (high - low)) * (h - 2), Math.max(1.2, ((end - start) / seconds) * w), 1.6);
  }
  canvas.dataset.drawn = 'true';
  drawn.set(canvas, [notes, seconds]);
}
