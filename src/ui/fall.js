// Draws the notes that fall onto the keys of the learning panel (browser), on a canvas that is as wide as the keyboard.
import { countOf, inSight } from '../practice/fall.js';
import { keySpan } from './keyboard.js';

export const LOOK = 3; // s that are in sight
const ROUND = 4; // px
const LEAST = 7; // px: a short note is still seen
const HIT = 420; // ms that a string is seen to swing after its key was right
const NAMED = 15; // px: a note this wide and high carries its name

/** @param {HTMLElement} el the container of the keyboard; the canvas goes above the keys @param {{low:number, high:number, nameOf:(midi:number)=>string}} range nameOf: without
 *   its octave */
export function createFall(el, { low, high, nameOf }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'fall';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.setProperty('--whites', el.querySelector('.kb').style.getPropertyValue('--whites'));
  el.prepend(canvas);
  const pen = canvas.getContext('2d');
  const style = getComputedStyle(el);
  const [right, left] = ['--rh', '--lh'].map((name) => style.getPropertyValue(name).trim());
  let last = null;
  let hits = []; // {midi, cls, since}

  const draw = (view) => {
    last = view;
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !h) return;
    const fine = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * fine) || canvas.height !== Math.round(h * fine)) [canvas.width, canvas.height] = [Math.round(w * fine), Math.round(h * fine)];
    pen.setTransform(fine, 0, 0, fine, 0, 0);
    pen.clearRect(0, 0, w, h);
    // Where the octaves are.
    pen.fillStyle = 'rgb(233 211 166 / 0.09)';
    for (let m = Math.ceil(low / 12) * 12; m <= high; m += 12) pen.fillRect(Math.round(keySpan(m, low, high).left * w), 0, 1, h);
    if (!view) return;
    const { notes, beats } = inSight(view.rounds, view.t, LOOK);
    for (const { at, first } of beats) {
      pen.fillStyle = first ? 'rgb(233 211 166 / 0.38)' : 'rgb(233 211 166 / 0.13)';
      pen.fillRect(0, Math.round((1 - at) * h), w, 1);
    }
    pen.font = '600 11px "Be Vietnam Pro", system-ui, sans-serif';
    pen.textAlign = 'center';
    for (const x of notes.sort((a, b) => Number(keySpan(a.midi).black) - Number(keySpan(b.midi).black))) {
      const { left: from, width, black } = keySpan(x.midi, low, high);
      const wide = width * w - 2;
      const bottom = (1 - x.low) * h;
      const high_ = Math.max(LEAST, (x.high - x.low) * h - 2);
      pen.globalAlpha = x.now ? 1 : black ? 0.72 : 0.86;
      pen.fillStyle = x.cls === 'lh' ? left : right;
      if (x.now) [pen.shadowColor, pen.shadowBlur] = [pen.fillStyle, 14];
      pen.beginPath();
      if (pen.roundRect) pen.roundRect(from * w + 1, bottom - high_, wide, high_, ROUND);
      else pen.rect(from * w + 1, bottom - high_, wide, high_);
      pen.fill();
      pen.shadowBlur = 0;
      pen.globalAlpha = 1;
      if (wide >= NAMED && high_ >= NAMED) {
        pen.fillStyle = '#0c0a10';
        pen.fillText(nameOf(x.midi), (from + width / 2) * w, bottom - 4);
      }
    }
    // A key that was right: its string swings, wide at first and then less, as strings do.
    const now = performance.now();
    hits = hits.filter((x) => now - x.since < HIT);
    for (const x of hits) {
      const age = (now - x.since) / HIT;
      const { left: from, width } = keySpan(x.midi, low, high);
      const middle = (from + width / 2) * w;
      const swing = 5 * (1 - age) ** 2 * Math.sin(age * 34);
      pen.globalAlpha = 1 - age;
      pen.strokeStyle = x.cls === 'lh' ? left : right;
      pen.lineWidth = 2;
      pen.beginPath();
      pen.moveTo(middle, h);
      pen.quadraticCurveTo(middle + swing * 2, h / 2, middle, 0);
      pen.stroke();
      pen.globalAlpha = 1;
    }
    const count = view.counting ? countOf(view.t, view.beat, view.rounds[0].fall.perBar) : null;
    if (count) {
      pen.font = '300 56px Anybody, "Be Vietnam Pro", system-ui, sans-serif';
      pen.fillStyle = 'rgb(245 240 230 / 0.92)';
      pen.fillText(String(count), el.scrollLeft + el.clientWidth / 2, h / 2 + 20);
    }
  };
  const size = new ResizeObserver(() => draw(last));
  size.observe(canvas);
  return {
    draw,
    /** These keys were right. @param {{midi:number, cls?:string}[]} keys */
    hit(keys) {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      hits.push(...keys.map(({ midi, cls }) => ({ midi, cls, since: performance.now() })));
    },
    /** Whether something still moves by itself. */
    get moving() {
      return hits.length > 0;
    },
    close: () => size.disconnect(),
  };
}
