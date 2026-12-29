// "Tap the beat": the recording plays, somebody taps along on every beat, and the sheet is written with that beat.
// For free playing, where no computer knows as well as a musician where the beat is.
import { FEWEST } from '../analysis/tapped.js';

const PULSE = 120; // ms

/**
 * @param {(id:string)=>any} $ finds an element of the page
 * @param {{start:()=>void, stop:()=>void, heardAt:(e:Event)=>number, onTaps:(taps:number[])=>void, onAutomatic:()=>void}} on
 *   start: play the recording, inside a tap; heardAt: which place in the song was heard at an event; onTaps: seconds in
 *   the song; onAutomatic: back to the beat that the site finds itself
 */
export function createTapAlong($, { start, stop, heardAt, onTaps, onAutomatic }) {
  const ui = { open: $('tx-beat-open'), doubt: $('tx-beat-doubt'), box: $('tx-beat'), say: $('tx-beat-say'), pad: $('tx-beat-pad'), word: $('tx-beat-word'), count: $('tx-beat-count'), done: $('tx-beat-done'), auto: $('tx-beat-auto'), cancel: $('tx-beat-cancel') };
  const home = ui.open.parentElement;
  let taps = null; // null: the music does not play yet
  let tapped = false; // the sheet has a tapped beat

  const show = () => {
    ui.word.textContent = taps ? 'Tap' : 'Start';
    ui.count.textContent = taps?.length ? String(taps.length) : '';
    ui.done.hidden = !taps;
    ui.auto.hidden = Boolean(taps) || !tapped;
  };
  const toggle = (on) => {
    const playing = taps;
    taps = null;
    if (playing) stop();
    ui.box.hidden = !on;
    ui.box.parentElement.classList.toggle('tapping', on);
    ui.open.setAttribute('aria-expanded', String(on));
    if (on) ui.say.textContent = 'If the beat is wrong, press Start and tap along with the music on every beat. Begin with a beat 1.';
    show();
  };
  const tap = (e) => {
    taps.push(heardAt(e));
    ui.count.textContent = String(taps.length);
    ui.pad.dataset.hit = 'true';
    setTimeout(() => delete ui.pad.dataset.hit, PULSE);
  };
  const begin = () => {
    taps = [];
    start();
    ui.say.textContent = 'Tap on every beat until the end, or as far as you like.';
    show();
    ui.pad.focus({ preventScroll: true });
  };
  const finish = () => {
    if (taps.length < FEWEST) {
      ui.say.textContent = 'Tap at least 4 beats.';
      return;
    }
    const all = taps;
    toggle(false);
    onTaps(all);
  };

  ui.open.addEventListener('click', () => toggle(ui.box.hidden));
  ui.pad.addEventListener('pointerdown', (e) => {
    if (!taps) return; // phones only let a finished tap start the music
    e.preventDefault();
    tap(e);
  });
  ui.pad.addEventListener('click', () => taps ?? begin());
  document.addEventListener('keydown', (e) => {
    if (ui.box.hidden) return;
    if (e.key === 'Escape') {
      toggle(false);
      ui.open.focus({ preventScroll: true });
    } else if (taps && !e.repeat && !e.target.closest?.('input, select, textarea') && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key.length === 1 || (e.key === 'Enter' && document.activeElement === ui.pad))) {
      e.preventDefault();
      tap(e);
    }
  });
  ui.done.addEventListener('click', finish);
  ui.cancel.addEventListener('click', () => toggle(false));
  ui.auto.addEventListener('click', () => {
    toggle(false);
    onAutomatic();
  });

  return {
    get on() {
      return !ui.box.hidden;
    },
    /** The music has ended (or was stopped). */
    ended() {
      if (taps && taps.length >= FEWEST) finish();
    },
    /**
     * A new sheet.
     * @param {{given:boolean, can:boolean, doubt:boolean}} sheet given: it has a tapped beat; can: there is something to tap
     *   along with; doubt: the beat was hard to hear
     */
    take({ given, can, doubt }) {
      tapped = given;
      ui.open.hidden = !can;
      ui.doubt.hidden = !(can && doubt && !given);
      ui.open.classList.toggle('primary', !ui.doubt.hidden);
      (ui.doubt.hidden ? home : ui.doubt.parentElement).append(ui.open); // next to what the page says about it, or with the other tools
      if (!taps) show();
    },
    clear() {
      toggle(false);
      tapped = false;
      ui.open.hidden = true;
      ui.doubt.hidden = true;
    },
  };
}
