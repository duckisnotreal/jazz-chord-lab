// Hears where the beat is. A small network (beat-model.json and .bin) looks at every strike
// of the performance, with what comes before and after it, and says how likely it is on the
// beat and how long a beat is there. beatPath then draws the likeliest row of beats through
// all strikes, so a player who waits or hurries is followed, and one odd strike changes nothing.
import { clickOf } from './click.js';
import { createRecurrent } from './recurrent.js';

/** @typedef {import('../arrange/arrange.js').Note} Note */

const JOIN = 0.035; // seconds; notes this close are one strike
const LOW = 55; // MIDI; the left hand keeps the time
const LAGS = Float64Array.from({ length: 24 }, (_, i) => Math.exp(Math.log(0.2) + (i * Math.log(1.5 / 0.2)) / 23));
const NEAR = 0.06; // seconds; how exactly a strike answers another
/** Lengths of a beat the network tells apart, in seconds. */
export const PERIODS = Array.from({ length: 24 }, (_, i) => Math.exp(Math.log(0.25) + (i * Math.log(1.4 / 0.25)) / 23));
const OWN = 18; // numbers about the strike itself
export const INPUTS = OWN + 4 * LAGS.length + 2 * LAGS.length;

/** @param {Note[]} notes @returns {{t:Float64Array, rows:Float32Array}} the strikes, and what the network sees of each */
export function strikes(notes) {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const groups = [];
  for (const x of sorted) {
    if (groups.length && x.start - groups.at(-1)[0].start <= JOIN) groups.at(-1).push(x);
    else groups.push([x]);
  }
  const N = groups.length;
  const amps = sorted.map((x) => x.amp).sort((a, b) => a - b);
  const mid = (amps.length % 2 ? amps[amps.length >> 1] : (amps[amps.length / 2 - 1] + amps[amps.length / 2]) / 2) + 1e-3;
  const t = new Float64Array(N);
  const lo = new Float64Array(N);
  const hi = new Float64Array(N);
  const weight = new Float64Array(N);
  groups.forEach((g, i) => {
    let sum = 0;
    let w = 0;
    let amp = 0;
    lo[i] = Infinity;
    hi[i] = -Infinity;
    for (const x of g) {
      sum += x.start * (x.amp + 1e-3);
      w += x.amp + 1e-3;
      amp += x.amp;
      lo[i] = Math.min(lo[i], x.midi);
      hi[i] = Math.max(hi[i], x.midi);
    }
    t[i] = sum / w;
    weight[i] = Math.tanh(amp / mid / 2);
  });
  const lows = [...t.keys()].filter((i) => lo[i] < LOW);
  const tl = lows.map((i) => t[i]);
  const wl = lows.map((i) => weight[i]);
  const log = (x) => Math.log(Math.min(4, Math.max(0.03, x)));
  const gap = (i) => (i > 0 ? t[i] - t[i - 1] : 2);
  const next = (i) => (i < N - 1 ? t[i + 1] - t[i] : 2);

  // How strongly the piece was struck a given time before (side -1) or after (side 1) each strike.
  const answers = (times, w, side) => {
    const out = new Float32Array(N * LAGS.length);
    LAGS.forEach((lag, k) => {
      let j = 0;
      for (let i = 0; i < N; i++) {
        const x = t[i] + side * lag;
        while (j < times.length && times[j] < x) j++;
        let best = 0;
        for (let d = -2; d <= 1; d++) {
          const q = Math.min(times.length - 1, Math.max(0, j + d));
          if (q >= 0) best = Math.max(best, Math.max(0, 1 - Math.abs(times[q] - x) / NEAR) * w[q]);
        }
        out[i * LAGS.length + k] = best;
      }
    });
    return out;
  };
  const planes = [answers(t, weight, 1), answers(t, weight, -1), answers(tl, wl, 1), answers(tl, wl, -1)];
  // ... and on average over the whole piece.
  const usual = (plane, rows) => LAGS.map((_, k) => rows.reduce((s, i) => s + plane[i * LAGS.length + k], 0) / Math.max(1, rows.length));
  const whole = [...usual(planes[0], [...t.keys()]), ...usual(planes[2], lows)];

  const rows = new Float32Array(N * INPUTS);
  const seen = new Float64Array(12).fill(-Infinity); // when each pitch class was last struck
  let since = 0; // how many strikes of the left hand came before
  for (let i = 0; i < N; i++) {
    const g = groups[i];
    while (since < tl.length && tl[since] < t[i] - 1e-6) since++;
    let till = since;
    while (till < tl.length && tl[till] < t[i] + 1e-6) till++;
    const pcs = [...new Set(g.map((x) => x.midi % 12))];
    const fresh = pcs.filter((p) => seen[p] < t[i] - 1).length / pcs.length; // a new harmony
    for (const p of pcs) seen[p] = t[i];
    const amp = Math.max(...g.map((x) => x.amp));
    rows.set([
      log(gap(i)), log(next(i)), log((i > 0 ? gap(i - 1) : 2) + gap(i)), log((i < N - 1 ? next(i + 1) : 2) + next(i)),
      (lo[i] - 60) / 12, (hi[i] - 60) / 12, Math.log(g.length), amp / mid - 1, log(Math.max(...g.map((x) => x.end - x.start))),
      lo[i] < LOW ? 1 : 0, log(since ? t[i] - tl[since - 1] : 4), log(till < tl.length ? tl[till] - t[i] : 4), fresh,
      (lo[i] - lo[Math.max(0, i - 1)]) / 12, (lo[Math.min(N - 1, i + 1)] - lo[i]) / 12, (hi[i] - hi[Math.max(0, i - 1)]) / 12, (hi[Math.min(N - 1, i + 1)] - hi[i]) / 12, weight[i],
    ], i * INPUTS);
    planes.forEach((plane, k) => rows.set(plane.subarray(i * LAGS.length, (i + 1) * LAGS.length), i * INPUTS + OWN + k * LAGS.length));
    rows.set(whole, i * INPUTS + OWN + 4 * LAGS.length);
  }
  return { t, rows };
}

