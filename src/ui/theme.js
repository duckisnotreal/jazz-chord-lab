// Black grand or white grand: which colours the page wears. styles.css has both; a line in the head of index.html puts on the
// chosen one before anything is painted, so that nobody who chose light sees a dark flash.
import { calm } from './motion.js';

const KEY = 'noctave-theme';
const LAMP = 620; // ms that the light needs to reach the furthest corner
const known = new Map(); // colour name -> value, of the theme that is on
const told = new Set();

export const isLight = () => document.documentElement.dataset.theme === 'light';

/** A colour of the theme that is on, for what is drawn on a canvas. @param {string} name as in styles.css, without the dashes */
export function colour(name) {
  if (!known.has(name)) known.set(name, getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim());
  return known.get(name);
}

/** What is drawn by hand has to be drawn again. @param {() => void} fn @returns {() => void} no more */
export function onTheme(fn) {
  told.add(fn);
  return () => told.delete(fn);
}

function wear(light) {
  if (light) document.documentElement.dataset.theme = 'light';
  else delete document.documentElement.dataset.theme;
  known.clear();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colour('bg'));
  for (const fn of told) fn();
}

/** @param {HTMLButtonElement} button */
export function initTheme(button) {
  const draw = () => {
    button.setAttribute('aria-label', isLight() ? 'Switch to dark' : 'Switch to light');
    button.title = button.getAttribute('aria-label');
  };
  button.addEventListener('click', () => {
    const light = !isLight();
    try {
      localStorage.setItem(KEY, light ? 'light' : 'dark');
    } catch { /* until the page is closed */ }
    const change = () => {
      wear(light);
      draw();
    };
    if (calm() || !document.startViewTransition) return change();
    // The new colours spread from the button, as from a lamp.
    const box = button.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(change).ready.then(() => {
      document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: LAMP, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' });
    }, () => {}); // pressed again before it was ready
  });
  draw();
}
