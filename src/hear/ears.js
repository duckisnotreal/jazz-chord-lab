// The two ears of the site. The quick one (Basic Pitch) runs anywhere and
// knows any instrument; the close one (the piano model) hears a piano far
// better but needs a graphics card to be fast.
import { cleanNotes } from '../analysis/clean.js';
import { BP_SR, detectNotes, retune } from '../audio/detect.js';
import { PIECE, STEP } from './hear.js';
import { HOP } from './features.js';
import { hearLive, hearPiano, pianoReady } from './listen.js';

/** @typedef {import('../music/theory.js').Note} Note */

const SAMPLE = 30; // s heard by both ears, to see that they agree
const SURE = 0.4; // loudness of the quick ear's notes that count for that
const SAME = 0.08; // s
const AGREE = 0.6; // share the close ear must have too; on piano it has 0.87 or more
const FEW = 8; // notes that say nothing yet
const LIVE_FAST = 2.5; // s for one piece: slower than this cannot follow the music
export const LIVE_SECONDS = (PIECE * HOP) / BP_SR;

// A phone that runs out of memory closes the page without a word and opens it
// again. So a mark is left in this tab while the model works; found again when
// the page starts, it means that the model is too much for this device. After a
// month it gets another chance.
const MARK = 'piano-ear';
const REST = 30 * 24 * 3600 * 1000; // ms
const put = (store, value) => { try { value ? store().setItem(MARK, value) : store().removeItem(MARK); } catch { /* private window */ } };
const get = (store) => { try { return store().getItem(MARK); } catch { return null; } };
const tab = () => sessionStorage;
const device = () => localStorage;
let working = 0;
async function guarded(work) {
  if (!working++) put(tab, 'working');
  try {
    return await work();
  } finally {
    if (!--working) put(tab, '');
  }
}
/** Call it when the page starts. */
export function noticeCrash(now = Date.now()) {
  if (get(tab) === 'working') put(device, String(now));
  put(tab, '');
}
export const tooMuch = (now = Date.now()) => now - Number(get(device) ?? -Infinity) < REST;
if (typeof window !== 'undefined') {
  noticeCrash();
  window.addEventListener('pagehide', () => working && put(tab, '')); // closed by the person, not by a crash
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

/** Load the piano model (once) and measure it. */
export function warmUp(onLoading = () => {}) {
  if (tooMuch()) return Promise.reject(new Error('The piano ear is too much for this device'));
  loading.add(onLoading);
  const phone = matchMedia('(pointer: coarse)').matches;
  ready ??= guarded(() => pianoReady({ phone, known: knownSpeed(), onLoading: (f) => loading.forEach((fn) => fn(f)) })).then(({ engine, seconds }) => {
    keepSpeed({ engine, seconds });
    return speed;
  });
  ready.catch(() => (ready = null)).finally(() => loading.clear());
  return ready;
}

/** Whether the close ear can follow music as it plays. */
export const canFollow = () => Boolean(speed && speed.engine !== 'wasm' && speed.seconds < LIVE_FAST);

/** Seconds the close ear needs for a recording of this length. */
export const timeFor = (seconds, { seconds: each }) => each * Math.ceil((seconds * BP_SR) / HOP / STEP + 1);

/** Share of the quick ear's surest notes that the close ear has as well; 1 when there are too few to tell. */
export function agreement(quick, close) {
  const sure = quick.filter((x) => x.amp >= SURE);
  if (sure.length < FEW) return 1;
  return sure.filter((x) => close.some((y) => y.midi === x.midi && Math.abs(y.start - x.start) < SAME)).length / sure.length;
}

/**
 * The close ear on a whole recording.
 * @returns {Promise<Note[]|null>} null when stopped, or when this does not sound like
 *   a piano to it (then the quick ear is better)
 */
export async function hearClosely(pcm, tune, { onProgress, shouldStop, exclusive }) {
  const started = performance.now();
  const { notes, engine } = await guarded(() => hearPiano(tune === 1 ? pcm : retune(pcm, tune), { onProgress, shouldStop }));
  if (!notes || shouldStop()) return null;
  const pieces = timeFor(pcm.length / BP_SR, { seconds: 1 });
  keepSpeed({ engine, seconds: (performance.now() - started) / 1000 / pieces }); // what it really took
  const close = notes.map((x) => ({ ...x, start: x.start / tune, end: x.end / tune }));
  const from = Math.max(0, Math.floor(pcm.length / 2 - (SAMPLE / 2) * BP_SR));
  const part = pcm.slice(from, from + SAMPLE * BP_SR);
  const quick = await exclusive(() => detectNotes(part, undefined, { shouldStop, tune }));
  const at = from / BP_SR;
  const sure = cleanNotes(quick, { pcm: part, sr: BP_SR, tune }).map((x) => ({ ...x, start: x.start + at }));
  return agreement(sure, close) < AGREE ? null : close;
}

/** The close ear on the newest seconds; see hearLive. */
export function follow({ session, pcm, now, tune }) {
  const room = Math.floor((PIECE * HOP) / tune);
  const part = pcm.slice(Math.max(0, pcm.length - room));
  return guarded(() => hearLive({ session, pcm: tune === 1 ? part : retune(part, tune), from: now - part.length / BP_SR, now, tune }));
}
