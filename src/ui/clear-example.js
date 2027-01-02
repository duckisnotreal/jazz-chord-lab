// The example of Clear sound: the same recording as it was and as this page gave it back. vendor/example/clear.mp3 has the one on
// its left side and the other on its right side.
import { wakeSound } from '../audio/sound.js';
import { createPlayer } from '../clear/player.js';
import { createTurn, drawWave, inkOf } from './wave.js';

const FILE = new URL('../../vendor/example/clear.mp3', import.meta.url).href;
const RATE = 44_100;
const SECONDS = 22;
const TELLS = 5; // s: then it changes to after by itself, unless somebody chose already
// How loud each of 120 columns is, 0-9A-Za-z: the picture is there before the sound is loaded.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const read = (text) => Array.from(text, (x) => DIGITS.indexOf(x) / (DIGITS.length - 1));
const BEFORE = read(
  '44344D975586676KDDA8A8AACKBCABB9EAHBCAACACAONFB8DBBALVHFBDCAAAOEB879788CD896787A9H9776D9C97SEGCFMBKDIMDDAJEGKDSFFCFD8A43',
);
const AFTER = read(
  '11111XMEA8JDDECuYZPJQJQOVkSTSTSMbOgSTSQVQURkscSIZSSSiwgeSXTPPQtZSKGMHKJVZKMFFHFPLiNFEBaMVNHwbhVbsSoWdjWYRnbelZsceWeaJQ83',
);

/** @param {HTMLElement} root */
export function initClearExample(root) {
  const canvas = /** @type {HTMLCanvasElement} */ (root.querySelector('canvas'));
  const button = /** @type {HTMLButtonElement} */ (root.querySelector('button'));
  const ways = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('input')]);
  let sounds = null; // [before, after]
  let loading = false;
  let chosen = false; // by hand
  let after = false;
  let at = 0; // s

  const draw = () => {
    const { shown } = turn;
    const list = BEFORE.map((v, i) => v + shown * (AFTER[i] - v));
    const ink = inkOf(root, '--rh', shown);
    drawWave(canvas, { up: list, down: list, ink: [ink, ink], top: 1, played: at / SECONDS });
  };
  const turn = createTurn(draw, 0);
  const player = createPlayer({
    onTime: (t) => {
      at = t;
      if (!chosen && !after && t >= TELLS) hear(true);
      draw();
    },
    onEnd: () => show(),
  });
  const show = () => {
    button.textContent = loading ? 'Loading…' : player.playing ? '⏸ Pause' : '▶ Play';
  };
  function hear(way) {
    after = way;
    for (const input of ways) input.checked = (input.value === 'after') === after;
    if (sounds) player.use(sounds[Number(after)]);
    turn.to(Number(after));
  }

  async function play() {
    if (loading) return;
    if (player.playing) {
      player.pause();
      return show();
    }
    if (at === 0 && after && !chosen) hear(false); // once more from the beginning
    wakeSound(); // inside the tap: an iPhone wants it there
    if (!sounds) {
      loading = true;
      show();
      try {
        const sound = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await (await fetch(FILE)).arrayBuffer());
        sounds = [0, 1].map((side) => {
          const all = sound.getChannelData(side);
          return { rate: sound.sampleRate, length: all.length, channels: 1, pull: (from, count) => [Float32Array.from({ length: count }, (_, i) => all[from + i] ?? 0)] };
        });
        player.use(sounds[Number(after)]);
      } catch (err) {
        console.warn('Example of Clear sound:', err);
      }
      loading = false;
    }
    if (sounds && canvas.clientWidth) player.play(); // somebody may have left the page meanwhile
    show();
  }

  button.addEventListener('click', play);
  for (const input of ways) {
    input.addEventListener('change', () => {
      chosen = true;
      hear(input.value === 'after');
    });
  }
  new ResizeObserver(draw).observe(canvas);
  new MutationObserver(draw).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return {
    stop() {
      player.pause();
      show();
    },
  };
}
