// Draws the notes that fall onto the keys of the learning panel (browser), on a canvas above the keyboard. Both lie in one column (.tx-learn-keys), so they are always as wide as each other.
import { countOf, inSight } from '../practice/fall.js';
import { keySpan } from './keyboard.js';
import { calm } from './motion.js';
import { colour, onTheme } from './theme.js';

export const LOOK = 3; // s that are in sight
const ROUND = 4; // px
const LEAST = 7; // px: a short note is still seen
const HIT = 420; // ms that a string is seen to swing after its key was right
const NAMED = 15; // px: a note this high carries its name, if the name is not wider than the note

/** @param {HTMLElement} el the container of the keyboard; the canvas goes above the keys @param {{low:number, high:number, nameOf:(midi:number)=>string}} range nameOf: without
 *   its octave */
export function createFall(el, { low, high, nameOf }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'fall';
  canvas.setAttribute('aria-hidden', 'true');
  el.style.setProperty('--whites', el.querySelector('.kb').style.getPropertyValue('--whites'));
  el.prepend(canvas);
  const pen = canvas.getContext('2d');
  let last = null;
  let hits = []; // {midi, cls, since}

  const draw = (view) => {
    last = view;
    const [right, left] = [colour('rh'), colour('lh')];
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !h) return;
    const fine = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * fine) || canvas.height !== Math.round(h * fine)) [canvas.width, canvas.height] = [Math.round(w * fine), Math.round(h * fine)];
    pen.setTransform(fine, 0, 0, fine, 0, 0);
    pen.clearRect(0, 0, w, h);
    // The lanes of the black keys, and where the octaves are: one sees which key a note falls to.
    pen.fillStyle = colour('lane');
    for (let m = low; m <= high; m++) {
      const { left: from, width, black } = keySpan(m, low, high);
      if (black) pen.fillRect(from * w, 0, width * w, h);
    }
    pen.fillStyle = colour('rule-soft');
    for (let m = Math.ceil(low / 12) * 12; m <= high; m += 12) pen.fillRect(Math.round(keySpan(m, low, high).left * w), 0, 1, h);
    if (!view) return;
    const { notes, beats } = inSight(view.rounds, view.t, LOOK);
    for (const { at, first } of beats) {
      pen.fillStyle = first ? colour('rule-bar') : colour('rule');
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
      const name = high_ >= NAMED ? nameOf(x.midi) : '';
      if (name && pen.measureText(name).width <= wide - 1) {
        pen.fillStyle = colour('on-note');
        pen.fillText(name, (from + width / 2) * w, bottom - 4);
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
      pen.fillStyle = colour('text');
      pen.fillText(String(count), el.scrollLeft + el.clientWidth / 2, h / 2 + 20);
    }
  };
  const size = new ResizeObserver(() => draw(last));
  size.observe(canvas);
  const deaf = onTheme(() => draw(last));
  return {
    draw,
    /** These keys were right. @param {{midi:number, cls?:string}[]} keys */
    hit(keys) {
      if (calm()) return;
      hits.push(...keys.map(({ midi, cls }) => ({ midi, cls, since: performance.now() })));
    },
    /** Whether something still moves by itself. */
    get moving() {
      return hits.length > 0;
    },
    close() {
      size.disconnect();
      deaf();
    },
  };
}
