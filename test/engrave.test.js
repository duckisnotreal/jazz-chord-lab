import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNotes } from '../src/analysis/clean.js';
import { trackBeats, holdBass } from '../src/analysis/beats.js';
import { offbeat, snapper, swung as swingIn, together } from '../src/analysis/rhythm.js';
import { estimateTempo } from '../src/analysis/tempo.js';
import { engrave, pieces, MEASURE } from '../src/export/engrave.js';
import { handVoices } from '../src/export/hand-voices.js';
import { fileXml, toMusicXML, voiceXml } from '../src/export/musicxml.js';
import { toMidi } from '../src/export/midi.js';
import { arrange } from '../src/arrange/arrange.js';
import { verifyArrangement } from '../src/arrange/verify.js';
import { currentChord } from '../src/analysis/live.js';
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

test('engrave: a quick note before its neighbour is a grace note, a rolled chord is a chord', () => {
  const arr = arrOf({ melody: [n(71, 0.93, 0.07), n(72, 1, 0.9)], voicing: [n(64, 1, 0.9)], bass: [n(36, 1, 0.9), n(43, 1.05, 0.9), n(52, 1.09, 0.85)] });
  const { voices } = engrave({ ...arr, beats: [0, 1, 2, 3], bpm: 60, bar: { perBar: 4, first: 0 } });
  const [e] = voices[1];
  assert.deepEqual([e.grace.map((x) => x.midi), e.notes.map((x) => x.midi)], [[71], [64, 72]]);
  assert.deepEqual(voices[5].map((x) => [x.startDiv, x.notes.map((y) => y.midi), x.grace]), [[12, [36, 43, 52], undefined]]);
  const xml = toMusicXML({ ...arr, beats: [0, 1, 2, 3], bpm: 60, bar: { perBar: 4, first: 0 } });
  assert.equal(xml.match(/<grace /g).length, 1);
  checkScore(xml);
});

test('engrave: two grace notes are sixteenths under a beam, those struck together are a chord', () => {
  const beats = { beats: [0, 1, 2, 3, 4], bpm: 60, bar: { perBar: 4, first: 0 } };
  const small = (melody) => {
    const arr = { ...arrOf({ melody, bass: [n(36, 1, 0.9)] }), ...beats };
    const xml = toMusicXML(arr);
    checkScore(xml);
    const midi = toMidi(arr);
    assert.ok(midi.length > 100);
    return xml.match(/<note><grace.*?<\/note>/g).map((x) => [/slash/.test(x) ? '/' : '', /<chord/.test(x) ? '+' : '', x.match(/<step>(.)/)[1], x.match(/<type>(.*?)</)[1], ...[...x.matchAll(/<beam number="\d">(.*?)</g)].map((b) => b[1])].filter(Boolean).join(' '));
  };
  assert.deepEqual(small([n(71, 0.93, 0.07), n(72, 1, 0.9)]), ['/ B eighth']);
  assert.deepEqual(small([n(74, 0.88, 0.06), n(71, 0.94, 0.06), n(72, 1, 0.9)]), ['D 16th begin begin', 'B 16th end end']);
  assert.deepEqual(small([n(71, 0.93, 0.07), n(83, 0.93, 0.07), n(72, 1, 0.9), n(84, 1, 0.9)]), ['/ B eighth', '/ + B eighth']);
});

test('engrave: a rolled chord with a second in it stays whole', () => {
  for (const step of [0.02, 0.035, 0.05]) {
    const roll = [47, 52, 53, 57].map((m, i) => n(m, 0.5 + i * step, 1.4 - i * step));
    const { voices } = engrave(arrange([n(43, 0, 1.95), ...roll, n(76, 0, 1.9), ...chord([36, 52, 55, 59, 76], 2, 1.9)], { bpm: 120 }));
    const left = [...voices[5], ...voices[6]];
    assert.ok(left.every((e) => !e.grace), `${step} s a note`);
    assert.deepEqual(left.find((e) => e.notes.length === 4)?.notes.map((x) => x.midi), [47, 52, 53, 57]);
  }
});

