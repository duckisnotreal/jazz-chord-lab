import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keyFromChords } from '../src/music/key.js';
import { namedTones, readChords } from '../src/music/read-chords.js';
import { chooseTempo } from '../src/analysis/tempo-choice.js';
import { estimateTempo } from '../src/analysis/tempo.js';
import { arrange } from '../src/arrange/arrange.js';
import { beatNet, handsNet } from './beat-net-helper.js';
import { chordNet } from './chord-net-helper.js';
import { chord, iiVI, n } from './helpers.js';

const net = chordNet();
const beats = (bpm, seconds) => Array.from({ length: Math.ceil((seconds * bpm) / 60) + 1 }, (_, i) => (i * 60) / bpm);
const names = (chords) => chords.map((s) => s.chord.symbol).join(' ');
/** Chords of two seconds each: bass and voicing. */
const song = (...list) => list.flatMap(([bass, ...rh], i) => [n(bass, 2 * i, 1.95), ...chord(rh, 2 * i, 1.95)]);

test('readChords: ii-V-I with its colours, in the key of C', () => {
  const { key, chords } = readChords(iiVI(), beats(120, 6), net);
  assert.equal(names(chords), 'Dm9 G13 Cmaj9');
  assert.deepEqual(key, { tonic: 0, mode: 'major' });
  assert.deepEqual(chords.map((s) => Math.round(s.start)), [0, 2, 4]);
  assert.ok(chords.every((s) => !s.unsure && s.candidates.length > 1 && s.chord === s.candidates[0]));
});

test('readChords: the same music in every key gets the same chords, spelled in that key', () => {
  for (let up = -5; up < 7; up++) {
    const { chords } = readChords(iiVI().map((x) => ({ ...x, midi: x.midi + up })), beats(120, 6), net);
    assert.deepEqual(chords.map((s) => (s.chord.root - up + 24) % 12), [2, 7, 0], `up ${up}`);
    assert.deepEqual(chords.map((s) => s.chord.quality), ['m9', '13', 'maj9'], `up ${up}`);
  }
  const flat = readChords(iiVI().map((x) => ({ ...x, midi: x.midi + 3 })), beats(120, 6), net);
  assert.equal(names(flat.chords), 'Fm9 Bb13 Ebmaj9');
});

test('readChords: an inversion is named with its bass, a walking bass is not', () => {
  const inverted = song([36, 60, 64, 67, 72], [40, 60, 67, 72, 76], [41, 60, 65, 69, 72], [43, 59, 62, 65, 67], [36, 60, 64, 67, 72]);
  assert.match(names(readChords(inverted, beats(120, 10), net).chords), /^C(\/E| C\/E|6?) F G7 C$/);
  const walking = [...chord([53, 57, 60, 64], 0, 3.9), ...[38, 40, 41, 45, 50, 48, 45, 44].map((m, i) => n(m, i / 2, 0.48)), ...chord([53, 57, 59, 64], 4, 3.9), ...[43, 45, 47, 50, 43, 41, 40, 38].map((m, i) => n(m, 4 + i / 2, 0.48)), ...chord([52, 55, 59, 62], 8, 3.9), n(36, 8, 3.9)];
  const heard = readChords(walking, beats(120, 12), net).chords;
  assert.deepEqual(heard.map((s) => s.chord.root), [2, 7, 0], names(heard));
  assert.ok(heard.every((s) => s.chord.bass === null), names(heard));
});

test('readChords: spans follow one another from the first note to the last', () => {
  const notes = song([38, 53, 57, 60], [43, 53, 59, 64], [36, 52, 59, 62]).map((x) => ({ ...x, start: x.start + 1.3, end: x.end + 1.3 }));
  const { chords } = readChords(notes, beats(120, 8), net);
  assert.equal(chords[0].start, 1.3);
  assert.equal(chords.at(-1).end, Math.max(...notes.map((x) => x.end)));
  chords.slice(1).forEach((s, i) => assert.equal(s.start, chords[i].end));
});

