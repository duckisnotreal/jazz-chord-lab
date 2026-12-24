// Plays the written sheet and the recording side by side (browser), on one clock:
// switching between them stays at the same place in the song, so the ear can compare.
import { engrave } from '../export/engrave.js';
import { ringing, touches } from './grand.js';
import { STAGE, piano } from './piano.js';
import { createLimiter, createStage } from './room.js';
import { wakeSound } from './sound.js';

/** @typedef {{start:number, end:number, until:number, midi:number, amp:number}} Played until = when the string is quiet: the foot holds it after the key */

const AHEAD = 0.3; // s that notes are given to the audio clock before they sound
const AHEAD_HIDDEN = 2.5; // a page in the background wakes up once a second
const EVERY = 50; // ms
const START = 0.08; // s
const SWITCH = 0.02; // s, how fast one fades into the other
const RINGING = 0.3; // s a note must still have when playing starts inside it
const LOUD = 0.075; // the recording is brought to the level of the sheet, a quiet microphone too
const PEAK = 0.95;
const AFTER = 0.8; // s after the last sound
const GRACE = 0.08; // s for each grace note
const NOTHING_LEFT = 0.3; // s before the end: Play starts over
const PEDAL_UP_FROM = 176; // beats a minute: too fast for the pedal

/**
 * What a player who reads the sheet would play: the written notes, at the pulse of the recording.
 * @param {import('../music/theory.js').Arrangement} arr
 * @returns {{notes:Played[], bars:number[], length:number}} bars = when each bar starts, in seconds
 */
