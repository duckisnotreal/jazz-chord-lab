// Plays a part of a piece round after round on the piano of the page (browser): a bar is counted in, then one round follows the
// other in time.
import { performanceOf } from '../audio/sheet-player.js';
import { speakerDelay } from '../audio/sound.js';

/** @typedef {ReturnType<typeof import('./parts.js').roundOf>} Round */
/** @typedef {{round:Round, start:number, speed:number, perBar:number, click:boolean}} Turn start: of the part, s in the song */

const EVERY = 40; // ms
const SOON = 0.12; // s from the last sound that was needed to the first click
const AHEAD = 3.6; // s before a round ends that the next one gets ready, and is seen coming
const CLICKS = 0.3; // s ahead that clicks are given to the audio clock
const LETS_GO = 0.5; // s that a round may ring on into the next

/** A short knock, higher on beat 1. */
function click(ctx, out, at, first) {
  const tone = ctx.createOscillator();
  const gain = ctx.createGain();
  tone.frequency.value = first ? 1760 : 1175;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(first ? 0.22 : 0.13, at + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0005, at + 0.05);
  tone.connect(gain).connect(out);
  tone.start(at);
  tone.stop(at + 0.06);
  return tone;
}

/**
 * @param {() => {ctx:AudioContext, out:AudioNode, open:(performance:any)=>any}} stage see createSheetPlayer
 * @param {{onTime:(t:number|null)=>void, onRound:(k:number)=>void}} on onTime: the place in the song, null while it is counted in;
 *   onRound: a round begins, 0 is the first
 */
export function createPracticePlayer(stage, { onTime, onRound }) {
  let run = null;
  let turn = 0;

  const stop = () => {
    turn++;
    if (!run) return;
    clearInterval(run.timer);
    for (const x of [run.now, run.next, run.last]) x?.lane.end();
    for (const tone of run.clicks) tone.stop();
    run = null;
  };

  /** A round on the audio clock. @param {Turn} what @param {number} at when it begins */
  const ready = (on, what, at) => ({ ...what, at, ends: at + what.round.seconds, lane: on.open(performanceOf(what.round)), beat: 0 });

  const giveClicks = (x) => {
    const { ctx, out } = run.on;
    const { beats } = x.round;
    for (; x.beat < beats.length && x.at + beats[x.beat] < ctx.currentTime + CLICKS; x.beat++) {
      const at = x.at + beats[x.beat];
      if (!x.click || at < ctx.currentTime) continue;
      const tone = click(ctx, out, at, x.beat % x.perBar === 0);
      run.clicks.add(tone);
      tone.onended = () => run?.clicks.delete(tone);
    }
  };

  const tick = () => {
    const mine = run;
    const { ctx } = mine.on;
    for (const x of [mine.now, mine.next]) x?.lane.pump();
    if (!mine.next && ctx.currentTime > mine.now.ends - AHEAD) {
      const next = (mine.next = ready(mine.on, mine.make(mine.k + 1), mine.now.ends));
      next.lane.ready.then(() => run === mine && next.lane.begin(next.at));
    }
    for (const x of [mine.now, mine.next]) if (x) giveClicks(x);
    if (ctx.currentTime >= mine.now.ends) {
      mine.last?.lane.end();
      mine.now.lane.end(ctx.currentTime + LETS_GO);
      [mine.last, mine.now, mine.next] = [mine.now, mine.next, null];
      mine.k++;
      onRound(mine.k);
    }
    const t = ctx.currentTime - speakerDelay() - mine.now.at;
    onTime(t < 0 && mine.k === 0 ? null : mine.now.start + Math.max(0, t) * mine.now.speed);
  };

  return {
    /**
     * Call it inside a tap.
     * @param {(k:number)=>Turn} make what round k is like
     */
    async start(make) {
      stop();
      const mine = turn;
      const on = stage();
      const first = make(0);
      const { beats, seconds } = first.round;
      const beat = (beats[1] ?? seconds) - beats[0];
      const now = ready(on, first, Infinity);
      const hurry = setInterval(now.lane.pump, EVERY);
      await now.lane.ready;
      clearInterval(hurry);
      if (mine !== turn) return now.lane.end();
      const from = on.ctx.currentTime + SOON;
      now.at = from + first.perBar * beat;
      now.ends = now.at + seconds;
      now.lane.begin(now.at);
      run = { on, make, k: 0, now, next: null, last: null, clicks: new Set(), timer: 0 };
      for (let i = 0; i < first.perBar; i++) run.clicks.add(click(on.ctx, on.out, from + i * beat, i === 0));
      run.timer = setInterval(tick, EVERY);
      onRound(0);
      tick();
    },
    stop,
    get playing() {
      return Boolean(run);
    },
    /** What is heard at this moment and comes next: the rounds, when each begins, and now. null when nothing plays. */
    get view() {
      if (!run) return null;
      const { on, now, next } = run;
      const t = on.ctx.currentTime - speakerDelay() - now.at;
      return { t, rounds: [{ fall: now.round, from: 0 }, ...(next ? [{ fall: next.round, from: now.ends - now.at }] : [])], beat: (now.round.beats[1] ?? now.round.seconds) - now.round.beats[0], counting: run.k === 0 && t < 0 };
    },
  };
}
