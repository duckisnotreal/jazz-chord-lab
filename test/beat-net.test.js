import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERIODS, INPUTS, beatPath, hearBeats, strikes } from '../src/analysis/beat-net.js';
import { arrange } from '../src/arrange/arrange.js';
import { beatNet } from './beat-net-helper.js';
import { chordNet } from './chord-net-helper.js';

const note = (start, dur, midi, amp = 0.6) => ({ start, end: start + dur, midi, amp });

/** Bass and chords in the left hand, a tune in the right; `when` turns beats into seconds. */
function song(when, bars = 12) {
  const roots = [36, 45, 41, 43];
  const kinds = [[0, 4, 7], [0, 3, 7], [0, 4, 7], [0, 4, 7]];
  const tune = [[0, 1.5, 7], [1.5, 0.5, 9], [2, 1, 12], [3, 0.5, 9], [3.5, 0.5, 7]];
  const out = [];
  for (let b = 0; b < bars; b++) {
    const root = roots[b % 4];
    const at = (x) => when(4 * b + x);
    const long = (x, d) => at(x + d) - at(x);
    out.push(note(at(0), long(0, 1.9), root, 0.7), note(at(2), long(2, 1.9), root + 7, 0.6));
    for (const q of kinds[b % 4]) out.push(note(at(1), long(1, 0.8), root + 12 + q, 0.45), note(at(3), long(3, 0.8), root + 12 + q, 0.45));
    for (const [x, d, up] of tune) out.push(note(at(x), 0.9 * long(x, d), 60 + ((root + up) % 12) + 12, 0.75));
  }
  return out.sort((a, b) => a.start - b.start);
}
const beatsOf = (when, bars = 12) => Array.from({ length: 4 * bars }, (_, i) => when(i));
/** The share of the true beats that were found, and of the found ones that are true. */
function agree(found, truth) {
  const hits = (a, b) => a.filter((x) => b.some((y) => Math.abs(x - y) < 0.06)).length / a.length;
  const inside = found.filter((x) => x > truth[0] - 0.1 && x < truth.at(-1) + 0.1);
  return Math.min(hits(inside, truth), hits(truth, inside));
}

test('strikes: notes struck together are one strike', () => {
  const { t, rows } = strikes([note(1, 1, 48), note(1.02, 1, 64), note(1.5, 0.5, 67), note(2, 1, 50)]);
  assert.equal(t.length, 3);
  assert.equal(rows.length, 3 * INPUTS);
  assert.ok(rows.every(Number.isFinite));
  assert.deepEqual(strikes([]).t.length, 0);
});

test('beatPath: follows a player who slows down, over a beat without a strike', () => {
  const truth = [0];
  for (let i = 0; i < 40; i++) truth.push(truth.at(-1) + 0.5 * (1 + i / 60));
  const t = [];
  const beat = [];
  truth.forEach((x, i) => {
    if (i !== 17) [t[t.length], beat[beat.length]] = [x, 2];
    [t[t.length], beat[beat.length]] = [x + 0.27, -2]; // something between the beats
  });
  const period = new Float32Array(t.length * PERIODS.length).fill(Math.log(1 / PERIODS.length));
  const { beats: out } = beatPath({ t, beat, period });
  assert.ok(agree(out, truth) > 0.97, `${agree(out, truth)}`);
  assert.deepEqual(beatPath({ t: [], beat: [], period: [] }).beats, []);
});

test('hearBeats: a steady song, a song that breathes, and a wait before the chorus', () => {
  const steady = (b) => 0.5 + b * 0.62;
  const breathes = (b) => 0.5 + b * 0.62 + 0.5 * Math.sin(b / 5);
  const waits = (b) => 0.5 + b * 0.62 + (b >= 24 ? 0.55 : 0);
  for (const [name, when] of Object.entries({ steady, breathes, waits })) {
    const out = hearBeats(song(when), beatNet(), { bpm: 60 / 0.62 });
    const share = agree(out.beats, beatsOf(when));
    assert.ok(share > 0.93, `${name}: ${share.toFixed(2)}`);
    assert.ok(Math.abs(out.bpm / (60 / 0.62) - 1) < 0.06, `${name}: ${out.bpm}`);
  }
});

test('hearBeats: keeps to the tempo the user gives, and listens once', () => {
  const notes = song((b) => 0.5 + b * 0.62);
  let asked = 0;
  const net = { read: (x) => (asked++, beatNet().read(x)) };
  const usual = hearBeats(notes, net);
  const twice = hearBeats(notes, net, { bpm: 2 * usual.bpm });
  const half = hearBeats(notes, net, { bpm: usual.bpm / 2 });
  assert.equal(asked, 1);
  assert.ok(Math.abs(twice.bpm / usual.bpm - 2) < 0.05);
  assert.ok(Math.abs(twice.beats.length / usual.beats.length - 2) < 0.1);
  assert.ok(Math.abs(half.beats.length / usual.beats.length - 0.5) < 0.1);
});

test('hearBeats: the tempo typed as it was found still follows a slower passage', () => {
  // Eight bars in the middle are played much slower.
  const when = (b) => 0.5 + 0.55 * (b + 0.3 * Math.max(0, Math.min(32, b - 32)));
  const notes = song(when, 24);
  const slow = beatsOf(when, 24).slice(34, 63);
  for (const by of [1, 2]) {
    const { beats } = hearBeats(notes, beatNet(), { bpm: Math.round((by * 60) / 0.55) });
    const share = slow.filter((t) => beats.some((x) => Math.abs(x - t) < 0.06)).length / slow.length;
    assert.ok(share > 0.9, `${by}: ${share.toFixed(2)}`);
  }
});

test('hearBeats: a few notes are too little to hear a beat in', () => {
  assert.equal(hearBeats([note(0, 1, 60), note(1, 1, 62)], beatNet()), null);
  assert.equal(hearBeats([], beatNet()), null);
});

test('arrange: strikes and chords choose the tempo together', () => {
  for (const beat of [0.42, 0.62, 0.8]) {
    const arr = arrange(song((b) => 0.5 + b * beat, 16), { net: chordNet(), beatNet: beatNet() });
    assert.ok(Math.abs(arr.bpm / (60 / beat) - 1) < 0.05, `${(60 / beat).toFixed(0)} was heard as ${arr.bpm.toFixed(0)}`);
  }
});

test('arrange: with the beat network the barlines stay right through a wait', () => {
  const when = (b) => 0.5 + b * 0.62 + (b >= 24 ? 0.55 : 0) + 0.35 * Math.sin(b / 6);
  const arr = arrange(song(when), { net: chordNet(), beatNet: beatNet() });
  const { perBar, first } = arr.bar;
  assert.equal(perBar, 4);
  const ones = arr.beats.filter((_, i) => i >= first && (i - first) % perBar === 0);
  const truth = beatsOf(when).filter((_, i) => i % 4 === 0);
  assert.ok(agree(ones, truth) > 0.9, `${agree(ones, truth)}`);
});