test('engrave: swing is heard when both hands strike the offbeats together', () => {
  const notes = [];
  for (let beat = 0; beat < 16; beat++) {
    for (const [at, long] of [[beat, 0.3], [beat + 0.66, 0.15]]) {
      const m = 72 + ((beat * 2 + (at > beat ? 1 : 0)) % 7);
      notes.push(n(m, at / 2, long, 0.8), n(m - 24, at / 2, long, 0.6));
    }
  }
  assert.equal(engrave(arrange(notes, { bpm: 120 })).swing, true);
});

test('engrave: a chord struck just before the next bass is not lost', () => {
  const notes = [0, 1, 2, 3].flatMap((b) => [n(36 + b, b * 2, 2.1), ...chord([52, 55, 59], b * 2 + 1.955, 0.4), n(76, b * 2, 1.9)]);
  const { voices } = engrave(arrange(notes, { bpm: 120 }));
  const all = Object.values(voices).flat();
  assert.ok(all.every((e) => e.durDiv > 0));
  assert.equal(all.flatMap((e) => e.notes).filter((x) => x.midi === 55).length, 4);
});

test('engrave: a broken chord of the left hand is one voice, chords over a held bass are two', () => {
  const broken = [36, 43, 48, 52].map((m, i) => n(m, i / 2, 2 - i / 2)); // pedal down
  const one = engrave(arrange([...broken, n(76, 0, 1.9)], { bpm: 120 })).voices;
  assert.deepEqual(one[5].map((e) => e.notes.map((x) => x.midi)), [[36], [43], [48], [52]]);
  assert.equal(one[6].length, 0);
  const held = [n(36, 0, 1.95), ...[0.5, 1, 1.5].flatMap((t) => chord([52, 55, 58], t, 0.45)), n(76, 0, 1.9)];
  const two = engrave(arrange(held, { bpm: 120 })).voices;
  assert.deepEqual(two[5].map((e) => [e.durDiv, e.notes.length]), [[MEASURE, 1]]);
  assert.equal(two[6].length, 3);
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

// ---- cases found in review ----

/** Measures' voice sums, ties, beams and tuplets of a score. */
const WRITTEN = { whole: 4, half: 2, quarter: 1, eighth: 1 / 2, '16th': 1 / 4, '32nd': 1 / 8 }; // quarters
function checkScore(xml) {
  const quarter = Number(/<divisions>(\d+)<\/divisions>/.exec(xml)[1]);
  const [, beats, type] = /<beats>(\d+)<\/beats><beat-type>(\d)</.exec(xml);
  const bar = (quarter * beats * 4) / type;
  for (const [, m] of xml.matchAll(/<measure [^>]*>([\s\S]*?)<\/measure>/g)) {
    const sums = {};
    const group = {};
    for (const [, x] of m.matchAll(/<note[^>]*>([\s\S]*?)<\/note>/g)) {
      const v = /<voice>(\d)/.exec(x)[1];
      if (/<grace[ \/]/.test(x)) continue;
      const lasts = Number(/<duration>(\d+)</.exec(x)[1]);
      // It lasts as long as it looks.
      const looks = WRITTEN[/<type>(\w+)</.exec(x)[1]] * (x.includes('<dot/>') ? 1.5 : 1) * (x.includes('<time-modification>') ? 2 / 3 : 1);
      if (!x.includes('measure="yes"')) assert.ok(Math.abs(lasts - looks * quarter) < 1e-9, x);
      if (x.includes('<chord/>')) continue;
      sums[v] = (sums[v] ?? 0) + lasts;
      // A triplet is three of something: a beat, half of it or a quarter.
      if (x.includes('<tuplet type="start"')) group[v] = 0;
      if (x.includes('<time-modification>')) group[v] += lasts;
      if (x.includes('<tuplet type="stop"')) assert.ok([1, 1 / 2, 1 / 4].includes(group[v] / quarter), m);
    }
    for (const s of Object.values(sums)) assert.equal(s, bar);
    const count = (re) => (m.match(re) ?? []).length;
    assert.equal(count(/<beam number="1">begin/g), count(/<beam number="1">end/g));
    assert.equal(count(/<tuplet type="start"/g), count(/<tuplet type="stop"/g));
  }
  assert.equal((xml.match(/<tie type="start"/g) ?? []).length, (xml.match(/<tie type="stop"/g) ?? []).length);
}
/** Whether every note-on finds its key up. Reads tracks written without running status. */
function keysFree(bytes) {
  const down = new Set();
  let i = 14;
  while (i < bytes.length) {
    const end = i + 8 + ((bytes[i + 4] << 24) | (bytes[i + 5] << 16) | (bytes[i + 6] << 8) | bytes[i + 7]);
    i += 8;
    down.clear();
    while (i < end) {
      while (bytes[i++] & 0x80);
      const status = bytes[i++];
      if (status === 0xff) i += 2 + bytes[i + 1];
      else {
        const key = bytes[i];
        if ((status & 0xf0) === 0x90) {
          if (down.has(key)) return false;
          down.add(key);
        } else down.delete(key);
        i += 2;
      }
    }
  }
  return true;
}

test('a melody with nothing under it gives a score', () => {
  const arr = arrange([72, 74, 76, 77, 79, 77, 76, 74].map((m, i) => n(m, i * 0.5, 0.45)));
  assert.equal(arr.melody.length, 8);
  checkScore(toMusicXML(arr));
});

test('a pickup right at the start: no times before 0, and the second check works', () => {
  const notes = [n(67, 0.05, 0.2)];
  for (let b = 0; b < 16; b++) notes.push(n(72 + (b % 4), 0.3 + b * 0.5, 0.45), ...(b % 4 ? [] : chord([36, 52, 55, 59], 0.3 + b * 0.5, 1.9)));
  for (const opts of [{}, { bpm: 60 }, { bpm: 120 }]) {
    const arr = arrange(notes, opts);
    assert.ok([...arr.chords, ...arr.melody, ...arr.voicing, ...arr.bass].every((x) => x.start >= 0));
    checkScore(toMusicXML(verifyArrangement(arr, new Float32Array(22050 * 9).map((_, i) => Math.sin(i / 10) * 0.3), 22050, notes)));
  }
});

test('pieces: an offbeat note held into a triplet beat stops at the beat first', () => {
  assert.deepEqual(pieces(6, 14), [6, 8]);
});

test('a chord held over the barline under a later bass stays in its own voice', () => {
  const notes = [];
  [[36, [52, 55, 60]], [41, [53, 57, 60]]].forEach(([b, c], i) => {
    const o = i * 4;
    notes.push(...chord(c, o, 3.9), n(b, o + 2, 1.9, 0.7));
    for (let q = 0; q < 8; q++) notes.push(n(74 + (q % 3), o + q * 0.5, 0.45, 0.6));
  });
  checkScore(toMusicXML(arrange(notes, { bpm: 120 })));
});

test('a new chord whose notes were all in the old one is still a new chord', () => {
  for (const [a, b, roots] of [
    [[36, 52, 55, 59], [40, 52, 55, 59], [0, 4]],
    [[41, 57, 60, 64], [45, 57, 60, 64], [5, 9]],
    [[38, 53, 57, 60], [41, 53, 57, 60], [2, 5]],
  ]) {
    const notes = [];
    for (let i = 0; i < 6; i++) notes.push(...chord(i % 2 ? b : a, i * 2, 1.9), n(76, i * 2, 1.9, 0.6));
    assert.deepEqual(arrange(notes, { bpm: 120 }).chords.map((c) => c.chord.root), [0, 1, 0, 1, 0, 1].map((k) => roots[k]));
  }
});

test('live chords: Cmaj7 then Em shows Em', () => {
  const live = currentChord([...chord([36, 52, 55, 59], 0, 1.5), ...chord([40, 52, 55, 59], 1.5, 1.5)]);
  assert.equal(live.chord.symbol, 'Em');
});

test('estimateTempo: slow quarter notes are not read at double', () => {
  for (const bpm of [58, 60, 66]) {
    const got = estimateTempo(Array.from({ length: 32 }, (_, i) => n(60 + (i % 5), i * (60 / bpm) + (i % 3 - 1) * 0.008, 0.6))).bpm;
    assert.ok(Math.abs(got - bpm) < 3, `${bpm}: ${got}`);
  }
});

test('cleanNotes keeps softer repeats of a whole chord', () => {
  const notes = [];
  for (let i = 0; i < 8; i++) notes.push(...chord([48, 52, 55], i * 0.5, 0.5, i % 2 ? 0.45 : 0.65));
  assert.equal(cleanNotes(notes).length, 24);
});

/** Beats of a second: one tune note for each place, over a bass note on each beat. */
const row = (beats, bass = beats.map(() => [0])) => [
  ...beats.flatMap((at, b) => at.map((p, i) => n(72 + ((b * 5 + i * 2) % 12), b + p, 0.95 * ((at[i + 1] ?? 1) - p), 0.8))),
  ...bass.flatMap((at, b) => at.map((p, i) => n(43 + (i % 3) * 5, b + p, 0.95 * ((at[i + 1] ?? 1) - p), 0.6))),
];
const even = (k) => Array.from({ length: k }, (_, i) => i / k);
const placesIn = (arr, voice, beat) => engrave(arr).voices[voice].filter((e) => Math.floor(e.startDiv / 12) === beat).map((e) => e.startDiv % 12);
const inTime = (beats, bass) => ({ ...arrange(row(beats, bass), { bpm: 60 }), beats: beats.map((_, i) => i), bpm: 60, bar: { perBar: 4, first: 0 } });

test('fast notes: six and eight to a beat, and two against three, are written as played', () => {
  const four = Array(8).fill(even(4));
  const eight = inTime([...four.slice(0, 5), even(8), ...four.slice(6)]);
  assert.deepEqual(placesIn(eight, 1, 5), [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5]);
  const xml = toMusicXML(eight);
  assert.ok(xml.includes('<divisions>24</divisions>') && xml.includes('<duration>3</duration>') && xml.includes('<type>32nd</type>'));
  checkScore(xml);
  const six = inTime(Array(8).fill(even(6)));
  assert.deepEqual(placesIn(six, 1, 5), [0, 2, 4, 6, 8, 10]);
  checkScore(toMusicXML(six));
  const against = inTime(Array(8).fill(even(3)), Array(8).fill(even(2)));
  assert.deepEqual([placesIn(against, 1, 5), placesIn(against, 5, 5)], [[0, 4, 8], [0, 6]]);
  checkScore(toMusicXML(against));
});

test('together: in a song of sixteenths uneven ones stay sixteenths, and a slide is not a rhythm', () => {
  const at = Array.from({ length: 12 }, (_, b) => [0, 0.25, 0.5, 0.75].map((p) => b + p)).flat();
  const late = at.map((p) => (p === 5.25 ? 5.3 : p === 5.75 ? 5.7 : p)); // hurried in the middle of the beat
  const { snap } = together(late, 0.5, 72);
  assert.deepEqual(late.map((p) => snap.get(p) / 12), at);
  const slide = [...at.filter((p) => p !== 6.25), 6.25, 6.38, 6.44].sort((a, b) => a - b); // into the note on the half
  const read = together(slide, 0.5, 56).snap;
  assert.deepEqual([6, 6.25, 6.38, 6.44, 6.5, 6.75].map((p) => read.get(p) / 12), [6, 6.25, 6.5, 6.5, 6.5, 6.75]);
});

test('a slide into a note is small notes and has no say in the rhythm', () => {
  const beats = Array.from({ length: 8 }, () => even(4));
  const slide = [[77, 5.55], [76, 5.62], [75, 5.68], [74, 5.75]].map(([m, at], i) => n(m, at, i < 3 ? 0.06 : 0.24, 0.7)); // into the last sixteenth
  const notes = [...row(beats).filter((x) => x.midi < 60 || x.start < 5.2 || x.start >= 6), n(81, 5.25, 0.28, 0.8), ...slide];
  const arr = { ...arrange(notes, { bpm: 60 }), beats: beats.map((_, i) => i), bpm: 60, bar: { perBar: 4, first: 0 } };
  const beat = [...engrave(arr).voices[1]].filter((e) => e.startDiv >= 60 && e.startDiv < 72);
  assert.deepEqual(beat.map((e) => e.startDiv % 12), [0, 3, 9]);
  assert.deepEqual(beat[2].notes.map((x) => x.midi), [74]);
  assert.deepEqual(beat[2].grace.map((x) => x.midi), [77, 76, 75]);
  // The same steps in a row at one pace are a run.
  const run = { ...arrange(row(Array.from({ length: 8 }, () => even(8))).map((x) => (x.midi > 60 ? { ...x, midi: 72 + (Math.round(x.start * 8) % 7) } : x)), { bpm: 60 }), beats: beats.map((_, i) => i), bpm: 60, bar: { perBar: 4, first: 0 } };
  assert.equal(engrave(run).voices[1].filter((e) => e.grace?.length).length, 0);
});

test('swung: a piece in triplets is no swing', () => {
  const beats = (list) => list.flatMap((at, b) => at.map((p) => b + p));
  const jazz = beats(Array.from({ length: 16 }, (_, b) => (b % 5 === 4 ? even(3) : [0, 0.6 + 0.01 * (b % 7)])));
  assert.ok(swingIn(jazz) > 0.6);
  assert.equal(swingIn(beats(Array.from({ length: 16 }, (_, b) => (b % 3 ? even(3) : [0, 2 / 3])))), 0.5);
  assert.equal(swingIn(beats(Array.from({ length: 16 }, (_, b) => (b % 3 ? [0, 2 / 3] : [0, 0.5])))), 0.5);
  assert.equal(swingIn([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]), 0.5);
});

test('any places in a beat give whole bars and complete triplets', () => {
  let seed = 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const grids = [[0, 6], [0, 4, 8], [0, 3, 6, 9], [0, 2, 4, 6, 8, 10], [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]];
  const how = { pitch: () => '<pitch><step>C</step><octave>4</octave></pitch>' };
  for (let round = 0; round < 400; round++) {
    const starts = Array.from({ length: 4 }, (_, b) => grids[Math.floor(rnd() * 6)].filter(() => rnd() < 0.55).map((p) => 12 * b + p)).flat();
    if (!starts.length) continue;
    const events = starts.map((s, i) => ({ startDiv: s, durDiv: (starts[i + 1] ?? 48) - s, notes: [{ midi: 60, amp: 1 }] })).filter((e) => e.durDiv > 0 && rnd() < 0.85);
    const xml = fileXml('', '', `<part id="P1"><measure number="1"><attributes><divisions>12</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${voiceXml(events, 0, 48, 1, how, '')}</measure></part>`);
    checkScore(xml);
    const dotted = fileXml('', '', `<part id="P1"><measure number="1"><attributes><divisions>8</divisions><time><beats>12</beats><beat-type>8</beat-type></time></attributes>${voiceXml(events, 0, 48, 1, { ...how, compound: true }, '')}</measure></part>`);
    checkScore(dotted);
    assert.ok(!dotted.includes('<tuplet'));
  }
});

test('a song in triplets is written in 12/8, or 9/8, without a 3 over every beat', () => {
  for (const perBar of [4, 3]) {
    const beats = 8 * perBar;
    const slowRock = { ...inTime(Array.from({ length: beats }, (_, b) => (b % 4 === 3 ? [0, 2 / 3] : [0])), Array(beats).fill(even(3))), bar: { perBar, first: 0 } };
    const xml = toMusicXML(slowRock);
    checkScore(xml);
    assert.ok(xml.includes(`<beats>${3 * perBar}</beats><beat-type>8</beat-type>`) && xml.includes('<beat-unit-dot/><per-minute>60<') && xml.includes('<sound tempo="90"/>'));
    assert.ok(!xml.includes('<tuplet') && xml.includes('<type>eighth</type>'));
    const midi = toMidi(slowRock);
    const at = Buffer.from(midi).indexOf(Buffer.from([0xff, 0x58, 0x04]));
    assert.deepEqual([...midi.slice(at + 3, at + 5)], [3 * perBar, 3]);
    assert.ok(keysFree(midi));
  }
  const some = inTime(Array.from({ length: 16 }, (_, b) => (b % 4 === 3 ? even(3) : even(2)))); // here and there a triplet
  assert.ok(toMusicXML(some).includes('<beats>4</beats><beat-type>4</beat-type>'));
});

test('random pieces: valid scores, and a key is never struck while it is down', () => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let round = 0; round < 150; round++) {
    const step = [0.25, 1 / 6, 0.125, 0.07][round % 4];
    const notes = Array.from({ length: 2 + Math.floor(rnd() * 50) }, () => n(33 + Math.floor(rnd() * 55), Math.floor(rnd() * 50) * step, step * (0.9 + Math.floor(rnd() * 12)), 0.3 + rnd() * 0.6));
    const arr = arrange(notes, round % 3 ? { bpm: 40 + Math.floor(rnd() * 200) } : {});
    checkScore(toMusicXML(arr));
    assert.ok(keysFree(toMidi(arr)), `round ${round}`);
  }
});

