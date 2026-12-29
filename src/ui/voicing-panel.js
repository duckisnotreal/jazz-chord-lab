// Voicing panel (browser): for one chord span, "As played" (the span's
// detected notes, shaded by confidence) and the suggested jazz voicings, each
// on a small keyboard with a play button.
import { suggestVoicings } from '../music/voicings.js';
import { noteName, prettySymbol } from '../music/theory.js';
import { createKeyboard } from './keyboard.js';

/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */
/** @typedef {import('../music/theory.js').Key} Key */

const MINI_LOW = 36; // C2
const MINI_HIGH = 84; // C6

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/**
 * Remembers the voicings that were shown, so that those of the next chord come from them.
 * @returns {(name:string, midis:number[])=>number[]|undefined} tells what stood under this name before, and keeps the new one
 */
export function rememberVoicings() {
  const last = new Map();
  return (name, midis) => {
    const before = last.get(name);
    last.set(name, midis);
    return before;
  };
}

/** One voicing: its name, its keys and its notes. onPlay gets the notes; from: the keys that the hands come from. */
export function voicingCard(title, notes, key, chord, onPlay, cls = '', from = undefined) {
  const box = el('article', `voicing-card ${cls}`.trim());
  const head = el('div', 'voicing-head');
  head.append(el('h4', '', title));
  const midis = [...new Set(notes.map((x) => x.midi))].sort((a, b) => a - b);
  if (midis.length) {
    const play = el('button', 'play', '\u25B6');
    play.type = 'button';
    play.setAttribute('aria-label', `Play ${title}`);
    play.addEventListener('click', () => {
      onPlay(midis);
      kb.press(midis);
    });
    head.append(play);
  }
  box.append(head);
  const kbEl = el('div', 'kb-wrap mini');
  const low = Math.min(MINI_LOW, 12 * Math.floor((midis[0] ?? MINI_LOW) / 12));
  const high = Math.max(MINI_HIGH, 12 * Math.ceil((midis.at(-1) ?? MINI_HIGH) / 12));
  const kb = createKeyboard(kbEl, { low, high, labels: false });
  box.append(kbEl);
  kb.highlight(notes);
  if (from) kb.glide(from);
  box.append(el('p', 'voicing-notes', midis.map((m) => prettySymbol(noteName(m, key, chord))).join(' ') || 'No notes'));
  return box;
}

/**
 * @param {HTMLElement} root
 * @param {{onPlay:(midis:number[])=>void, onIdeas?:(span:ChordSpan)=>void}} opts onIdeas: passing chords and more are asked for
 */
export function createVoicingPanel(root, { onPlay, onIdeas }) {
  const before = rememberVoicings();
  /**
   * Show the voicings for a span (null hides the panel).
   * @param {ChordSpan|null} span
   * @param {Key} [key]
   */
  const show = (span, key) => {
    root.replaceChildren();
    root.hidden = !span;
    if (!span) return;
    const head = el('div', 'voicing-title');
    const symbol = span.chord.symbol;
    head.append(el('h3', '', symbol ? `Voicings for ${prettySymbol(symbol)}` : 'No chord here'));
    if (span.unsure) head.append(el('span', 'badge unsure', 'unsure'));
    if (symbol && onIdeas) {
      const ideas = el('a', 'btn small', 'Passing chords and more ideas');
      ideas.href = '#chords';
      ideas.addEventListener('click', () => onIdeas(span));
      head.append(ideas);
    }
    root.append(head);

    const grid = el('div', 'voicing-grid');
    const asPlayed = span.notes
      .filter((x) => Math.min(x.end, span.end) - Math.max(x.start, span.start) > 0)
      .map((x) => ({ midi: x.midi, amp: x.amp }));
    grid.append(voicingCard('As played', asPlayed, key, span.chord, onPlay, 'as-played'));
    if (symbol) {
      for (const v of suggestVoicings(symbol)) {
        const notes = [...v.lh.map((midi) => ({ midi, amp: 1, cls: 'lh' })), ...v.rh.map((midi) => ({ midi, amp: 1 }))];
        grid.append(voicingCard(v.name, notes, key, span.chord, onPlay, '', before(v.name, notes.map((x) => x.midi))));
      }
    }
    root.append(grid);
  };
  return { show };
}
