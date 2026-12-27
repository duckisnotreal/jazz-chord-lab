// Plays the written sheet, the performance that was heard and the recording side by side (browser), on one clock:
// switching between them stays at the same place in the song, so the ear can compare.
import { DIVISIONS, engrave } from '../export/engrave.js';
import { graceStrikes } from '../export/hand-voices.js';
import { bassLineOf, createBassist } from './bassist.js';
import { asPlayed, feetOf, pedalFrom, ringing, touches } from './grand.js';
import { createOriginal } from './original.js';
import { createPianist } from './pianist.js';
import { createLimiter } from './room.js';
import { likelyRate, wakeSound } from './sound.js';
import { createTone } from './tone.js';

/** @typedef {{start:number, end:number, until:number, midi:number, amp:number}} Played until = when the string is quiet: the foot holds it after the key */

const LEVEL = 0.6; // of the piano
const EVERY = 50; // ms
const START = 0.08; // s
const SWITCH = 0.02; // s, how fast one fades into the other
const BLEND = 0.05; // s, the same for the uploaded file and what is kept of it
const QUIET = 0.15; // s: by then it has faded out
const CHANGE = 0.25; // s ahead that the other notes begin
const THERE = 0.05; // s of sound that must be ready before something is heard
const BEHIND = 3; // s: a piano that is so late starts anew where the music is
const OFTEN = 200; // ms: an arrow key that is held moves the slider sooner than that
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
 * @returns {{notes:Played[], bars:number[], perBar:number, length:number, feet:{start:number, end:number}[]}} bars = when each bar starts, in
 *   seconds; perBar = beats; feet = when the pedal is down
 */
