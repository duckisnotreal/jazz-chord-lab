// Piano sound (browser): a recorded grand from the site itself, each note in four
// strengths. A tap always gives a sound: when the recordings take too long to
// arrive, the nearest one that is here plays, or a simple tone.
import { LAYERS, USUAL, brightnessOf, dampingOf, fileOf, layerFor, levelOf, recordedFor } from './grand.js';
import { RECORDED } from './grand-levels.js';
import { createLimiter, createStage, firstSound } from './room.js';
import { wakeSound } from './sound.js';

const SOUNDS = new URL('../../vendor/piano/', import.meta.url);
const RATE = 32000; // the recordings; decoded as they are, they need less memory
const SOON_NEEDED = [36, 84]; // midi: chords are played in here
const PATIENCE = 1200; // ms to wait for the recordings
const SOON = 0.03; // s
const TOUCH = 64; // of a chord that is only shown
const FADE_IN = 0.02; // s, for a string that rings already
const TONE = 0.16; // loudness of the simple tone
const BRIGHT_FROM = 2500; // Hz
const HEARABLE = 0.7; // dB
/** The piano in its room, for a whole song. */
export const STAGE = { level: 0.6, wet: 0.2, seconds: 1.9 };
const ALONE = 0.9; // the level of a chord by itself

const sounds = new Map(); // file -> {buffer, begins}
const loading = new Map(); // file -> Promise
function load(file) {
  if (!loading.has(file)) {
    const promise = (async () => {
      const answer = await fetch(new URL(file, SOUNDS));
      if (!answer.ok) throw new Error(`no sound for ${file}`);
      // An offline context decodes before the first tap too.
      const buffer = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await answer.arrayBuffer());
      sounds.set(file, { buffer, begins: firstSound(buffer) });
    })();
    promise.catch(() => loading.delete(file)); // try again next time
    loading.set(file, promise);
  }
  return loading.get(file);
}

/** Fetch the usual recordings now, so that the first tap plays at once. */
function prepare() {
  const [low, high] = SOON_NEEDED;
  return Promise.allSettled(RECORDED.filter((m) => m >= low && m <= high).map((m) => load(fileOf(m, USUAL))));
}

/** The recording for a note: the right one, or the best that is here by now. */
function pick(midi, touch) {
  const from = recordedFor(midi);
  const byTouch = [...LAYERS].sort((a, b) => Math.abs(a - touch) - Math.abs(b - touch));
  for (const layer of byTouch) if (sounds.has(fileOf(from, layer))) return { from, layer };
  const near = RECORDED.filter((m) => sounds.has(fileOf(m, USUAL))); // moved far, but still a piano
  return near.length ? { from: near.reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a)), layer: USUAL } : null;
}

let out = null; // where the notes go in the context of now
function output(ctx) {
  if (out?.context !== ctx) {
    const limiter = createLimiter(ctx);
    limiter.connect(ctx.destination);
    out = createStage(ctx, limiter, { ...STAGE, level: ALONE });
  }
  return out;
}

let playing = new Set();
let timers = [];
let playId = 0; // raised by stop(): playback that began earlier checks it and gives up

/**
 * One note into `into`, at a time of the audio clock.
 * @param {{midi:number, at:number, dur:number, touch?:number, since?:number}} what touch: 1 soft to 127 hard; since: s that it has rung already
 * @returns {{source:AudioScheduledSourceNode, gain:GainNode, ctx:BaseAudioContext}}
 */
