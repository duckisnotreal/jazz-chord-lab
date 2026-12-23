import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNotes } from '../src/analysis/clean.js';
import { trackBeats, holdBass } from '../src/analysis/beats.js';
import { offbeat, snapper } from '../src/analysis/rhythm.js';
import { estimateTempo } from '../src/analysis/tempo.js';
import { engrave, pieces, MEASURE } from '../src/export/engrave.js';
import { toMusicXML } from '../src/export/musicxml.js';
import { toMidi } from '../src/export/midi.js';
import { arrange } from '../src/arrange/arrange.js';
import { keyFromChords } from '../src/music/key.js';
import { n } from './helpers.js';

const grid = (bpm, count) => Array.from({ length: count }, (_, i) => (i * 60) / bpm);
const arrOf = (fields) => ({
  bpm: 120, beats: grid(120, 17), key: { tonic: 0, mode: 'major', score: 1 }, chords: [], melody: [], voicing: [], bass: [], split: 60, ...fields,
});
const chord = (ms, start, dur, amp = 0.55) => ms.map((m) => n(m, start, dur, amp));
/** Swung eighths: beats to seconds with the offbeat at 0.64. */
const swung = (beat, bpm) => ((Math.floor(beat) + (beat % 1 ? 0.64 : 0)) * 60) / bpm;

// ---- cleaning ----

test('cleanNotes drops a faint lone note while others ring, keeps a clear one', () => {
  const played = chord([53, 57, 60, 64], 0, 2);
  const out = cleanNotes([...played, n(59, 0.8, 0.4, 0.32), n(74, 1, 0.5, 0.6)]);
  assert.deepEqual(out.map((x) => x.midi), [53, 57, 60, 64, 74]);
});

test('cleanNotes joins a softer repeat to the ringing note, keeps an equal one', () => {
  const soft = cleanNotes([...chord([43, 58, 62], 0, 1, 0.7), n(43, 1, 0.3, 0.4), n(65, 1, 0.5, 0.6)]);
  assert.deepEqual(soft.filter((x) => x.midi === 43).map((x) => x.end), [1.3]);
  const equal = cleanNotes([...chord([43, 58, 62], 0, 1, 0.7), ...chord([43, 58, 62], 1, 1, 0.7)]);
  assert.equal(equal.filter((x) => x.midi === 43).length, 2);
});

test('cleanNotes keeps repeated melody notes, does not change its input, and handles no notes', () => {
  const notes = [n(72, 0, 0.5, 0.6), n(72, 0.5, 0.5, 0.55), n(72, 1, 0.5, 0.5)];
  const before = JSON.stringify(notes);
  assert.equal(cleanNotes(notes).length, 3);
  assert.equal(JSON.stringify(notes), before);
  assert.deepEqual(cleanNotes([]), []);
});

// ---- beats and tempo ----

test('trackBeats follows a player who gradually slows down', () => {
  const times = [];
  for (let t = 0, i = 0; i < 24; i++, t += 0.5 + i * 0.002) times.push(t);
  const beats = trackBeats(times.map((t) => n(60, t, 0.4)), 120);
  for (const t of times) assert.ok(Math.min(...beats.map((b) => Math.abs(b - t))) < 0.05, `beat at ${t}`);
  assert.deepEqual(trackBeats([], 120), []);
});

test('trackBeats: loud chords on swung offbeats do not become the beat', () => {
  const notes = [];
  for (let b = 0; b < 32; b++) {
    notes.push(n(72 + (b % 5), swung(b, 176), 0.15, 0.4));
    if (b % 2 === 0) notes.push(...chord([56, 62, 65], swung(b + 0.5, 176), 0.3, 0.8));
    else notes.push(n(74, swung(b + 0.5, 176), 0.1, 0.5));
  }
  const beats = trackBeats(notes, 176);
  const off = beats.slice(4, 28).map((t) => Math.abs(((t * 176) / 60) - Math.round((t * 176) / 60)));
  assert.ok(Math.max(...off) < 0.15, off.map((x) => x.toFixed(2)).join(' '));
});

test('holdBass joins a bass heard again under an offbeat chord, not one on the beat', () => {
  const beats = grid(120, 5);
  const off = holdBass([n(46, 0, 0.32, 0.7), n(46, 0.32, 1, 0.68), ...chord([56, 62], 0.32, 0.4)], beats);
  assert.deepEqual(off.filter((x) => x.midi === 46).map((x) => [x.start, x.end]), [[0, 1.32]]);
  const on = holdBass([n(46, 0, 0.5, 0.7), n(46, 0.5, 1, 0.68), ...chord([56, 62], 0.5, 0.4)], beats);
  assert.equal(on.filter((x) => x.midi === 46).length, 2);
});

test('estimateTempo: a swing riff at 132 is not read as 66', () => {
  const notes = [];
  for (let bar = 0; bar < 8; bar++) {
    const o = bar * 4;
    for (const b of [0, 2]) notes.push(...chord([41, 51, 57, 62], swung(o + b, 132), 0.8));
    for (const [b, m] of [[0, 72], [0.5, 75], [1, 77], [2, 75], [2.5, 72]]) notes.push(n(m, swung(o + b, 132), 0.2, 0.6));
  }
  const { bpm } = estimateTempo(notes);
  assert.ok(Math.abs(bpm - 132) < 3, String(bpm));
});

