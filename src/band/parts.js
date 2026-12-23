// Arranging chords for a small jazz band: who plays what. Every part is a list
// of events on the grid of the score (DIVISIONS per quarter note), written
// straight; swing is played, not written.
import { DIVISIONS as Q } from '../export/engrave.js';
import { keyIn } from '../export/musicxml.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { voiceChords } from '../music/jazzier.js';
import { pc } from '../music/theory.js';

/** @typedef {{startDiv:number, durDiv:number, notes:{midi:number, amp:number}[], only?:'end'|'more'}} Event only: see arrangeRounds */
/** @typedef {{symbol:string, start:number, len:number}} BandChord start and len in divisions */
/** @typedef {{chords:BandChord[], per:number, total:number, bpm:number, key:any, keys?:{div:number, key:any}[], melody?:Event[]}} Song per = beats in a bar; keys = where it moves to another key */

const E = Q / 2; // an eighth note

export const STYLES = [
  { id: 'swing', name: 'Swing', bpm: 140, per: 4, swing: true },
  { id: 'bossa', name: 'Bossa nova', bpm: 128, per: 4, swing: false },
  { id: 'ballad', name: 'Ballad', bpm: 68, per: 4, swing: true },
  { id: 'waltz', name: 'Jazz waltz', bpm: 150, per: 3, swing: true },
];

/** In score order. low, high: the comfortable range. */
export const PLAYERS = [
  { id: 'trumpet', name: 'Trumpet', low: 58, high: 79 },
  { id: 'sax', name: 'Saxophone', low: 50, high: 74 },
  { id: 'strings', name: 'Strings', low: 57, high: 81 },
  { id: 'piano', name: 'Piano', low: 48, high: 81 },
  { id: 'bass', name: 'Bass', low: 28, high: 52 },
  { id: 'drums', name: 'Drums', low: 0, high: 127 },
];
const range = Object.fromEntries(PLAYERS.map((p) => [p.id, p]));

/** General MIDI drum notes. */
export const DRUM = { kick: 36, rim: 37, snare: 38, hat: 42, pedal: 44, crash: 49, ride: 51 };