/** @param {{width:number, tensors:Record<string, Float32Array>}} model */
export function createBeatNet(model) {
  const OUT = 2 + PERIODS.length;
  const net = createRecurrent(model, INPUTS, OUT);
  return {
    /**
     * @param {Note[]} notes
     * @returns {{t:Float64Array, beat:Float32Array, bar:Float32Array, period:Float32Array}} for each strike: when,
     *   the log odds that it is on a beat and on the first beat of a bar, and the log chance of each of PERIODS
     */
    read(notes) {
      const { t, rows: seen } = strikes(notes);
      const n = t.length;
      const said = net(seen);
      const beat = new Float32Array(n);
      const bar = new Float32Array(n);
      const period = new Float32Array(n * PERIODS.length);
      for (let r = 0; r < n; r++) {
        const o = said.subarray(r * OUT, (r + 1) * OUT);
        beat[r] = o[0];
        bar[r] = o[1];
        const top = Math.max(...o.subarray(2));
        let sum = 0;
        for (let j = 2; j < OUT; j++) sum += Math.exp(o[j] - top);
        for (let j = 2; j < OUT; j++) period[r * PERIODS.length + j - 2] = Math.log(Math.exp(o[j] - top) / sum + 1e-4);
      }
      return { t, beat, bar, period };
    },
  };
}

const FRAME = 0.015; // seconds
const SHORT = 0.25; // the shortest and the longest beat, in seconds: 240 and 43 a minute
const LONG = 1.4;
const EMPTY = -1.2; // what a beat without a strike counts
const OFF = 0.012; // seconds; how exactly a beat lands on its strike
const REACH = 4; // frames around a strike in which it can be the beat
const SPREAD = 0.06; // how much a beat may differ from the one before (as a logarithm)
const JUMP = 0.16; // and never by more than this
// At the end of a piece players slow down much more, and the last chord waits.
const ENDING = 5; // s before the last strike
const SLOWER = 0.15; // SPREAD there, for a beat that is longer than the one before
const WAIT = 0.4; // JUMP there, for the same
const STAYS_SLOW = 0.05; // JUMP there, for a shorter one: who slows down does not hurry again
const LONGER = 1.6; // so much longer than usual a beat may be there
const PROOF = 3; // so much better the beats must fit then
const CHANGE = 0.3; // what any change costs: without it the beat slides over to the notes between the beats

