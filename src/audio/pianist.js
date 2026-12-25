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
const LOST = 2000; // ms without an answer, the first time
const EARLY = 5; // places at the beginning of a song that are compared with the recording
const LATER = 12; // and in the rest of it

/** Where the sound is worked out: beside the page, or in it when the browser cannot do that. */
function createLine(onAnswer) {
  let send = null;
  let worker = null;
  const waiting = [];
  const use = (way) => {
    send = way;
    for (const [message, give] of waiting.splice(0)) send(message, give);
  };
  const here = () => {
    worker?.terminate();
    worker = null;
    const desk = createDesk(onAnswer);
    use((message) => setTimeout(() => desk(message)));
  };
  try {
    worker = new Worker(new URL('./concert-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => (e.data.ready ? use((message, give) => worker.postMessage(message, give)) : onAnswer(e.data));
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
    end: () => worker?.terminate(),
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
  let lane = null; // the performance the desk works on
  let ids = 0;
  let patience = LOST;
  const here = new Map(); // file -> {seconds, bytes} the desk has
  let queue = []; // {file, seconds} still to be fetched, the most urgent first
  const coming = new Map(); // file -> seconds
  const failed = new Set();

  let likeness = null; // the song whose recording the piano is compared with
  const answered = (message) => (message.ours ? likeness?.take(message) : lane?.take(message));
  const send = (message, give) => {
    line ??= createLine(answered);
    line.send(message, give);
  };

  const fetchNext = () => {
    while (queue.length && coming.size < AT_ONCE) {
      const next = queue.shift();
      if ((here.get(next.file)?.seconds ?? 0) >= next.seconds || coming.has(next.file) || failed.has(next.file)) continue;
      coming.set(next.file, next.seconds);
      get(next).then((sound) => {
        const { left, right } = sound;
        here.set(next.file, { seconds: next.seconds, bytes: 4 * left.length });
        send({ do: 'sound', file: next.file, ...sound }, [left.buffer, right.buffer]);
      }, () => failed.add(next.file)).finally(() => {
        coming.delete(next.file);
        fetchNext();
        lane?.pump();
        likeness?.pump();
      });
    }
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

  /** Which recordings a performance needs, how long each is heard, and which strike needs it first. */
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

  /** What is kept from other songs may go when it is too much. */
  const tidy = (wanted) => {
    let bytes = [...here.values()].reduce((sum, x) => sum + x.bytes, 0);
    const files = [];
    for (const [file, x] of here) {
      if (bytes < MOST) break;
      if (wanted.has(file)) continue;
      bytes -= x.bytes;
      here.delete(file);
      files.push(file);
    }
    if (files.length) send({ do: 'forget', files });
  };

  /**
   * Begin a performance somewhere. It is heard when begin() was called.
   * @param {AudioContext} ctx @param {AudioNode} into @param {Performance} performance @param {number} from s in the song
   */
  const open = (ctx, into, { strikes, feet, level, tune = 1 }, from) => {
    const id = ++ids;
    const rate = ctx.sampleRate;
    const { files, all } = needs(strikes);
    tidy(all);
    const order = new Set(strikes.flatMap((x, i) => (x.until > from ? [files[i]] : [])));
    failed.clear();
    queue = [...order].map((file) => ({ file, seconds: all.get(file) }));
    const out = ctx.createGain();
    out.connect(into);
    const sources = new Set();
    let blocks = []; // that wait for begin()
    let zero = null; // when the first block is heard, on the clock of the speakers
    let asked = 0;
    let taken = 0;
    let checked = 0; // the strikes before this one have their recordings
    let over = false;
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
      /** Ask for sound as far ahead as it is needed. */
      pump() {
        if (over || lane !== mine) return;
        if (asked > taken && Date.now() - since > patience) return lost();
        const played = zero === null ? 0 : ctx.currentTime - zero;
        const ahead = globalThis.document?.hidden ? AHEAD_HIDDEN : AHEAD;
        while (asked - taken < ASKED && asked * seconds - played < ahead && from + asked * seconds < ends) {
          const hurry = zero === null ? Date.now() - opened > PATIENCE : asked * seconds - played < URGENT;
          if (!hurry && !complete(from + (asked + 1) * seconds)) return;
          asked++;
          since = Date.now();
          send({ do: 'more', id });
        }
      },
      take({ id: whose, left, right }) {
        if (whose !== id || over) return;
        const k = taken++;
        if (zero === null) blocks.push([left, right]);
        else give(k, left, right);
        first();
        mine.pump();
        likeness?.pump();
      },
      /** The first block is heard at this time (of the audio clock). */
      begin(at) {
        zero = Math.ceil(at * rate - 1e-6) / rate;
        blocks.forEach(([left, right], k) => give(k, left, right));
        blocks = [];
        mine.pump();
      },
      gain: out.gain,
      /** Silence, a moment after `at`. */
      end(at = ctx.currentTime) {
        if (over) return;
        over = true;
        first();
        if (lane === mine) lane = null;
        out.gain.setTargetAtTime(0, at, FAST);
        for (const source of sources) source.stop(Math.max(at, ctx.currentTime) + 8 * FAST);
        setTimeout(() => out.disconnect(), 1000 * (Math.max(0, at - ctx.currentTime) + 1));
      },
    };
    /** The desk is gone (a phone took its memory): a new one goes on where the music is. */
    const lost = () => {
      patience *= 2; // or it is only slow
      line.end();
      line = null;
      here.clear();
      likeness?.again();
      const k = zero === null ? 0 : Math.max(taken, Math.ceil((ctx.currentTime - zero) / seconds));
      [asked, taken, checked] = [k, k, 0];
      queue = [...order].map((file) => ({ file, seconds: all.get(file) }));
      send({ do: 'open', id, rate, strikes, feet, from: from + k * seconds, level, tune });
      fetchNext();
      mine.pump();
    };
    lane = mine;
    send({ do: 'open', id, rate, strikes, feet, from, level, tune });
    fetchNext();
    mine.pump();
    return mine;
  };

  return {
    open,
    /** A performance may be played soon: get the desk and the recordings for its beginning ready. */
    expect({ strikes }, rate) {
      send({ do: 'warm', rate });
      if (navigator.connection?.saveData) return;
      const { files, all } = needs(strikes);
      failed.clear();
      queue = [...new Set(files.filter((_, i) => strikes[i].start < SOON))].map((file) => ({ file, seconds: all.get(file) }));
      fetchNext();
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
          if (!lane) likeness.pump(); // while it plays: one for each block of sound
        },
        again() {
          busy = false;
        },
      };
      if (!navigator.connection?.saveData && !lane) {
        const { files, all } = needs(strikes);
        queue.push(...[...new Set(files.filter((_, i) => strikes[i].start < SOON))].map((file) => ({ file, seconds: all.get(file) })));
        fetchNext();
      }
      likeness.pump();
    },
    /** Another song: nothing is to be fetched for the old one. */
    forget() {
      queue = [];
      likeness = null;
    },
  };
}