// ---- 3/4 ----

/** Bass on beat 1, ringing for the bar, and chords on the other beats. */
const oompah = (bars, perBar, beat = 0.5) => bars.flatMap(([b, v], i) => [
  n(b, i * perBar * beat, perBar * beat * 0.95, 0.7),
  ...Array.from({ length: perBar - 1 }, (_, k) => chord(v, (i * perBar + k + 1) * beat, beat * 0.9)).flat(),
]);
const TUNE = [[36, [55, 60, 64]], [41, [57, 60, 65]], [43, [55, 59, 65]], [36, [55, 60, 64]], [41, [57, 60, 65]], [43, [55, 59, 65]], [36, [55, 60, 64]]];

test('a waltz is written in 3/4, the same chords over four beats in 4/4', () => {
  for (const perBar of [3, 4]) {
    const arr = arrange(oompah(TUNE, perBar));
    const xml = toMusicXML(arr);
    checkScore(xml);
    assert.ok(xml.includes(`<beats>${perBar}</beats>`), `${perBar} beats`);
    assert.equal(engrave(arr).measures, TUNE.length);
    const at = Buffer.from(toMidi(arr)).indexOf(Buffer.from([0xff, 0x58, 0x04]));
    assert.equal(toMidi(arr)[at + 3], perBar);
  }
});

