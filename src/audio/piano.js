// Piano sound (browser): recorded notes from the site itself. A tap always gives
// a sound: when the recordings take too long to arrive, a simple tone plays.
import { wakeSound } from './sound.js';

const SOUNDS = new URL('../../vendor/band/piano/', import.meta.url);
/** Recorded notes: MIDI number -> file. */
const FILES = {
  33: 'A1', 36: 'C2', 39: 'Eb2', 42: 'Gb2', 45: 'A2', 48: 'C3', 51: 'Eb3', 54: 'Gb3', 57: 'A3', 60: 'C4', 63: 'Eb4',
  66: 'Gb4', 69: 'A4', 72: 'C5', 75: 'Eb5', 78: 'Gb5', 81: 'A5', 84: 'C6',
};
const RECORDED = Object.keys(FILES).map(Number);
const PATIENCE = 1200; // ms to wait for the recordings
const SOON = 0.03; // s
const LEVEL = 0.8;
const TONE = 0.16; // loudness of the simple tone
const RELEASE = 0.25; // s, how fast a key let go dies away

const nearest = (midi) => RECORDED.reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a));

const sounds = new Map(); // MIDI number -> AudioBuffer
const loading = new Map(); // MIDI number -> Promise
function load(midi) {
  if (!loading.has(midi)) {
    const promise = (async () => {
      const answer = await fetch(new URL(`${FILES[midi]}.mp3`, SOUNDS));
      if (!answer.ok) throw new Error(`no sound for ${FILES[midi]}`);
      // An offline context decodes before the first tap too.
      sounds.set(midi, await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await answer.arrayBuffer()));
    })();
    promise.catch(() => loading.delete(midi)); // try again next time
    loading.set(midi, promise);
  }
  return loading.get(midi);
}

/** Fetch the recordings now, so that the first tap plays at once. */
function prepare() {
  return Promise.allSettled(RECORDED.map(load));
}

let out = null; // where the notes go in the context of now
function output(ctx) {
  if (out?.context !== ctx) {
    out = ctx.createDynamicsCompressor(); // full chords do not distort
    out.threshold.value = -8;
    out.ratio.value = 8;
    out.connect(ctx.destination);
  }
  return out;
}

let playing = new Set();
let timers = [];
let playId = 0; // raised by stop(): playback that began earlier checks it and gives up

/**
 * One note into `into`, at a time of the audio clock.
 * @returns {{source:AudioScheduledSourceNode, gain:GainNode, ctx:BaseAudioContext}}
 */
function note(ctx, into, midi, at, dur, level = LEVEL) {
  const from = nearest(midi);
  const recorded = sounds.get(from);
  const gain = ctx.createGain();
  gain.connect(into);
  let source;
  if (recorded) {
    source = ctx.createBufferSource();
    source.buffer = recorded;
    source.playbackRate.value = 2 ** ((midi - from) / 12);
    gain.gain.setValueAtTime(level, at);
    gain.gain.setValueAtTime(level, at + dur);
  } else {
    source = ctx.createOscillator();
    source.type = 'triangle';
    source.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    gain.gain.setValueAtTime(0, at);
    const tone = (TONE * level) / LEVEL;
    gain.gain.linearRampToValueAtTime(tone, at + 0.01);
    gain.gain.linearRampToValueAtTime(tone * 0.4, at + dur);
  }
  gain.gain.setTargetAtTime(0, at + dur, RELEASE);
  source.connect(gain);
  source.start(at);
  source.stop(at + dur + 6 * RELEASE);
  return { source, gain, ctx };
}

function strike(ctx, midi, at, dur) {
  const sound = note(ctx, output(ctx), midi, at, dur);
  playing.add(sound);
  sound.source.onended = () => playing.delete(sound);
}

/** Wait for these notes, but not for long. */
function arrived(midis) {
  const wanted = [...new Set(midis.map(nearest))].filter((m) => !sounds.has(m));
  if (!wanted.length) return Promise.resolve();
  prepare();
  return Promise.race([Promise.allSettled(wanted.map(load)), new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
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
  await arrived(midis);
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
  await arrived(chords.flat());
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

export const piano = { prepare, playChord, playSequence, stop, arrived, note };