/** A ballad: a chord each bar, bass on 1 and 3, the melody in quarters and eighths. */
const ballad = (bpm) => {
  const b = 60 / bpm;
  const bars = [[38, 53, 57, 60], [43, 53, 59, 64], [36, 52, 59, 62], [33, 52, 55, 61], [38, 53, 57, 60], [43, 53, 59, 64], [36, 52, 59, 62], [36, 52, 57, 62]];
  return bars.flatMap(([bass, ...rh], i) => {
    const t = 4 * i * b;
    return [n(bass, t, 1.9 * b), n(bass + 7, t + 2 * b, 1.9 * b), ...chord(rh, t, 3.9 * b), n(76, t, 1.4 * b), n(74, t + 1.5 * b, 0.45 * b), n(72, t + 2 * b, 0.95 * b), n(71, t + 3 * b, 0.45 * b), n(69, t + 3.5 * b, 0.45 * b)];
  });
};

test('chooseTempo: a slow ballad is not written twice as fast', () => {
  for (const bpm of [56, 63, 70, 84]) {
    const notes = ballad(bpm);
    const starts = Array.from({ length: 8 }, (_, i) => (4 * i * 60) / bpm);
    for (const heard of [bpm, 2 * bpm]) assert.equal(chooseTempo(notes, heard, starts), bpm, `${bpm} heard as ${heard}`);
    const arr = arrange(notes, { split: 60, heard: notes, net });
    assert.ok(Math.abs(arr.bpm / bpm - 1) < 0.03, `${bpm}: the sheet says ${arr.bpm}, the notes alone say ${estimateTempo(notes).bpm}`);
  }
});

/** Two full chords a bar, held, and a tune: `tune` is where its notes start in each half bar. */
const twoChords = (bpm, tune) => {
  const b = 60 / bpm;
  const held = [[38, 53, 57, 60, 64], [43, 53, 57, 59, 64], [36, 52, 55, 59, 62], [45, 55, 58, 61, 64], [38, 53, 57, 60, 64], [43, 53, 57, 59, 64], [40, 55, 59, 62], [45, 55, 58, 61, 64]];
  return Array.from({ length: 16 }, (_, i) => {
    const t = 2 * i * b;
    return [...chord(held[i % 8], t, 1.95 * b), ...tune.map((q, k) => n(76 - ((i * 3 + k * 2) % 7), t + q * b, ((tune[k + 1] ?? 2) - q) * b * 0.97))];
  }).flat();
};

test('chooseTempo: a jazz ballad with two chords a bar is not written twice as fast', () => {
  for (const tune of [[0, 1], [0, 1, 1.5], [0, 0.5, 1, 1.5]]) {
    // Even eighths at 60 are the same notes as quarters over one chord a bar at 120.
    for (const bpm of tune.length === 4 ? [66, 72, 80, 88] : [60, 66, 72, 80, 88]) {
      const notes = twoChords(bpm, tune);
      const arr = arrange(notes, { split: 60, heard: notes, net });
      assert.ok(Math.abs(arr.bpm / bpm - 1) < 0.03, `${bpm}, tune on ${tune}: the sheet says ${arr.bpm}`);
    }
  }
});

test('chooseTempo: a fast jazz waltz with full chords held for the bar keeps its tempo', () => {
  const held = [[38, 53, 57, 60, 64], [43, 53, 57, 59, 64], [36, 52, 55, 59, 62], [45, 55, 58, 61, 64]];
  for (const bpm of [140, 180, 210]) {
    const b = 60 / bpm;
    const notes = Array.from({ length: 24 }, (_, i) => [...chord(held[i % 4], 3 * i * b, 2.95 * b), n(76 - ((i * 3) % 7), 3 * i * b, 1.95 * b), n(76 - ((i * 3 + 2) % 7), (3 * i + 2) * b, 0.95 * b)]).flat();
    const arr = arrange(notes, { split: 60, heard: notes, net });
    assert.ok(Math.abs(arr.bpm / bpm - 1) < 0.03, `${bpm}: the sheet says ${arr.bpm}`);
  }
});

test('chooseTempo: swing with two chords a bar is not written as a waltz', () => {
  for (const bpm of [88, 112, 140, 176]) {
    const notes = twoChords(bpm, [0, 0.67, 1, 1.67]);
    const arr = arrange(notes, { split: 60, heard: notes, net });
    assert.ok(Math.abs(arr.bpm / bpm - 1) < 0.03, `${bpm}: the sheet says ${arr.bpm}`);
  }
});