/** A repeatable stream of random numbers, 0..1: the same seed gives the same band. */
export function random(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const event = (startDiv, durDiv, midis, amp) => ({ startDiv, durDiv, notes: midis.map((midi) => ({ midi, amp })) });
const from = (random01, list) => list[Math.floor(random01() * list.length)];

/** The note of pitch class `p` nearest to `near`, inside the range. */
function nearest(p, near, { low, high }) {
  let best = null;
  for (let m = low; m <= high; m++) if (pc(m) === p && (best === null || Math.abs(m - near) < Math.abs(best - near))) best = m;
  return best;
}

/** What a player needs to know about a chord. */
function inside(symbol) {
  const { root, quality, bass } = parseSymbol(symbol);
  const tones = chordTones(symbol.replace(/\/.*/, ''));
  const has = (...steps) => steps.map((i) => pc(root + i)).find((p) => tones.includes(p));
  const third = has(4) ?? has(3) ?? has(5) ?? has(2) ?? root;
  const fifth = has(7) ?? has(6) ?? has(8) ?? root;
  const seventh = has(10) ?? has(11) ?? (/dim7/.test(quality) || /6/.test(quality) ? has(9) : undefined);
  const colour = has(2) ?? has(1) ?? has(9) ?? undefined;
  const second = has(7) ?? has(6) ?? bass ?? root; // what a two-beat bass goes to: a sharp fifth would sound like another chord
  return { root, bass: bass ?? root, tones, third, fifth, seventh, colour, second };
}

/** The key a chord is in. */
const keyFor = ({ key, keys }, chord) => (keys?.length ? keyIn(keys, chord.start) : key);

/** The scale of the key, bent to fit the chord: every chord tone replaces its neighbour. */
function scaleFor(symbol, key) {
  const steps = key.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const { tones } = inside(symbol);
  const scale = new Set(steps.map((s) => pc(key.tonic + s)));
  for (const t of tones) {
    if (scale.has(t)) continue;
    for (const near of [pc(t - 1), pc(t + 1)]) if (!tones.includes(near)) scale.delete(near);
    scale.add(t);
  }
  return scale;
}

// ---- bass ----

/** The note that leads into `next`: a half step or a scale step away, or its fifth. */
function approach(next, prev, scale, r) {
  const options = [next - 1, next + 1, next + 7, next - 5, next + 2, next - 2].filter((m) => m >= range.bass.low && m <= range.bass.high && m !== prev);
  const cost = (m) => (Math.abs(m - next) === 1 ? 0 : 1) + (scale.has(pc(m)) ? 0 : 0.6) + Math.max(0, Math.abs(m - prev) - 4) * 0.5 + r() * 1.2;
  return options.reduce((a, b) => (cost(b) < cost(a) ? b : a), options[0]);
}

/** One note a beat: the root, a line through the chord, and a step into the next chord. */
function walk(chord, at, next, prev, key, r) {
  const { bass, tones, fifth } = inside(chord.symbol);
  const scale = scaleFor(chord.symbol, key);
  const beats = Math.round(chord.len / Q);
  const first = prev.same ? nearest(from(r, [fifth, inside(chord.symbol).third]), prev.midi, range.bass) : nearest(bass, prev.midi === null ? 38 : prev.midi, range.bass);
  const line = [first];
  const goal = next ? nearest(inside(next.symbol).bass, first, range.bass) : null;
  for (let b = 1; b < beats; b++) {
    const last = line.at(-1);
    if (b === beats - 1 && goal !== null) {
      line.push(approach(goal, last, scale, r));
      continue;
    }
    // Towards where the line has to be, by steps and small leaps, chord tones on strong beats.
    const target = goal === null ? first : last + (goal - last) / (beats - b) + (b === 1 && beats > 3 ? (goal >= first ? -4 : 4) : 0);
    let best = null;
    for (let m = last - 7; m <= last + 7; m++) {
      if (m < range.bass.low || m > range.bass.high || m === last || !scale.has(pc(m))) continue;
      const cost = Math.abs(m - target) * 0.35 + Math.max(0, Math.abs(m - last) - 4) * 0.5 + (tones.includes(pc(m)) ? 0 : b % 2 ? 0.7 : 2) + (line.at(-2) === m ? 1.2 : 0) + r();
      if (!best || cost < best[0]) best = [cost, m];
    }
    line.push(best ? best[1] : last);
  }
  return line.map((midi, b) => event(at + b * Q, Q, [midi], b ? 0.62 : 0.72));
}

function bassPart(song, style, r, ending) {
  const { chords, per } = song;
  const out = [];
  let prev = { midi: null, same: false };
  chords.forEach((c, i) => {
    const next = chords[i + 1] ?? (ending ? undefined : chords[0]);
    const { bass, second } = inside(c.symbol);
    const key = keyFor(song, c);
    const root = nearest(bass, prev.midi ?? 38, range.bass);
    const low = nearest(second, root - 3, range.bass);
    let here;
    if (!next) here = [event(c.start, c.len, [root], 0.7)];
    else if (style === 'bossa') {
      here = [];
      for (let t = 0; t < c.len; t += 2 * Q) {
        const len = Math.min(2 * Q, c.len - t);
        const note = (t / (2 * Q)) % 2 ? low : root;
        if (len < 2 * Q) here.push(event(c.start + t, len, [note], 0.65));
        else {
          // Dotted quarter and an eighth that already sings the next note.
          const then = t + 2 * Q >= c.len ? nearest(inside(next.symbol).bass, note, range.bass) : note === root ? low : root;
          here.push(event(c.start + t, 3 * E, [note], 0.7), event(c.start + t + 3 * E, E, [then], 0.55));
        }
      }
    } else if (style === 'ballad') {
      here = [];
      for (let t = 0; t < c.len; t += 2 * Q) {
        const len = Math.min(2 * Q, c.len - t);
        const last = t + len >= c.len;
        if (last && len === 2 * Q && c.len > 2 * Q) {
          const note = low;
          here.push(event(c.start + t, Q, [note], 0.6), event(c.start + t + Q, Q, [approach(nearest(inside(next.symbol).bass, note, range.bass), note, scaleFor(c.symbol, key), r)], 0.5));
        } else here.push(event(c.start + t, len, [t % (4 * Q) ? low : root], 0.65));
      }
    } else if (style === 'waltz' && i % 2 === 0 && c.len === per * Q) here = [event(c.start, c.len, [root], 0.72)];
    else here = walk(c, c.start, next, prev, key, r);
    out.push(...here);
    prev = { midi: here.at(-1).notes[0].midi, same: next?.symbol === c.symbol };
  });
  return out;
}

// ---- piano ----

// Where the piano strikes in a bar, in eighths: [start, length].
const COMPS = {
  swing: [[[0, 3], [3, 1]], [[1, 2], [5, 2]], [[3, 1], [6, 2]], [[0, 2], [5, 1]], [[2, 1], [7, 1]], [[1, 1], [4, 3]]],
  bossa: [[[0, 2], [3, 3], [6, 2]], [[1, 2], [4, 2], [7, 1]], [[0, 3], [3, 2], [7, 1]], [[1, 2], [4, 3]]],
  ballad: [[[0, 8]], [[0, 4], [4, 4]], [[1, 3], [4, 4]], [[0, 6], [6, 2]]],
  waltz: [[[1, 2], [4, 1]], [[2, 2], [4, 2]], [[2, 4]], [[0, 3], [3, 2]]],
};

function pianoPart({ chords, per, total }, style, r, ending) {
  const voicings = voiceChords(chords.map((c) => c.symbol)).map((v) => v.rh);
  const at = (t) => chords.findIndex((c) => t >= c.start && t < c.start + c.len);
  const out = [];
  const bar = per * Q;
  const last = chords.at(-1);
  for (let lo = 0; lo < total; lo += bar) {
    let hits = from(r, COMPS[style]).map(([s, d]) => [s * E, d * E]).filter(([s]) => s < bar);
    if (ending && lo + bar >= total) hits = [[0, bar]]; // the last bar rings
    // A chord that starts where the piano rests is struck too.
    for (const c of chords) {
      const s = c.start - lo;
      if (s >= 0 && s < bar && !hits.some(([h, d]) => (h >= s && h < s + c.len) || (h === s - E && d > 0))) hits.push([s, Math.min(Q, c.len)]);
    }
    hits.sort((a, b) => a[0] - b[0]);
    hits.forEach(([s, d], k) => {
      const start = lo + s;
      let i = at(start);
      if (i < 0) return;
      // An eighth before a new chord already plays that chord.
      if (s % Q && chords[i + 1]?.start === start + E && chords[i].start < start) i++;
      else if (!ending && s % Q && start + E === total) i = 0;
      const end = Math.min(total, start + d, lo + (hits[k + 1]?.[0] ?? Infinity), i === at(start) ? chords[i].start + chords[i].len : Infinity);
      if (end > start) out.push(event(start, end - start, voicings[i], (style === 'ballad' ? 0.36 : 0.42) + r() * 0.08));
    });
  }
  // The very end belongs to the last chord alone.
  return out.filter((e) => e.startDiv <= last.start || e.startDiv < total);
}

// ---- strings ----

/** Three voices that move as little as they can, on the notes that colour the chord. */
function stringsPart({ chords }, seat = range.strings) {
  let prev = [62, 66, 71];
  const out = [];
  for (const c of chords) {
    const { third, seventh, colour, fifth, root } = inside(c.symbol);
    const want = [...new Set([third, seventh ?? root, colour ?? fifth])];
    while (want.length < 3) want.push([fifth, root, third].find((p) => !want.includes(p)) ?? root);
    let best = null;
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      for (let base = seat.low; base <= seat.low + 12; base++) {
        if (pc(base) !== want[order[0]]) continue;
        const notes = [base];
        for (const k of order.slice(1)) {
          let m = notes.at(-1) + 2;
          while (pc(m) !== want[k]) m++;
          notes.push(m);
        }
        if (notes[2] > seat.high) continue;
        const cost = notes.reduce((s, m, k) => s + Math.abs(m - prev[k]), 0) + (notes[2] - notes[0] > 14 ? 4 : 0);
        if (!best || cost < best[0]) best = [cost, notes];
      }
    }
    prev = best[1];
    out.push(event(c.start, c.len, prev, 0.34));
  }
  return out;
}