test('a new chord on every beat, or few chords, stays in 4/4', () => {
  const spans = (starts) => starts.map((b, i) => ({ start: b * 0.5, end: (starts[i + 1] ?? b + 1) * 0.5, notes: [], chord: { symbol: `C${i}`, root: 0, quality: '' } }));
  const measure = (starts) => engrave(arrOf({ chords: spans(starts), melody: [n(72, 0, 6)] })).measure;
  assert.equal(measure([0, 1, 2, 3, 4, 5, 6, 7]), 48);
  assert.equal(measure([0, 3, 6]), 48);
  assert.equal(measure([0, 3, 6, 9, 12]), 36);
});

test('pieces: beats stay visible in 3/4', () => {
  assert.deepEqual(pieces(0, 36, 36), [36]);
  assert.deepEqual(pieces(12, 24, 36), [24]);
  assert.deepEqual(pieces(6, 30, 36), [12, 6, 12]);
  assert.deepEqual(pieces(24, 12, 36), [12]);
});

// ---- second voices ----

const under = (tune, inner) => arrOf({ melody: tune, voicing: inner.map((x) => ({ ...x, hand: 'R' })), bass: [n(40, 0, 1.9), n(43, 2, 1.9)] });
const barOf = (arr) => /<measure number="1">.*?<\/measure>/s.exec(toMusicXML(arr))[0].split('<backup>')[0];

