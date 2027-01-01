// On-screen piano keyboard (browser): render keys from `low` to `high`,
// highlight notes with opacity following their amp (confidence shading), and
// report taps.
import { noteName } from '../music/theory.js';
import { calm } from './motion.js';

const BLACK = new Set([1, 3, 6, 8, 10]);
export const isBlack = (midi) => BLACK.has(((midi % 12) + 12) % 12);

/** Where the middle of a key is on the keyboard from low to high: 0 = its left end, 1 = its right end. */
export function keyCenter(midi, low = 21, high = 108) {
  let before = 0;
  let whites = 0;
  for (let m = low; m <= high; m++) {
    if (isBlack(m)) continue;
    whites++;
    if (m < midi) before++;
  }
  return (before + (isBlack(midi) ? 0 : 0.5)) / whites;
}

/** Where a key lies on the keyboard from low to high: parts of its width. */
export function keySpan(midi, low = 21, high = 108) {
  let before = 0;
  let whites = 0;
  for (let m = low; m <= high; m++) {
    if (isBlack(m)) continue;
    whites++;
    if (m < midi) before++;
  }
  return isBlack(midi) ? { left: (before - 0.3) / whites, width: 0.6 / whites, black: true } : { left: before / whites, width: 1 / whites, black: false };
}

const GLIDE = 340; // ms for a finger to its next key
const HOP = 130; // ms for the tune to its next key
const EASE = 'cubic-bezier(0.3, 0, 0.15, 1)';

/**
 * How the voices of one chord go to the next: no two cross, none is left out, and together they move as little as they can.
 * Where one chord has more notes, a voice splits or two meet.
 * @param {number[]} from midi @param {number[]} to midi @returns {[number, number][]}
 */
export function leading(from, to) {
  const [a, b] = [from, to].map((x) => [...new Set(x)].sort((p, q) => p - q));
  if (!a.length || !b.length) return [];
  const cost = a.map(() => new Array(b.length).fill(Infinity));
  const before = (i, j) => [[i - 1, j - 1], [i - 1, j], [i, j - 1]].filter(([p, q]) => p >= 0 && q >= 0);
  a.forEach((x, i) => b.forEach((y, j) => {
    const least = i || j ? Math.min(...before(i, j).map(([p, q]) => cost[p][q])) : 0;
    cost[i][j] = Math.abs(x - y) + least;
  }));
  const pairs = [];
  for (let at = [a.length - 1, b.length - 1]; at; at = before(...at).sort(([p, q], [r, s]) => cost[p][q] - cost[r][s])[0]) pairs.unshift([a[at[0]], b[at[1]]]);
  return pairs;
}

/**
 * @param {HTMLElement} el container (gets the keys)
 * @param {{low?:number, high?:number, onTap?:(midi:number)=>void, labels?:boolean}} [opts]
 * @returns {{highlight(notes:{midi:number,amp:number,cls?:string}[], cls?:string):void, clear():void, bring(midis:number[]):void, glide(from:number[]):void, sing(midi:number|null, seconds?:number):void, press(midis:number[], seconds?:number):void}}
 */