/**
 * The likeliest row of beats through what the network says about each strike.
 * @param {{t:ArrayLike<number>, beat:ArrayLike<number>, period:ArrayLike<number>}} said from createBeatNet
 * @param {{short?:number, long?:number}} [opts] the shortest and the longest beat allowed, in seconds
 * @returns {{beats:number[], score:number}} score = how well they fit, to compare tempos of one song
 */
export function beatPath({ t, beat, period }, { short = SHORT, long = LONG, ending = false } = {}) {
  const N = t.length;
  if (!N) return { beats: [], score: 0 };
  const K = PERIODS.length;
  const first = t[0] - REACH * FRAME;
  const n = Math.ceil((t[N - 1] - first) / FRAME) + 2;
  const seen = new Float32Array(n).fill(EMPTY);
  const own = new Int32Array(n).fill(-1); // the strike a beat at this frame lands on
  for (let i = 0; i < N; i++) {
    const c = (t[i] - first) / FRAME;
    for (let f = Math.max(0, Math.floor(c - REACH)); f <= Math.min(n - 1, c + REACH); f++) {
      const v = beat[i] - 0.5 * (((f - c) * FRAME) / OFF) ** 2;
      if (v > seen[f]) [seen[f], own[f]] = [v, i];
    }
  }
  // The chance of each length of a beat, added up over time.
  const sums = PERIODS.map((_, c) => {
    const s = new Float32Array(n + 1);
    for (let f = 0, i = 0; f < n; f++) {
      while (i + 1 < N && t[i + 1] <= first + f * FRAME) i++;
      s[f + 1] = s[f] + FRAME * period[i * K + c];
    }
    return s;
  });
  const shortest = Math.max(1, Math.round(short / FRAME));
  const usually = Math.max(1, Math.round(long / FRAME) - shortest + 1); // lengths of a beat
  const D = ending ? Math.min(255, Math.max(usually, Math.round((long * LONGER) / FRAME) - shortest + 1)) : usually; // and at the end of the piece
  const endFrom = ending ? Math.floor((t[N - 1] - ENDING - first) / FRAME) : Infinity;
  const step = Math.log(PERIODS[1] / PERIODS[0]);
  const at = Array.from({ length: D }, (_, k) => Math.max(0, Math.min(K - 1.001, Math.log(((k + shortest) * FRAME) / PERIODS[0]) / step)));
  // Which lengths may follow each other and what that costs. One frame more or less is no change of tempo.
  const follow = (slower, wait, hurry) => {
    const from0 = new Int32Array(D);
    const cost = at.map((_, k) => {
      const out = [];
      for (let m = 0; m < D; m++) {
        const [a, b] = [k + shortest, m + shortest];
        const r = Math.abs(a - b) <= 1 ? 0 : Math.log(a > b ? (a - 1) / b : b / (a + 1));
        if (r > (a > b ? wait : hurry)) continue;
        if (!out.length) from0[k] = m;
        out.push((a === b ? 0 : CHANGE) + 0.5 * (r / (a > b ? slower : SPREAD)) ** 2);
      }
      return Float32Array.from(out);
    });
    return { from0, cost };
  };
  const [inside, atEnd] = [follow(SPREAD, JUMP, JUMP), ending ? follow(SLOWER, WAIT, STAYS_SLOW) : null];
  const lower = Int32Array.from(at, Math.floor);
  const share = Float64Array.from(at, (x) => x - Math.floor(x));
  const during = (k, a, b) => {
    const [p, q] = [sums[lower[k]], sums[lower[k] + 1]];
    return (1 - share[k]) * (p[b] - p[a]) + share[k] * (q[b] - q[a]);
  };
  const best = new Float32Array(n * D); // a beat at frame f, the next one k + shortest later
  const back = new Uint8Array(n * D);
  const now = new Float32Array(D);
  for (let f = 0; f < n; f++) {
    const { from0, cost } = f >= endFrom ? atEnd : inside;
    for (let k = 0; k < D; k++) {
      const g = f - k - shortest;
      now[k] = seen[f] + during(k, Math.max(0, g), f) + (g < 0 ? 0 : best[g * D + k]);
    }
    for (let k = 0; k < D; k++) {
      const c = cost[k];
      const m0 = from0[k];
      let top = -Infinity;
      let which = 0;
      for (let q = 0; q < c.length; q++) {
        const v = now[m0 + q] - c[q];
        if (v > top) {
          top = v;
          which = m0 + q;
        }
      }
      best[f * D + k] = k < usually || f >= endFrom ? top : -Infinity;
      back[f * D + k] = which;
    }
  }
  // Start from the end: the last beat is less than one beat before it.
  let [f, k, top] = [n - 1, 0, -Infinity];
  for (let k1 = 0; k1 < D; k1++) {
    for (let f1 = Math.max(0, n - 2 - k1 - shortest); f1 < n; f1++) {
      const v = best[f1 * D + k1] + during(k1, f1, n - 1);
      if (v > top) [f, k, top] = [f1, k1, v];
    }
  }
  const out = [];
  while (f >= 0) {
    out.unshift(own[f] >= 0 ? t[own[f]] : first + f * FRAME);
    k = back[f * D + k];
    f -= k + shortest;
  }
  return { beats: out, score: top };
}