test('engrave: an inner note struck where the tied part of a tune note begins joins it in one chord', () => {
  const arr = under([n(76, 0.375, 0.6), n(77, 1, 0.9)], [n(67, 0.5, 0.2)]); // E5 from beat 1.75, G4 on beat 2
  const { voices } = engrave(arr);
  assert.deepEqual(voices[2].map((e) => [e.startDiv, e.joins]), [[12, true]]);
  const xml = barOf(arr);
  const chord = xml.match(/<note>.*?<\/note>/gs).find((x) => x.includes('<step>G</step>'));
  assert.ok(!chord.includes('<tie '), 'the new note is struck');
  assert.match(xml, /<note><chord\/><pitch><step>E<\/step><octave>5<\/octave><\/pitch><duration>12<\/duration><tie type="stop"\/>/, 'the held one is not');
  assert.ok(!toMusicXML(arr).includes('<voice>2</voice>'));
});

test('engrave: one late note under a held one, or one under a short one, needs no second voice', () => {
  const late = engrave(under([n(76, 0, 0.98), n(77, 1, 0.9)], [n(67, 0.75, 0.2)])).voices;
  assert.deepEqual(late[1].slice(0, 3).map((e) => [e.startDiv, e.durDiv, e.notes[0].midi]), [[0, 18, 76], [18, 6, 67], [24, 24, 77]]);
  assert.deepEqual(late[2], []);
  const short = engrave(under([n(76, 0, 0.48), n(77, 0.5, 0.9)], [n(67, 0.25, 0.2)])).voices;
  assert.deepEqual(short[1].slice(0, 3).map((e) => [e.startDiv, e.durDiv]), [[0, 6], [6, 6], [12, 24]]);
  assert.deepEqual(short[2], []);
});