export function sheetNotes(arr) {
  const { voices, measures, measure, swing, seconds } = engrave(arr);
  const perBar = measure / DIVISIONS;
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
  return { notes: ringing(notes, { chords: arr.chords, bars, pedal }), bars, perBar, length, feet: feetOf({ chords: arr.chords, bars, pedal }, length) };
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
 * @param {{onTime:(t:number)=>void, onState:(playing:boolean)=>void, onWait?:(waiting:boolean)=>void}} on onTime gets the place
 *   in the song, in seconds; onWait: whether what was chosen is still on its way
 */
export function createSheetPlayer({ onTime, onState, onWait = () => {} }) {
  /** @typedef {import('./pianist.js').Performance} Performance */
  /** @type {{sheet:Performance|null, played:Performance|null, own:Performance|null, length:number, pcm:Float32Array|null, sr:number, level:number}} own: what was played, in the key of the
   *   recording; level: how loud the recording is played */
  const nothing = { sheet: null, played: null, own: null, length: 0, pcm: null, sr: 0, level: 1 };
  let song = nothing;
  let sound = null; // the recording as an AudioBuffer, made when it is first played
  let hear = 'sheet'; // what was chosen
  let notes = 'sheet'; // which notes the piano plays; it goes on with them, unheard, under the recording
  let place = 0; // s, while nothing plays
  let run = null; // what plays: {lane: the piano, next: the piano with other notes, on its way, last: the one before, ...}
  let turn = 0; // raised by every start and stop
  let waiting = null; // play was asked for, nothing is heard yet: {notes, ctx, end}
  let sought = 0; // when the place was last changed, ms
  let told = false;
  let notesHeard = null; // what the performance was made from
  let notesMoved = null; // the same notes in the key of the sheet
  let tone = null; // what makes the piano sound like the one in the recording: for the heard performance
  let original = null; // the uploaded file, when there is one
  const pianist = createPianist();
  const bassist = createBassist();

  const now = () => (run ? Math.max(run.from, run.from + run.ctx.currentTime - run.time) : place);
  const tellWait = (on) => on !== told && onWait((told = on));

  let quiet = 0;
  /** The uploaded file gets going beside the music, unheard. The first time inside a tap. */
  const bringFile = () => {
    if (!original) return;
    clearTimeout(quiet);
    original.start(run.ctx, way.heard.recording, now());
    run.direct = false;
  };
  const leaveFile = () => {
    if (run.direct === undefined) return;
    const at = run.ctx.currentTime;
    original.gain.setTargetAtTime(0, at, SWITCH);
    way.kept.gain.setTargetAtTime(1, at + QUIET, SWITCH);
    run.direct = undefined;
    quiet = setTimeout(original.stop, 1000 * QUIET);
  };

  const halt = () => {
    turn++;
    waiting?.end();
    waiting = null;
    if (!run) return;
    place = now();
    clearInterval(run.timer);
    const { ctx, sources, recording } = run;
    for (const lane of [run.lane, run.next, run.last]) lane?.end();
    recording.gain.setTargetAtTime(0, ctx.currentTime, SWITCH);
    leaveFile();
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
    for (const name in heard) {
      heard[name].gain.value = 0;
      heard[name].connect(limiter);
    }
    const played = createTone(ctx, heard.piano);
    played.set(tone, 0);
    const kept = ctx.createGain(); // the recording that the page keeps: quiet while the file itself is heard
    kept.connect(heard.recording);
    way = { ctx, heard, kept, into: { sheet: heard.piano, played: played.input }, played, now: '' };
    return way;
  };
  /** The piano or the recording comes out of the speakers. */
  const letHear = (name, at = way.ctx.currentTime) => {
    if (way.now === name) return;
    way.now = name;
    for (const [which, { gain }] of Object.entries(way.heard)) {
      gain.cancelScheduledValues(way.ctx.currentTime);
      gain.setTargetAtTime(which === name ? 1 : 0, at, SWITCH);
    }
  };

  /** A piano gets ready to play the song from here. */
  const open = (ctx, from) => {
    const way = wayOut(ctx);
    // The tone that makes the piano sound like the one in the recording is not for a bass.
    const lane = song.by === 'bass' ? bassist.open(ctx, way.into.sheet, song[notes], from) : pianist.open(ctx, way.into[notes], song[notes], from);
    return Object.assign(lane, { notes, ctx });
  };

  /** Another piano gets ready, and goes on where the music is by then. What plays now plays until then. */
  const join = async () => {
    const mine = run;
    const { ctx } = mine;
    mine.next?.end();
    const from = now() + CHANGE;
    const lane = (mine.next = open(ctx, from));
    lane.unheard = hear === 'recording';
    lane.gain.value = 0;
    await lane.ready;
    const off = () => run !== mine || mine.next !== lane;
    if (off()) return;
    const begins = mine.time + from - mine.from;
    lane.begin(begins);
    // On a slow device its first blocks may be over already: it has to catch up first.
    while (!lane.done && lane.reaches < ctx.currentTime + THERE) {
      await new Promise((resolve) => setTimeout(resolve, EVERY));
      if (off()) return;
    }
    const at = Math.max(ctx.currentTime + 0.01, begins);
    lane.gain.setValueAtTime(0, at);
    lane.gain.setTargetAtTime(1, at, SWITCH);
    mine.lane?.end(at);
    [mine.last, mine.lane, mine.next] = [mine.lane, lane, null];
    if (hear !== 'recording') letHear('piano', at);
  };

  /** What was chosen is heard as soon as it is there; until then the other goes on. */
  const settle = () => {
    const { lane, next, ctx } = run;
    for (const x of [lane, next]) if (x) x.unheard = hear === 'recording';
    const right = lane?.notes === notes && (lane.done || lane.reaches > ctx.currentTime - BEHIND);
    if (right && next) {
      next.end(); // changed again
      run.next = null;
    } else if (!right && next?.notes !== notes) join();
    if (hear === 'recording') letHear('recording');
    else if (lane?.notes === notes && (lane.done || lane.reaches > ctx.currentTime + THERE)) letHear('piano');
    tellWait(hear !== 'recording' && (run.lane?.notes !== notes || way.now !== 'piano'));
  };

  /** The file itself is heard instead of what the page keeps of it, as long as it is in time. */
  const prefer = () => {
    const direct = original.follow(now());
    if (direct === run.direct) return;
    run.direct = direct;
    const at = run.ctx.currentTime;
    original.gain.setTargetAtTime(direct ? song.level : 0, at, BLEND);
    way.kept.gain.setTargetAtTime(direct ? 0 : 1, at, BLEND);
  };

  const tick = () => {
    run.lane?.pump();
    run.next?.pump();
    settle();
    if (run.direct !== undefined) {
      if (hear === 'recording' || way.now === 'recording') prefer();
      else leaveFile();
    }
    const t = now();
    if (t > song.length + AFTER) {
      halt();
      place = 0;
      tellWait(false);
      onState(false);
      return onTime(0);
    }
    onTime(Math.min(t, song.length));
  };

  /** The recording from here, beside the piano. */
  const record = ({ ctx, recording, from, time, sources }) => {
    if (!song.pcm?.length) return;
    if (!sound) {
      sound = ctx.createBuffer(1, song.pcm.length, song.sr);
      sound.copyToChannel(song.pcm, 0);
    }
    if (from >= sound.duration) return;
    const source = ctx.createBufferSource();
    const level = ctx.createGain();
    level.gain.value = song.level;
    source.buffer = sound;
    source.connect(level).connect(recording);
    source.start(time, from);
    source.begins = time;
    sources.add(source);
  };

  /** Play from here, as soon as there is sound. The recording waits for nothing: the piano joins it. */
  const start = async (ctx) => {
    const mine = turn;
    const { heard } = wayOut(ctx);
    const from = place;
    let lane = null;
    if (hear !== 'recording') {
      lane = waiting = open(ctx, from);
      tellWait(true);
      const hurry = setInterval(lane.pump, EVERY);
      await lane.ready;
      clearInterval(hurry);
      if (mine !== turn) return;
    }
    waiting = null;
    const recording = ctx.createGain();
    recording.connect(way.kept);
    run = { ctx, lane, next: null, last: null, recording, from, time: ctx.currentTime + START, sources: new Set(), timer: 0, direct: undefined };
    lane?.begin(run.time);
    record(run);
    if (hear === 'recording') bringFile();
    letHear(lane ? 'piano' : 'recording');
    run.timer = setInterval(tick, EVERY);
    tick();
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
    tellWait(false);
    onState(false);
  };

  return {
    play,
    pause,
    /**
     * Somebody else plays on the same piano: this player stops. Call it inside a tap.
     * @returns {{ctx:AudioContext, out:AudioNode, open:(performance:Performance)=>any}} open: a piano that gets ready to play
     */
    stage() {
      pause();
      const ctx = wakeSound();
      const { into } = wayOut(ctx);
      letHear('piano');
      return { ctx, out: into.sheet, open: (performance) => pianist.open(ctx, into.sheet, performance, 0) };
    },
    /** The page is there: what playing needs may come before anything big does. */
    prepare: pianist.prepare,
    get playing() {
      return Boolean(run);
    },
    get time() {
      return now();
    },
    /** @param {'sheet'|'played'|'recording'} which */
    listenTo(which) {
      hear = which;
      if (which !== 'recording') notes = which;
      else if (run) bringFile();
      if (run) settle();
      else if (waiting && (which === 'recording' || waiting.notes !== notes)) play();
    },
    /** Go to a place in the song; goes on playing from there. */
    seek(t) {
      const ctx = (run ?? waiting)?.ctx;
      const again = Date.now() - sought < OFTEN;
      sought = Date.now();
      halt();
      place = Math.min(Math.max(0, t), song.length);
      if (ctx && again) { // when the key is let go
        const timer = setTimeout(() => start(ctx), OFTEN);
        waiting = { notes, ctx, end: () => clearTimeout(timer) };
      } else if (ctx) start(ctx);
      onTime(place);
    },
    /**
     * A new sheet. For the same recording it goes on where it was.
     * @param {{notes:Played[], feet:{start:number, end:number}[], length:number}} sheet
     * @param {{notes:any[], moved?:any[], pedal?:{start:number, end:number}[], by?:'bass'|'singer'}} heard moved: the notes in the key of the sheet, when that is another one;
     *   by: whose they are, when not the pianist's; a singer's are played on the piano
     * @param {{pcm:Float32Array, sr:number, tune?:number}} src
     * @param {Blob|null} [file] the recording as it was uploaded
     */
    load(sheet, heard, { pcm, sr, tune }, file = null) {
      const same = song.pcm === pcm;
      const ctx = same && (run ?? waiting)?.ctx;
      halt();
      if (!same) {
        sound = tone = null;
        way?.played.set(null, 0);
        pianist.forget();
        original?.end();
        original = file && pcm.length ? createOriginal(file) : null;
        place = 0;
      }
      const length = Math.max(sheet.length, pcm.length / sr);
      if (heard.by === 'bass') {
        const own = bassLineOf(heard.notes, tune);
        const moved = heard.moved ?? heard.notes;
        song = { by: 'bass', sheet: bassLineOf(sheet.notes), played: moved === heard.notes ? own : bassLineOf(moved), own, length, pcm, sr, level: same && song.level ? song.level : recordingLevel(pcm) };
        if (ctx) start(ctx);
        else onState(false);
        onTime(place);
        return;
      }
      const known = same && notesHeard === heard.notes;
      notesHeard = heard.notes;
      const own = known && !song.by ? song.own : performanceOf(heardNotes(heard.notes, heard.pedal), tune);
      const moved = heard.moved ?? heard.notes;
      const played = moved === heard.notes ? own : known && !song.by && moved === notesMoved ? song.played : performanceOf(heardNotes(moved, heard.pedal)); // no recording in this key to be in tune with
      notesMoved = moved;
      const level = same && song.level ? song.level : recordingLevel(pcm);
      song = { sheet: performanceOf(sheet), played, own, length, pcm, sr, level };
      if (ctx) start(ctx);
      else {
        pianist.expect(song[notes], likelyRate());
        onState(false);
      }
      if (pcm.length && !known && !heard.by) { // a singer sounds like no piano
        pianist.compare(own, { pcm, sr, gain: level }, (found) => {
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
      original?.end();
      original = null;
      song = nothing;
      sound = tone = notesHeard = notesMoved = null;
      way?.played.set(null, 0);
      place = 0;
    },
  };
}
