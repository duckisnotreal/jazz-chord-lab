// The bar at the bottom of the page: play the sheet, switch between it and the recording,
// go to any place.
import { createSheetPlayer, sheetNotes } from '../audio/sheet-player.js';
import { piano } from '../audio/piano.js';
import { speakerDelay } from '../audio/sound.js';
import { clock } from './clock.js';
import { songBelow } from './keys-below.js';

const SLOW = 300; // ms: a shorter wait is nothing to talk about
const HINT = 'Switch while it plays to compare the sheet with the recording.';

/**
 * @param {(id:string)=>any} $ finds an element of the page
 * @param {{score:{mark:(bar:number|null, follow?:boolean)=>void}, onTime:(t:number, notes:any[]|null)=>void, onSeek:(t:number)=>void, onEnd?:()=>void}} on
 *   onTime: the place in the song and the written notes that sound there (null while the recording is heard); onSeek:
 *   the slider was moved into the bar that starts at t; onEnd: it stopped, at the end of the song or by a button
 */
export function createCompare($, { score, onTime, onSeek, onEnd = () => {} }) {
  const ui = { box: $('tx-compare'), play: $('tx-cmp-play'), seek: $('tx-cmp-seek'), time: $('tx-cmp-time'), help: $('tx-cmp-help'), hear: $('tx-cmp-hear'), hint: $('tx-cmp-hint') };
  let bars = [];
  let notes = [];
  // On a phone the piano stands on this bar while the sheet plays: styles.css has to know how high it is.
  new ResizeObserver(() => ui.box.parentElement.style.setProperty('--bar', `${ui.box.offsetHeight}px`)).observe(ui.box);
  let written = null; // the sheet, as it is played
  let dragging = false;
  let hear = 'sheet';
  let slow = 0;

  const barAt = (t) => Math.max(0, bars.findLastIndex((b) => b <= t + 0.03));
  const player = createSheetPlayer({
    onTime(t) {
      if (!dragging) ui.seek.value = String(t);
      ui.seek.setAttribute('aria-valuetext', clock(t));
      ui.time.textContent = `${clock(t)} / ${clock(Number(ui.seek.max))}`;
      if (!player.playing && t === 0) return score.mark(null);
      score.mark(barAt(t), player.playing);
      onTime(t, hear === 'sheet' ? notes.filter((x) => x.start <= t && t < x.end) : null);
    },
    onState(on) {
      if (!on && ui.play.dataset.on === 'true') onEnd();
      ui.play.textContent = on ? 'Pause' : 'Play';
      ui.play.dataset.on = String(on);
      if (!on) songBelow([]);
    },
    onWait(on) {
      clearTimeout(slow);
      if (on) slow = setTimeout(() => ui.box.setAttribute('aria-busy', 'true'), SLOW);
      else ui.box.removeAttribute('aria-busy');
    },
  });
  player.prepare();
  const isOn = () => ui.play.dataset.on === 'true';

  ui.play.addEventListener('click', () => {
    if (isOn()) return player.pause();
    player.play();
  });
  const radios = [...ui.box.querySelectorAll('input[name="tx-cmp"]')];
  for (const radio of radios) {
    radio.addEventListener('change', () => {
      hear = radio.value;
      player.listenTo(hear);
    });
  }
  ui.seek.addEventListener('input', () => {
    dragging = true;
    ui.time.textContent = `${clock(Number(ui.seek.value))} / ${clock(Number(ui.seek.max))}`;
  });
  ui.seek.addEventListener('change', () => {
    dragging = false;
    player.seek(Number(ui.seek.value));
    if (bars.length) onSeek(bars[barAt(Number(ui.seek.value))]);
  });
  window.addEventListener('hashchange', () => isOn() && player.pause());

  return {
    get playing() {
      return player.playing;
    },
    /**
     * @param {any} arr @param {{pcm:Float32Array, sr:number, tune?:number}} src @param {{notes:any[], moved?:any[], pedal?:any[]}} heard
     * @param {File|null} [file] the recording as it was uploaded
     * @param {string} [own] the key of the recording, when the sheet is in another one
     */
    show(arr, src, heard, file, own = '') {
      const sheet = sheetNotes(arr);
      ({ bars, notes } = written = sheet);
      ui.seek.max = String(Math.max(sheet.length, src.pcm.length / src.sr));
      ui.box.hidden = ui.help.hidden = !notes.length;
      // A sheet from "My sheets" has no recording to compare it with.
      const recording = radios.find((radio) => radio.value === 'recording');
      recording.parentElement.hidden = ui.hint.hidden = !src.pcm.length;
      ui.hint.textContent = own ? `The recording stays in its own key, ${own}.` : HINT;
      if (!src.pcm.length && hear === 'recording') {
        radios[0].checked = true;
        player.listenTo((hear = 'sheet'));
      }
      player.load(sheet, heard, src, file);
      piano.prepare();
    },
    /** The sheet as it is played, see sheetNotes; null: there is none. */
    get sheet() {
      return written;
    },
    stage: player.stage,
    /** When a bar of the sheet starts, and the number of the bar that starts nearest to t. */
    startOf: (bar) => bars[bar] ?? 0,
    numberAt: (t) => 1 + bars.reduce((best, b, i) => (Math.abs(b - t) < Math.abs(bars[best] - t) ? i : best), 0),
    /** Start (or go) at a bar. Inside a tap. */
    playBar(bar) {
      if (!bars.length) return;
      player.seek(Math.max(0, bars[bar]));
      if (!isOn()) player.play();
    },
    seek: (t) => bars.length && player.seek(t),
    /** Play what the pianist played, from the place where the slider is. Inside a tap. */
    along() {
      const best = radios.findLast((radio) => !radio.parentElement.hidden); // the recording, or as it was played
      best.checked = true;
      player.listenTo((hear = best.value));
      if (!isOn()) player.play();
    },
    /** Which place in the song was heard when this happened. @param {Event} e */
    heardAt: (e) => player.time - speakerDelay() - Math.max(0, performance.now() - e.timeStamp) / 1000,
    pause: () => isOn() && player.pause(),
    clear() {
      player.clear();
      [bars, notes, written] = [[], [], null];
      score.mark(null);
      ui.box.hidden = ui.help.hidden = true;
    },
  };
}
