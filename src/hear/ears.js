// The ears of the site. The quick one (Basic Pitch) runs anywhere and knows any
// instrument. The close one (the full piano model) hears a piano far better but
// needs a good graphics card. Where that one cannot run, as on most phones, the
// pocket ear (a small piano model) corrects the quick one.
import { cleanNotes } from '../analysis/clean.js';
import { BP_SR, detectNotes, retune } from '../audio/detect.js';
import { PIECE, STEP } from './hear.js';
import { HOP } from './features.js';
import { hearsPiano } from './agree.js';
import { hearLive, hearPiano, leave, leaveFast, onlyPart, pianoReady, pianoRests, pocketBoth, pocketHear, pocketNotes, pocketReady, pocketRests, pocketStrikes } from './listen.js';
import { bassLine, hasBass } from './bass.js';
import { agreed, createSingerCheck, heardTwice, voiceWasThere } from './singing.js';
import { singerNotes } from './sung-notes.js';
import { withoutOvertones } from './decode.js';
import { withoutTune } from './tune-line.js';

/** @typedef {import('../music/theory.js').Note} Note */

const SAMPLE = 30; // s heard by both ears, to see that they agree
const SLACK = 0.1; // s
const ELSEWHERE = [0.15, 0.85]; // of a longer song: is there a singer?
const SHORTLY = 12; // s
const GONE = 0.0025; // of the moments a tone moves: then the singer is gone, see createSingerCheck
const FEWEST = 0.4; // of the notes are heard again
const POCKET_AGREES = 0.4; // the pocket ear on its own; it still helps with an organ, a guitar or a band (0.5 or more)
const LIVE_FAST = 2.5; // s for one piece: slower than this cannot follow the music
export const LIVE_SECONDS = (PIECE * HOP) / BP_SR;

// A phone that runs out of memory closes the page without a word and opens it
// again. So a mark is left in this tab while the model works in sight; found again when
// the page starts, it means that the model is too much for this device. After a
// month it gets another chance.
const REST = 30 * 24 * 3600 * 1000; // ms
const tab = () => sessionStorage;
const device = () => localStorage;
const hidden = () => globalThis.document?.visibilityState === 'hidden';
export function createGuard(mark) {
  const put = (store, value) => { try { value ? store().setItem(mark, value) : store().removeItem(mark); } catch { /* private window */ } };
  const get = (store) => { try { return store().getItem(mark); } catch { return null; } };
  let working = 0;
  return {
    async run(work) {
      if (!working++ && !hidden()) put(tab, 'working');
      try {
        return await work();
      } finally {
        if (!--working) put(tab, '');
      }
    },
    notice(now) {
      if (get(tab) === 'working') put(device, String(now));
      put(tab, '');
    },
    /** The model cannot do it here: not asked again for a month either. */
    giveUp: (now) => put(device, String(now)),
    tooMuch: (now) => now - Number(get(device) ?? -Infinity) < REST,
    /** The person closed the page or went to another app, where a phone may drop it: no crash. Or came back. */
    left: (gone) => working && put(tab, gone ? '' : 'working'),
  };
}
// The first marks were called 'piano-ear' and 'piano-ear-2': what a phone could not do then, it may do now.
const guards = { close: createGuard('piano-ear-3'), pocket: createGuard('pocket-ear'), parts: createGuard('parts-ear') };
/** Call it when the page starts. */
export const noticeCrash = (now = Date.now()) => Object.values(guards).forEach((g) => g.notice(now));
export const tooMuch = (now = Date.now()) => guards.close.tooMuch(now);
if (typeof window !== 'undefined') {
  noticeCrash();
  const left = (gone) => Object.values(guards).forEach((g) => g.left(gone));
  window.addEventListener('pagehide', () => left(true));
  document.addEventListener('visibilitychange', () => left(hidden()));
}

// How fast the model is here, so that the next visit need not measure it again.
const SPEED = 'piano-speed';
const FRESH = 7 * 24 * 3600 * 1000; // ms
function knownSpeed() {
  try {
    const known = JSON.parse(localStorage.getItem(SPEED));
    return Date.now() - known?.at < FRESH ? known : null;
  } catch {
    return null;
  }
}
function keepSpeed(value) {
  speed = value;
  try { localStorage.setItem(SPEED, JSON.stringify({ ...value, at: Date.now() })); } catch { /* private window */ }
}

let ready = null; // Promise<{engine, seconds}>
let speed = null; // what it gave
const loading = new Set(); // told how far the download is