// ---- horns ----

/** A step of the scale from `m` towards `to` (or a half step when it is that near). */
function stepTo(to, m, scale) {
  const dir = to >= m ? 1 : -1;
  for (let x = to - dir; Math.abs(x - to) <= 3; x -= dir) if (scale.has(pc(x))) return x;
  return to - dir;
}

// What the saxophone does with a chord, by its length in eighths: [start, length, note].
// t = the note the line aims for, c = another note of the chord, 1 and 2 = the two steps into the next chord.
const PHRASES = {
  8: [
    [[0, 6, 't'], [6, 1, '1'], [7, 1, '2']],
    [[0, 3, 't'], [3, 3, 'c'], [6, 2, '2']],
    [[2, 2, 't'], [4, 2, 'c'], [6, 1, '1'], [7, 1, '2']],
    [[1, 3, 't'], [4, 1, 'c'], [5, 3, 't']],
    [[0, 3, 't'], [3, 1, 'c'], [4, 4, 't']],
  ],
  6: [
    [[0, 4, 't'], [4, 1, '1'], [5, 1, '2']],
    [[0, 3, 't'], [3, 3, 'c']],
    [[2, 2, 't'], [4, 1, '1'], [5, 1, '2']],
    [[0, 2, 't'], [2, 2, 'c'], [4, 2, '2']],
  ],
  4: [
    [[0, 2, 't'], [2, 1, '1'], [3, 1, '2']],
    [[0, 3, 't'], [3, 1, '2']],
    [[1, 3, 't']],
    [[0, 4, 't']],
  ],
};

