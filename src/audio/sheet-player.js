// Plays the written sheet, the performance that was heard and the recording side by side (browser), on one clock:
// switching between them stays at the same place in the song, so the ear can compare.
import { engrave } from '../export/engrave.js';
import { graceStrikes } from '../export/hand-voices.js';
import { asPlayed, feetOf, pedalFrom, ringing, touches } from './grand.js';
import { createPianist } from './pianist.js';
import { createLimiter } from './room.js';
import { likelyRate, wakeSound } from './sound.js';
import { createTone } from './tone.js';

/** @typedef {{start:number, end:number, until:number, midi:number, amp:number}} Played until = when the string is quiet: the foot holds it after the key */

const LEVEL = 0.6; // of the piano
const EVERY = 50; // ms
const START = 0.08; // s
const SWITCH = 0.02; // s, how fast one fades into the other
const CHANGE = 0.25; // s ahead that the other notes begin
const BETTER = 1.5; // s that a better tone takes: it is not to be noticed
const LOUD = 0.075; // the recording is brought to the level of the sheet, a quiet microphone too
const PEAK = 0.95;
const AFTER = 0.8; // s after the last sound
const GRACE = 0.08; // s for each grace note
const FINGER = 0.04; // s from one note of a rolled chord to the next
const NOTHING_LEFT = 0.3; // s before the end: Play starts over
const PEDAL_UP_FROM = 176; // beats a minute: too fast for the pedal

/**
 * What a player who reads the sheet would play: the written notes, at the pulse of the recording.
 * @param {import('../music/theory.js').Arrangement} arr
 * @returns {{notes:Played[], bars:number[], length:number, feet:{start:number, end:number}[]}} bars = when each bar starts, in
 *   seconds; feet = when the pedal is down
 */