test('chooseTempo: a plain tune over one chord a bar is not written half as fast', () => {
  const held = [[38, 53, 57, 60], [43, 53, 57, 59], [36, 52, 55, 59], [45, 55, 57, 60]];
  const tunes = [[0, 1, 2, 3], [0, 1.5, 2, 3], [0, 2, 3], [0, 1, 2]];
  for (const bpm of [90, 104]) {
    const b = 60 / bpm;
    const notes = Array.from({ length: 24 }, (_, i) => [...chord(held[i % 4], 4 * i * b, 3.95 * b), ...tunes[i % 4].map((q, k, all) => n(72 + [0, 4, 7, 5][(i + k) % 4] + (i % 3), (4 * i + q) * b, ((all[k + 1] ?? 4) - q) * b * 0.97))]).flat();
    const arr = arrange(notes, { split: 60, heard: notes, net });
    assert.ok(Math.abs(arr.bpm / bpm - 1) < 0.03, `${bpm}: the sheet says ${arr.bpm}`);
  }
});

test('chooseTempo: a pop ballad in sixteenths is written in its slow tempo', () => {
  // Chords of two beats, broken in sixteenths, a tune in eighths: the usual slow piano cover.
  const bpm = 66;
  const beat = 60 / bpm;
  const chords = [[53, 57, 60], [55, 59, 62], [52, 55, 59], [57, 60, 64], [50, 53, 57], [55, 59, 62], [48, 52, 55], [48, 52, 55]];
  const notes = [];
  for (let round = 0; round < 3; round++) {
    chords.forEach((c, i) => {
      const at = (round * 16 + i * 2) * beat;
      notes.push({ start: at, end: at + 2 * beat, midi: c[0] - 12, amp: 0.7 });
      for (let k = 0; k < 8; k++) notes.push({ start: at + (k * beat) / 4, end: at + ((k + 1) * beat) / 4, midi: c[[0, 1, 2, 1][k % 4]], amp: 0.5 });
      for (const k of [0, 1.5, 2, 3]) notes.push({ start: at + (k * beat) / 2, end: at + ((k + 0.5) * beat) / 2, midi: c[(k * 2) % 3] + 24, amp: 0.8 });
    });
  }
  const starts = Array.from({ length: 24 }, (_, i) => i * 2 * beat);
  assert.equal(chooseTempo(notes, 2 * bpm, starts), bpm);
});

test('chooseTempo: too few chords to tell leave the tempo alone', () => {
  assert.equal(chooseTempo(iiVI(), 120, [0, 2]), 120);
});

test('readChords: a 9th held with the chord is in its name, one passed by in the melody is not', () => {
  const name = (...melody) => {
    const notes = [...iiVI().slice(0, 4), ...melody, ...iiVI().slice(5)];
    return readChords(notes, beats(120, 6), net).chords[0].chord.symbol;
  };
  assert.equal(name(n(76, 0, 2)), 'Dm9');
  assert.equal(name(n(77, 0, 0.5), n(76, 0.5, 0.5), n(74, 1, 1)), 'Dm7');
});

test('readChords: a 9th inside the hand counts when the whole chord is let go early', () => {
  // What the piano model hears in a recording of Dm9, G13 and Cmaj9 under a tune: every chord sounds for three quarters of its time.
  const heard = [
    [64, 0.30, 1.81], [77, 0.31, 1.35], [50, 0.31, 1.76], [69, 0.31, 1.81], [60, 0.31, 1.81], [57, 0.31, 1.81], [53, 0.31, 1.86],
    [76, 1.30, 2.42], [64, 2.30, 3.71], [69, 2.31, 2.55], [55, 2.31, 3.76], [59, 2.31, 3.81], [74, 2.31, 3.34], [65, 2.31, 3.76],
    [71, 3.30, 3.79], [64, 4.30, 5.76], [48, 4.30, 5.76], [72, 4.30, 5.36], [62, 4.30, 5.85], [55, 4.30, 5.85], [59, 4.30, 5.85],
    [74, 5.30, 6.36], [76, 6.30, 7.11], [64, 6.30, 7.99], [62, 6.30, 7.96], [48, 6.31, 7.80], [59, 6.31, 7.99], [55, 6.31, 7.36],
  ];
  const first = (dm9) => readChords(heard.map(([midi, start, end], i) => n(midi, start, (i ? end : dm9) - start, 0.6)), beats(60, 9), net).chords[0].chord.symbol;
  assert.equal(first(1.81), 'Dm9');
  assert.equal(first(0.6), 'Dm7', 'an E that is only touched is not in the name');
});

