// The beat tracker follows strong onsets, and in pop the melody and the chords
// struck between the beats can be stronger than what is on them. Then every beat
// sits on an "and". The harmony tells: chords change and the bass plays on the
// beat. Where they keep falling halfway between two beats, the beat is moved there.
// This was so in 1 of 9 recorded pop performances, for the whole song or a part.

/** @typedef {import('../music/theory.js').Note} Note */

const NEAR = 0.2; // of a beat
const CHANGE = 1; // what a chord change counts for
const BASS = 0.35;
const BASS_TOP = 50;
const MOST = 1.35; // what one beat can say
const TURN = 10; // cost of moving the beat within a song
const START = 6; // and of moving it from the first beat on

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
  return on.map((w, k) => Math.min(MOST, between[k]) - Math.min(MOST, w));
}

/**
 * The beats, moved by half a beat where chords and bass say so.
 * @param {number[]} beats
 * @param {{start:number, chord:{symbol:string}}[]} chords
 * @param {Note[]} notes
 * @returns {number[]} the same list when nothing is to be moved
 */
export function onTheBeat(beats, chords, notes, { turn = TURN, start = START } = {}) {
  if (beats.length < 3) return beats;
  const says = evidence(beats, chords, notes);
  // The best way through the song: `moved` or not at each beat.
  const from = [];
  let score = [0, -start];
  for (const w of says) {
    const stay = [score[0], score[1]];
    const back = [score[1] - turn > stay[0] ? 1 : 0, score[0] - turn > stay[1] ? 0 : 1];
    from.push(back);
    score = [Math.max(stay[0], score[1] - turn) - w / 2, Math.max(stay[1], score[0] - turn) + w / 2];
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
