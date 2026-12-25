// Plays a performance on the concert grand (browser): fetches the recordings it needs in the order they are heard, has
// the sound worked out beside the page, and gives it to the speakers block by block, always a little ahead.
import { blockFor, createDesk } from './concert-desk.js';
import { dampingOf, fileOf, layerFor, ratioOf, recordedFor } from './grand.js';
import { firstSound } from './room.js';
import { SPAN, placesIn, toneBetween } from './tone.js';

/** @typedef {{midi:number, start:number, until:number, touch:number}} Strike */
/** @typedef {{strikes:Strike[], feet:{start:number, end:number}[], level:number, tune?:number}} Performance strikes and feet in the order of time */

const SOUNDS = new URL('../../vendor/piano/', import.meta.url);
const RATE = 32000; // of the recordings; decoded as they are, they need less memory
const AT_ONCE = 5; // recordings on their way
const AHEAD = 1.6; // s of sound that are ready
const AHEAD_HIDDEN = 7; // a page in the background wakes up seldom
const ASKED = 2; // blocks at the same time
const URGENT = 0.4; // s before a block is heard: it must be made with the recordings that are here
const SOON = 15; // s of a song that is not played yet
const PATIENCE = 5000; // ms for the first recordings
const MOST = 64e6; // bytes of recordings that are kept
const RINGS_ON = 6; // times the damping: then nothing is left of a string
const END = 0.03; // s to fade a recording that is cut
const FAST = 0.012; // s to fade in and out
const LOADING = 10000; // ms for the worker to arrive; then the page works the sound out itself
const LOST = 3000; // ms without a word from there, the first time
const EARLY = 5; // places at the beginning of a song that are compared with the recording
const LATER = 12; // and in the rest of it