/** The inner melody of the chords, thirds and sevenths, in phrases of four chords: an idea, an answer, the idea again and a long note. */
function saxPart(song, style, r, ending) {
  const { chords, per } = song;
  const targets = [];
  let prev = 62;
  const places = (c) => {
    const { third, seventh, colour, fifth } = inside(c.symbol);
    return { aims: [third, seventh, r() < 0.3 ? colour : undefined], others: [third, seventh, colour, fifth] };
  };
  const seats = (list, near) => list.filter((p) => p !== undefined).map((p) => nearest(p, near, range.sax));
  chords.forEach((c, i) => {
    const cost = (m) => Math.abs(m - prev) + (m === prev ? 1.5 : 0) + Math.abs(m - 62) * 0.15 + r();
    prev = seats(places(c).aims, prev).reduce((a, b) => (cost(b) < cost(a) ? b : a));
    targets[i] = prev;
  });
  const fits = (m) => Math.min(range.sax.high, Math.max(range.sax.low, m));
  const out = [];
  let ideas = [0, 1];
  chords.forEach((c, i) => {
    const turn = i % 4;
    if (turn === 0) ideas = [Math.floor(r() * 97), Math.floor(r() * 97)];
    const next = targets[i + 1] ?? (ending ? undefined : targets[0]);
    const eighths = c.len / E;
    const size = [8, 6, 4].find((n) => n <= eighths && (per === 3 ? n === 6 : n !== 6));
    const lead = eighths - (size ?? 0); // what a long chord holds before its phrase
    const scale = scaleFor(c.symbol, keyFor(song, c));
    const long = next === undefined || size === undefined || turn === 3 || (style === 'ballad' && turn === 2);
    if (long) {
      // A long note, and a breath before the next phrase.
      out.push(event(c.start, next === undefined || c.len <= Q ? c.len : c.len - Q, [targets[i]], 0.5));
      return;
    }
    if (lead) out.push(event(c.start, lead * E, [targets[i]], 0.5));
    const second = fits(stepTo(next, targets[i], scale));
    const first = fits(stepTo(second, targets[i], scale));
    const other = seats(places(c).others, targets[i]).filter((m) => m !== targets[i]);
    const notes = { t: targets[i], c: other.length ? from(r, other) : targets[i], 1: first, 2: second };
    const phrases = PHRASES[size];
    for (const [at, len, what] of phrases[ideas[turn === 1 ? 1 : 0] % phrases.length]) {
      out.push(event(c.start + (lead + at) * E, len * E, [notes[what]], at % 2 ? 0.52 : 0.48));
    }
  });
  return out;
}