// An iPad with a trackpad says that it is a Mac with a mouse, but no Mac has a touch screen.
export const isPhone = () => matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const patience = () => (isPhone() ? 90 : 240); // s without a word from the model
const IDLE = 60_000; // ms
let resting = 0;
/** Work with the piano model. A phone needs its memory for other things soon after. */
const guarded = (work, guard = guards.close) => {
  clearTimeout(resting);
  return guard.run(work).finally(() => {
    clearTimeout(resting);
    if (isPhone()) resting = setTimeout(() => pianoRests() && (ready = speed = null), IDLE);
  });
};
/** On a phone, what cannot run the model today cannot do so tomorrow. */
const noticeUnable = (err) => {
  if (err.unable && isPhone()) guards.close.giveUp(Date.now());
  ready = null; // its worker may be gone
  throw err;
};
/** A phone where the piano model has not worked yet: nothing may wait for it. */
export const unsure = () => isPhone() && !speed && !knownSpeed();

/** Load the piano model (once) and measure it. */
export function warmUp(onLoading = () => {}) {
  if (tooMuch()) return Promise.reject(new Error('The piano ear is too much for this device'));
  loading.add(onLoading);
  ready ??= guarded(() => pianoReady({ phone: isPhone(), patience: patience(), known: knownSpeed(), onLoading: (f) => loading.forEach((fn) => fn(f)) })).then(({ engine, seconds }) => {
    keepSpeed({ engine, seconds });
    return speed;
  }).catch(noticeUnable);
  ready.catch(() => (ready = null)).finally(() => loading.clear());
  return ready;
}

/** Whether the close ear can follow music as it plays. */
export const canFollow = () => Boolean(speed && speed.engine !== 'wasm' && speed.seconds < LIVE_FAST);

/** Seconds the close ear needs for a recording of this length. */
export const timeFor = (seconds, { seconds: each }) => each * Math.ceil((seconds * BP_SR) / HOP / STEP + 1);

/**
 * The close ear on a whole recording. `onNotes` gets what it finds while it listens, for somebody who watches.
 * @returns {Promise<{notes:Note[], pedal:{start:number, end:number}[], sung:boolean}|null>} null when stopped, or when this does not
 *   sound like a piano to it (then the quick ear is better); pedal: when the right pedal is down; sung: somebody sings to it,
 *   which is not in the notes
 */
export async function hearClosely(pcm, tune, { onProgress, onNotes = () => {}, onVoice = () => {}, onAgain = () => {}, shouldStop, exclusive }) {
  await warmUp(); // on a phone it may have been closed since: it is tried out again, or one hiccup would count as "cannot do it"
  const listen = (sound, on, again) => guarded(() => hearPiano(tune === 1 ? sound : retune(sound, tune), { onProgress: on, onNotes: (found) => onNotes(found.map(inTime)), again, shouldStop, phone: isPhone(), patience: patience() })).catch(noticeUnable);
  const inTime = (x) => ({ ...x, start: x.start / tune, end: x.end / tune });
  const { notes, pedal = [], engine, seconds } = await listen(pcm, onProgress);
  if (!notes || shouldStop()) return null;
  if (seconds) keepSpeed({ engine, seconds }); // what it really took
  const close = notes.map(inTime);
  const singer = createSingerCheck();
  /** What the quick ear hears in some seconds around a place in the song. */
  const quickly = async (place, long, sound = pcm, check = singer) => {
    const from = Math.max(0, Math.floor(sound.length * place - (long / 2) * BP_SR));
    const part = sound.slice(from, from + long * BP_SR);
    const at = from / BP_SR;
    const quick = await exclusive(() => detectNotes(part, undefined, { shouldStop, tune, onLines: check.take }));
    return { from: at, to: at + part.length / BP_SR, sure: cleanNotes(quick, { pcm: part, sr: BP_SR, tune }).map((x) => ({ ...x, start: x.start + at, end: x.end + at })) };
  };
  const { from, to, sure } = await quickly(1 / 2, SAMPLE);
  const near = close.filter((x) => x.start > from - SLACK && x.start < to + SLACK);
  const { piano, sung } = hearsPiano(sure, near);
  if (!piano) return null;
  // Perhaps the singer rests just there.
  if (!sung && !singer.sings && pcm.length > 3 * SAMPLE * BP_SR) for (const place of ELSEWHERE) await quickly(place, SHORTLY);
  const heard = { notes: close, pedal: pedal.map(inTime), sung };
  if (!sung && !singer.sings) return heard;
  // Once more without the singer and the band: what is heard both times is the piano.
  const alone = await onlyPiano(pcm, { onProgress: onVoice, shouldStop }).catch(() => null);
  const left = alone?.pcm;
  if (alone?.line) heard.singer = singerNotes(alone.line, tune);
  if (isPhone()) pocketRests();
  if (!left || shouldStop()) return heard;
  const rest = createSingerCheck();
  await quickly(1 / 2, SAMPLE, left, rest);
  if (shouldStop()) return heard;
  const again = await listen(left, onAgain, { clean: rest.moving < GONE }).catch(() => ({ notes: null }));
  if (!again.notes) return heard;
  const twice = again.both ? again.notes.map(inTime) : heardTwice(close, again.notes.map(inTime));
  if (twice.length < FEWEST * close.length) return heard; // that was not the piano
  const piece = withoutOvertones(withoutTune(twice, alone.line, tune)).map(({ sure: _, ...note }) => note);
  return { notes: piece, pedal: again.pedal.map(inTime), sung: true, singer: heard.singer };
}

