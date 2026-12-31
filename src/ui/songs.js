// The list of songs of a tab: the player's own chords, the song on the Transcribe tab, and the sheets that are kept.
import { transpose } from '../arrange/transpose.js';

export const TYPED = ''; // the player's own chords
export const OPEN = 'open'; // the song on the Transcribe tab

/** @typedef {{arr:import('../music/theory.js').Arrangement, title:string, id:string}} Song id: its mark, the same when it comes again */

/**
 * @param {HTMLSelectElement} select
 * @param {ReturnType<typeof import('../library/library.js').createLibrary>} library
 * @param {{begin:()=>void, show:(song:Song, at?:number)=>boolean, back:()=>void, say:(text:string)=>void}} tab
 *   begin: something is chosen; show: false when the song has no chords; back: the player's own chords again
 */
export function songList(select, library, { begin, show, back, say }) {
  /** @type {(Song & {song?:string})|null} */
  let there = null; // on the Transcribe tab
  let cards = []; // kept
  let asked = 0; // a sheet is on its way

  const draw = () => {
    const chosen = there?.id && select.value === there.id ? OPEN : select.value; // a kept sheet that has been opened
    select.replaceChildren(
      new Option('My own chords', TYPED),
      ...(there ? [new Option(there.title || 'Your recording', OPEN)] : []),
      ...cards.filter((card) => card.id !== there?.id).map((card) => new Option(card.name || 'Your recording', card.id)),
    );
    select.value = [...select.options].some((o) => o.value === chosen) ? chosen : TYPED;
  };
  /** From now on it is the player's own row. */
  const typed = () => {
    asked++;
    select.value = TYPED;
  };
  const fail = (text) => {
    select.value = TYPED;
    back();
    say(text);
  };
  /** @param {string} id @param {number} [at] the chord to begin with */
  const choose = async (id, at) => {
    const run = ++asked;
    select.value = id;
    begin();
    if (id === TYPED) return back();
    const use = (song) => show(song, at) || fail('No chords were heard in this song.');
    if (id === OPEN) return there && use(there);
    try {
      const { arr, by } = await library.open(id);
      if (run === asked) use({ arr: transpose(arr, by), title: cards.find((card) => card.id === id)?.name, id }); // in the key it was left in
    } catch {
      if (run === asked) fail("This sheet can't be opened now. Check your connection.");
    }
  };

  select.addEventListener('change', () => choose(select.value));
  library.watch?.((list) => {
    cards = list;
    draw();
  });
  // Known as soon as its sheet is there.
  window.addEventListener('song:chords', (e) => {
    const was = select.value === OPEN;
    const { detail } = /** @type {CustomEvent} */ (e);
    there = detail && { arr: detail.arr, title: detail.title, id: detail.song };
    draw();
    if (was || select.value === OPEN) choose(there ? OPEN : TYPED);
  });
  draw();
  return { choose, typed, /** no song that is still on its way */ stop: () => void asked++, there: () => there };
}