const RIFFS = {
  swing: [[[3, 1], [5, 1], [6, 2]], [[1, 1], [3, 3]], [[5, 1], [7, 1]]],
  bossa: [[[1, 1], [3, 3]], [[3, 1], [4, 1], [6, 2]]],
  ballad: [[[4, 4]], [[3, 1], [4, 4]]],
  waltz: [[[2, 1], [3, 3]], [[3, 1], [4, 2]]],
};

/** Short answers at the end of every second bar: the same rhythm each time, so it sounds like a tune. */
function trumpetPart({ chords, per, total }, style, r, ending) {
  const bar = per * Q;
  const riff = from(r, RIFFS[style]);
  const other = from(r, RIFFS[style]);
  const out = [];
  let prev = 69;
  for (let lo = total > bar ? bar : 0, n = 0; lo < total; lo += 2 * bar, n++) {
    const last = ending && lo + bar >= total;
    const hits = last ? [[0, per * 2]] : n % 4 === 3 ? other : riff;
    for (const [s, d] of hits) {
      const start = lo + s * E;
      const c = chords.find((x) => start >= x.start && start < x.start + x.len);
      if (!c || start >= lo + bar) continue;
      const { third, fifth, seventh, colour } = inside(c.symbol);
      const options = [colour, seventh, fifth, third].filter((p) => p !== undefined).map((p) => nearest(p, prev, range.trumpet));
      const cost = (m) => Math.abs(m - prev) * 0.6 + Math.abs(m - 70) * 0.25 + (m === prev ? 0.8 : 0) + r() * 1.5;
      prev = options.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      out.push(event(start, Math.min(d * E, lo + bar - start, c.start + c.len - start), [prev], 0.5));
    }
  }
  return out;
}

// ---- drums ----

function drumPart({ per, total }, style, r, ending) {
  const bar = per * Q;
  const hits = new Map(); // div -> notes
  const hit = (div, midi, amp) => {
    if (div >= total) return;
    if (!hits.has(div)) hits.set(div, []);
    hits.get(div).push({ midi, amp });
  };
  const bars = Math.round(total / bar);
  for (let b = 0; b < bars; b++) {
    const lo = b * bar;
    const fill = b % 8 === 7;
    if (ending && b === bars - 1) {
      hit(lo, DRUM.crash, 0.45);
      hit(lo, DRUM.kick, 0.5);
      continue;
    }
    if (style === 'bossa') {
      for (let e = 0; e < 8; e++) hit(lo + e * E, DRUM.hat, e % 2 ? 0.22 : 0.32);
      for (const e of [0, 3, 4, 7]) hit(lo + e * E, DRUM.kick, e % 4 ? 0.3 : 0.42);
      for (const e of b % 2 ? [2, 5] : [0, 3, 6]) hit(lo + e * E, DRUM.rim, 0.42);
      continue;
    }
    const soft = style === 'ballad' ? 0.7 : 1;
    const ride = style === 'waltz' ? [0, 2, 3, 4] : style === 'ballad' ? [0, 2, 4, 6] : [0, 2, 3, 4, 6, 7];
    for (const e of ride) if (!(fill && e >= per)) hit(lo + e * E, DRUM.ride, (e % 2 ? 0.26 : e % 4 === 2 ? 0.44 : 0.36) * soft);
    for (const e of style === 'waltz' ? [2] : [2, 6]) hit(lo + e * E, DRUM.pedal, 0.34 * soft);
    hit(lo, DRUM.kick, 0.24 * soft);
    if (b % 8 === 0 && b) hit(lo, DRUM.crash, 0.36 * soft);
    if (style === 'ballad') continue;
    if (fill) for (const e of style === 'waltz' ? [3, 4, 5] : [4, 5, 6, 7]) hit(lo + e * E, e % 3 ? DRUM.snare : DRUM.kick, 0.34 + 0.04 * e);
    else if (r() < 0.55) hit(lo + from(r, style === 'waltz' ? [3, 5] : [3, 5, 7]) * E, DRUM.snare, 0.2 + r() * 0.12);
  }
  const at = [...hits.keys()].sort((a, b) => a - b);
  return at.map((div, i) => ({ startDiv: div, durDiv: Math.min(Q, (at[i + 1] ?? total) - div, bar - (div % bar)), notes: hits.get(div).sort((a, b) => a.midi - b.midi) }));
}

