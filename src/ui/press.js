// Buttons as keys: light under the pointer, a ring from what makes a sound, as from a string, and marks that slide
// to what was chosen. How a key sinks and springs back is in styles.css; without this file it still does.
const KEYS = '.btn, .language, .chart-chord, .jz-chord, .bd-bar, .ear-level';
/** What is heard when it is pressed. Everything else only sinks and comes back. */
const SOUNDS = '.chart-chord, .jz-chord, .bd-bar, .ci-to, .ci-idea-head, .tx-now, .tx-beat-pad, [data-on], [data-sounds]';
const RING = 620; // ms
const SLIDE = 300;
const GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The key an event is about, if it can be pressed. */
export function keyOf(target) {
  const key = target?.closest?.(KEYS);
  return !key || key.disabled || key.getAttribute('aria-disabled') === 'true' ? null : key;
}

/** Where a point is inside a box, and how wide a ring from there must get to fill it. */
export function spot(box, x, y) {
  const inside = x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height;
  const px = inside ? x - box.left : box.width / 2; // pressed with the keyboard: from the middle
  const py = inside ? y - box.top : box.height / 2;
  return { x: px, y: py, size: 2 * Math.hypot(Math.max(px, box.width - px), Math.max(py, box.height - py)) };
}

/** How far a key may sink, px: pressed at its upper edge it would move away from under the pointer, and the press be lost. */
export const sinkOf = (box, y) => Math.max(0, Math.min(3, y - box.top - 1));

function light(key, e) {
  const at = spot(key.getBoundingClientRect(), e.clientX, e.clientY);
  key.style.setProperty('--px', `${at.x.toFixed(1)}px`);
  key.style.setProperty('--py', `${at.y.toFixed(1)}px`);
}

/** Whether it keeps its place on the screen while the page scrolls. */
function pinned(el) {
  for (let e = el; e && e !== document.body; e = e.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(e).position)) return true;
  return false;
}

/** The ring lies over the button, not inside: what is pressed is often drawn anew, or has marks of its own. */
function ring(key, e) {
  const box = key.getBoundingClientRect();
  const at = spot(box, e.clientX, e.clientY);
  const over = document.createElement('span');
  over.className = 'ring';
  over.setAttribute('aria-hidden', 'true');
  if (key.matches('.primary')) over.dataset.on = 'brass';
  const dialog = key.closest('dialog[open]'); // it lies above the page
  Object.assign(over.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, borderRadius: getComputedStyle(key).borderRadius });
  const wave = over.appendChild(document.createElement('span'));
  Object.assign(wave.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.size}px`, height: `${at.size}px` });
  if (dialog) dialog.prepend(over);
  else document.body.append(over);
  // Fixed, so that it never makes the page wider; a page that scrolls takes it along.
  const { scrollX, scrollY } = window;
  const follow = pinned(key) ? null : () => (over.style.translate = `${scrollX - window.scrollX}px ${scrollY - window.scrollY}px`);
  if (follow) window.addEventListener('scroll', follow, { passive: true });
  const gone = () => {
    over.remove();
    if (follow) window.removeEventListener('scroll', follow);
  };
  wave.animate([{ opacity: 1, scale: 0.08 }, { opacity: 0, scale: 1 }], { duration: RING, easing: GLIDE }).finished.then(gone, gone);
}

/** The mark of what is chosen comes from where it was. */
export function slide(from, to, pseudoElement) {
  if (!from || !to || from === to || still()) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  if (!a.width || !b.width || Math.abs(a.top - b.top) > 4) return; // on another line, or not to be seen
  to.animate(
    [{ transformOrigin: '0 50%', transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transformOrigin: '0 50%', transform: 'none' }],
    { duration: SLIDE, easing: GLIDE, pseudoElement },
  );
}

/** @param {Document} doc */
export function initPress(doc) {
  let frame = 0;
  doc.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const key = keyOf(e.target);
      if (key?.isConnected) light(key, e);
    });
  }, { passive: true });
  doc.addEventListener('pointerdown', (e) => {
    const key = keyOf(e.target);
    key?.style.setProperty('--sink', `${sinkOf(key.getBoundingClientRect(), e.clientY)}px`);
  }, { capture: true, passive: true });
  // At the click, not at the touch: a finger that only scrolls past plays nothing.
  doc.addEventListener('click', (e) => {
    const key = keyOf(e.target);
    if (key?.matches(SOUNDS) && !still()) ring(key, e);
  }, { capture: true });

  doc.addEventListener('touchstart', () => {}, { passive: true }); // an iPhone shows :active only on pages that listen

  const chosen = new WeakMap();
  const seen = (input) => { if (input.checked) chosen.set(input.closest('.jz-seg'), input.closest('label')); };
  doc.addEventListener('pointerdown', (e) => e.target.closest?.('.jz-seg')?.querySelectorAll('input').forEach(seen), { capture: true });
  doc.addEventListener('keydown', (e) => e.target.closest?.('.jz-seg')?.querySelectorAll('input').forEach(seen), { capture: true });
  doc.addEventListener('change', (e) => {
    const seg = e.target.closest?.('.jz-seg');
    if (seg) slide(chosen.get(seg), e.target.closest('label'), '::before');
  });
}