test('engrave: a line under a held note keeps its own voice', () => {
  const { voices } = engrave(under([n(76, 0, 0.98), n(77, 1, 0.9)], [n(60, 0.25, 0.2), n(64, 0.5, 0.2), n(67, 0.75, 0.2)]));
  assert.deepEqual(voices[2].map((e) => [e.startDiv, Boolean(e.joins)]), [[6, false], [12, false], [18, false]]);
  assert.deepEqual([voices[1][0].startDiv, voices[1][0].durDiv], [0, 24]);
});

test('engrave: nothing that joins a held note is lost when that note ends at the barline', () => {
  const bass = n(36, 3, 2.2); // from the last beat on into the next bar
  const chord = [n(48, 4, 1), n(52, 4, 1)]; // struck on its first beat
  const [one, two] = handVoices([{ t: 3, div: 36, lead: bass, notes: [bass] }, { t: 4, div: 48, notes: chord }], (t) => t * 12, 48, 'bass');
  const covered = (e) => one.some((x) => x.startDiv < e.startDiv && x.startDiv + x.durDiv > e.startDiv);
  assert.deepEqual([...one, ...two].flatMap((e) => e.notes.map((x) => x.midi)).sort((a, b) => a - b), [36, 48, 52]);
  for (const e of two) assert.ok(!e.joins || covered(e), 'it joins nothing');
});