export function sheetNotes(arr) {
  const { voices, measures, measure, swing, seconds } = engrave(arr);
  const all = Object.entries(voices)
    .flatMap(([voice, events]) => events.map((e) => ({ e, cls: Number(voice) >= 5 ? 'lh' : '' })))
    .flatMap(({ e, cls }) => {
      const at = seconds(e.startDiv);
      const grace = graceStrikes(e.grace); // quick notes just before
      return [
        ...grace.flatMap((notes, i) => notes.map((n) => ({ start: Math.max(0, at - GRACE * (grace.length - i)), end: at, midi: n.midi, amp: n.amp ?? 0.7, cls }))),
        ...e.notes.map((n, i) => ({ start: at + (e.roll === undefined ? 0 : (e.roll + i) * FINGER), end: seconds(e.startDiv + e.durDiv), midi: n.midi, amp: n.amp ?? 0.7, cls })),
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
  const length = Math.max(0, ...notes.map((x) => x.end));
  return { notes: ringing(notes, { chords: arr.chords, bars, pedal }), bars, length, feet: feetOf({ chords: arr.chords, bars, pedal }, length) };
}

/**
 * What was heard, every note at its own time.
 * @param {{start:number, end:number, midi:number, amp:number, rings?:number}[]} notes rings: when the string is quiet
 * @param {{start:number, end:number}[]} [pedal] when it was heard
 * @returns {{notes:Played[], feet:{start:number, end:number}[]}}
 */
export function heardNotes(notes, pedal = []) {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  return { notes: asPlayed(sorted, pedal), feet: pedal.length ? pedal : pedalFrom(sorted) };
}

/** Notes as the pianist wants them. @param {{notes:Played[], feet:{start:number, end:number}[]}} what @param {number} [tune] */
export function performanceOf({ notes, feet }, tune = 1) {
  const touch = touches(notes);
  return { strikes: notes.map((x) => ({ midi: x.midi, start: x.start, until: x.until, touch: touch.of(x) })), feet, level: LEVEL * touch.level, tune };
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
  /** @typedef {import('./pianist.js').Performance} Performance */
  /** @type {{sheet:Performance|null, played:Performance|null, length:number, pcm:Float32Array|null, sr:number, level:number}} level: how loud the recording is played */
  const nothing = { sheet: null, played: null, length: 0, pcm: null, sr: 0, level: 1 };
  let song = nothing;
  let sound = null; // the recording as an AudioBuffer, made when it is first played
  let hear = 'sheet';
  let place = 0; // s, while nothing plays
  let run = null;
  let turn = 0; // raised by every start and stop
  let waiting = null; // play was asked for, the first sound of the piano is on its way: its lane
  let notesHeard = null; // what the performance was made from
  let tone = null; // what makes the piano sound like the one in the recording: for the heard performance
  const pianist = createPianist();
  /** Which notes the piano plays; it goes on, unheard, under the recording. */
  const notesOf = () => (hear === 'played' || (hear === 'recording' && run?.notes === 'played') ? 'played' : 'sheet');

  const now = () => (run ? Math.max(run.from, run.from + run.ctx.currentTime - run.time) : place);

  const halt = () => {
    turn++;
    waiting?.end();
    waiting = null;
    if (!run) return;
    place = now();
    clearInterval(run.timer);
    const { ctx, sources, recording } = run;
    run.lane.end();
    run.next?.end();
    recording.gain.setTargetAtTime(0, ctx.currentTime, SWITCH);
    for (const s of sources) s.stop(Math.max(ctx.currentTime, s.begins) + 0.15);
    run = null;
  };

  /** The way to the speakers, one for all starts. */
  let way = null;
  const wayOut = (ctx) => {
    if (way?.ctx === ctx) return way;
    const limiter = createLimiter(ctx);
    limiter.connect(ctx.destination);
    const heard = { piano: ctx.createGain(), recording: ctx.createGain() };
    for (const name in heard) heard[name].connect(limiter);
    const played = createTone(ctx, heard.piano);
    played.set(tone, 0);
    way = { ctx, heard, into: { sheet: heard.piano, played: played.input }, played };
    for (const name in heard) heard[name].gain.value = loud(name);
    return way;
  };
  const loud = (name) => (name === (hear === 'recording' ? 'recording' : 'piano') ? 1 : 0);
  const levels = () => {
    for (const name in way?.heard) way.heard[name].gain.setTargetAtTime(loud(name), way.ctx.currentTime, SWITCH);
  };

  const tick = () => {
    run.lane.pump();
    run.next?.pump();
    const t = now();
    if (t > song.length + AFTER) {
      halt();
      place = 0;
      onState(false);
      return onTime(0);
    }
    onTime(Math.min(t, song.length));
  };

  /** Play from here, as soon as there is sound. */
  const start = async (ctx) => {
    const mine = turn;
    const { heard, into } = wayOut(ctx);
    const notes = notesOf();
    const lane = (waiting = pianist.open(ctx, into[notes], song[notes], place));
    const from = place;
    const hurry = setInterval(lane.pump, EVERY);
    await lane.ready;
    clearInterval(hurry);
    if (mine !== turn) return;
    waiting = null;
    const recording = ctx.createGain();
    recording.connect(heard.recording);
    run = { ctx, lane, next: null, notes, recording, from, time: ctx.currentTime + START, sources: new Set(), timer: 0 };
    lane.begin(run.time);
    if (song.pcm?.length) {
      if (!sound) {
        sound = ctx.createBuffer(1, song.pcm.length, song.sr);
        sound.copyToChannel(song.pcm, 0);
      }
      if (from < sound.duration) {
        const source = ctx.createBufferSource();
        const level = ctx.createGain();
        level.gain.value = song.level;
        source.buffer = sound;
        source.connect(level).connect(recording);
        source.start(run.time, from);
        source.begins = run.time;
        run.sources.add(source);
      }
    }
    run.timer = setInterval(tick, EVERY);
    tick();
  };

  /** The piano goes on with other notes at the same place. */
  const change = async () => {
    const mine = run;
    const { ctx, into } = way;
    mine.next?.end();
    const from = now() + CHANGE;
    const notes = notesOf();
    const lane = pianist.open(ctx, into[notes], song[notes], from);
    mine.next = lane;
    mine.notes = notes;
    lane.gain.value = 0;
    await lane.ready;
    if (run !== mine || mine.next !== lane) return;
    lane.begin(mine.time + from - mine.from);
    const at = Math.max(ctx.currentTime + 0.01, mine.time + from - mine.from);
    lane.gain.setValueAtTime(0, at);
    lane.gain.setTargetAtTime(1, at, SWITCH);
    mine.lane.end(at);
    mine.lane = lane;
    mine.next = null;
  };

  /** Call it inside a tap. */
  const play = () => {
    halt();
    const ctx = wakeSound();
    if (place >= song.length - NOTHING_LEFT) place = 0;
    onState(true);
    start(ctx); // when the sounds are here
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
    /** @param {'sheet'|'played'|'recording'} which */
    listenTo(which) {
      hear = which;
      levels();
      if (waiting && notesOf() !== 'sheet') play();
      else if (run && run.notes !== notesOf()) change();
    },
    /** Go to a place in the song; goes on playing from there. */
    seek(t) {
      const ctx = run?.ctx ?? (waiting && way?.ctx);
      halt();
      place = Math.min(Math.max(0, t), song.length);
      if (ctx) start(ctx);
      else onTime(place);
    },
    /**
     * A new sheet. For the same recording it goes on where it was.
     * @param {{notes:Played[], feet:{start:number, end:number}[], length:number}} sheet
     * @param {{notes:any[], pedal?:{start:number, end:number}[]}} heard
     * @param {{pcm:Float32Array, sr:number, tune?:number}} src
     */
    load(sheet, heard, { pcm, sr, tune }) {
      const same = song.pcm === pcm;
      const ctx = same && (run?.ctx ?? (waiting && way?.ctx));
      halt();
      if (!same) {
        sound = tone = null;
        way?.played.set(null, 0);
        pianist.forget();
        place = 0;
      }
      const length = Math.max(sheet.length, pcm.length / sr);
      const known = same && notesHeard === heard.notes;
      notesHeard = heard.notes;
      const played = known ? song.played : performanceOf(heardNotes(heard.notes, heard.pedal), tune);
      const level = same && song.level ? song.level : recordingLevel(pcm);
      song = { sheet: performanceOf(sheet), played, length, pcm, sr, level };
      if (ctx) start(ctx);
      else {
        pianist.expect(song.sheet, likelyRate());
        onState(false);
      }
      if (pcm.length && !known) {
        pianist.compare(played, { pcm, sr, gain: level }, (found) => {
          const better = tone !== null;
          tone = found;
          way?.played.set(tone, better ? BETTER : undefined);
        });
      }
      onTime(place);
    },
    clear() {
      pause();
      pianist.forget();
      song = nothing;
      sound = tone = notesHeard = null;
      way?.played.set(null, 0);
      place = 0;
    },
  };
}
