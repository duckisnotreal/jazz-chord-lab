// Plays the band (browser): recorded notes for the tuned instruments, the kit
// of drum-sounds.js, one room around them. Notes are given to the audio clock a
// moment ahead, so players, volume and tempo can change while it plays.
import { wakeSound } from '../audio/sound.js';
import { DIVISIONS } from '../export/engrave.js';
import { drumSound } from './drum-sounds.js';
import { DRUM } from './parts.js';

const SOUNDS = new URL('../../vendor/band/', import.meta.url);
/** The recorded notes of each player, and how loud it stands in the band. */
const NOTES = {
  bass: { files: ['E1', 'G1', 'Bb1', 'Db2', 'E2', 'G2', 'Bb2', 'Db3', 'E3'], level: 2.1, fade: 0.09 },
  sax: { files: ['D3', 'Gb3', 'Bb3', 'D4', 'Gb4', 'Bb4', 'D5'], level: 1.5, fade: 0.12 },
  trumpet: { files: ['Bb3', 'D4', 'Gb4', 'Bb4', 'D5', 'Gb5'], level: 1.7, fade: 0.12 },
  strings: { files: ['A3', 'Db4', 'F4', 'A4', 'Db5', 'F5', 'A5'], level: 0.8, fade: 0.35 },
  piano: { files: ['C3', 'Eb3', 'Gb3', 'A3', 'C4', 'Eb4', 'Gb4', 'A4', 'C5', 'Eb5', 'Gb5', 'A5'], level: 0.65, fade: 0.25 },
};
const PITCH = { C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const midiOf = (name) => PITCH[name.slice(0, -1)] + 12 * (Number(name.at(-1)) + 1);

const AHEAD = 0.25; // s
const AHEAD_HIDDEN = 2.5; // a page in the background wakes up once a second
const EVERY = 60; // ms
const START = 0.12;
const CLICK = 0.45; // loudness of the count-in
const LOOSE = 0.007; // s, players are never exactly together
const DRUMS = 0.7;
const LOUD = 2; // all together, before the limiter
const ROOM = 0.16;
const ROOM_SECONDS = 1.6;

/** How late the second eighth of a beat comes: long-short at slow tempos, nearly even at fast ones. */
export const swingAt = (bpm) => Math.min(0.667, Math.max(0.56, 0.667 - (bpm - 130) * 0.0007));

/** A written position (divisions) as beats, with the second eighth of a beat played late. */
export function played(div, swing, bpm) {
  const beat = Math.floor(div / DIVISIONS);
  const inside = div - beat * DIVISIONS;
  return beat + (swing && inside === DIVISIONS / 2 ? swingAt(bpm) : inside / DIVISIONS);
}

/** All notes of all players in time order. @param {Record<string, import('./parts.js').Event[]>} parts */
export const inOrder = (parts) =>
  Object.entries(parts)
    .flatMap(([id, events]) => events.flatMap((e) => e.notes.map((n) => ({ id, div: e.startDiv, end: e.startDiv + e.durDiv, midi: n.midi, amp: n.amp, only: e.only }))))
    .sort((a, b) => a.div - b.div);

/** The room: noise that dies away, a little different left and right. */
function room(ctx) {
  const n = Math.round(ROOM_SECONDS * ctx.sampleRate);
  const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * Math.exp((-6.9 * i) / n) * Math.min(1, i / 400);
  }
  const node = ctx.createConvolver();
  node.buffer = buffer;
  return node;
}

/** Where everything is mixed: the direct sound, the room and a limiter. */
export function createMix(ctx) {
  const input = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  input.gain.value = LOUD;
  limiter.threshold.value = -5;
  limiter.knee.value = 5;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  const wet = ctx.createGain();
  wet.gain.value = ROOM;
  const echo = room(ctx);
  input.connect(limiter);
  input.connect(echo).connect(wet).connect(limiter);
  limiter.connect(ctx.destination);
  return input;
}

/** Load the sounds of a player. @returns {Promise<Map<number, AudioBuffer>>} */
export async function loadSounds(ctx, id) {
  if (id === 'drums') {
    return new Map(
      Object.values(DRUM).map((midi) => {
        const data = drumSound(midi, ctx.sampleRate);
        const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
        buffer.copyToChannel(data, 0);
        return [midi, buffer];
      }),
    );
  }
  const sounds = await Promise.all(
    NOTES[id].files.map(async (name) => {
      const answer = await fetch(new URL(`${id}/${name}.mp3`, SOUNDS));
      if (!answer.ok) throw new Error(`no sound for ${id} ${name}`);
      return [midiOf(name), await ctx.decodeAudioData(await answer.arrayBuffer())];
    }),
  );
  return new Map(sounds);
}

/** Play one note at `at` for `dur` seconds. @returns {AudioBufferSourceNode} */
export function strike(ctx, out, sounds, { id, midi, amp }, at, dur) {
  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  source.connect(gain).connect(out);
  if (id === 'drums') {
    source.buffer = sounds.get(midi);
    gain.gain.value = amp * DRUMS;
    source.start(at);
    return source;
  }
  const near = [...sounds.keys()].reduce((a, b) => (Math.abs(b - midi) < Math.abs(a - midi) ? b : a));
  const { level, fade } = NOTES[id];
  source.buffer = sounds.get(near);
  source.playbackRate.value = 2 ** ((midi - near) / 12);
  // A long note may outlast its recording: it dies away before the end.
  const longest = source.buffer.duration / source.playbackRate.value - fade - 0.05;
  const end = at + Math.min(dur, longest);
  gain.gain.setValueAtTime(amp * level, at);
  gain.gain.setValueAtTime(amp * level, end);
  gain.gain.linearRampToValueAtTime(0, end + fade);
  source.start(at);
  source.stop(end + fade + 0.02);
  return source;
}

