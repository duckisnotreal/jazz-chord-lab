// The beat tracker follows strong onsets, and in pop the melody and the chords
// struck between the beats can be stronger than what is on them. Then every beat
// sits on an "and". The harmony tells: chords change and the bass plays on the
// beat. Where they keep falling halfway between two beats, the beat is moved there.
// This was so in 1 of 12 recorded pop performances, for the whole song or a part;
// moving the beat there helped in 60 of 63 and did no harm in the others.
// Jazz players strike chords early all the time. So a chord on the beat counts for
// more than one before it, and in swing or under a tune that keeps to the beat
// nothing is moved.

/** @typedef {import('../music/theory.js').Note} Note */

const NEAR = 0.2; // of a beat
const CHANGE = 1; // what a chord change counts for
const BASS = 0.35;
const BASS_TOP = 50;
const SWING = 0.7; // this much of what is between the beats is late
const TUNE = 60;
const TUNE_NEAR = 0.13; // of a beat
const TOGETHER = 0.06; // s, struck with the chord
const HOLDS = 0.45; // for each beat with a tune note, this many with one halfway to the next
const MOST = 1.35; // what one beat can say
const AGAINST = 3; // a change on the beat counts this many times as much: chords are often struck early, seldom late
const TURN = 10; // cost of moving the beat within a song
const START = 6; // and of moving it from the first beat on

/** Whether what is played between the beats is the late "and" of swing. Then the beats are right. */
function swings(beats, notes) {
  let between = 0;
  let late = 0;
  let i = 0;
  for (const { start } of [...notes].sort((a, b) => a.start - b.start)) {
    while (i + 2 < beats.length && beats[i + 1] <= start) i++;
    const at = (start - beats[i]) / (beats[i + 1] - beats[i]);
    if (at > 0.15 && at < 0.85) between++;
    if (at > 0.58 && at < 0.75) late++;
  }
  return between > beats.length / 4 && late > SWING * between;
}

/** Whether the tune keeps to the beats, with little between them. Then only the chords come early. */
function tuneHolds(beats, chords, notes) {
  const on = new Set();
  const between = new Set();
  const changes = chords.map((s) => s.start);
  let i = 0;
  for (const { start, midi } of [...notes].sort((a, b) => a.start - b.start)) {
    if (midi < TUNE || changes.some((t) => Math.abs(t - start) < TOGETHER)) continue;
    while (i + 2 < beats.length && beats[i + 1] <= start) i++;
    const at = (start - beats[i]) / (beats[i + 1] - beats[i]);
    if (Math.abs(at) < TUNE_NEAR) on.add(i);
    else if (Math.abs(at - 1) < TUNE_NEAR) on.add(i + 1);
    else if (Math.abs(at - 0.5) < TUNE_NEAR) between.add(i);
  }
  return between.size < HOLDS * on.size;
}

/**
 * For each beat, what speaks for half a beat later (+) or for the beat as it is (-).
 * @param {number[]} beats
 */
function evidence(beats, chords, notes) {
  const on = new Float64Array(beats.length);
  const between = new Float64Array(beats.length);
  let i = 0;
  const add = (t, w) => {
    while (i + 2 < beats.length && beats[i + 1] <= t) i++;
    while (i > 0 && beats[i] > t) i--;
    const at = (t - beats[i]) / (beats[i + 1] - beats[i]);
    if (Math.abs(at) < NEAR) on[i] += w;
    else if (Math.abs(at - 1) < NEAR) on[i + 1] += w;
    else if (Math.abs(at - 0.5) < NEAR) between[i] += w;
  };
  let prev = '';
  for (const s of chords) {
    if (s.chord.symbol !== '' && s.chord.symbol !== prev) add(s.start, CHANGE);
    prev = s.chord.symbol;
  }
  for (const x of notes) if (x.midi < BASS_TOP) add(x.start, BASS);
  return on.map((w, k) => Math.min(MOST, between[k]) - AGAINST * Math.min(MOST, w));
}

/**
 * The beats, moved by half a beat where chords and bass say so.
 * @param {number[]} beats
 * @param {{start:number, chord:{symbol:string}}[]} chords
 * @param {Note[]} notes
 * @returns {number[]} the same list when nothing is to be moved
 */
export function onTheBeat(beats, chords, notes) {
  if (beats.length < 3 || swings(beats, notes) || tuneHolds(beats, chords, notes)) return beats;
  const says = evidence(beats, chords, notes);
  // The best way through the song: `moved` or not at each beat.
  const from = [];
  let score = [0, -START];
  for (const w of says) {
    const stay = [score[0], score[1]];
    const back = [score[1] - TURN > stay[0] ? 1 : 0, score[0] - TURN > stay[1] ? 0 : 1];
    from.push(back);
    score = [Math.max(stay[0], score[1] - TURN) - w / 2, Math.max(stay[1], score[0] - TURN) + w / 2];
  }
  const moved = Array(beats.length);
  let state = score[1] > score[0] ? 1 : 0;
  for (let i = beats.length - 1; i >= 0; i--) {
    moved[i] = state;
    state = from[i][state];
  }
  if (!moved.includes(1)) return beats;
  const last = beats.at(-1) - beats.at(-2);
  const out = [];
  beats.forEach((b, i) => {
    const t = moved[i] ? (b + (beats[i + 1] ?? b + last)) / 2 : b;
    // Where the beat moves back, two would be half a beat apart: one of them goes.
    if (out.length && t - out.at(-1) < 0.75 * ((beats[i + 1] ?? b + last) - b)) return;
    out.push(t);
  });
  // The first beat is at or before the first onset.
  if (moved[0]) out.unshift(out[0] - (beats[1] - beats[0]));
  return out;
}