// ---- the band ----

/** The melody inside a player's range, moved by whole octaves. */
function sung(melody, { low, high }) {
  const all = melody.flatMap((e) => e.notes.map((n) => n.midi));
  if (!all.length) return [];
  const out = (shift) => all.filter((m) => m + shift < low || m + shift > high).length;
  const shift = [0, -12, 12, -24, 24].reduce((a, b) => (out(b) < out(a) ? b : a));
  return melody.map((e) => {
    // One note at a time: the top one.
    const top = e.notes.reduce((a, b) => (b.midi > a.midi ? b : a));
    let midi = top.midi + shift;
    while (midi > high) midi -= 12;
    while (midi < low) midi += 12;
    return event(e.startDiv, e.durDiv, [midi], 0.72);
  });
}

/**
 * Write the parts.
 * @param {Song} song
 * @param {{style:string, seed?:number, lead?:string, ending?:boolean}} opts lead = who plays the melody, when
 *   there is one; ending: the last chord is held (or else the last bar leads back to the first)
 * @returns {Record<string, Event[]>} by player
 */
export function arrangeBand(song, { style, seed = 1, lead = 'sax', ending = true }) {
  const r = (n) => random(seed * 31 + n);
  const parts = {
    trumpet: trumpetPart(song, style, r(1), ending),
    sax: saxPart(song, style, r(2), ending),
    strings: stringsPart(song),
    piano: pianoPart(song, style, r(3), ending),
    bass: bassPart(song, style, r(4), ending),
    drums: drumPart(song, style, r(5), ending),
  };
  if (song.melody?.length && parts[lead]) parts[lead] = sung(song.melody, range[lead]);
  return parts;
}

/**
 * The parts to play when the song may repeat: the groove goes on until the last
 * round. What differs is marked: only 'end' = the last round, 'more' = the rounds before.
 * @param {Song} song
 * @param {{style:string, seed?:number, lead?:string}} opts
 * @returns {Record<string, Event[]>}
 */
export function arrangeRounds(song, opts) {
  const last = arrangeBand(song, { ...opts, ending: true });
  const more = arrangeBand(song, { ...opts, ending: false });
  const cut = Math.min(song.total - song.per * Q, song.chords.at(-1).start);
  const after = (events, only) => events.filter((e) => e.startDiv >= cut).map((e) => ({ ...e, only }));
  return Object.fromEntries(
    Object.keys(last).map((id) => [id, [...last[id].filter((e) => e.startDiv < cut), ...after(last[id], 'end'), ...after(more[id], 'more')]]),
  );
}

/** n chords over `beats` beats: whole beats each, the first ones longer when it does not divide. */
const share = (beats, n) => Array.from({ length: n }, (_, i) => Math.floor(beats / n) + (i < beats % n ? 1 : 0));

/**
 * Where typed chords go. With bars the chords of a bar share it; without, each lasts `each` beats.
 * @param {string[][]} bars chord symbols; '/' = the chord before goes on
 * @param {number} per beats in a bar
 * @param {number} [each] beats of a chord when no bars were typed
 * @returns {{chords:BandChord[], total:number}}
 */
export function layOut(bars, per, each) {
  const list = each
    ? bars.flat().map((symbol) => [symbol, each])
    : bars.flatMap((bar) => {
        // More chords than beats go on in the next bar.
        const rows = [];
        for (let i = 0; i < bar.length; i += per) rows.push(bar.slice(i, i + per));
        return rows.flatMap((row) => share(per, row.length).map((beats, i) => [row[i], beats]));
      });
  const chords = [];
  let at = 0;
  for (const [symbol, beats] of list) {
    if (symbol !== '/') chords.push({ symbol, start: at * Q, len: beats * Q });
    else if (chords.length) chords.at(-1).len += beats * Q;
    else continue;
    at += beats;
  }
  const total = Math.ceil(at / per) * per * Q;
  if (chords.length) chords.at(-1).len = total - chords.at(-1).start;
  return { chords, total };
}