const FEWEST = 24; // strikes; less is too little to hear a beat in
const EVEN = 1.07; // how much longer or shorter than usual a beat may be in an even row
const IN_TIME = 1.04; // playing in time: beats that are this close to the usual length
const MOST = 0.85; // for this share of the song
const ONE_SLIP = 5; // how much worse the even row may fit then
const WITHIN = 1.2; // a given tempo is met this closely
// Players slow down much more than they hurry. Where the given tempo is one the network hears itself in a part of
// the song, or half or twice it, a beat may get this much longer. For any other tempo that would open the door to
// the one it hears.
const SLOWING = 1.39;
const SAME = 1.1; // so close to it
const PART = 0.2; // of the beats
const ROLL = 0.5; // s: a last chord may be rolled so slowly
const FULL = 3; // notes
const RINGS = 0.8; // s
const ONE_BY_ONE = 0.12; // s between the notes of a rolled chord
const LAST = 3; // log odds
/** Where a player slows down, a full last chord that rings stands on a beat. @returns {Float32Array} the log odds of a beat, with that */
function toLastChord({ t, beat }, notes) {
  const end = notes.reduce((m, x) => Math.max(m, x.start), 0);
  let from = t.length - 1;
  while (from > 0 && end - t[from - 1] < ROLL && t[from] - t[from - 1] < ONE_BY_ONE) from--;
  const chord = notes.filter((x) => x.start >= t[from] - NEAR);
  const out = Float32Array.from(beat);
  if (chord.length >= FULL && chord.some((x) => x.end - x.start > RINGS)) out[from] += LAST;
  return out;
}
const said = new WeakMap(); // what the network said about a performance: arranging again asks again

/** The usual length of a beat. */
function usualGap(beats) {
  const gaps = beats.slice(1).map((x, i) => x - beats[i]).sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}

/**
 * Someone who plays in time: a nearly even row of beats is right when it fits the strikes about as well. The freest row
 * sometimes slides over to the notes between the beats, above all in swing. Where the time is free, it is the better one.
 * And that the player slows down at the end has to prove itself.
 */
function evenly(read, free, range) {
  const { beats, score } = free;
  const usual = usualGap(beats);
  const inTime = beats.filter((t, i) => i && Math.abs(Math.log((t - beats[i - 1]) / usual)) < Math.log(IN_TIME)).length > MOST * (beats.length - 1);
  const near = { short: usual / EVEN, long: usual * EVEN };
  const even = beatPath(read, near);
  const [row, its] = even.beats.length > 3 && even.score > score - (inTime ? ONE_SLIP : 0) ? [even, near] : [free, range];
  const slower = beatPath({ ...read, beat: read.toEnd }, { ...its, ending: true });
  return (slower.score > row.score + PROOF ? slower : row).beats;
}

