// The strings of a grand piano above the keyboard (browser): one per key, long in the bass and short in the
// treble. A string lights up and swings when its note sounds, and nothing is drawn while all of them rest.
import { keyCenter } from './keyboard.js';

const LOW = 21;
const HIGH = 108;
const KEEP = 0.7; // how bright a held note stays, of its first light
const FADE = 1.1; // seconds until a swing is down to a third
const AGAIN = 0.08; // s: the same note, begun this much later, is a new stroke
const LET_GO = 0.35; // the same for the light after the note
const OPENING = [48, 55, 59, 64, 67, 71, 74, 79, 86]; // Cmaj9, from the bass up

/** How long the string at x (0 = lowest key, 1 = highest) is: the curved side of a grand piano. */
export function stringLength(x) {
  const bend = 1 / (1 + Math.exp((x - 0.42) * 9));
  return 0.34 + 0.62 * bend + 0.04 * (1 - x);
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {HTMLElement} board the keyboard below; it may scroll sideways
 * @returns {{highlight:(notes:{midi:number, amp?:number, cls?:string}[]) => void, strum:() => void}}
 */
export function createStrings(canvas, board) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const css = getComputedStyle(canvas);
  const [rest, right, left] = ['--brass', '--rh', '--lh'].map((name) => css.getPropertyValue(name).trim());
  const strings = Array.from({ length: HIGH - LOW + 1 }, (_, i) => ({ x: keyCenter(LOW + i), light: 0, swing: 0, held: 0, since: 0, color: right }));
  let width = 0;
  let height = 0;
  let last = 0;
  let frame = 0;

  const draw = (now) => {
    const span = /** @type {HTMLElement} */ (board.firstElementChild)?.offsetWidth ?? width;
    const gap = span / strings.length;
    g.clearRect(0, 0, width, height);
    g.lineCap = 'round';
    // The curved side they are fixed to
    g.beginPath();
    for (let i = 0; i <= 60; i++) g.lineTo((i / 60) * span - board.scrollLeft, height * (1 - stringLength(i / 60)) + 1);
    g.strokeStyle = rest;
    g.globalAlpha = 0.55;
    g.lineWidth = 1.5;
    g.stroke();
    strings.forEach((s, i) => {
      const x = s.x * span - board.scrollLeft;
      if (x < -20 || x > width + 20) return;
      const top = height * (1 - stringLength(s.x)) + 1;
      g.strokeStyle = rest;
      g.globalAlpha = 0.27;
      g.lineWidth = 1.5 - i / 100; // bass strings are thicker
      g.beginPath();
      g.moveTo(x, top);
      g.lineTo(x, height);
      g.stroke();
      if (s.light < 0.01) return;
      const wide = gap * 2.2 * s.swing * (0.75 + 0.25 * Math.sin(now / 38 + i));
      const middle = (top + height) / 2;
      const bow = (side) => g.quadraticCurveTo(x + side * wide * 2, middle, x, side > 0 ? height : top);
      g.fillStyle = s.color;
      g.strokeStyle = s.color;
      g.globalAlpha = 0.28 * s.light;
      g.beginPath();
      g.moveTo(x, top);
      bow(1);
      bow(-1);
      g.fill();
      for (const [line, alpha] of [[14, 0.12], [6, 0.28], [2, 1]]) {
        g.globalAlpha = alpha * s.light;
        g.lineWidth = line;
        g.beginPath();
        g.moveTo(x, top);
        g.lineTo(x, height);
        g.stroke();
      }
    });
    g.globalAlpha = 1;
  };

  const step = (now) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    let moving = false;
    for (const s of strings) {
      const goal = s.held * KEEP;
      if (still.matches) {
        [s.light, s.swing] = [s.held, 0];
        continue;
      }
      s.swing *= Math.exp(-dt / (s.held ? FADE : LET_GO));
      s.light = goal + (s.light - goal) * Math.exp(-dt / (s.held ? FADE : LET_GO));
      if (Math.abs(s.light - goal) > 0.01 || s.swing > 0.01) moving = true;
      else [s.light, s.swing] = [goal, 0];
    }
    draw(now);
    frame = moving ? requestAnimationFrame(step) : 0;
  };
  const wake = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  };

  const strike = (s, amp, color) => {
    s.color = color;
    s.light = Math.max(s.light, 0.45 + 0.55 * amp);
    s.swing = Math.max(s.swing, 0.35 + 0.65 * amp);
  };

  new ResizeObserver(() => {
    const scale = Math.min(2, devicePixelRatio || 1);
    [width, height] = [canvas.clientWidth, canvas.clientHeight];
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    draw(performance.now());
  }).observe(canvas);
  board.addEventListener('scroll', () => frame || draw(performance.now()), { passive: true });

  return {
    /** These notes sound now, and no others. */
    highlight(notes) {
      const on = new Map(notes.map((n) => [n.midi - LOW, n]));
      strings.forEach((s, i) => {
        const n = on.get(i);
        const amp = n ? Math.min(1, Math.max(0.2, n.amp ?? 1)) : 0;
        const since = n?.start ?? 0;
        // A repeated note follows without a gap: it is struck again.
        if (n && (!s.held || Math.abs(since - s.since) > AGAIN)) strike(s, amp, n.cls === 'lh' ? left : right);
        s.held = amp;
        s.since = since;
      });
      wake();
    },
    /** One soft chord from the bass up, when the page opens. */
    strum() {
      if (still.matches) return;
      OPENING.forEach((midi, i) => setTimeout(() => {
        strike(strings[midi - LOW], 0.7, i < 3 ? left : right);
        wake();
      }, 300 + i * 85));
    },
  };
}