test('estimateTempo: a bossa with dotted-quarter comping is not read at two thirds', () => {
  const notes = [];
  for (let bar = 0; bar < 8; bar++) {
    const at = (b) => ((bar * 4 + b) * 60) / 124;
    notes.push(n(43, at(0), 0.7, 0.7), n(50, at(1.5), 0.2, 0.6), n(50, at(2), 0.9, 0.6));
    for (const b of [0, 1.5, 3]) notes.push(...chord([58, 62, 65], at(b), 0.4));
    for (const [b, m] of [[0, 74], [1, 75], [2, 77], [3, 72]]) notes.push(n(m, at(b), 0.4, 0.6));
  }
  const { bpm } = estimateTempo(notes);
  assert.ok(Math.abs(bpm - 124) < 3, String(bpm));
});

// ---- rhythm ----

test('offbeat and snapper: swung eighths are eighths, real triplets stay triplets', () => {
  const pos = [0, 0.64, 1, 1.65, 2, 2.63, 3, 3.64];
  const off = offbeat(pos);
  assert.ok(off > 0.6);
  const { snap } = snapper(pos, off);
  assert.deepEqual(pos.map((p) => snap.get(p)), [0, 6, 12, 18, 24, 30, 36, 42]);
  const tri = [0, 1 / 3, 2 / 3, 1];
  const t = snapper(tri, offbeat(tri)).snap;
  assert.deepEqual(tri.map((p) => t.get(p)), [0, 4, 8, 12]);
});

test('pieces: every start and length on the grid adds up, and no piece hides beat 3 from an offbeat', () => {
  for (let start = 0; start < MEASURE; start += 6) {
    for (let dur = 6; start + dur <= MEASURE; dur += 6) {
      const p = pieces(start, dur);
      assert.equal(p.reduce((a, b) => a + b, 0), dur);
      let at = start;
      for (const d of p) {
        if (at % 12) assert.ok(at >= 24 || at + d <= 24, `${start}+${dur}`);
        at += d;
      }
    }
  }
});

// ---- notation ----

test('engrave: hands that strike together share one voice', () => {
  const { voices } = engrave(arrOf({ melody: [n(76, 0, 1.9)], voicing: chord([52, 55], 0.01, 1.7), bass: [n(36, 0, 1.95)] }));
  assert.equal(voices[5].length, 1);
  assert.deepEqual(voices[5][0].notes.map((x) => x.midi), [36, 52, 55]);
  assert.equal(voices[5][0].durDiv, MEASURE);
  assert.equal(voices[6].length, 0);
});

test('engrave: notes of a voice never overlap, whatever is played', () => {
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let round = 0; round < 20; round++) {
    const notes = Array.from({ length: 60 }, () => n(36 + Math.floor(rnd() * 50), rnd() * 10, 0.05 + rnd() * 1.5, 0.3 + rnd() * 0.6));
    const { voices, measures } = engrave(arrange(notes));
    for (const list of Object.values(voices)) {
      list.forEach((e, i) => {
        assert.ok(e.startDiv >= 0 && e.durDiv > 0 && e.startDiv + e.durDiv <= measures * MEASURE);
        if (i) assert.ok(e.startDiv >= list[i - 1].startDiv + list[i - 1].durDiv, 'overlap');
      });
    }
  }
});

test('engrave: a fading last chord does not add a bar', () => {
  assert.equal(engrave(arrOf({ melody: [n(76, 0, 2.6)], bass: [n(36, 0, 2.7)] })).measures, 1);
});

test('swing: straight eighths under a Swing mark, played long-short in MIDI', () => {
  const melody = Array.from({ length: 16 }, (_, i) => n(70 + (i % 4), swung(i / 2, 120), 0.15));
  const arr = arrOf({ melody });
  const xml = toMusicXML(arr);
  assert.ok(xml.includes('<words>Swing</words>'));
  assert.ok(!xml.includes('<time-modification>'));
  assert.ok(xml.includes('<beam number="1">begin</beam>') && xml.includes('<beam number="1">end</beam>'));
  const straight = toMidi({ ...arr, melody: Array.from({ length: 16 }, (_, i) => n(70 + (i % 4), i * 0.25, 0.2)) });
  assert.notDeepEqual([...toMidi(arr)], [...straight]);
  assert.ok(!toMusicXML(arrOf({ melody: Array.from({ length: 16 }, (_, i) => n(70 + (i % 4), i * 0.25, 0.2)) })).includes('Swing'));
});

// ---- chords ----

test('stride: a bass alone, then the chord, is one chord name per bar', () => {
  const notes = [];
  [[36, 43, [52, 55, 60]], [41, 48, [53, 57, 60]], [43, 50, [53, 55, 59]], [36, 43, [52, 55, 60]]].forEach(([root, fifth, comp], bar) => {
    const at = (b) => (bar * 4 + b) * 0.5;
    notes.push(n(root, at(0), 0.48, 0.7), n(fifth, at(2), 0.48, 0.7), ...chord(comp, at(1), 0.48), ...chord(comp, at(3), 0.48), n(76 + (bar % 2), at(0), 1.9, 0.6));
  });
  const arr = arrange(notes);
  assert.deepEqual(arr.chords.map((c) => c.chord.root), [0, 5, 7, 0]);
  assert.ok(arr.melody.every((x) => x.midi > 70), 'chord tops are not melody');
});

test('keyFromChords: a cadence to F decides for F over C', () => {
  const span = (root, quality) => ({ chord: { symbol: 'x', root, quality } });
  const notes = [0, 2, 4, 5, 7, 9].map((p) => n(60 + p, 0, 1));
  const key = keyFromChords(notes, [span(5, 'maj7'), span(7, 'm7'), span(0, '7'), span(5, 'maj7')]);
  assert.deepEqual([key.tonic, key.mode], [5, 'major']);
});
