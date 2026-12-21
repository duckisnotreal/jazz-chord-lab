// Piano sound (browser): Tone.js Sampler with the Salamander grand samples.
// If the samples fail to load or take more than 8 s, a soft PolySynth is used
// so playback always works. Call ready() from a click (it starts audio).

import { loadScript } from './load-script.js';

const SAMPLES_URL = 'https://tonejs.github.io/audio/salamander/';
const LOAD_TIMEOUT_MS = 8000;

// Salamander: every minor third from A0 to C8 ('#' is written 's' in file names).
function salamanderUrls() {
  const urls = {};
  for (let oct = 0; oct <= 8; oct++) {
    for (const name of ['C', 'D#', 'F#', 'A']) {
      if (oct === 0 && name !== 'A') continue;
      if (oct === 8 && name !== 'C') continue;
      urls[`${name}${oct}`] = `${name.replace('#', 's')}${oct}.mp3`;
    }
  }
  return urls;
}

let instrument; // Promise<Tone instrument>

function makeFallback(Tone) {
  return new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.005, decay: 0.8, sustain: 0.15, release: 1.2 },
    volume: -10,
  }).toDestination();
}

function makeSampler(Tone) {
  return new Promise((resolve, reject) => {
    let sampler;
    let settled = false;
    const fail = (err) => {
      if (settled) return; // onerror can fire once per failed sample
      settled = true;
      clearTimeout(timer);
      sampler?.dispose();
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error('piano samples timed out')), LOAD_TIMEOUT_MS);
    try {
      sampler = new Tone.Sampler({
        urls: salamanderUrls(),
        baseUrl: SAMPLES_URL,
        release: 1,
        onload: () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(sampler.toDestination());
        },
        onerror: fail,
      });
    } catch (err) {
      fail(err);
    }
  });
}

/** Load Tone.js, start the AudioContext and the instrument. Call from a click. */
async function ready() {
  await loadScript(new URL('../../vendor/Tone.js', import.meta.url));
  const Tone = globalThis.Tone;
  await Tone.start();
  if (!instrument) {
    instrument = makeSampler(Tone).catch(() => makeFallback(Tone));
  }
  await instrument;
}

const noteName = (Tone, midi) => Tone.Frequency(midi, 'midi').toNote();

// Bumped by stop(): playback that started earlier checks it and gives up.
let playId = 0;
let timers = [];

/** Silence anything playing and cancel chords still waiting to start. */
function stop() {
  playId++;
  timers.forEach(clearTimeout);
  timers = [];
  instrument?.then((inst) => inst.releaseAll?.()).catch(() => {});
}

/**
 * Play notes together.
 * @param {number[]} midis
 * @param {number} [dur] seconds
 */
async function playChord(midis, dur = 1.5) {
  const id = playId;
  await ready();
  const Tone = globalThis.Tone;
  const inst = await instrument;
  if (id !== playId) return; // stop() was called while loading
  if (midis.length) inst.triggerAttackRelease(midis.map((m) => noteName(Tone, m)), dur, Tone.now());
}

/**
 * Play chords one per beat.
 * @param {number[][]} chords
 * @param {number} [beatSec]
 */
async function playSequence(chords, beatSec = 0.9) {
  const id = playId;
  await ready();
  const Tone = globalThis.Tone;
  const inst = await instrument;
  if (id !== playId) return;
  chords.forEach((midis, i) => {
    const go = () => {
      if (id === playId && midis.length) inst.triggerAttackRelease(midis.map((m) => noteName(Tone, m)), beatSec * 0.95, Tone.now());
    };
    if (i === 0) go();
    else timers.push(setTimeout(go, i * beatSec * 1000));
  });
}

export const piano = { ready, playChord, playSequence, stop };
