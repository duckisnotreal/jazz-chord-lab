// On-screen piano keyboard (browser): render keys from `low` to `high`,
// highlight notes with opacity following their amp (confidence shading), and
// report taps.
import { noteName } from '../music/theory.js';

const BLACK = new Set([1, 3, 6, 8, 10]);
const isBlack = (midi) => BLACK.has(((midi % 12) + 12) % 12);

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

/**
 * @param {HTMLElement} el container (gets the keys)
 * @param {{low?:number, high?:number, onTap?:(midi:number)=>void, labels?:boolean}} [opts]
 * @returns {{highlight(notes:{midi:number,amp:number,cls?:string}[], cls?:string):void, clear():void, bring(midis:number[]):void}}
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
    el.scrollTo({ left, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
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

  return { highlight, clear, bring };
}
