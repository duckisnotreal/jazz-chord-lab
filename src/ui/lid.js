// The menu is the lid of the piano: from the name at the top left its edge comes down over the page, and behind it lie the
// felt and the strings, one for each page. Every string rings as the edge passes it. Pressed again half way, it turns round.
// Only transforms and opacity, handed to the browser as finished movements: they keep going whatever the page is busy with.
import { calm } from './motion.js';

const OPEN = 700; // ms
const SHUT = 480;
const SWING = [0.45, 0.05, 0.1, 1]; // the lid is heavy: slow to start, soft to land
const DRIFT = 0.8; // what lies behind is pushed back by almost as much, so it seems to have been there all along

/** When a movement along a curve has covered this much of its way, both from 0 to 1. @param {number} way @param {number[]} curve */
export function reached(way, [a, b, c, d] = SWING) {
  const on = (p, q, s) => 3 * (1 - s) ** 2 * s * p + 3 * (1 - s) * s * s * q + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let n = 0; n < 24; n++) {
    const mid = (lo + hi) / 2;
    if (on(b, d, mid) < way) lo = mid;
    else hi = mid;
  }
  return on(a, c, lo);
}

/** Laid out and painted first, moved after that. */
const painted = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));

/** @param {HTMLButtonElement} name the button that opens it @param {HTMLDialogElement} lid */
export function initLid(name, lid) {
  const [move, inner, dim, top] = ['.lid-move', '.lid-in', '.lid-dim', '.lid-top'].map((q) => /** @type {HTMLElement} */ (lid.querySelector(q)));
  const links = /** @type {HTMLAnchorElement[]} */ ([...lid.querySelectorAll('.lid-list a')]);
  const hums = [...lid.querySelectorAll('.hum')];
  let want = false;
  /** @type {Animation[]} */
  let moving = [];

  // One string rings: the blur it makes narrows until the string is still
  function hum(i, amp, delay = 0) {
    if (calm()) return;
    hums[i].animate(
      [
        { transform: `scaleY(${amp})`, opacity: 1 },
        { transform: `scaleY(${amp * 0.4})`, opacity: 0.8, offset: 0.3 },
        { transform: 'scaleY(0)', opacity: 0 },
      ],
      { duration: 1150 - i * 90, delay, easing: 'ease-out' },
    );
  }

  // From wherever the lid is now, so a second press turns it round at once
  function slide(open, ms) {
    const at = () => -new DOMMatrix(getComputedStyle(move).transform).m42 / (lid.clientHeight || 1);
    const from = moving.length ? Math.min(1, Math.max(0, at())) : open ? 1 : 0;
    const to = open ? 0 : 1;
    const whole = from === 0 || from === 1;
    const how = /** @type {KeyframeAnimationOptions} */ ({
      duration: whole ? ms : Math.max(200, ms * Math.abs(to - from)),
      easing: whole ? `cubic-bezier(${SWING})` : 'cubic-bezier(0.2, 0.7, 0.1, 1)',
      fill: 'both',
    });
    const old = moving;
    const run = (el, prop, at) => el.animate([{ [prop]: at(from) }, { [prop]: at(to) }], how);
    moving = [
      run(move, 'transform', (f) => `translateY(${-100 * f}%)`),
      run(inner, 'transform', (f) => `translateY(${100 * DRIFT * f}%)`),
      run(dim, 'opacity', (f) => 1 - f),
      run(top, 'opacity', (f) => 1 - f),
    ];
    for (const a of old) a.cancel();
    return moving[0].finished;
  }

  function open() {
    if (want) return;
    want = true;
    const here = document.querySelector('.tabs [aria-current]')?.getAttribute('href');
    for (const a of links) {
      if (a.getAttribute('href') === here) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    if (!lid.open) lid.showModal();
    if (calm()) return;
    painted(() => {
      if (!want) return;
      const start = inner.getBoundingClientRect().top;
      const ways = hums.map((h) => (/** @type {Element} */ (h.parentNode).getBoundingClientRect().top - start) / lid.clientHeight);
      slide(true, OPEN).catch(() => {});
      ways.forEach((way, i) => hum(i, 0.9, reached(Math.min(1, Math.max(0, way))) * OPEN));
    });
  }

  function still() {
    for (const a of moving) a.cancel();
    moving = [];
  }

  /** @param {() => void} [then] when the page is uncovered */
  function shut(then) {
    if (!want) return;
    want = false;
    const done = () => {
      still();
      lid.close();
      then?.();
    };
    if (calm()) done();
    else slide(false, SHUT).then(done, () => {});
  }

  name.addEventListener('click', open);
  for (const button of lid.querySelectorAll('button')) button.addEventListener('click', () => (want ? shut() : open()));
  lid.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (want) shut();
    else open();
  });
  lid.addEventListener('close', () => { // also when the browser closed it by itself
    want = false;
    still();
  });
  // The page behind stays where it is
  for (const kind of ['wheel', 'touchmove']) {
    lid.addEventListener(kind, (e) => { if (inner.scrollHeight <= inner.clientHeight + 1) e.preventDefault(); }, { passive: false });
  }
  links.forEach((a, i) => {
    a.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && want && !moving.some((m) => m.playState === 'running')) hum(i, 0.7); });
    a.addEventListener('focus', () => { if (want && a.matches(':focus-visible')) hum(i, 0.6); });
    a.addEventListener('click', (e) => {
      hum(i, 1);
      if (!a.hasAttribute('aria-current')) return; // the address changes, and with it the page
      e.preventDefault();
      shut();
    });
  });
  // The other page is already there when the lid uncovers it
  window.addEventListener('hashchange', () => {
    if (!want) return;
    painted(() => {
      window.scrollTo({ top: 0, behavior: 'instant' });
      shut(() => {
        const heading = /** @type {HTMLElement | null} */ (document.querySelector('main > section:not([hidden]) h2'));
        if (!heading) return;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      });
    });
  });
}