/** Where the sound is worked out: beside the page, or in it when the browser cannot do that. */
function createLine(onAnswer) {
  let send = null;
  let worker = null;
  let word = 0; // ms, when something was heard from there
  let over = false;
  const waiting = [];
  const answer = (message) => {
    if (over) return;
    word = Date.now();
    onAnswer(message);
  };
  const use = (way) => {
    clearTimeout(slow);
    word = Date.now();
    send = way;
    for (const [message, give] of waiting.splice(0)) send(message, give);
  };
  const here = () => {
    worker?.terminate();
    worker = null;
    const desk = createDesk(answer);
    use((message) => setTimeout(() => over || desk(message)));
  };
  const slow = setTimeout(() => send || over || here(), LOADING);
  try {
    worker = new Worker(new URL('./concert-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => (e.data.ready ? use((message, give) => worker.postMessage(message, give)) : answer(e.data));
    worker.onerror = (e) => {
      if (send) return;
      e.preventDefault?.();
      here();
    };
  } catch {
    here();
  }
  return {
    send: (message, give = []) => (send ? send(message, give) : waiting.push([message, give])),
    /** For how long nothing was heard from there, ms; it is not to blame while it is still on its way. */
    silence: () => (send ? Date.now() - word : 0),
    end() {
      over = true;
      clearTimeout(slow);
      worker?.terminate();
    },
  };
}

/** A recording as whole numbers, no longer than it is heard. */
function shorten(x, length) {
  const n = Math.min(x.length, length);
  const out = new Int16Array(n);
  const fade = n < x.length ? END * RATE : 0;
  for (let i = 0; i < n; i++) {
    const v = 32767 * x[i] * (n - i < fade ? (n - i) / fade : 1);
    out[i] = v < -32767 ? -32767 : v > 32767 ? 32767 : Math.round(v);
  }
  return out;
}

export function createPianist() {
  let line = null;
  let ids = 0;
  let patience = LOST;
  const lanes = new Set(); // the performances the desk works on: two while one fades into the other
  const here = new Map(); // file -> {seconds, bytes} the desk has
  let queue = new Map(); // file -> seconds, still to be fetched, the most urgent first
  const coming = new Map(); // file -> seconds
  const failed = new Set();
  let likeness = null; // the song whose recording the piano is compared with

  const answered = (message) => {
    patience = LOST;
    if (message.ours) likeness?.take(message);
    else for (const lane of lanes) lane.take(message);
  };
  const send = (message, give) => {
    line ??= createLine(answered);
    line.send(message, give);
  };

  const fetchNext = () => {
    for (const [file, seconds] of queue) {
      if (coming.size >= AT_ONCE) return;
      if (coming.has(file)) continue; // perhaps not as long as it is needed now: it has its turn when it is here
      queue.delete(file);
      if (failed.has(file) || here.get(file)?.seconds >= seconds) continue;
      coming.set(file, seconds);
      get({ file, seconds }).then((sound) => {
        const { left, right } = sound;
        here.set(file, { seconds, bytes: 4 * left.length });
        send({ do: 'sound', file, ...sound }, [left.buffer, right.buffer]);
      }, () => failed.add(file)).finally(() => {
        coming.delete(file);
        fetchNext();
        for (const lane of lanes) lane.pump();
        likeness?.pump();
      });
    }
  };
  /** Fetch these in this order. @param {Map<string, number>} files @param {boolean} [first] before what was wanted earlier */
  const want = (files, first = true) => {
    const all = first ? [...files, ...queue] : [...queue, ...files];
    queue = new Map();
    for (const [file, seconds] of all) queue.set(file, Math.max(seconds, queue.get(file) ?? 0));
    fetchNext();
  };
  const get = async ({ file, seconds }) => {
    const answer = await fetch(new URL(file, SOUNDS));
    if (!answer.ok) throw new Error(`no sound for ${file}`);
    const buffer = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await answer.arrayBuffer());
    const begins = Math.round(firstSound(buffer) * buffer.sampleRate);
    const length = begins + Math.ceil(seconds * buffer.sampleRate);
    const [left, right] = [0, buffer.numberOfChannels - 1].map((c) => shorten(buffer.getChannelData(c), length));
    return { left, right, rate: buffer.sampleRate, begins };
  };

  /** Which recording each strike needs, and how long each is heard. */
  const needs = (strikes) => {
    const all = new Map();
    const files = strikes.map((x) => {
      const from = recordedFor(x.midi);
      const file = fileOf(from, layerFor(x.touch));
      const seconds = (x.until - x.start + RINGS_ON * dampingOf(x.midi)) * ratioOf(from, x.midi);
      all.set(file, Math.max(all.get(file) ?? 0, seconds));
      return file;
    });
    return { files, all };
  };
  /** The recordings for the beginning of a song. */
  const beginning = (strikes) => {
    const { files, all } = needs(strikes);
    return new Map(files.flatMap((file, i) => (strikes[i].start < SOON ? [[file, all.get(file)]] : [])));
  };

  /** What is kept from other songs may go when it is too much. */
  const tidy = () => {
    let bytes = [...here.values()].reduce((sum, x) => sum + x.bytes, 0);
    const files = [];
    for (const [file, x] of here) {
      if (bytes < MOST) break;
      if ([...lanes].some((lane) => lane.files.has(file))) continue;
      bytes -= x.bytes;
      here.delete(file);
      files.push(file);
    }
    if (files.length) send({ do: 'forget', files });
  };

  /** Nothing is heard from the desk any more (a phone took its memory): a new one goes on where the music is. */
  const lost = () => {
    patience *= 2; // or it is only slow
    line.end();
    line = null;
    here.clear();
    likeness?.again();
    for (const lane of lanes) lane.again();
  };

  /**
   * Begin a performance somewhere. It is heard when begin() was called.
   * @param {AudioContext} ctx @param {AudioNode} into @param {Performance} performance @param {number} from s in the song
   */
  const open = (ctx, into, { strikes, feet, level, tune = 1 }, from) => {
    const id = ++ids;
    const rate = ctx.sampleRate;
    const { files, all } = needs(strikes);
    const wanted = new Map(strikes.flatMap((x, i) => (x.until > from ? [[files[i], all.get(files[i])]] : [])));
    const out = ctx.createGain();
    out.connect(into);
    const sources = new Set();
    let blocks = []; // that wait for begin()
    let zero = null; // when the first block is heard, on the clock of the speakers
    let reaches = 0; // until when there is sound, on the same clock
    let asked = 0;
    let taken = 0;
    let checked = 0; // the strikes before this one have their recordings
    let silent = Infinity; // when it was ended
    let since = 0; // when the last block was asked for, ms
    const opened = Date.now();
    let first;
    const ready = new Promise((resolve) => (first = resolve));
    const size = blockFor(rate);
    const seconds = size / rate;
    const ends = Math.max(0, ...strikes.map((x) => x.until)) + 3; // the hall is quiet

    const give = (k, left, right) => {
      const at = zero + (k * size) / rate;
      const late = Math.max(0, ctx.currentTime + 0.005 - at);
      if (late >= seconds) return;
      const buffer = ctx.createBuffer(2, size, rate);
      buffer.copyToChannel(left, 0);
      buffer.copyToChannel(right, 1);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(out);
      source.start(late ? ctx.currentTime + 0.005 : at, late);
      reaches = at + seconds;
      sources.add(source);
      source.onended = () => sources.delete(source);
    };
    /** Whether all recordings for the sound until t are here (or never will be). */
    const complete = (t) => {
      while (checked < strikes.length && strikes[checked].start < t) {
        const file = files[checked];
        if (strikes[checked].until > from && !failed.has(file) && (here.get(file)?.seconds ?? 0) < all.get(file)) return false;
        checked++;
      }
      return true;
    };
    const mine = {
      ready,
      files: all,
      gain: out.gain,
      /** Nobody hears it yet: it waits for the right recordings, however late it gets. */
      unheard: false,
      /** Until when there is sound, on the clock of the speakers. */
      get reaches() {
        return reaches;
      },
      /** Ask for sound as far ahead as it is needed. */
      pump() {
        if (silent < Infinity) return;
        if (asked > taken && Math.min(line.silence(), Date.now() - since) > patience) return lost();
        const played = zero === null ? 0 : ctx.currentTime - zero;
        const ahead = globalThis.document?.hidden ? AHEAD_HIDDEN : AHEAD;
        // One block at least, also after the last note: somebody waits for it.
        while (asked - taken < ASKED && asked * seconds - played < ahead && (!asked || from + asked * seconds < ends)) {
          const hurry = zero === null ? Date.now() - opened > PATIENCE : !mine.unheard && asked * seconds - played < URGENT;
          if (!hurry && !complete(from + (asked + 1) * seconds)) return;
          asked++;
          since = Date.now();
          send({ do: 'more', id });
        }
      },
      take({ id: whose, left, right }) {
        if (whose !== id) return;
        const k = taken++;
        if (zero === null) blocks.push([left, right]);
        else give(k, left, right);
        first();
        mine.pump();
        likeness?.pump();
      },
      /** The first block is heard at this time (of the audio clock); it may be over already: then the later ones are. */
      begin(at) {
        zero = Math.ceil(at * rate - 1e-6) / rate;
        blocks.forEach(([left, right], k) => give(k, left, right));
        blocks = [];
        mine.pump();
      },
      /** Silence, a moment after `at`. It can be called again when it has to be sooner. */
      end(at = ctx.currentTime) {
        if (at >= silent) return;
        if (silent === Infinity) {
          lanes.delete(mine);
          send({ do: 'close', id });
          first();
        }
        silent = at;
        out.gain.cancelScheduledValues(ctx.currentTime);
        out.gain.setTargetAtTime(0, at, FAST);
        for (const source of sources) source.stop(Math.max(at, ctx.currentTime) + 8 * FAST);
        setTimeout(() => out.disconnect(), 1000 * (Math.max(0, at - ctx.currentTime) + 1));
      },
      /** With a new desk: it goes on where the music is. */
      again() {
        asked = taken = Math.max(taken, zero === null ? 0 : Math.ceil((ctx.currentTime - zero) / seconds));
        checked = 0;
        send({ do: 'open', id, rate, strikes, feet, from: from + taken * seconds, level, tune });
        want(wanted);
        mine.pump();
      },
    };
    lanes.add(mine);
    tidy();
    failed.clear();
    mine.again();
    return mine;
  };

  return {
    open,
    /** Have the worker fetched: before many other files are, on a weak line. */
    prepare: () => (line ??= createLine(answered)),
    /** A performance may be played soon: get the desk and the recordings for its beginning ready. */
    expect({ strikes }, rate) {
      send({ do: 'warm', rate });
      if (navigator.connection?.saveData) return;
      failed.clear();
      queue.clear();
      want(beginning(strikes));
    },
    /**
     * Compare the piano with the recording of the same notes, a few places at the beginning first, the others as their
     * sounds arrive. Nothing waits for it.
     * @param {Performance} performance @param {{pcm:Float32Array, sr:number, gain:number}} recording gain: how loud it is played
     * @param {(tone:{octaves:number[], level:number}, last:boolean)=>void} onTone more than once: it gets better
     */
    compare({ strikes, level, tune = 1 }, { pcm, sr, gain }, onTone) {
      const id = ++ids;
      const length = pcm.length / sr;
      const early = placesIn(strikes, 0, Math.min(SOON, length), EARLY);
      const places = [...early, ...placesIn(strikes, SOON, length, LATER)].map((x) => ({ ...x, needs: [...needs(x.strikes).all.keys()] }));
      const n = Math.round(SPAN * sr);
      const pieces = [];
      let busy = false;
      likeness = {
        pump() {
          if (busy) return;
          const k = places.findIndex((x) => x.needs.every((file) => here.has(file) || failed.has(file)));
          if (k < 0) return;
          const [{ at, strikes: some }] = places.splice(k, 1);
          const first = Math.round(at * sr);
          const piece = pcm.slice(first, first + n);
          busy = true;
          send({ do: 'compare', id, strikes: some, at: first / sr, level, tune, pcm: piece, rate: sr }, [piece.buffer]);
        },
        take({ id: whose, ours, wide, theirs }) {
          if (whose !== id) return;
          busy = false;
          pieces.push({ ours, wide, theirs: theirs.map((x) => x * gain * gain) });
          const tone = pieces.length >= Math.min(EARLY, early.length) && toneBetween(pieces);
          if (tone) onTone(tone, !places.length);
          if (!lanes.size) likeness.pump(); // while it plays: one for each block of sound
        },
        again() {
          busy = false;
        },
      };
      if (!navigator.connection?.saveData) want(beginning(strikes), false);
      likeness.pump();
    },
    /** Another song: nothing is to be fetched for the old one. */
    forget() {
      queue.clear();
      likeness = null;
    },
  };
}
