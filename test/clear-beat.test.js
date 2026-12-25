import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearBeats, strikesOf } from '../src/analysis/clear-beat.js';
import { arrange } from '../src/arrange/arrange.js';
import { beatNet } from './beat-net-helper.js';
import { chordNet } from './chord-net-helper.js';

/** An even row of beats. */
const row = (bpm, fit, from = 0.5, to = 40.5) => ({ bpm, fit, beats: Array.from({ length: Math.ceil(((to - from) * bpm) / 60) }, (_, i) => from + (i * 60) / bpm) });
/** A song at 96: a bass on every beat, eighths and now and then sixteenths above it. */
const song = (seconds = 40) => {
  const beat = 60 / 96;
  const out = [];
  for (let b = 0; b * beat < seconds; b++) {
    const at = 0.5 + b * beat;
    out.push({ midi: 40 + ((b * 5) % 12), start: at, end: at + 0.9 * beat, amp: 0.6 });
    const inside = b % 4 === 3 ? [0, 0.25, 0.5, 0.75] : b % 4 === 1 ? [0] : [0, 0.5];
    for (const p of inside) out.push({ midi: 64 + ((b * 7 + p * 8) % 15), start: at + p * beat, end: at + (p + 0.2) * beat, amp: 0.7 });
  }
  return out;
};
const related = (bpm) => [0.5, 1, 2].some((by) => Math.abs(bpm / (96 * by) - 1) < 0.03);

test('strikesOf: one time for what is struck together, and which hands may play it', () => {
  const { times, hands } = strikesOf([{ midi: 72, start: 1.02 }, { midi: 40, start: 1 }, { midi: 64, start: 1.5 }]);
  assert.deepEqual(times, [1, 1.5]);
  assert.deepEqual(hands, [3, 2]);
});

test('clearBeats: where the network is not sure, the beats along which the notes are easy to write', () => {
  // The right tempo is one of those that are tried, a little off, as the network would follow the player.
  const at = (bpm) => (Math.abs(Math.log2(bpm / 96)) < 0.1 ? row(96, 0.5) : row(bpm, 0.4));
  const { heard, at: other } = clearBeats(row(131, 0.6), song(), at);
  assert.ok(related(heard.bpm), `${heard.bpm} a minute`);
  assert.equal(other(131), null, 'the wrong tempo is no choice any more');
});

test('clearBeats: what the network hears clearly stays, and is not even looked at', () => {
  const sure = row(131, 7);
  const at = () => assert.fail('no other tempo is tried');
  const out = clearBeats(sure, song(), at);
  assert.equal(out.heard, sure);
  assert.equal(out.doubt, false);
});

test('clearBeats: the same beats twice as fast are no reason to move', () => {
  const heard = row(96, 3);
  assert.equal(clearBeats(heard, song(), (bpm) => row(bpm > 140 ? 192 : 96, 3)).heard, heard);
});

test('clearBeats: twice and half as fast are made of the same beats where the network would hear others', () => {
  const even = (bpm, places) => Array.from({ length: Math.floor((40 * bpm) / 60) }, (_, b) => places.map((p) => ({ midi: 48 + ((b * 7 + p * 20) % 30), start: 0.5 + ((b + p) * 60) / bpm, end: 0.5 + ((b + p + 0.2) * 60) / bpm, amp: 0.6 }))).flat();
  const astray = (own) => (bpm) => (Math.abs(Math.log2(bpm / own)) < 0.1 ? row(own, 2) : { ...row(bpm, -3), beats: row(bpm, -3).beats.map((t) => t + 0.17) });
  const slow = clearBeats(row(52, 3), even(52, [0, 0.25, 0.5, 0.75]), astray(52)); // sixteenths all the time: eighths at 104
  const doubled = slow.at(104);
  assert.ok(slow.heard.beats.every((t) => doubled.beats.some((x) => Math.abs(x - t) < 1e-9)));
  assert.equal(doubled.beats.length, 2 * slow.heard.beats.length - 1);
  assert.equal(slow.at(78), null);
  const fast = clearBeats(row(200, 3), even(200, [0]), astray(200)); // a note on each beat: eighths at 100
  const halved = fast.at(100);
  assert.ok(halved.beats.every((t) => fast.heard.beats.includes(t)) && Math.abs(halved.beats.length - fast.heard.beats.length / 2) <= 1);
  assert.equal(clearBeats(row(96, 3), song(), astray(96)).at(48), null, 'not where sixteenths would become thirty-seconds');
});

