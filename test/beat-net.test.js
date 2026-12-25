import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('hearBeats: swing in strict tempo does not slide over to the notes between the beats', () => {
  // 114 a minute. Each note: its number, start and length in hundredths of a second, loudness in tenths.
  const tune = `
    71,40,29,5 35,40,187,5 54,73,71,5 74,74,18,9 83,91,27,9 59,92,86,4 86,125,18,5 62,126,70,5 86,145,31,5 54,146,85,5 88,178,19,8 59,179,58,5 62,197,47,4
    54,232,16,4 83,232,18,7 86,251,27,7 43,251,187,5 85,283,49,6 55,302,138,3 83,337,16,5 78,348,6,5 59,356,85,4 79,356,32,7 78,390,17,5 79,407,48,5
    62,409,42,4 38,461,182,7 83,462,44,6 54,495,70,4 57,513,86,5 86,515,33,7 83,548,18,6 62,548,69,5 85,561,6,3 54,565,86,4 86,567,53,7 57,600,61,5
    81,618,31,8 62,618,44,4 54,652,17,4 86,653,18,6 85,670,31,6 33,672,171,7 83,704,47,8 52,706,69,3 57,724,86,4 81,756,16,8 61,758,71,3 52,776,84,3
    85,778,29,8 88,810,16,8 57,810,60,4 85,828,44,6 61,829,51,4 52,862,19,3 35,882,172,6 86,883,52,5 54,934,138,3 88,935,29,7 83,967,52,8 57,986,97,4
    86,1021,49,7 62,1039,48,4 88,1074,17,7 86,1092,28,8 43,1094,178,4 54,1126,105,3 55,1145,105,3 90,1146,46,5 59,1180,101,4 90,1198,46,7 62,1199,89,4
    54,1232,63,4 86,1250,32,7 55,1251,52,4 59,1283,16,4 38,1303,207,5 88,1304,28,6 54,1336,72,3 57,1355,85,4 86,1357,28,8 88,1389,17,7 62,1389,72,4
    86,1408,30,6 54,1409,85,3 57,1441,72,4 90,1441,17,7 86,1460,33,7 62,1461,46,3 87,1482,13,3 54,1494,17,4 88,1495,17,8 42,1514,194,4 88,1515,30,7
    82,1547,48,7 52,1547,71,5 58,1568,83,4 85,1599,48,7 61,1601,69,4 52,1619,85,4 82,1651,19,8 58,1651,65,4 87,1664,6,4 61,1671,46,4 88,1671,29,6
    52,1704,17,4 85,1705,16,6 82,1717,6,3 35,1723,352,5 83,1725,43,7 54,1758,70,4 77,1771,6,5 59,1775,86,5 78,1777,31,8 78,1811,50,6 62,1811,70,4
    54,1829,87,4 59,1863,70,4 73,1864,49,8 62,1882,84,4 71,1914,19,8 54,1917,70,5 59,1934,84,4 62,1968,71,5 71,1968,43,6 54,1988,86,5 59,2019,74,3
    71,2019,18,7 62,2039,85,4 54,2074,59,4 74,2093,50,8 59,2094,51,4 62,2125,16,4`;
  const notes = tune.trim().split(/\s+/).map((x) => x.split(',').map(Number)).map(([midi, start, length, amp]) => ({ midi, start: start / 100, end: (start + length) / 100, amp: amp / 10 }));
  const { bpm, beats } = hearBeats(notes, beatNet());
  assert.ok(Math.abs(bpm - 114) < 1.5, `the tempo is ${bpm}`);
  const right = Array.from({ length: 41 }, (_, i) => 0.40 + (i * 60) / 114);
  const met = right.filter((b) => beats.some((t) => Math.abs(t - b) < 0.07)).length;
  assert.ok(met > 0.95 * right.length, `${met} of ${right.length} beats`);
});

test('hearBeats: the example slows down at the end, and its last chord stands on a beat', () => {
  const { notes } = JSON.parse(readFileSync(new URL('../vendor/example/canon.json', import.meta.url), 'utf8'));
  const run = notes.filter((x) => x.start > 55.8 && x.start < 56.8).map((x) => x.start); // four sixteenths, slower and slower
  const chord = Math.min(...notes.filter((x) => x.start > 56.8).map((x) => x.start));
  assert.equal(run.length, 4);
  const { beats } = hearBeats(notes, beatNet());
  for (const at of [run[0], chord]) assert.ok(beats.some((t) => Math.abs(t - at) < 0.04), `a beat at ${at}`);
  assert.ok(!beats.some((t) => t > run[0] + 0.1 && t < chord - 0.1), 'and none between them');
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
