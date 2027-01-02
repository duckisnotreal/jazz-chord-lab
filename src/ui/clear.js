// The page "Clear sound": a recording or a video goes in, the same one comes back clear. Nothing leaves the device.
import { asItWas, createMixer, heard } from '../clear/mix.js';
import { longest, makeClear } from '../clear/clear.js';
import { createPlayer } from '../clear/player.js';
import { MIDDLE } from '../clear/tone.js';
import { kindsFor, makeFile, nameFor } from '../clear/take.js';
import { calm } from './motion.js';

/** @typedef {import('../clear/parts.js').Parts} Parts */

const DOING = { open: 'Opening the recording…', noise: 'Taking the noise away…', voice: 'Telling the voice from the piano…', parts: 'Putting it together…' };
const WRONG = {
  unreadable: 'This file could not be opened. Try an MP3, M4A, WAV, MP4 or MOV.',
  short: 'This recording is too short.',
  silent: 'There is no sound in this file.',
};
const SAVE = { video: 'Download the video', m4a: 'Download M4A', mp3: 'Download MP3', wav: 'Download WAV' };
const COLUMNS = 240; // of the picture of the sound
const LOOKS = 400; // samples that are looked at for each column
const TALL = 0.8; // power that a column shows its loudness with: soft places can be seen as well
const TURN = 420; // ms from before to after
const DRAG = 80; // ms between two changes while a slider moves
const STAYS = 8; // of 100: so near the middle a slider stays there
const MIN = 60;

const clock = (s) => `${Math.floor(s / MIN)}:${String(Math.floor(s % MIN)).padStart(2, '0')}`;
const mime = { mp3: 'audio/mpeg', wav: 'audio/wav' };

/** How loud a sound is in each column: the root of its mean power. @param {(i:number)=>number} at a sample */
function shape(at, length) {
  const wide = length / COLUMNS;
  const step = Math.max(1, Math.floor(wide / LOOKS));
  return Float32Array.from({ length: COLUMNS }, (_, c) => {
    let sum = 0;
    let many = 0;
    for (let i = Math.floor(c * wide); i < (c + 1) * wide; i += step, many++) sum += at(i) ** 2;
    return Math.sqrt(sum / Math.max(1, many));
  });
}