test('clearBeats: of a long song two parts are judged', () => {
  const parts = new Set();
  const at = (bpm, part) => {
    if (part) parts.add(part);
    const [from, to] = part ?? [0.5, 240.5];
    const beat = 60 / 96;
    const start = 0.5 + Math.ceil((from - 0.5) / beat) * beat; // the row of the whole song
    return !bpm ? row(131, 0.6, from, to) : Math.abs(Math.log2(bpm / 96)) < 0.1 ? row(96, 0.5, start, to) : row(bpm, 0.4, from, to);
  };
  const { heard } = clearBeats(row(131, 0.6, 0.5, 240.5), song(240), at);
  assert.equal(parts.size, 2);
  for (const [from, to] of parts) assert.ok(to - from <= 40.001 && from > 0 && to < 240);
  assert.ok(related(heard.bpm) && heard.beats.length > 300, 'and the beats are those of the whole song');
});

test('clearBeats: notes without any beat leave a doubt', () => {
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const notes = Array.from({ length: 160 }, () => ({ midi: 40 + Math.floor(rnd() * 40), start: 0.5 + rnd() * 40, end: 0, amp: 0.6 })).map((x) => ({ ...x, end: x.start + 0.3 }));
  assert.equal(clearBeats(row(100, -2), notes, (bpm) => row(bpm, -3)).doubt, true);
  assert.equal(clearBeats(row(96, 4), song(), (bpm) => row(bpm, 0)).doubt, false);
});

test('arrange: slow chords in free time, where the network alone goes astray', () => {
  // The piano part of Schubert's "Greisengesang" (OpenScore Lieder, CC0), played freely at about 50 a minute.
  // Each note: its number, start and length in hundredths of a second.
  const piano = `
    56,40,60 52,43,60 58,97,60 49,99,60 59,165,120 51,167,120 61,278,120 40,281,120 59,281,120 56,281,120 63,397,240 54,399,240 42,400,240 59,401,240
    61,639,240 58,641,240 42,642,240 52,643,240 54,643,240 59,877,361 51,878,361 35,878,361 54,879,361 47,880,361 54,1237,120 42,1237,120 59,1367,240 47,1368,240
    57,1606,120 45,1609,120 54,1728,120 42,1730,120 55,1838,240 43,1838,240 50,2085,120 38,2085,120 50,2207,60 47,2208,120 43,2209,120 31,2210,120 52,2265,60 54,2328,240
    50,2329,240 45,2330,240 33,2330,240 33,2559,240 52,2560,240 45,2561,240 49,2561,240 50,2805,240 42,2805,240 45,2807,240 38,2807,240 54,3169,120 59,3281,240 58,3523,120
    56,3647,120 52,3650,120 54,3771,120 51,3772,120 56,3887,60 52,3888,60 58,3947,60 49,3948,60 59,4001,120 51,4003,120`;
  const notes = piano.trim().split(/\s+/).map((x) => x.split(',').map(Number)).map(([midi, start, length]) => ({ midi, start: start / 100, end: (start + length) / 100, amp: 0.6 }));
  const truth = [41, 166, 280, 399, 522, 642, 762, 878, 1003, 1123, 1237, 1368, 1483, 1607, 1729, 1838, 1964, 2085, 2209, 2329, 2445, 2560, 2685, 2806, 2926, 3046, 3169, 3281, 3406, 3523, 3648, 3771, 3888, 4002].map((t) => t / 100);
  const { beats } = arrange(notes, { net: chordNet(), beatNet: beatNet(), heard: notes });
  const met = truth.filter((b) => beats.some((t) => Math.abs(t - b) < 0.08)).length;
  assert.ok(met > 0.9 * truth.length, `${met} of ${truth.length} beats`);
  const inside = beats.filter((t) => t > truth[0] - 0.1 && t < truth.at(-1) + 0.1);
  const places = truth.flatMap((t, i) => [t, (t + (truth[i + 1] ?? t)) / 2]);
  assert.ok(inside.every((t) => places.some((p) => Math.abs(t - p) < 0.12)), 'at this tempo or twice as fast, and nothing else');
});
