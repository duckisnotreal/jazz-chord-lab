// Plays what a mixer gives, piece by piece, so that a slider is heard at once. The pieces overlap a little and slide into each other:
// so nothing cracks, whatever rate the loudspeakers run at and whatever was changed in between.
import { speakerDelay, wakeSound } from '../audio/sound.js';

const PIECE = 0.25; // s
const AHEAD = 0.5; // s that are always ready
const AHEAD_UNSEEN = 3; // s: in a tab that nobody sees, timers come only once a second
const SLIDE = 0.01; // s from one piece to the next
const SOON = 0.03; // s until a change is heard
const TICK = 60; // ms
const OFF = 0.3; // s that the picture may be away before it jumps
const NEAR = 0.03; // s that nobody sees

/**
 * @param {{onTime:(t:number)=>void, onEnd:()=>void, film?:()=>{video:HTMLVideoElement, late:number}|null}} on onTime: s from the start, many times a
 *   second; film: the picture to keep in step, and how long after it the sound begins
 */
export function createPlayer({ onTime, onEnd, film = () => null }) {
  let source = null;
  let run = null; // {ctx, out, from, at, next, tail}: from, in samples, is heard at the time `at`
  let rest = 0; // samples: where it stands while it is silent
  let timer = 0;

  const here = (delay = 0) => (run ? Math.max(run.from, run.from + (run.ctx.currentTime - delay - run.at) * source.rate) : rest);

  function fill() {
    const { ctx, out } = run;
    const { rate, length } = source;
    const piece = Math.round(PIECE * rate);
    const slide = Math.round(SLIDE * rate);
    const ahead = document.hidden ? AHEAD_UNSEEN : AHEAD;
    while (run.next < length && run.at + (run.next - run.from) / rate < ctx.currentTime + ahead) {
      const fresh = source.pull(run.next, piece);
      const buffer = ctx.createBuffer(fresh.length, slide + piece, rate);
      const tail = fresh.map((x, c) => {
        const data = buffer.getChannelData(c);
        if (run.tail) data.set(run.tail[c]);
        data.set(x, slide);
        for (let i = 0; i < slide; i++) {
          data[i] *= (i + 0.5) / slide;
          data[slide + piece - 1 - i] *= (i + 0.5) / slide;
        }
        return x.slice(piece - slide);
      });
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(out);
      // The first piece has nothing before it: its beginning would be silence that comes too early.
      const when = run.at + (run.next - run.from) / rate - SLIDE;
      node.start(Math.max(when, 0), when < 0 ? -when : 0);
      run.tail = tail;
      run.next += piece;
    }
  }

  function begin(from) {
    const ctx = wakeSound();
    const out = ctx.createGain();
    const at = ctx.currentTime + SOON;
    out.gain.setValueAtTime(0, at - SLIDE);
    out.gain.linearRampToValueAtTime(1, at);
    out.connect(ctx.destination);
    run = { ctx, out, from, at, next: from, tail: null };
    fill();
  }
  function end() {
    if (!run) return;
    const { ctx, out } = run;
    const at = ctx.currentTime + SOON;
    out.gain.cancelScheduledValues(0);
    out.gain.setValueAtTime(1, at - SLIDE);
    out.gain.linearRampToValueAtTime(0, at);
    setTimeout(() => out.disconnect(), 1000 * (SOON + 2 * SLIDE) + 50);
    run = null;
  }

  function picture() {
    const now = film();
    if (!now) return;
    const { video, late } = now;
    const should = (run ? here(speakerDelay()) : rest) / (source?.rate ?? 1) + late;
    const away = video.currentTime - should;
    if (!run) {
      video.pause();
      if (Math.abs(away) > NEAR) video.currentTime = should;
      return;
    }
    if (video.paused && !video.ended) video.play().catch(() => {});
    if (Math.abs(away) > OFF && !video.seeking) {
      video.currentTime = should;
      video.playbackRate = 1;
    } else video.playbackRate = Math.abs(away) < NEAR ? 1 : 1 - Math.max(-0.1, Math.min(0.1, away));
  }

  function tick() {
    if (!run) return;
    if (here(speakerDelay()) >= source.length) {
      player.pause();
      rest = 0;
      picture();
      onTime(0);
      onEnd();
      return;
    }
    fill();
    picture();
    onTime(here(speakerDelay()) / source.rate);
  }

  const player = {
    get playing() {
      return !!run;
    },
    /** What is played from now on; while it plays, the change is heard at once, at the same place. @param {import('./encode.js').Source|null} next */
    use(next) {
      const at = Math.round(here() + (run ? SOON * source.rate : 0));
      const was = !!run;
      end();
      source = next;
      rest = source ? Math.min(at, source.length) : 0;
      if (was && source) begin(rest);
    },
    /** The sliders of the mixer were moved. */
    changed() {
      if (run) player.use(source);
    },
    /** Call it inside a tap. */
    play() {
      if (!source || run) return;
      if (rest >= source.length) rest = 0;
      begin(rest);
      picture();
      timer = setInterval(tick, TICK);
    },
    pause() {
      if (!run) return;
      rest = Math.min(source.length, Math.round(here(speakerDelay())));
      end();
      clearInterval(timer);
      picture();
    },
    /** @param {number} t s */
    seek(t) {
      if (!source) return;
      const at = Math.max(0, Math.min(source.length, Math.round(t * source.rate)));
      const was = !!run;
      if (was) end();
      rest = at;
      if (was) begin(at);
      picture();
      onTime(at / source.rate);
    },
  };
  return player;
}