/** @param {HTMLElement} root */
export function initClear(root) {
  const $ = (id) => /** @type {any} */ (root.querySelector(`#cl-${id}`));
  const ui = Object.fromEntries(
    ['file', 'busy', 'doing', 'progress', 'cancel', 'problem', 'name', 'new', 'video', 'wave', 'seek', 'play', 'time', 'balance', 'tone', 'sliders', 'balance-line', 'did', 'save', 'mp3', 'wav', 'saving', 'apart', 'part-piano', 'part-voice'].map((id) => [id, $(id)]),
  );
  const ways = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('input[name="cl-way"]')]);
  const phone = matchMedia('(pointer: coarse)').matches;
  let job = null; // the work on a file
  let song = null; // {file, was, parts, late, before, mixer, shapes}
  let after = true;
  let shown = 1; // 0: the picture of before, 1: of after
  let turning = 0;
  let writing = null; // {stop}: a file is being written
  let ready = null; // {kind, file}: a file that waits for a tap, on a phone
  let filmUrl = '';

  const stage = (name) => (root.dataset.stage = name);
  const say = (text = '') => {
    ui.problem.textContent = text;
    ui.problem.hidden = !text;
  };

  const player = createPlayer({
    onTime: (t) => showTime(t),
    onEnd: () => showPlaying(),
    film: () => (song && !ui.video.hidden ? { video: ui.video, late: song.late } : null),
  });
  const seconds = () => (song ? song.parts.length / song.parts.rate : 0);

  function showPlaying() {
    ui.play.textContent = player.playing ? '⏸ Pause' : '▶ Play';
    ui.play.setAttribute('aria-pressed', String(player.playing));
  }
  function showTime(t) {
    ui.seek.value = String(t);
    ui.seek.setAttribute('aria-valuetext', clock(t));
    ui.time.textContent = `${clock(t)} / ${clock(seconds())}`;
    draw();
  }

  // The picture of the sound: blue is the piano, red the voice. Before is grey, as loud as it was.
  const wishes = () => {
    const of = (input) => (Math.abs(Number(input.value)) < STAYS ? 0 : Number(input.value) / 100);
    return { balance: of(ui.balance), tone: of(ui.tone) };
  };
  function draw() {
    if (!song) return;
    const canvas = ui.wave;
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w) return;
    const scale = Math.min(3, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * scale)) canvas.width = Math.round(w * scale);
    if (canvas.height !== Math.round(h * scale)) canvas.height = Math.round(h * scale);
    const c = canvas.getContext('2d');
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, w, h);
    const look = getComputedStyle(root);
    const colour = (name) => look.getPropertyValue(name).trim();
    const { piano, voice, was } = song.shapes;
    const up = heard(song.parts, wishes());
    const top = song.top;
    const tall = (v) => Math.min(1, v / top) ** TALL * (h / 2 - 2);
    const played = (Number(ui.seek.value) / seconds()) * w;
    const x = (i) => ((i + 0.5) / COLUMNS) * w;
    // `up`, `down`: how loud each column is over the middle and under it
    const fill = (up, down, ink) => {
      for (const [from, to, strength] of [[0, played, 1], [played, w, 0.55]]) {
        if (to <= from) continue;
        c.save();
        c.beginPath();
        c.rect(from, 0, to - from, h);
        c.clip();
        c.globalAlpha = strength;
        for (const [list, way, name] of [[up, -1, ink[0]], [down, 1, ink[1]]]) {
          c.fillStyle = name;
          c.beginPath();
          c.moveTo(0, h / 2);
          for (let i = 0; i < COLUMNS; i++) c.lineTo(x(i), h / 2 + way * Math.max(0.5, tall(list[i])));
          c.lineTo(w, h / 2);
          c.fill();
        }
        c.restore();
      }
    };
    // From one to the other, every column grows out of what it was: with a singer the piano above and the voice below.
    const grown = (list, by) => list.map((v, i) => was[i] + shown * (v * by - was[i]));
    const above = grown(piano, up.piano);
    const below = voice ? grown(voice, up.voice) : above;
    const mix = (name) => `color-mix(in srgb, ${colour(name)} ${Math.round(100 * shown)}%, ${colour('--muted')})`;
    fill(above, below, [mix('--rh'), mix(voice ? '--voice' : '--rh')]);
  }
  function turn() {
    cancelAnimationFrame(turning);
    const goal = after ? 1 : 0;
    const from = shown;
    const begin = performance.now();
    const go = (now) => {
      const f = calm() ? 1 : Math.min(1, Math.max(0, now - begin) / TURN);
      shown = from + (goal - from) * (1 - (1 - f) ** 3);
      draw();
      if (f < 1) turning = requestAnimationFrame(go);
    };
    turning = requestAnimationFrame(go);
  }

  function hear(way) {
    after = way;
    root.dataset.way = after ? 'after' : 'before';
    for (const input of ways) input.checked = (input.value === 'after') === after;
    player.use(after ? song.mixer : song.before);
    turn();
  }

  /** In words, what was done to it. */
  function told({ parts }) {
    const louder = Math.round(song.gained);
    const mean = (from, to) => {
      const some = parts.bands.filter((_, i) => MIDDLE[i] >= from && MIDDLE[i] < to);
      return some.reduce((sum, x) => sum + x, 0) / some.length;
    };
    return [
      'Less noise.',
      ...(parts.clicks >= 3 ? ['Fewer clicks.'] : []),
      ...(louder >= 1 ? [`${louder} dB louder.`] : []),
      ...(mean(50, 250) <= -1 ? ['Less boom in the bass.'] : []),
      ...(mean(700, 4000) >= 1 ? ['Clearer high notes.'] : []),
      ...(parts.voice && parts.level < 0 ? ['The voice comes forward.'] : []),
    ];
  }

  function forget() {
    player.pause();
    player.use(null);
    writing?.stop();
    ready = null;
    song = null;
    if (filmUrl) URL.revokeObjectURL(filmUrl);
    filmUrl = '';
    ui.video.removeAttribute('src');
    ui.video.load();
    ui.video.hidden = true;
  }
  function restart() {
    job?.stop();
    job = null;
    forget();
    say();
    ui.file.value = '';
    stage('start');
  }

  async function take(file) {
    restart();
    stage('busy');
    ui.progress.value = 0;
    ui.doing.textContent = DOING.open;
    const mine = (job = makeClear(file, (step, f) => {
      if (ui.doing.dataset.step !== step) ui.doing.textContent = DOING[step];
      ui.doing.dataset.step = step;
      ui.progress.value = f;
    }));
    try {
      const [made, kinds] = await Promise.all([mine.done, kindsFor(file)]);
      if (job !== mine || !made) return;
      show(file, made, kinds);
    } catch (err) {
      if (job !== mine) return;
      console.warn('Clear sound:', err);
      stage('start');
      say(err.reason === 'long' ? `This recording is too long for this device. Cut it to ${longest() / MIN} minutes or less.` : WRONG[err.reason] ?? 'That did not work. Close other tabs and try again.');
    } finally {
      if (job === mine) job = null;
    }
  }

  function show(file, { was, parts, late }, kinds) {
    for (const input of [ui.balance, ui.tone]) input.value = '0';
    const mixer = createMixer(parts);
    const first = parts.whole[0];
    const { voice, length } = parts;
    const shapes = {
      piano: shape((i) => (first[i] - (voice ? voice[i] : 0)) * parts.unit, length),
      voice: voice && shape((i) => voice[i] * parts.unit, length),
      was: shape((i) => was.whole[0][i] * was.unit, length),
    };
    const up = heard(parts, {});
    const loudest = (list, by) => list.reduce((m, v) => Math.max(m, v * by), 1e-6);
    song = { file, was, parts, late, mixer, before: asItWas(was), shapes, gained: parts.gained, top: 1.05 * Math.max(loudest(shapes.piano, up.piano), voice ? loudest(shapes.voice, up.voice) : 0, loudest(shapes.was, 1)) };
    ui.name.textContent = file.name;
    ui.seek.max = String(seconds());
    for (const only of ['balance-line', 'apart', 'part-piano', 'part-voice']) ui[only].hidden = !voice;
    ui.did.replaceChildren(...told(song).map((x) => Object.assign(document.createElement('li'), { textContent: x })));
    const [best, ...others] = kinds;
    ui.save.dataset.kind = best;
    for (const kind of ['mp3', 'wav']) ui[kind].hidden = !others.includes(kind);
    unwritten();
    if (best === 'video') {
      filmUrl = URL.createObjectURL(file);
      ui.video.src = filmUrl; // shown as soon as this browser can
    }
    const lost = ui.cancel === document.activeElement; // the button that goes now
    stage('done');
    if (lost) ui.play.focus({ preventScroll: true });
    shown = 0;
    hear(true);
    player.seek(0);
    showPlaying();
  }

  // Taking it home
  const buttons = () => [ui.save, ui.mp3, ui.wav];
  function unwritten() {
    ready = null;
    for (const button of buttons()) {
      const { kind } = button.dataset;
      button.textContent = SAVE[kind];
      button.disabled = false;
    }
    ui.saving.hidden = true;
  }
  const canShare = (file) => phone && !!navigator.canShare?.({ files: [file] });
  function download(file) {
    const url = URL.createObjectURL(file);
    const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  /** On a phone the box of the system: there a video goes to the photos. It opens only right after a tap. */
  async function share(file) {
    try {
      await navigator.share({ files: [file] });
    } catch (err) {
      if (err.name !== 'AbortError') download(file);
    }
  }

  async function save(button) {
    const { kind } = button.dataset;
    if (ready?.kind === kind) return share(ready.file);
    let stopped = false;
    const { file } = song;
    writing = { stop: () => (stopped = true) };
    const mine = writing;
    unwritten();
    for (const b of buttons()) b.disabled = true;
    ui.saving.hidden = false;
    ui.saving.value = 0;
    button.textContent = 'Writing the file…';
    say();
    try {
      // A mixer of its own: the other one may be playing.
      const blob = await makeFile(file, kind, createMixer(song.parts, wishes()), { onProgress: (f) => (ui.saving.value = f), shouldStop: () => stopped });
      if (!blob || stopped || writing !== mine) return;
      const made = new File([blob], nameFor(file, kind, 'clear'), { type: blob.type || mime[kind] });
      unwritten();
      if (canShare(made)) {
        ready = { kind, file: made };
        button.textContent = kind === 'video' ? 'Ready. Save the video' : 'Ready. Save the file';
      } else download(made);
    } catch (err) {
      console.warn('Clear sound:', err);
      if (writing !== mine) return;
      unwritten();
      say('The file could not be written. Close other tabs and try again.');
    } finally {
      if (writing === mine) writing = null;
    }
  }

  ui.video.addEventListener('loadeddata', () => {
    ui.video.hidden = !ui.video.videoWidth;
  });
  ui.video.addEventListener('loadedmetadata', () => (ui.video.currentTime = 0.001)); // an iPhone shows the first picture only then
  ui.file.addEventListener('change', () => ui.file.files[0] && take(ui.file.files[0]));
  root.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    root.classList.add('dropping');
  });
  root.addEventListener('dragleave', (e) => root.contains(/** @type {Node} */ (e.relatedTarget)) || root.classList.remove('dropping'));
  root.addEventListener('drop', (e) => {
    root.classList.remove('dropping');
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    e.preventDefault();
    take(file);
  });
  ui.cancel.addEventListener('click', restart);
  ui.new.addEventListener('click', restart);
  ui.play.addEventListener('click', () => {
    if (player.playing) player.pause();
    else player.play();
    showPlaying();
  });
  for (const input of ways) input.addEventListener('change', () => hear(input.value === 'after'));
  ui.seek.addEventListener('input', () => player.seek(Number(ui.seek.value)));

  let moved = 0;
  const slide = () => {
    unwritten();
    draw();
    if (moved) return;
    moved = window.setTimeout(() => {
      moved = 0;
      if (!song) return;
      song.mixer.set(wishes());
      if (after) player.changed();
      else hear(true);
    }, DRAG);
  };
  for (const input of [ui.balance, ui.tone]) {
    input.addEventListener('input', () => {
      if (writing) writing.stop();
      slide();
    });
    input.addEventListener('change', () => {
      if (Math.abs(Number(input.value)) < STAYS) input.value = '0';
    });
  }
  for (const button of root.querySelectorAll('[data-balance]')) {
    button.addEventListener('click', () => {
      ui.balance.value = button.dataset.balance;
      ui.balance.dispatchEvent(new Event('input'));
    });
  }
  for (const button of buttons()) button.addEventListener('click', () => save(button));
  new ResizeObserver(draw).observe(ui.wave);
  new MutationObserver(draw).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  window.addEventListener('hashchange', () => {
    if (root.hidden && player.playing) {
      player.pause();
      showPlaying();
    }
  });
  stage('start');
}