/** What the network said about a part of a performance. @param {[number, number]} part from, to in seconds */
function partOf(read, part) {
  read.parts ??= new Map();
  if (!read.parts.has(part)) {
    const from = read.t.findIndex((t) => t >= part[0]);
    const to = read.t.findLastIndex((t) => t <= part[1]) + 1;
    const cut = (list, by = 1) => (from < 0 ? list.slice(0, 0) : list.slice(from * by, to * by));
    read.parts.set(part, { t: cut(read.t), beat: cut(read.beat), bar: cut(read.bar), toEnd: cut(read.toEnd), period: cut(read.period, PERIODS.length) });
  }
  return read.parts.get(part);
}

/** What the network says about a performance: it listens to it only once. */
function readOnce(notes, net, of) {
  if (!said.has(of)) {
    const read = net.read(notes);
    read.toEnd = toLastChord(read, notes);
    said.set(of, read);
  }
  return said.get(of);
}

/** How well a row of even beats fits what the network says, for each second. */
function fitOf({ t, beat, period }, beats, gap) {
  const N = t.length;
  const K = PERIODS.length;
  let sum = 0;
  let i = 0;
  for (const b of beats) {
    while (i + 1 < N && Math.abs(t[i + 1] - b) <= Math.abs(t[i] - b)) i++;
    sum += Math.max(EMPTY, beat[i] - 0.5 * ((t[i] - b) / LOOSE) ** 2);
  }
  const c = Math.max(0, Math.min(K - 1.001, Math.log(gap / PERIODS[0]) / Math.log(PERIODS[1] / PERIODS[0])));
  const [low, share] = [Math.floor(c), c - Math.floor(c)];
  for (let s = 0; s + 1 < N; s++) sum += (t[s + 1] - t[s]) * ((1 - share) * period[s * K + low] + share * period[s * K + low + 1]);
  return sum / Math.max(1, t[N - 1] - t[0]);
}

const LOOSE = 0.025; // s: so far beside the click a strike may be
const NEAR_TEMPO = 1.06;

/**
 * The beats of a recording that was made to a click: some of the lines of its grid. The network says which.
 * @param {Note[]} notes
 * @param {ReturnType<typeof createBeatNet>} net
 * @param {{of?:object}} [opts] of = the performance the notes come from
 * @returns {{heard:{bpm:number, beats:number[], fit:number}, at:(bpm:number)=>{bpm:number, beats:number[], fit:number}|null}|null}
 *   heard: the best row; at: the best one at a tempo; null when nobody clicked
 */
export function steadyBeats(notes, net, { of = notes } = {}) {
  const read = readOnce(notes, net, of);
  const click = clickOf(read.t);
  if (!click) return null;
  const from = notes.reduce((s, x) => Math.min(s, x.start), Infinity) - NEAR;
  const last = notes.reduce((s, x) => Math.max(s, x.end), 0);
  const rows = new Map(); // lines from one beat to the next -> the best row
  for (let lines = Math.max(1, Math.ceil(SHORT / click.gap)); lines * click.gap <= LONG; lines++) {
    const gap = lines * click.gap;
    for (let k = 0; k < lines; k++) {
      let b = click.first + k * click.gap;
      b += Math.ceil((from - b) / gap) * gap;
      const beats = [];
      for (; b < last; b += gap) beats.push(Math.round(b * 1e6) / 1e6);
      const fit = fitOf(read, beats, gap);
      if (!(rows.get(lines)?.fit >= fit)) rows.set(lines, { bpm: 60 / gap, beats, fit });
    }
  }
  const all = [...rows.values()];
  if (!all.length) return null;
  const off = (row, bpm) => Math.abs(Math.log(row.bpm / bpm));
  return {
    heard: all.reduce((a, b) => (b.fit > a.fit ? b : a)),
    at: (bpm) => all.filter((x) => off(x, bpm) < Math.log(NEAR_TEMPO)).sort((a, b) => off(a, bpm) - off(b, bpm))[0] ?? null,
  };
}

