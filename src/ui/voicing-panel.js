// One chord on one keyboard (browser): the stage that shows what the hands play, and the panel of the song page, where a tap
// on a name puts another voicing on it: "As played" (the notes that were heard) or one of the voicing book.
import { noteName, prettySymbol } from '../music/theory.js';
import { HIGHEST, LOWEST, voicingBook } from '../music/voicing-book.js';
import { createKeyboard, isBlack } from './keyboard.js';

/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */
/** @typedef {import('../music/theory.js').Key} Key */
/** @typedef {{midi:number, amp:number, cls?:string}} Lit */

const el = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
/** The notes of two hands, each in its colour. @param {{lh:number[], rh:number[]}} hands @returns {Lit[]} */
const lit = ({ lh, rh }, cls = '') => [...lh.map((midi) => ({ midi, amp: 1, cls: 'lh' })), ...rh.map((midi) => ({ midi, amp: 1, cls }))];

/**
 * @param {HTMLElement} keys where the keyboard goes
 * @param {HTMLElement} names where the names of the notes go
 */
export function createStage(keys, names) {
  let low = LOWEST;
  let high = HIGHEST;
  let kb = createKeyboard(keys, { low, high, labels: false });
  /** @type {number[]} */
  let last = [];
  return {
    /**
     * The hands go to these notes.
     * @param {{lh:number[], rh:number[]}|Lit[]} what
     * @param {{key?:Key, chord?:any, cls?:string, sounds?:boolean}} [opts] sounds: the keys go down
     */
    show(what, { key, chord, cls = '', sounds = false } = {}) {
      const notes = Array.isArray(what) ? what : lit(what, cls);
      const midis = [...new Set(notes.map((x) => x.midi))].sort((a, b) => a - b);
      if (midis.length && (midis[0] < low || midis.at(-1) > high)) {
        low = Math.max(21, Math.min(low, 12 * Math.floor(midis[0] / 12)));
        high = Math.min(108, Math.max(high, 12 * Math.ceil(midis.at(-1) / 12)));
        kb = createKeyboard(keys, { low, high, labels: false });
      }
      kb.highlight(notes);
      if (last.length && last.join() !== midis.join()) kb.glide(last);
      if (sounds) kb.press(midis);
      last = midis;
      names.textContent = midis.map((m) => prettySymbol(noteName(m, key, chord))).join(' ') || 'No notes';
      return midis;
    },
    /** The tune over the hands is on this key now. @param {number|null} midi @param {number} [seconds] */
    sing: (midi, seconds) => kb.sing(midi, seconds),
    /** As many keys as usual, and those that these notes need, with one more beside them. @param {number[]} midis */
    reach(midis) {
      const white = (m, step) => (isBlack(m) ? m + step : m);
      const from = midis.reduce((a, m) => Math.min(a, white(m - 2, -1)), LOWEST);
      const to = midis.reduce((a, m) => Math.max(a, white(m + 2, 1)), HIGHEST);
      if (from === low && to === high) return;
      [low, high, last] = [from, to, []];
      kb = createKeyboard(keys, { low, high, labels: false });
    },
  };
}

/**
 * @param {HTMLElement} root
 * @param {{onPlay:(midis:number[])=>void, onIdeas?:(span:ChordSpan)=>void}} opts onIdeas: passing chords and more are asked for
 */
export function createVoicingPanel(root, { onPlay, onIdeas }) {
  const title = el('h3');
  const unsure = el('span', 'badge unsure', 'unsure');
  const ideas = Object.assign(el('a', 'btn small', 'Passing chords'), { href: '#chords' });
  const head = el('div', 'voicing-title');
  head.append(title, unsure, ideas);
  const shapes = el('div', 'voicing-shapes');
  const why = el('p', 'voicing-why');
  const keys = el('div', 'kb-wrap mini');
  const names = el('p', 'voicing-notes');
  root.replaceChildren(head, shapes, keys, names, why);
  const stage = createStage(keys, names);
  /** @type {ChordSpan|null} */
  let shown = null;
  ideas.addEventListener('click', () => shown && onIdeas?.(shown));
  let chosen = 'As played'; // stays from chord to chord

  /**
   * Show the voicings for a span (null hides the panel).
   * @param {ChordSpan|null} span
   * @param {Key} [key]
   */
  const show = (span, key) => {
    shown = span;
    root.hidden = !span;
    if (!span) return;
    const { symbol } = span.chord;
    title.textContent = symbol ? `Voicings for ${prettySymbol(symbol)}` : 'No chord here';
    unsure.hidden = !span.unsure;
    ideas.hidden = !symbol || !onIdeas;
    const heard = span.notes
      .filter((x) => Math.min(x.end, span.end) - Math.max(x.start, span.start) > 0)
      .map((x) => ({ midi: x.midi, amp: x.amp, cls: '' }));
    const list = [{ name: 'As played', why: 'What the hands do in the recording.', notes: heard }, ...voicingBook(symbol, { key }).map((v) => ({ name: v.name, why: v.why, notes: lit(v) }))];
    const now = () => list.find((x) => x.name === chosen) ?? list[0];
    const draw = (sounds) => {
      const { name, why: text, notes } = now();
      for (const b of shapes.children) b.setAttribute('aria-pressed', String(b.dataset.shape === name));
      why.textContent = text;
      return stage.show(notes, { key, chord: span.chord, sounds });
    };
    shapes.replaceChildren(...list.map(({ name }) => {
      const b = el('button', 'btn small', name);
      b.type = 'button';
      b.dataset.shape = name;
      b.dataset.sounds = '';
      b.addEventListener('click', () => {
        chosen = name;
        onPlay(draw(true));
      });
      return b;
    }));
    draw(false);
  };
  return { show };
}