/**
 * @param {{onBeat:(beat:number)=>void, onEnd:()=>void}} on onBeat gets the beat that sounds now, about 16 times a second
 */
export function createBand(on) {
  let ctx = null;
  let mix = null;
  const loaded = new Map(); // player -> Promise<sounds>
  const ready = new Map(); // player -> sounds
  const volume = {};
  let run = null; // what plays now
  let turn = 0;

  const load = (id) => {
    if (!loaded.has(id)) {
      const promise = loadSounds(ctx, id);
      promise.then((sounds) => ready.set(id, sounds), () => loaded.delete(id));
      loaded.set(id, promise);
    }
    return loaded.get(id);
  };

  const stop = () => {
    turn++;
    if (!run) return;
    clearInterval(run.timer);
    const now = ctx.currentTime;
    run.out.gain.setTargetAtTime(0, now, 0.02);
    for (const s of run.sources) s.stop(Math.max(now, s.begins) + 0.15);
    run = null;
  };

  const beatAt = (time) => run.beat + ((time - run.time) * run.bpm) / 60;
  const timeAt = (beat) => run.time + ((beat - run.beat) * 60) / run.bpm;

  const tick = (ahead = AHEAD) => {
    const now = ctx.currentTime;
    const until = now + (document.hidden ? AHEAD_HIDDEN : ahead);
    while (run.clicks.length && timeAt(run.clicks[0]) <= until) {
      const at = Math.max(now, timeAt(run.clicks.shift()));
      const source = strike(ctx, run.out, ready.get('drums'), { id: 'drums', midi: DRUM.rim, amp: CLICK }, at, 0);
      source.begins = at;
      run.sources.add(source);
    }
    for (;;) {
      if (run.next >= run.notes.length) {
        if (!run.loop || !run.notes.length) break;
        run.next = 0;
        run.round++;
      }
      const note = run.notes[run.next];
      const base = run.round * run.beats;
      const at = timeAt(base + played(note.div, run.swing, run.bpm));
      if (at > until) break;
      run.next++;
      if (note.only === (run.loop ? 'end' : 'more')) continue;
      const sounds = ready.get(note.id);
      const amp = note.amp * (volume[note.id] ?? 1);
      if (!sounds || !amp || at < now - 0.05) continue;
      const dur = timeAt(base + played(note.end, run.swing, run.bpm)) - at;
      const begins = Math.max(now, at + Math.random() * LOOSE);
      const source = strike(ctx, run.out, sounds, { ...note, amp }, begins, dur);
      source.begins = begins;
      run.sources.add(source);
      source.onended = () => run?.sources.delete(source);
    }
    const beat = beatAt(now);
    const end = run.loop ? Infinity : (run.round + 1) * run.beats;
    if (beat >= run.from) on.onBeat(beat < end ? beat % run.beats : run.beats - 0.01);
    if (beat > end + 1.5) {
      stop();
      on.onEnd();
    }
  };

  return {
    /** How loud a player is, 0 to 1. 0 = does not play. */
    setVolume(id, value) {
      volume[id] = value;
      if (value > 0 && ctx) load(id).catch(() => {});
    },
    /**
     * Call it from a click: it starts the sound of the page. countIn = beats clicked before the band starts.
     * @returns {Promise<boolean>} false when stop() came first
     */
    async play(parts, { bpm, beats, swing, loop, from = 0, countIn = 0 }) {
      stop();
      const my = turn;
      const now = wakeSound();
      if (now !== ctx) {
        ctx = now;
        mix = createMix(ctx);
      }
      const needed = Object.keys(parts).filter((id) => parts[id].length && volume[id] !== 0);
      await Promise.all([...new Set([...needed, ...(countIn ? ['drums'] : [])])].map(load));
      if (my !== turn) return false;
      const out = ctx.createGain();
      out.connect(mix);
      const notes = inOrder(parts);
      const next = notes.findIndex((n) => n.div >= from * DIVISIONS);
      run = { notes, next: next < 0 ? notes.length : next, round: 0, time: ctx.currentTime + START, beat: from - countIn, from, clicks: Array.from({ length: countIn }, (_, i) => from - countIn + i), bpm, beats, swing, loop, out, sources: new Set(), timer: 0 };
      run.timer = setInterval(() => tick(), EVERY);
      tick();
      return true;
    },
    stop,
    /** The page will be busy for this many seconds: give the notes of that time to the audio clock now. */
    getAhead(seconds) {
      if (run) tick(Math.max(AHEAD, seconds));
    },
    /** Change these while it plays. */
    set({ bpm, loop }) {
      if (!run) return;
      if (bpm) {
        const now = ctx.currentTime;
        run.beat = beatAt(now);
        run.time = now;
        run.bpm = bpm;
      }
      if (loop !== undefined) run.loop = loop; // off: the round that plays is the last one
    },
    get playing() {
      return Boolean(run);
    },
  };
}
