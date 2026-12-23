// The bar above the sheet: play it, switch between the sheet and the recording,
// go to any place.
import { createSheetPlayer, sheetNotes } from '../audio/sheet-player.js';
import { piano } from '../audio/piano.js';

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/**
 * @param {(id:string)=>any} $ finds an element of the page
 * @param {{score:{mark:(bar:number|null, follow?:boolean)=>void}, onTime:(t:number, notes:any[]|null)=>void, onPlay:()=>void}} on
 *   onTime: the place in the song and the written notes that sound there (null while the recording is heard)
 */
export function createCompare($, { score, onTime, onPlay }) {
  const ui = { box: $('tx-compare'), play: $('tx-cmp-play'), seek: $('tx-cmp-seek'), time: $('tx-cmp-time'), help: $('tx-cmp-help') };
  let bars = [];
  let notes = [];
  let dragging = false;
  let hear = 'sheet';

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
      ui.play.textContent = on ? '\u23F8 Pause' : '\u25B6 Play';
      ui.play.dataset.on = String(on);
    },
  });
  const isOn = () => ui.play.dataset.on === 'true';

  ui.play.addEventListener('click', () => {
    if (isOn()) return player.pause();
    onPlay();
    player.play();
  });
  for (const radio of ui.box.querySelectorAll('input[name="tx-cmp"]')) {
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
  });
  window.addEventListener('hashchange', () => isOn() && player.pause());

  return {
    /** @param {any} arr @param {{pcm:Float32Array, sr:number}} src */
    show(arr, src) {
      const sheet = sheetNotes(arr);
      ({ bars, notes } = sheet);
      ui.seek.max = String(Math.max(sheet.length, src.pcm.length / src.sr));
      ui.box.hidden = ui.help.hidden = !notes.length;
      player.load(sheet, src);
      piano.prepare();
    },
    /** Start (or go) at a bar. Inside a tap. */
    playBar(bar) {
      if (!bars.length) return;
      player.seek(Math.max(0, bars[bar]));
      if (!isOn()) {
        onPlay();
        player.play();
      }
    },
    seek: (t) => bars.length && player.seek(t),
    pause: () => isOn() && player.pause(),
    clear() {
      player.clear();
      [bars, notes] = [[], []];
      score.mark(null);
      ui.box.hidden = ui.help.hidden = true;
    },
  };
}