/**
 * The beats of a performance as the network hears them, or null where there is too little to go by.
 * @param {Note[]} notes
 * @param {ReturnType<typeof createBeatNet>} net
 * @param {{bpm?:number, of?:object, part?:[number, number]}} [opts] bpm = the tempo, when it is known; of = the
 *   performance the notes come from: the network listens to it only once; part = only from here to there (seconds)
 * @returns {{bpm:number, beats:number[], fit:number}|null} bpm = the usual tempo of these beats, fit = how well they
 *   fit, for each second of music
 */
export function hearBeats(notes, net, { bpm, of = notes, part } = {}) {
  let read = readOnce(notes, net, of);
  if (part) read = partOf(read, part);
  if (read.t.length < FEWEST) return null;
  read.free ??= beatPath(read); // at the tempo it hears itself
  let row = read.free;
  let range = {};
  if (bpm) {
    const same = (gap) => [1 / 2, 1, 2].some((by) => Math.abs(Math.log((gap * bpm * by) / 60)) < Math.log(SAME));
    const related = row.beats.filter((t, i) => i && same(t - row.beats[i - 1])).length > PART * row.beats.length;
    range = { short: 60 / bpm / WITHIN, long: (60 / bpm) * (related ? SLOWING : WITHIN) };
    row = beatPath(read, range);
  }
  if (row.beats.length < 4) return null;
  const beats = [...evenly(read, row, range)];
  const usual = usualGap(beats);
  const [first, last] = part ?? [notes.reduce((s, x) => Math.min(s, x.start), Infinity), notes.reduce((s, x) => Math.max(s, x.end), 0)];
  while (beats[0] - first > NEAR) beats.unshift(beats[0] - usual);
  while (beats.at(-1) + usual < last) beats.push(beats.at(-1) + usual);
  return { bpm: 60 / usual, beats: beats.map((x) => Math.round(x * 1e6) / 1e6), fit: row.score / Math.max(1, read.t.at(-1) - read.t[0]) };
}

/**
 * What the network says about beat 1, after hearBeats: for a time the log odds that a bar starts there, or null
 * where nothing is struck.
 * @param {object} of the performance
 */
export function barsSaid(of) {
  const { t, bar } = said.get(of);
  return (at) => {
    let lo = 0;
    let hi = t.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (t[mid] < at - NEAR) lo = mid + 1;
      else hi = mid;
    }
    let best = null;
    for (let i = lo; i < t.length && t[i] <= at + NEAR; i++) if (best === null || Math.abs(t[i] - at) < Math.abs(t[best] - at)) best = i;
    return best === null || Math.abs(t[best] - at) > NEAR ? null : bar[best];
  };
}

// Fast or slow is often a matter of taste to the network, while the chords tell it (tempo-choice.js).
// But a tempo the network hears clearly less in the strikes needs more than that.
const CLEARLY = 1; // fit; less than this below the best is no argument
const DOUBT = 0.3; // what each point beyond it counts for

/**
 * The beats at the tempo that both the strikes and the chords speak for.
 * @param {{bpm:number, beats:number[], fit:number}} heard from hearBeats, without a given tempo
 * @param {{bpm:number, score:number}[]} tempos what the chords say, from weighTempos
 * @param {(bpm:number)=>{bpm:number, beats:number[], fit:number}|null} at hearBeats at another tempo
 */
export function settleTempo(heard, tempos, at) {
  let best = { ...heard, score: -Infinity };
  for (const { bpm, score } of tempos) {
    const x = bpm === heard.bpm ? heard : at(bpm);
    if (!x) continue;
    const s = score - DOUBT * Math.max(0, heard.fit - x.fit - CLEARLY);
    if (s > best.score) best = { ...x, score: s };
  }
  return best;
}
