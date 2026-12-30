// Black grand or white grand: which colours the page wears. styles.css has both; a line in the head of index.html puts on the
// chosen one before anything is painted, so that nobody who chose light sees a dark flash.
import { cover, createEclipse } from './eclipse.js';
import { calm } from './motion.js';

const KEY = 'noctave-theme';
const MOVE = 900; // ms that the moon needs from one side to the other
const SHORTEST = 320;
const PUSH = 4; // px: from here it is a push and not a tap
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

const settle = (x) => x * x * (3 - 2 * x);

/** The switch: a moon that is pushed, or tapped, in front of the sun. @param {HTMLButtonElement} button */
export function initTheme(button) {
  const [sunEl, moon] = [button.querySelector('.sun'), button.querySelector('.moon')];
  let at = isLight() ? 0 : 1; // where the moon is
  let frame = 0;
  let sky = null;
  let held = null; // {x, from, moved}

  const put = (next) => {
    at = next;
    button.style.setProperty('--at', at.toFixed(4));
    button.style.setProperty('--cover', cover(at).toFixed(4));
  };
  const sun = () => {
    const box = sunEl.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, r: moon.offsetWidth / 2 };
  };
  const shade = (mix, dark) => sky?.shade(sun(), button.getBoundingClientRect(), cover(at), mix, dark);
  const open = () => {
    sky?.end();
    sky = calm() ? null : createEclipse();
  };
  const tell = () => button.setAttribute('aria-checked', String(!isLight()));

  /** The moon goes to its place, and the page with it. */
  const go = (light) => {
    cancelAnimationFrame(frame);
    const change = light !== isLight();
    if (change) {
      try {
        localStorage.setItem(KEY, light ? 'light' : 'dark');
      } catch { /* until the page is closed */ }
    }
    if (calm()) {
      if (change) wear(light);
      put(light ? 0 : 1);
      return tell();
    }
    const [from, to] = [at, light ? 0 : 1];
    const long = Math.max(SHORTEST, MOVE * Math.abs(to - from));
    const before = !isLight();
    const mine = sky;
    let flown = !change;
    let since = 0;
    const step = (now) => {
      since ||= now;
      const gone = Math.min(1, (now - since) / long);
      put(from + (to - from) * settle(gone));
      shade(change ? settle(gone) : 0, before);
      if (!flown && (light || at > 0.8)) {
        flown = true;
        mine?.sparks(sun(), !light);
      }
      if (gone < 1) frame = requestAnimationFrame(step);
      else if (!change) mine?.end();
    };
    const start = () => (frame = requestAnimationFrame(step));
    if (!change) return start();
    const turn = () => {
      wear(light);
      tell();
    };
    if (!document.startViewTransition) {
      turn();
      return start();
    }
    // The old page fades into the new one while the moon moves; the switch and the sky above are not part of that picture.
    const names = [[button, 'lamp'], [mine.el, 'sky']];
    for (const [el, name] of names) el.style.viewTransitionName = name;
    const passage = document.startViewTransition(turn);
    passage.ready.then(() => {
      document.documentElement.animate({ opacity: [0, 1] }, { duration: long, easing: 'cubic-bezier(0.45, 0, 0.55, 1)', fill: 'backwards', pseudoElement: '::view-transition-new(root)' });
    }, () => {}).then(start); // not ready: pressed again, or the page is in the background
    passage.finished.finally(() => {
      if (sky === mine) for (const [el] of names) el.style.viewTransitionName = '';
    });
  };

  button.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    held = { x: e.clientX, from: at, moved: false };
    button.setPointerCapture(e.pointerId);
  });
  button.addEventListener('pointermove', (e) => {
    if (!held) return;
    const by = e.clientX - held.x;
    if (!held.moved) {
      if (Math.abs(by) < PUSH) return;
      held.moved = true;
      cancelAnimationFrame(frame);
      open();
    }
    put(Math.max(0, Math.min(1, held.from + by / (sunEl.offsetLeft - moon.offsetLeft + (sunEl.offsetWidth - moon.offsetWidth) / 2))));
    shade(0, !isLight());
  });
  const letGo = () => {
    if (held?.moved) go(at < 0.5);
    setTimeout(() => (held = null)); // after the click that follows
  };
  button.addEventListener('pointerup', letGo);
  button.addEventListener('pointercancel', letGo);
  button.addEventListener('click', () => {
    if (held?.moved) return; // it was pushed
    open();
    go(!isLight());
  });
  put(at);
  tell();
}