test('keyFromChords: a blues is in the key of its first chord', () => {
  const blues = [[0, 'C7'], [5, 'F7'], [0, 'C7'], [7, 'G7'], [5, 'F7'], [0, 'C7'], [7, 'G7']];
  for (const up of [0, 3, 5, 10]) {
    const spans = blues.map(([r], i) => ({ start: 2 * i, end: 2 * i + 2, chord: { root: (r + up) % 12, quality: '7', symbol: 'x7' } }));
    const notes = spans.flatMap((s) => [0, 4, 7, 10].map((k) => n(48 + s.chord.root + k, s.start, 1.9)));
    const { tonic, mode } = keyFromChords(notes, spans);
    assert.deepEqual([tonic, mode], [up, 'major']);
  }
});

test('readChords: no name mentions a tone that nobody plays', () => {
  assert.deepEqual([namedTones(''), namedTones('m9'), namedTones('m11'), namedTones('13b9'), namedTones('maj7#11'), namedTones('69'), namedTones('dim7'), namedTones('mMaj7')], [[], [10, 2], [10, 5], [10, 9, 1], [11, 6], [9, 2], [9], [11]]);
  // Slow, with an F and an E on top of D F A C E: no G, so no Dm11.
  const tune = [[77, 76], [74, 71], [72, 74], [76]];
  const notes = [[50, 53, 57, 60, 64], [55, 59, 64, 65, 69], [48, 55, 59, 62, 64], [48, 55, 59, 62, 64]].flatMap((c, bar) => [
    ...chord(c, 0.3 + 2 * bar, 1.9), ...tune[bar].map((m, i) => n(m, 0.3 + 2 * bar + i, 0.95, 0.7))]);
  const at = Array.from({ length: 9 }, (_, i) => 0.3 + i);
  assert.equal(names(readChords(notes, at, net).chords), 'Dm9 G13 Cmaj9');
});

test('readChords: every chord has something struck in it; a run into the next one is none', () => {
  const notes = [
    n(41, 0, 3), ...chord([60, 65, 69], 0, 3), // F, held; then only a run
    n(60, 6.4, 0.1), n(61, 6.55, 0.1), n(62, 6.7, 0.1),
    n(46, 7, 3), ...chord([62, 65, 69], 7, 3), n(48, 10, 3), ...chord([64, 67, 70], 10, 3), n(41, 13, 3), ...chord([60, 65, 69], 13, 3)];
  const { chords } = readChords(notes, beats(60, 17), net);
  for (const s of chords) assert.ok(notes.some((x) => x.start > s.start - 0.1 && x.start < s.end), s.chord.symbol);
  assert.deepEqual(chords.map((s) => s.chord.root), [5, 10, 0, 5]);
});

test('readChords: a sixth chord without its fifth, on a root outside the key, is the minor triad over its third', () => {
  const list = [[36, 63, 67, 68], [35, 63, 68, 71], [34, 61, 65, 68], [39, 61, 65, 67], [44, 60, 63, 67], [41, 60, 63, 68], [34, 61, 65, 68], [39, 61, 65, 67], [44, 60, 63, 68]];
  const { key, chords } = readChords(song(...list), beats(120, 18), net);
  assert.equal(key.tonic, 8);
  assert.match(chords[1].chord.symbol, /^Abm(\/Cb)?$/, names(chords));
});

test('readChords: a chord that the left hand breaks is named with the bass it begins with', () => {
  // F major: C over E as E C G C in sixteenths, then a held chord above; its lowest notes are close together.
  const broken = (low, others, at) => [n(low, at, 1.9), ...others.map((m, i) => n(m, at + 0.25 * (i + 1), 0.3))];
  const notes = [
    n(41, 0, 1.9), ...chord([57, 60, 65], 0, 1.9),
    ...broken(40, [55, 60, 43, 55], 2), ...chord([67, 72, 76], 2, 1.9),
    n(38, 4, 1.9), ...chord([57, 62, 65], 4, 1.9),
    n(46, 6, 1.9), ...chord([58, 62, 65], 6, 1.9), n(41, 8, 1.9), ...chord([57, 60, 65], 8, 1.9)];
  assert.equal(names(readChords(notes, beats(120, 10), net).chords), 'F C/E Dm Bb F');
});