test('engrave: every note that is played is in the MusicXML', () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  let joined = 0;
  for (let round = 0; round < 80; round++) {
    const line = (lo, hi, many) => Array.from({ length: many }, () => n(lo + Math.floor(random() * (hi - lo)), Math.floor(random() * 32) / 8, 0.1 + random() * 1.4)).sort((a, b) => a.start - b.start);
    const single = (notes) => notes.filter((x, i) => !notes.slice(0, i).some((y) => y.start === x.start));
    const tune = single(line(72, 84, 6));
    const arr = arrOf({ melody: tune, voicing: [...line(60, 71, 7).map((x) => ({ ...x, hand: 'R' })), ...[...line(48, 53, 3).filter((x) => x.start < 1.5), n(50, 2, 0.4)].flatMap((x) => [{ ...x, hand: 'L' }, { ...x, midi: x.midi + 5, hand: 'L' }])], bass: [...single(line(33, 45, 3).filter((x) => x.start < 1.5)), n(40, 1.5, 0.6 + random())] }); // held over the barline
    const { voices } = engrave(arr);
    const struck = Object.values(voices).flat().flatMap((e) => [...e.notes, ...(e.grace ?? [])]).length;
    const written = toMusicXML(arr).match(/<note[ >].*?<\/note>/gs).filter((x) => x.includes('<pitch>') && !x.includes('<tie type="stop"/>')).length;
    assert.equal(written, struck, `round ${round}`);
    joined += Object.values(voices).flat().filter((e) => e.joins).length;
  }
  assert.ok(joined > 10, `${joined}`);
});