export function sheetNotes(arr) {
  const { voices, measures, measure, swing, seconds } = engrave(arr);
  const all = Object.entries(voices)
    .flatMap(([voice, events]) => events.map((e) => ({ e, cls: Number(voice) >= 5 ? 'lh' : '' })))
    .flatMap(({ e, cls }) => {
      const at = seconds(e.startDiv);
      const grace = e.grace ?? []; // quick notes just before
      return [
        ...grace.map((n, i) => ({ start: Math.max(0, at - GRACE * (grace.length - i)), end: at, midi: n.midi, amp: n.amp ?? 0.7, cls })),
        ...e.notes.map((n) => ({ start: at, end: seconds(e.startDiv + e.durDiv), midi: n.midi, amp: n.amp ?? 0.7, cls })),
      ];
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  // A key can only be struck once at a time, also when both hands have the note.
  const last = new Map();
  const notes = [];
  for (const x of all) {
    const prev = last.get(x.midi);
    if (prev && prev.start === x.start) continue;
    if (prev) prev.end = Math.min(prev.end, x.start);
    last.set(x.midi, x);
    notes.push(x);
  }
  const bars = Array.from({ length: measures }, (_, i) => seconds(i * measure));
  const pedal = arr.pedal ?? (!swing && arr.bpm < PEDAL_UP_FROM);
  return { notes: ringing(notes, { chords: arr.chords, bars, pedal }), bars, length: Math.max(0, ...notes.map((x) => x.end)) };
}

/** How much louder the recording must be to stand next to the sheet. */
export function recordingLevel(pcm) {
  let sum = 0;
  let peak = 0;
  let n = 0;
  for (let i = 0; i < pcm.length; i += 7) {
    const v = Math.abs(pcm[i]);
    if (v > peak) peak = v;
    if (v > 0.001) {
      sum += v * v;
      n++;
    }
  }
  return n ? Math.min(LOUD / Math.sqrt(sum / n), PEAK / peak) : 1;
}

/**
 * @param {{onTime:(t:number)=>void, onState:(playing:boolean)=>void}} on onTime gets the place in the song, in seconds
 */
export function createSheetPlayer({ onTime, onState }) {
  /** @type {{notes:Played[], length:number, pcm:Float32Array|null, sr:number}} */
  let song = { notes: [], length: 0, pcm: null, sr: 0 };
  let touch = touches([]);
  let sound = null; // the recording as an AudioBuffer, made when it is first played
  let hear = 'sheet';
  let place = 0; // s, while nothing plays
  let run = null;
  let turn = 0; // raised by every start and stop
  let waiting = false; // play was asked for, the sounds of the piano are on their way

  const now = () => (run ? Math.max(run.from, run.from + run.ctx.currentTime - run.time) : place);

  const halt = () => {
    turn++;
    waiting = false;
    if (!run) return;
    place = now();
    clearInterval(run.timer);
    const { ctx, sources } = run;
    for (const part of [run.sheet, run.recording]) part.gain.setTargetAtTime(0, ctx.currentTime, SWITCH);
    for (const s of sources) s.stop(Math.max(ctx.currentTime, s.begins) + 0.15);
    run = null;
  };

  /** The way to the speakers, one for all starts: a room takes 16 MB. The recording has its own room. */
  let way = null;
  const wayOut = (ctx) => {
    if (way?.ctx === ctx) return way;
    const limiter = createLimiter(ctx);
    limiter.connect(ctx.destination);
    const heard = { sheet: ctx.createGain(), recording: ctx.createGain() };
    for (const name in heard) {
      heard[name].gain.value = hear === name ? 1 : 0;
      heard[name].connect(limiter);
    }
    return (way = { ctx, heard, room: createStage(ctx, heard.sheet, { ...STAGE, level: 1 }) });
  };
  const levels = () => {
    for (const name in way?.heard) way.heard[name].gain.setTargetAtTime(name === hear ? 1 : 0, way.ctx.currentTime, SWITCH);
  };
  const played = () => song.notes.map((x) => ({ midi: x.midi, touch: touch.of(x) }));
  const soundsHere = () => piano.arrived(played());

  const tick = () => {
    const { ctx } = run;
    const until = now() + (document.hidden ? AHEAD_HIDDEN : AHEAD);
    for (; run.next < song.notes.length && song.notes[run.next].start <= until; run.next++) {
      const x = song.notes[run.next];
      const start = Math.max(x.start, run.from);
      if (x.until - start < (x.start < run.from ? RINGING : 0)) continue;
      const at = Math.max(ctx.currentTime, run.time + start - run.from);
      const { source } = piano.note(ctx, run.sheet, { midi: x.midi, at, dur: x.until - start, touch: touch.of(x), since: start - x.start });
      source.begins = at;
      run.sources.add(source);
      const { sources } = run;
      source.onended = () => sources.delete(source);
    }
    const t = now();
    if (t > song.length + AFTER) {
      halt();
      place = 0;
      onState(false);
      return onTime(0);
    }
    onTime(Math.min(t, song.length));
  };

  const start = (ctx) => {
    const { heard, room } = wayOut(ctx);
    const [sheet, recording] = [ctx.createGain(), ctx.createGain()];
    sheet.gain.value = STAGE.level * touch.level;
    sheet.connect(room);
    recording.connect(heard.recording);
    run = { ctx, sheet, recording, from: place, time: ctx.currentTime + START, next: 0, sources: new Set(), timer: 0 };
    if (song.pcm?.length) {
      if (!sound) {
        sound = ctx.createBuffer(1, song.pcm.length, song.sr);
        sound.copyToChannel(song.pcm, 0);
      }
      if (place < sound.duration) {
        const source = ctx.createBufferSource();
        const level = ctx.createGain();
        level.gain.value = song.level ??= recordingLevel(song.pcm);
        source.buffer = sound;
        source.connect(level).connect(recording);
        source.start(run.time, place);
        source.begins = run.time;
        run.sources.add(source);
      }
    }
    run.timer = setInterval(tick, EVERY);
    tick();
  };

  /** Call it inside a tap. */
  const play = async () => {
    halt();
    const mine = turn;
    const ctx = wakeSound();
    if (place >= song.length - NOTHING_LEFT) place = 0;
    onState(true);
    waiting = true;
    await soundsHere();
    if (mine !== turn) return;
    waiting = false;
    start(ctx); // from the place it is at by now
  };

  const pause = () => {
    halt();
    onState(false);
  };

  return {
    play,
    pause,
    get playing() {
      return Boolean(run);
    },
    get time() {
      return now();
    },
    /** @param {'sheet'|'recording'} which */
    listenTo(which) {
      hear = which;
      levels();
    },
    /** Go to a place in the song; goes on playing from there. */
    seek(t) {
      const { ctx } = run ?? {};
      if (ctx) halt();
      place = Math.min(Math.max(0, t), song.length);
      if (ctx) start(ctx);
      else onTime(place);
    },
    /**
     * A new sheet. For the same recording it goes on where it was.
     * @param {{notes:Played[], length:number}} sheet
     * @param {{pcm:Float32Array, sr:number}} src
     */
    load({ notes, length }, { pcm, sr }) {
      const same = song.pcm === pcm;
      const { ctx } = run ?? {};
      const soon = same && waiting;
      halt();
      if (!same) sound = null;
      song = { notes, pcm, sr, length: Math.max(length, pcm.length / sr), level: same ? song.level : undefined };
      touch = touches(notes);
      if (!same) place = 0;
      if (same && ctx) {
        soundsHere(); // what is new in this sheet
        start(ctx);
      } else if (soon) play();
      else {
        piano.fetchSoon(played());
        onState(false);
      }
      onTime(place);
    },
    clear() {
      pause();
      song = { notes: [], length: 0, pcm: null, sr: 0 };
      sound = null;
      place = 0;
    },
  };
}
