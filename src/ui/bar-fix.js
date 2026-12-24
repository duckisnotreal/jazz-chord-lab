// "Fix the barlines": tap the bar where beat 1 goes wrong, then move the
// barlines from there on. The controls are in the bar at the bottom of the
// page, so that they stay in reach wherever the bar is.
import { barAt, moveBars, startOf } from '../analysis/move-bars.js';

const SETTLE = 300; // ms: several presses are drawn once

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

/**
 * @param {(id:string)=>any} $ finds an element of the page
 * @param {{onMove:(arr:Arrangement, t:number)=>Promise<void>, onPick:(t:number)=>void, numberAt:(t:number)=>number}} on
 *   onMove: draw this version, and show the place t; onPick: show the place; numberAt: the bar of the sheet there
 */
export function createBarFix($, { onMove, onPick, numberAt }) {
  const ui = { open: $('tx-bars-open'), box: $('tx-bars'), from: $('tx-bars-from'), earlier: $('tx-bars-earlier'), later: $('tx-bars-later'), done: $('tx-bars-done') };
  let found = null; // the arrangement as it was found
  let moves = new Map();
  let bar = 0; // from which bar on, as it was found
  let timer = 0;

  const isOn = () => !ui.box.hidden;
  const say = () => {
    ui.from.textContent = bar ? `From bar ${numberAt(startOf(found, moves, bar))} on` : 'Tap the bar where beat 1 goes wrong, or move the whole song.';
  };
  const toggle = (on) => {
    ui.box.hidden = !on;
    ui.open.setAttribute('aria-expanded', String(on));
    bar = 0;
    if (on) say();
  };
  const move = (by) => {
    moves.set(bar, (moves.get(bar) ?? 0) + by);
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await onMove(moveBars(found, moves), startOf(found, moves, bar));
      if (isOn()) say();
    }, SETTLE);
  };
  ui.open.addEventListener('click', () => toggle(!isOn()));
  ui.done.addEventListener('click', () => {
    toggle(false);
    ui.open.focus({ preventScroll: true });
  });
  ui.earlier.addEventListener('click', () => move(-1));
  ui.later.addEventListener('click', () => move(1));

  const same = (a, b) => a.bar?.perBar === b.bar?.perBar && a.bar?.first === b.bar?.first && a.beats.length === b.beats.length && a.beats.every((t, i) => t === b.beats[i]);

  return {
    get on() {
      return isOn();
    },
    /**
     * A new arrangement: with the moves made so far, when it has the same beats.
     * @param {Arrangement} arr
     */
    take(arr) {
      clearTimeout(timer);
      if (!found || !same(found, arr)) {
        moves = new Map();
        toggle(false);
      }
      found = arr;
      ui.open.hidden = !(arr.bar && arr.beats.length);
      return moveBars(arr, moves);
    },
    /** A tap on the bar that starts at t. */
    pick(t) {
      bar = barAt(found, moves, t);
      say();
      onPick(startOf(found, moves, bar));
    },
    clear() {
      clearTimeout(timer);
      found = null;
      moves = new Map();
      toggle(false);
      ui.open.hidden = true;
    },
  };
}
