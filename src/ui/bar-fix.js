// "Fix the barlines": tap the bar where beat 1 goes wrong, then move the
// barlines from there on. The controls are in the bar at the bottom of the
// page, so that they stay in reach wherever the bar is.
import { barAt, moveBars, startOf } from '../analysis/move-bars.js';

const SETTLE = 300; // ms: several presses are drawn once
const CLOSE = 1e-4; // s: the times of a sheet that was kept are rounded

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

/**
 * @param {(id:string)=>any} $ finds an element of the page
 * @param {{onMove:(arr:Arrangement, t:number|null)=>Promise<void>, onPick:(t:number|null)=>void, numberAt:(t:number)=>number}} on
 *   onMove: draw this version, and show the place t (null: stay); onPick: show the place (null: none); numberAt: the
 *   bar of the sheet there
 */
export function createBarFix($, { onMove, onPick, numberAt }) {
  const ui = { open: $('tx-bars-open'), box: $('tx-bars'), from: $('tx-bars-from'), moved: $('tx-bars-moved'), help: $('tx-cmp-help'), earlier: $('tx-bars-earlier'), later: $('tx-bars-later'), done: $('tx-bars-done') };
  let found = null; // the arrangement as it was found
  let moves = new Map();
  let bar = null; // from which bar on, as it was found; null: the whole song
  let timer = 0;

  const isOn = () => !ui.box.hidden;
  const say = () => {
    ui.from.textContent = bar === null ? 'Tap the bar where beat 1 goes wrong, or move the barlines of the whole song.' : `Move the barlines from bar ${numberAt(startOf(found, moves, bar))} on`;
    const by = moves.get(bar ?? 0) ?? 0;
    const far = Math.abs(by) === 1 ? '1 beat' : `${Math.abs(by)} beats`;
    ui.moved.textContent = by ? `${far} ${by > 0 ? 'later' : 'earlier'}` : '';
  };
  const toggle = (on) => {
    ui.box.hidden = !on;
    ui.open.setAttribute('aria-expanded', String(on));
    ui.help.classList.toggle('visually-hidden', on); // a tap on a bar does something else now
    bar = null;
    if (!on) return;
    onPick(null);
    say();
  };
  const move = (by) => {
    const from = bar;
    moves.set(from ?? 0, (moves.get(from ?? 0) ?? 0) + by);
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await onMove(moveBars(found, moves), from === null ? null : startOf(found, moves, from));
      if (isOn()) say();
    }, SETTLE);
  };
  ui.open.addEventListener('click', () => toggle(!isOn()));
  const close = () => {
    toggle(false);
    ui.open.focus({ preventScroll: true });
  };
  ui.done.addEventListener('click', close);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && isOn() && close());
  ui.earlier.addEventListener('click', () => move(-1));
  ui.later.addEventListener('click', () => move(1));

  const same = (a, b) => a.bar?.perBar === b.bar?.perBar && a.bar?.first === b.bar?.first && a.beats.length === b.beats.length && a.beats.every((t, i) => Math.abs(t - b.beats[i]) < CLOSE);

  return {
    get on() {
      return isOn();
    },
    /** What brings this sheet back: the arrangement as it was found, and the moves. */
    get made() {
      return { arr: found, moves: [...moves] };
    },
    /**
     * A new arrangement: with the moves made so far, when it has the same beats.
     * @param {Arrangement} arr
     * @param {[number, number][]} [made] the moves of a sheet that is opened again
     */
    take(arr, made) {
      clearTimeout(timer);
      if (made || !found || !same(found, arr)) {
        moves = new Map(made);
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