export function createKeyboard(el, opts = {}) {
  const { low = 21, high = 108, onTap, labels = true } = opts;
  const whites = [];
  for (let m = low; m <= high; m++) if (!isBlack(m)) whites.push(m);
  const w = 100 / Math.max(1, whites.length);

  const board = document.createElement('div');
  board.className = 'kb';
  board.style.setProperty('--whites', String(whites.length));
  const keys = new Map();
  let whiteIdx = 0;
  for (let m = low; m <= high; m++) {
    const key = document.createElement('div');
    key.dataset.midi = String(m);
    if (isBlack(m)) {
      key.className = 'key black';
      key.style.left = `${whiteIdx * w - w * 0.3}%`;
      key.style.width = `${w * 0.6}%`;
    } else {
      key.className = 'key white';
      key.style.left = `${whiteIdx * w}%`;
      key.style.width = `${w}%`;
      if (labels && m % 12 === 0) {
        const label = document.createElement('span');
        label.className = 'key-label';
        label.textContent = noteName(m);
        key.append(label);
      }
      whiteIdx++;
    }
    keys.set(m, key);
    board.append(key);
  }
  if (onTap) {
    board.classList.add('tappable');
    board.addEventListener('pointerdown', (e) => {
      const midi = Number(/** @type {HTMLElement} */ (e.target).closest?.('.key')?.dataset.midi);
      if (midi) onTap(midi);
    });
  }
  el.replaceChildren(board);
  // On a narrow screen the keyboard scrolls: start with middle C in view.
  requestAnimationFrame(() => {
    if (el.scrollWidth > el.clientWidth && low <= 60 && high >= 60) {
      const c4 = keys.get(60);
      el.scrollLeft = c4.offsetLeft + c4.offsetWidth / 2 - el.clientWidth / 2;
    }
  });
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'Piano keyboard, no notes');

  /** On a narrow screen: bring the notes into view when any of them is outside it. */
  const follow = (wanted = lit) => {
    if (!wanted.length || el.scrollWidth <= el.clientWidth) return;
    const from = Math.min(...wanted.map((k) => k.offsetLeft));
    const to = Math.max(...wanted.map((k) => k.offsetLeft + k.offsetWidth));
    if (from >= el.scrollLeft && to <= el.scrollLeft + el.clientWidth) return;
    // Wider than the screen: the top notes, where the chord is.
    const left = to - from > el.clientWidth ? to - el.clientWidth + 8 : (from + to - el.clientWidth) / 2;
    el.scrollTo({ left, behavior: calm() ? 'auto' : 'smooth' });
  };

  let lit = [];
  const clear = () => {
    for (const key of lit) {
      key.className = isBlack(Number(key.dataset.midi)) ? 'key black' : 'key white';
      key.style.removeProperty('--amp');
    }
    lit = [];
    el.setAttribute('aria-label', 'Piano keyboard, no notes');
  };

  /**
   * Light the notes; opacity follows amp (0..1). `cls` (or a note's own cls)
   * adds a colour class.
   */
  const highlight = (notes, cls = '') => {
    clear();
    const byMidi = new Map();
    for (const x of notes) {
      const prev = byMidi.get(x.midi);
      byMidi.set(x.midi, { amp: Math.max(prev?.amp ?? 0, x.amp ?? 1), cls: x.cls ?? prev?.cls ?? cls });
    }
    for (const [midi, { amp, cls: c }] of byMidi) {
      const key = keys.get(midi);
      if (!key) continue;
      key.className += ` on${c ? ` ${c}` : ''}`;
      key.style.setProperty('--amp', String(Math.min(1, Math.max(0, amp)).toFixed(2)));
      lit.push(key);
    }
    follow();
    const names = [...byMidi.keys()].sort((a, b) => a - b).map((m) => noteName(m));
    el.setAttribute('aria-label', names.length ? `Piano keyboard: ${names.join(' ')}` : 'Piano keyboard, no notes');
  };

  /** Bring keys into view before they are needed. @param {number[]} midis */
  const bring = (midis) => follow(midis.map((m) => keys.get(m)).filter(Boolean));

  let gliding = [];
  /** The notes that are lit come from these: every light travels to its next key. @param {number[]} from */
  const glide = (from) => {
    for (const mark of gliding) mark.remove();
    gliding = [];
    if (calm()) return;
    const place = (midi) => {
      const { left, width, black } = keySpan(midi, low, high);
      return { left: `${left * 100}%`, width: `${width * 100}%`, height: black ? '62%' : '100%' };
    };
    const to = lit.map((key) => Number(key.dataset.midi));
    for (const [a, b] of leading(from.filter((m) => keys.has(m)), to)) {
      if (a === b) continue;
      const key = keys.get(b);
      const mark = document.createElement('span');
      mark.className = `kb-glide ${[...key.classList].filter((c) => !['key', 'white', 'black', 'on'].includes(c)).join(' ')}`;
      if (isBlack(a) || isBlack(b)) mark.style.zIndex = '1'; // from white to white it passes under the black keys
      board.append(mark);
      gliding.push(mark);
      const timing = { duration: GLIDE, easing: EASE };
      mark.animate([place(a), place(b)], timing).finished.then(() => mark.remove(), () => {});
      // The key itself lights up when the light arrives; one that also holds a voice of before stays lit.
      if (!from.includes(b)) key.animate([{ opacity: 0 }, { opacity: 0, offset: 0.8 }, {}], { ...timing, easing: 'linear', pseudoElement: '::after' });
    }
  };

  /** These keys go down, as long as they are heard. @param {number[]} midis @param {number} [seconds] */
  const press = (midis, seconds = 1.1) => {
    if (calm()) return;
    for (const key of midis.map((m) => keys.get(m)).filter(Boolean)) {
      key.animate([{ translate: '0 0' }, { translate: '0 4%', offset: 0.05 }, { translate: '0 4%', offset: 0.8 }, { translate: '0 0' }], { duration: seconds * 1000, easing: 'ease-out' });
      key.animate([{ filter: 'none' }, { filter: 'brightness(1.35)', offset: 0.05 }, { filter: 'none' }], { duration: seconds * 1000, easing: 'ease-out', pseudoElement: '::after' });
    }
  };

  /** @type {HTMLElement|null} */
  let ball = null;
  let held = null; // what the ball does now
  /** The tune is on this key: a ball that hops from note to note, over whatever the hands hold. @param {number|null} midi @param {number} [seconds] */
  const sing = (midi, seconds = 1) => {
    held?.cancel();
    if (midi === null || !keys.has(midi)) {
      ball?.remove();
      ball = null;
      return;
    }
    const from = ball?.getBoundingClientRect();
    if (!ball) {
      ball = document.createElement('span');
      ball.className = 'kb-tune';
      board.append(ball);
    }
    ball.dataset.midi = String(midi);
    ball.classList.toggle('up', isBlack(midi));
    ball.style.left = `${keyCenter(midi, low, high) * 100}%`;
    held = ball.animate([{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: seconds * 1000 + 120, fill: 'forwards' });
    if (calm() || !from?.width) return;
    const to = ball.getBoundingClientRect();
    const [x, y] = [from.left - to.left, from.top - to.top];
    const back = `${x}px ${y}px`;
    ball.animate([{ translate: back }, { translate: `${x / 2}px ${y / 2 - to.height}px` }, { translate: '0 0' }], { duration: Math.min(HOP, seconds * 500), easing: 'ease-out' });
  };

  return { highlight, clear, bring, glide, sing, press };
}