/** The close ear on the newest seconds; see hearLive. */
export function follow({ session, pcm, now, tune }) {
  const room = Math.floor((PIECE * HOP) / tune);
  const part = pcm.slice(Math.max(0, pcm.length - room));
  return guarded(() => hearLive({ session, pcm: tune === 1 ? part : retune(part, tune), from: now - part.length / BP_SR, now, tune, phone: isPhone() }));
}

let pocket = null; // Promise, when it is loaded
const pocketLoading = new Set();

/** Load the pocket ear (once). */
export function warmPocket(onLoading = () => {}) {
  if (guards.pocket.tooMuch(Date.now())) return Promise.reject(new Error('The pocket ear is too much for this device'));
  pocketLoading.add(onLoading);
  pocket ??= guards.pocket.run(() => pocketReady({ onLoading: (f) => pocketLoading.forEach((fn) => fn(f)) }));
  pocket.catch(() => (pocket = null)).finally(() => pocketLoading.clear());
  return pocket;
}

/** The keys that are struck in a short stretch of sound; warmPocket() comes first. @param {Float32Array} pcm at BP_SR */
export const hearKeys = (pcm) => guards.pocket.run(() => pocketStrikes(pcm)).then((x) => x.strikes);

/**
 * The recording without the singer.
 * @param {Float32Array} pcm at BP_SR
 * @param {{way?:'instruments'|'piano'|'only piano', onProgress?:(f:number)=>void, shouldStop?:()=>boolean}} on way: all the
 *   instruments, or the piano without the band; the last way is the cleanest and takes the longest
 * @returns {Promise<{pcm:Float32Array, line:import('./tune-line.js').SungLine|null}|null>} line: what the singer sings, when it is known; null when nobody sang, or when it was stopped
 */
export async function onlyInstruments(pcm, { way = 'instruments', ...on }) {
  if (guards.pocket.tooMuch(Date.now())) return null; // it runs in the same worker
  const { pcm: left, line } = await guards.pocket.run(() => leave(pcm, way, on));
  return left && voiceWasThere(pcm, left) ? { pcm: left, line } : null;
}

/** The first of some ways that works. */
async function firstOf(ways, shouldStop) {
  for (const attempt of ways.slice(0, -1)) {
    try {
      return await attempt();
    } catch { /* then the next way */ }
    if (shouldStop()) return null;
  }
  return ways.at(-1)();
}
/** The ways to one part of a recording on the graphics chip, the best one first. way: that of the smaller networks */
function quickWays(pcm, part, way, on) {
  if (!speed || speed.engine === 'wasm') return [];
  const by = (work, guard) => () => guarded(() => work({ phone: isPhone(), patience: patience(), ...on }), guard);
  return [
    // The large network. If a phone breaks down over it, the piano model is not to blame.
    ...(guards.parts.tooMuch(Date.now()) ? [] : [by((opts) => onlyPart(pcm, part, opts), guards.parts)]),
    by((opts) => leaveFast(pcm, way, opts)),
  ];
}

/**
 * All but the singer, for Clear sound, which finds out by itself whether anybody sings. The small network does it, on the graphics chip
 * where that is known to work.
 * @param {Float32Array} pcm at BP_SR
 * @param {{onProgress?:(f:number)=>void, shouldStop?:()=>boolean}} on
 * @returns {Promise<Float32Array|null>} null when stopped, or when this device cannot do it
 */
export async function besideSinger(pcm, { shouldStop = () => false, ...on }) {
  const engine = (speed ?? knownSpeed())?.engine ?? 'wasm';
  const ways = [
    ...(engine === 'wasm' || tooMuch() ? [] : [() => guarded(() => leaveFast(pcm, 'instruments', { phone: isPhone(), patience: patience(), shouldStop, ...on }))]),
    ...(guards.pocket.tooMuch(Date.now()) ? [] : [() => guards.pocket.run(() => leave(pcm, 'instruments', { shouldStop, ...on }))]),
  ];
  const left = ways.length ? await firstOf(ways, shouldStop) : null;
  if (isPhone()) pocketRests();
  return left?.pcm ?? null;
}

