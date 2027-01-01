// The piano under the thumbs: on phones and tablets the lower edge of the page is a row of keys. They can be played, light up
// with whatever the site plays, and say which chord the fingers made. While a song goes over more keys than there are, the row
// steps back until all 88 are in sight.
import { createKeyboard } from './keyboard.js';
import { piano } from '../audio/piano.js';
import { wakeSound } from '../audio/sound.js';
import { chordOf } from '../music/chords.js';
import { prettySymbol } from '../music/theory.js';

const HERE = '(max-width: 62rem)'; // as in styles.css
const RINGS = 2.4; // seconds
const TOGETHER = 1500; // ms: notes that follow each other within this make one chord, also with one thumb
const STAYS = 2200; // ms for the name of a chord
const FAR = 3500; // ms: so long all keys stay in sight after the last sound that needed them
const MIDDLE = 60;

/** @typedef {{midi:number, amp?:number, cls?:string}} Lit */

/** The keys that were touched lately, as one chord. @param {{midi:number, at:number}[]} touched @param {number} now */
export const together = (touched, now) => {
  const late = [...touched].reverse();
  const end = late.findIndex((x, i) => (late[i - 1]?.at ?? now) - x.at > TOGETHER);
  return late.slice(0, end < 0 ? late.length : end).map((x) => x.midi);
};

let show = (/** @type {Lit[]} */ _notes) => {};
/** What the song sounds like at this moment; nothing when it stops. @param {Lit[]} notes */
export const songBelow = (notes) => show(notes);

/**
 * @param {HTMLElement} edge the lower edge of the page
 * @param {() => boolean} [secret] whether what the piano plays is still a question
 */
export function initKeysBelow(edge, secret = () => false) {
  const row = /** @type {HTMLElement} */ (edge.querySelector('.kb-wrap'));
  const name = /** @type {HTMLElement} */ (edge.querySelector('.keys-name'));
  const here = matchMedia(HERE);
  /** @type {ReturnType<typeof createKeyboard>|null} */
  let keys = null;
  /** @type {Lit[]} */ let song = [];
  /** @type {(Lit & {until:number})[]} */ let played = [];
  /** @type {Map<number, number>} */ const fingers = new Map(); // finger -> key
  /** @type {{midi:number, at:number}[]} */ let touched = [];
  let drawn = '';
  let near = 0;
  let quiet = 0;
  let named = 0;

  const side = (midi) => (midi < MIDDLE ? 'lh' : '');
  const draw = () => {
    if (!keys) return;
    const notes = [...song, ...played, ...[...fingers.values()].map((midi) => ({ midi, amp: 1, cls: side(midi) }))];
    const now = notes.map((x) => `${x.midi}${x.cls ?? ''}`).join();
    if (now === drawn) return;
    drawn = now;
    keys.highlight(notes);
  };
  /** Whether a key lies in the part that is large enough for a finger. */
  const inReach = (midi) => {
    const at = row.querySelector(`[data-midi="${midi}"]`)?.getBoundingClientRect();
    return Boolean(at) && at.left >= -1 && at.right <= edge.clientWidth + 1;
  };
  const stepBack = (/** @type {Lit[]} */ notes) => {
    if (!notes.length) return;
    clearTimeout(near);
    if (!edge.classList.contains('far') && !notes.every((x) => inReach(x.midi))) edge.classList.add('far');
    near = setTimeout(() => edge.classList.remove('far'), FAR);
  };

  show = (notes) => {
    song = notes.map((x) => ({ ...x, cls: x.cls ?? side(x.midi) }));
    if (!keys) return;
    stepBack(song);
    draw();
  };
  /** A tune and the chord under it are struck apart: each note is lit as long as it sounds. */
  const fade = () => {
    const now = performance.now();
    played = played.filter((x) => x.until > now + 5);
    draw();
    clearTimeout(quiet);
    if (played.length) quiet = setTimeout(fade, Math.min(...played.map((x) => x.until)) - now);
  };
  piano.onStrike((midis, seconds) => {
    if (!midis.length) played = [];
    else if (!keys || fingers.size || secret()) return;
    const until = performance.now() + seconds * 1000;
    played = [...played.filter((x) => !midis.includes(x.midi)), ...midis.map((midi) => ({ midi, amp: 1, cls: side(midi), until }))];
    if (midis.length) stepBack(played);
    fade();
  });

  const say = () => {
    const now = performance.now();
    touched = touched.slice(-12);
    const symbol = touched.length ? chordOf([...together(touched, now), ...fingers.values()]) : '';
    clearTimeout(named);
    if (symbol) name.textContent = prettySymbol(symbol);
    name.classList.toggle('on', Boolean(symbol));
    named = setTimeout(() => name.classList.remove('on'), STAYS);
  };
  const keyAt = (e) => Number(document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#keys-below .key')?.getAttribute('data-midi'));
  /** A finger is on this key now: it sounds, and so does every key it slides to. */
  const touch = (e) => {
    const midi = keyAt(e);
    if (!midi || fingers.get(e.pointerId) === midi) return;
    fingers.set(e.pointerId, midi);
    // One after the other under one finger is a run, no chord.
    if (e.type === 'pointermove') touched = [];
    else touched.push({ midi, at: performance.now() });
    piano.playChord([midi], RINGS).catch(() => {});
    keys?.press([midi], 0.5);
    draw();
    say();
  };
  const lift = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    if (e.type === 'pointerup') wakeSound(); // an iPhone lets sound begin only when the finger leaves the glass
    draw();
  };
  edge.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    /** @type {HTMLElement} */ (e.target).releasePointerCapture?.(e.pointerId); // or it would stay with the first key
    played = [];
    touch(e);
  });
  edge.addEventListener('pointermove', (e) => fingers.has(e.pointerId) && touch(e));
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, lift);
  edge.addEventListener('pointerleave', lift);
  edge.addEventListener('contextmenu', (e) => e.preventDefault());

  const build = () => {
    if (here.matches && !keys) keys = createKeyboard(row, { labels: false });
  };
  here.addEventListener('change', build);
  build();
}
