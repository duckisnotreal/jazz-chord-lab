// Chords and a tune on the piano (browser): a recorded grand from the site itself, in short, light files. A tap always gives
// a sound: when the recordings take too long to arrive, the nearest one that is here plays, or a simple tone.
import { USUAL, dampingOf, levelOf, loudnessOf, nameOf, ratioOf, recordedFor } from './grand.js';
import { RECORDED } from './grand-levels.js';
import { createLimiter, createStage, firstSound } from './room.js';
import { wakeSound } from './sound.js';

const SOUNDS = new URL('../../vendor/piano/chords/', import.meta.url);
const RATE = 32000; // the recordings; decoded as they are, they need less memory
const SOON_NEEDED = [36, 84]; // midi: chords are played in here
const PATIENCE = 1200; // ms to wait for the recordings
const SOON = 0.03; // s
const AHEAD = 0.25; // s of notes that are given to the clock of the sound
const AHEAD_HIDDEN = 2.5; // a page in the background wakes up once a second
const EVERY = 60; // ms
const TOUCH = 64; // 1 soft to 127 hard
const TONE = 0.16; // loudness of the simple tone
const STAGE = { level: 0.9, wet: 0.2, seconds: 1.9 }; // the piano in its room

const sounds = new Map(); // recorded note -> {buffer, begins}
const loading = new Map(); // recorded note -> Promise
/** @param {number} from a recorded note @param {'high'|'low'} [priority] */
function load(from, priority = 'high') {
  if (!loading.has(from)) {
    const promise = (async () => {
      const answer = await fetch(new URL(`${nameOf(from)}.mp3`, SOUNDS), /** @type {any} */ ({ priority }));
      if (!answer.ok) throw new Error(`no sound for ${from}`);
      // An offline context decodes before the first tap too.
      const buffer = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await answer.arrayBuffer());
      sounds.set(from, { buffer, begins: firstSound(buffer) });
    })();
    promise.catch(() => loading.delete(from)); // try again next time
    loading.set(from, promise);
  }
  return loading.get(from);
}

/** Fetch the usual recordings now, so that the first tap plays at once. Nothing else waits for them. */
function prepare() {
  const [low, high] = SOON_NEEDED;
  return Promise.allSettled(RECORDED.filter((m) => m >= low && m <= high).map((m) => load(m, 'low')));
}

/** The recording for a note, or the nearest that is here by now: moved far, but still a piano. */
function pick(midi) {
  const right = recordedFor(midi);
  if (sounds.has(right)) return right;
  return [...sounds.keys()].reduce((best, m) => (best === null || Math.abs(m - midi) < Math.abs(best - midi) ? m : best), /** @type {number|null} */ (null));
}

let out = null; // where the notes go in the context of now
function output(ctx) {
  if (out?.context !== ctx) {
    const limiter = createLimiter(ctx);
    limiter.connect(ctx.destination);
    out = createStage(ctx, limiter, STAGE);
  }
  return out;
}

let playing = new Set();
let timers = [];
let pump = 0; // the interval of what plays now
let playId = 0; // raised by stop(): playback that began earlier checks it and gives up

/** One note of the piano, or a simple tone when there is no recording. */
function note(ctx, midi, at, dur, touch) {
  const from = pick(midi);
  const release = dampingOf(midi);
  const gain = ctx.createGain();
  gain.connect(output(ctx));
  let source;
  if (from !== null) {
    const { buffer, begins } = sounds.get(from);
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = ratioOf(from, midi);
    const level = levelOf(from, USUAL, touch);
    gain.gain.setValueAtTime(level, at);
    gain.gain.setValueAtTime(level, at + dur);
    source.connect(gain);
    source.start(at, begins);
  } else {
    source = ctx.createOscillator();
    source.type = 'triangle';
    source.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    gain.gain.setValueAtTime(0, at);
    const level = TONE * 10 ** ((loudnessOf(touch) - loudnessOf(TOUCH)) / 20);
    gain.gain.linearRampToValueAtTime(level, at + 0.01);
    gain.gain.linearRampToValueAtTime(level * 0.4, at + dur);
    source.connect(gain);
    source.start(at);
  }
  gain.gain.setTargetAtTime(0, at + dur, release);
  source.stop(at + dur + 7 * release);
  return { source, gain, ctx, at };
}

/** @type {((midis:number[], seconds:number)=>void)[]} */
const listeners = [];

function strike(ctx, midi, at, dur, touch = TOUCH) {
  const sound = note(ctx, midi, at, dur, touch);
  playing.add(sound);
  sound.source.onended = () => playing.delete(sound);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Wait until these notes can sound, but not for long. @param {number[]} midis */
async function arrived(midis) {
  const missing = [...new Set(midis.map(recordedFor))].filter((from) => !sounds.has(from));
  if (missing.length) await Promise.race([Promise.allSettled(missing.map((from) => load(from))), wait(PATIENCE)]);
}

/** Silence anything playing and cancel chords still waiting to start. */
function stop() {
  playId++;
  if (playing.size) for (const fn of listeners) fn([], 0);
  clearInterval(pump);
  timers.forEach(clearTimeout);
  timers = [];
  for (const { source, gain, ctx, at } of playing) {
    if (at > ctx.currentTime) {
      source.stop(ctx.currentTime); // before it has begun: it never sounds
      continue;
    }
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
  await arrived(midis);
  if (id !== playId) return; // stop() was called meanwhile
  for (const midi of midis) strike(ctx, midi, ctx.currentTime + SOON, dur);
  for (const fn of listeners) fn(midis, dur);
}

/**
 * Play what is written down with its times. It follows the clock of the sound: nothing drifts, and a page in the background
 * plays on. Call it inside a tap.
 * @param {{at:number, midis?:number[], dur?:number, touch?:number, on?:()=>void}[]} events in order; at: seconds after the
 *   beginning; touch: 1 soft to 127 hard; on: is called when it sounds
 * @returns {Promise<boolean>} true when it starts, false when stop() came first
 */
async function playPiece(events) {
  const id = playId;
  const ctx = wakeSound();
  await arrived(events.flatMap((e) => e.midis ?? []));
  if (id !== playId) return false;
  const zero = ctx.currentTime + SOON;
  let next = 0;
  const give = () => {
    const now = ctx.currentTime;
    const until = now + (globalThis.document?.hidden ? AHEAD_HIDDEN : AHEAD);
    for (; next < events.length && zero + events[next].at <= until; next++) {
      const { at, midis = [], dur = 1, touch, on } = events[next];
      const when = Math.max(now, zero + at);
      for (const midi of midis) strike(ctx, midi, when, dur, touch);
      timers.push(setTimeout(() => {
        if (midis.length) for (const fn of listeners) fn(midis, dur);
        on?.();
      }, (when - now) * 1000));
    }
    if (next === events.length) clearInterval(pump);
  };
  clearInterval(pump);
  pump = /** @type {any} */ (setInterval(give, EVERY));
  give();
  return true;
}

/**
 * Play chords one per beat. Call it inside a tap.
 * @param {number[][]} chords
 * @param {number} [beatSec]
 * @returns {Promise<boolean>} true when the first one starts, false when stop() came first
 */
const playSequence = (chords, beatSec = 0.9) => playPiece(chords.map((midis, i) => ({ at: i * beatSec, midis, dur: beatSec * 0.95 })));

/** Tell somebody which notes are struck, and for how many seconds they ring; no notes: everything is silent. @param {(midis:number[], seconds:number)=>void} fn */
const onStrike = (fn) => void listeners.push(fn);

export const piano = { prepare, playChord, playSequence, playPiece, stop, onStrike };