/** Only the piano, as clean as this device can make it; null when nobody sang. */
async function onlyPiano(pcm, on) {
  const way = 'only piano';
  const left = await firstOf([...quickWays(pcm, 'rest', way, on), () => onlyInstruments(pcm, { way, ...on })], on.shouldStop);
  return left?.pcm && voiceWasThere(pcm, left.pcm) ? left : null;
}

/**
 * The pocket ear on a whole recording.
 * @param {Float32Array} pcm at BP_SR
 * @param {number} tune
 * @param {{left?:boolean, onProgress?:(f:number)=>void, onLoading?:(f:number)=>void, shouldStop?:()=>boolean}} on left: a singer was
 *   taken out of it
 * @returns {Promise<{correct:(light:Note[]) => Promise<import('./singing.js').Round|null>}|null>} null when stopped. correct: the
 *   notes that were played, given all that the quick ear heard, and all that are possible; null when the two do not hear the same music, see agree.
 *   noisy: the quick ear heard the recording without its noise, and this ear with it
 */
export async function hearInPocket(pcm, tune, { onLoading, left = false, ...on }) {
  await warmPocket(onLoading);
  const { heard } = await guards.pocket.run(() => pocketHear(pcm, tune, on));
  if (!heard) return null;
  return {
    async correct(light, agree = POCKET_AGREES, noisy = false) {
      const { notes, strikes, agrees } = await pocketNotes(heard, light, left, noisy);
      return agrees < agree ? null : { notes, strikes, heard };
    },
  };
}

/**
 * Both rounds of a song with a singer decide together which notes the piano plays: that leaves out what is sung as well.
 * @param {import('./singing.js').Round} first the recording without the singer
 * @param {import('./singing.js').Round|null} again the piano alone, just heard; null before that
 * @param {import('./tune-line.js').SungLine|null} line what the singer sings
 * @param {number} tune
 * @returns {Promise<Note[]>}
 */
export const heardByBoth = (first, again, line, tune) =>
  pocketBoth(first.heard, again?.heard ?? null, line).then((x) => x.notes).catch(() => withoutTune(again ? agreed(first, again) : first.notes, line, tune)); // the worker may have been closed in between

/**
 * What a singer sings in a recording.
 * @param {Float32Array} pcm at BP_SR
 * @param {number} tune
 * @param {{onFinding:(f:number)=>void, shouldStop:()=>boolean}} on
 * @returns {Promise<Note[]|null>} none when nobody sings; null when stopped
 */
export async function hearSinger(pcm, tune, { onFinding, shouldStop }) {
  if (!speed && knownSpeed() && !tooMuch()) await warmUp().catch(() => null); // a phone may have closed it since
  const alone = await onlyPiano(pcm, { onProgress: onFinding, shouldStop });
  return shouldStop() ? null : singerNotes(alone?.line, tune);
}

/**
 * What the bass plays in a recording.
 * @param {Float32Array} pcm at BP_SR
 * @param {number} tune
 * @param {{onFinding:(f:number)=>void, onNotes:(f:number)=>void, shouldStop:()=>boolean, exclusive:<T>(fn:()=>Promise<T>)=>Promise<T>}} on onFinding:
 *   the bass is taken out of the recording; onNotes: its notes are written down
 * @returns {Promise<Note[]|null>} none when nobody plays a bass; null when stopped
 */
export async function hearBass(pcm, tune, { onFinding, onNotes, shouldStop, exclusive }) {
  if (guards.pocket.tooMuch(Date.now())) throw new Error('This is too much for this device');
  if (!speed && knownSpeed() && !tooMuch()) await warmUp().catch(() => null); // a phone may have closed it since
  const slowly = () => guards.pocket.run(() => leave(pcm, 'bass', { onProgress: onFinding, shouldStop }));
  let network = 'small';
  const [fast, ...others] = [...quickWays(pcm, 'bass', 'bass', { onProgress: onFinding, shouldStop }), slowly];
  const first = others.length < 2 ? fast : async () => {
    const left = await fast();
    network = 'large';
    return left;
  };
  const bass = (await firstOf([first, ...others], shouldStop))?.pcm;
  if (!bass || shouldStop()) return null;
  if (!hasBass(pcm, bass, network)) return [];
  const light = await exclusive(() => detectNotes(bass, (f) => onNotes(f / 2), { shouldStop, tune }));
  if (shouldStop()) return null;
  const heard = await hearInPocket(bass, tune, { onProgress: (f) => onNotes((1 + f) / 2), shouldStop });
  if (!heard || shouldStop()) return null;
  return bassLine((await heard.correct(light, 0)).notes, bass, tune);
}