function note(ctx, into, { midi, at, dur, touch = TOUCH, since = 0 }) {
  const found = pick(midi, touch);
  const release = dampingOf(midi);
  const gain = ctx.createGain();
  gain.connect(into);
  let source;
  if (found) {
    const { from, layer } = found;
    const { buffer, begins } = sounds.get(fileOf(from, layer));
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = 2 ** ((midi - from) / 12);
    const level = levelOf(from, layer, touch);
    if (since) {
      gain.gain.value = 0; // it begins at 1, and the first sample of a string that rings is not silent: a click
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(level, at + FADE_IN);
    } else gain.gain.setValueAtTime(level, at);
    gain.gain.setValueAtTime(level, at + dur);
    const bright = brightnessOf(layer, touch);
    if (Math.abs(bright) > HEARABLE) {
      const tone = ctx.createBiquadFilter();
      tone.type = 'highshelf';
      tone.frequency.value = BRIGHT_FROM;
      tone.gain.value = bright;
      source.connect(tone).connect(gain);
    } else source.connect(gain);
    source.start(at, begins + since * source.playbackRate.value);
  } else {
    source = ctx.createOscillator();
    source.type = 'triangle';
    source.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    const tone = (TONE * touch) / TOUCH;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(tone, at + 0.01);
    gain.gain.linearRampToValueAtTime(tone * 0.4, at + dur);
    source.connect(gain);
    source.start(at);
  }
  gain.gain.setTargetAtTime(0, at + dur, release);
  source.stop(at + dur + 7 * release);
  return { source, gain, ctx };
}

function strike(ctx, midi, at, dur) {
  const sound = note(ctx, output(ctx), { midi, at, dur });
  playing.add(sound);
  sound.source.onended = () => playing.delete(sound);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The recordings that these notes need, beginning with the usual touch. @param {{midi:number, touch?:number}[]} notes */
const needed = (notes, layerOf) => [...new Set(notes.map((x) => fileOf(recordedFor(x.midi), layerOf(x.touch ?? TOUCH))))].filter((f) => !sounds.has(f));

/** Have the browser get what a song will need, so that Play need not wait. It takes no memory until then. */
async function fetchSoon(notes) {
  for (const file of [...needed(notes, () => USUAL), ...needed(notes, layerFor)]) {
    if (loading.has(file)) continue;
    const ok = await fetch(new URL(file, SOUNDS)).then((answer) => answer.blob()).catch(() => null);
    if (!ok) return; // no connection now
  }
}
/**
 * Wait until these notes can sound, but not for long. Their right touch may come a little later.
 * @param {{midi:number, touch?:number}[]} notes
 */
async function arrived(notes) {
  const first = needed(notes, () => USUAL);
  const right = needed(notes, layerFor);
  if (!first.length && !right.length) return;
  const usual = Promise.allSettled(first.map(load));
  const all = usual.then(() => Promise.allSettled(right.map(load)));
  await Promise.race([all, wait(PATIENCE)]);
}

/** Silence anything playing and cancel chords still waiting to start. */
function stop() {
  playId++;
  timers.forEach(clearTimeout);
  timers = [];
  for (const { source, gain, ctx } of playing) {
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    source.stop(ctx.currentTime + 0.2);
  }
  playing = new Set();
}

/**
 * Play notes together. Call it inside a tap.
 * @param {number[]} midis
 * @param {number} [dur] seconds
 */
async function playChord(midis, dur = 1.5) {
  const id = playId;
  const ctx = wakeSound();
  await arrived(midis.map((midi) => ({ midi })));
  if (id !== playId) return; // stop() was called meanwhile
  for (const midi of midis) strike(ctx, midi, ctx.currentTime + SOON, dur);
}

/**
 * Play chords one per beat. Call it inside a tap.
 * @param {number[][]} chords
 * @param {number} [beatSec]
 * @returns {Promise<boolean>} true when the first one starts, false when stop() came first
 */
async function playSequence(chords, beatSec = 0.9) {
  const id = playId;
  const ctx = wakeSound();
  await arrived(chords.flat().map((midi) => ({ midi })));
  if (id !== playId) return false;
  chords.forEach((midis, i) => {
    const go = () => {
      if (id === playId) for (const midi of midis) strike(ctx, midi, ctx.currentTime + SOON, beatSec * 0.95);
    };
    if (i === 0) go();
    else timers.push(setTimeout(go, i * beatSec * 1000));
  });
  return true;
}

export const piano = { prepare, fetchSoon, playChord, playSequence, stop, arrived, note };