test('readChords: only the minor third of the key is played, so it is a minor chord', () => {
  // The example of the site. In bar 14 the network alone says B: there is a D, in passing, and no D#.
  const { notes } = JSON.parse(readFileSync(new URL('../vendor/example/canon.json', import.meta.url)));
  const { chords } = arrange(notes, { net, beatNet: beatNet(), handsNet: handsNet(), heard: notes });
  const line = 'D A Bm F#m G D G A';
  assert.equal(names(chords), `${line} ${line} ${line.replace(' A', '')} ${line} D`);
});

/** Two bars at 120: G7, and then Cm7, whose bass comes late, on beat 3. heard: chances for [G7, Cm7, Eb6] and for a change, in the two halves of bar 2. */
function lateBass([early, change], [late, again]) {
  const K = net.types.length;
  const at = [[7, '7'], [0, 'm7'], [3, '6']].map(([root, type]) => root * K + net.types.indexOf(type));
  const chords = new Float32Array(16 * 12 * K).fill(Math.log(1e-4));
  const changes = new Float32Array(16).fill(0.001);
  [changes[8], changes[12]] = [change, again];
  for (let t = 0; t < 16; t++) at.forEach((c, i) => (chords[t * 12 * K + c] = Math.log((t < 8 ? [0.9, 0.001, 0.001] : t < 12 ? early : late)[i])));
  const notes = [n(43, 0, 1.95), ...chord([59, 62, 65], 0, 1.95), ...chord([58, 60, 63, 67], 2, 1.95), n(36, 3, 0.95)];
  const read = (bars) => readChords(notes, beats(120, 4).slice(0, 9), net, [], { usual: { chords, change: changes }, known: { chords, change: changes }, bars });
  return (bars) => read(bars).chords.map((s) => `${s.chord.symbol} ${s.start}`).join(' ');
}

test('readChords: where the bars are known, a chord that is likely there begins on beat 1', () => {
  const read = lateBass([[0.3, 0.28, 0.001], 0.15], [[0.001, 0.6, 0.001], 0.4]);
  const eight = beats(120, 4).slice(0, 9);
  assert.equal(read(), 'G7 0 Cm7 3');
  assert.equal(read({ beats: eight, bar: { perBar: 4, first: 0 } }), 'G7 0 Cm7 2');
  assert.equal(read({ beats: eight, bar: { perBar: 4, first: 1 } }), 'G7 0 Cm7 3', 'beat 1 is somewhere else');
  assert.equal(read({ beats: eight }), 'G7 0 Cm7 3', 'nobody knows where the bars are');
});

test('readChords: Eb6 and Cm7 have the same notes, and until the bass comes both speak for a change', () => {
  assert.equal(lateBass([[0.3, 0.2, 0.36], 0.3], [[0.001, 0.5, 0.02], 0.4])(), 'G7 0 Cm7 2');
});

test('readChords: music that begins a moment before the beat has no chord of its own for that moment', () => {
  // As the site heard a recording: the highest note 0.03 s before the beat at 1.15 s. It wrote Dbm Dm9 G13 Cmaj9.
  const heard = [[76, 1.12, 3.05], [64, 1.15, 2.72], [38, 1.15, 2.58], [57, 1.15, 2.59], [60, 1.15, 2.66], [53, 1.16, 2.25], [74, 3.14, 4.44], [69, 3.15, 4.66], [59, 3.15, 4.74], [53, 3.16, 4.44], [64, 3.16, 4.74], [43, 3.19, 4.61], [40, 5.14, 6.1], [76, 5.14, 6.43], [59, 5.15, 6.4], [62, 5.15, 6.36], [36, 5.17, 6.54], [52, 5.17, 6.13], [55, 5.17, 6.11]];
  const notes = heard.map(([midi, start, end]) => n(midi, start, end - start));
  const grid = [0.65, 1.15, 1.65, 2.15, 2.65, 3.16, 3.65, 4.15, 4.65, 5.16, 5.66, 6.16];
  const { chords } = readChords(notes, grid, net);
  assert.equal(names(chords), 'Dm9 G13 Cmaj9');
  assert.equal(chords[0].start, notes[0].start, 'the first chord begins with the first note');
});
