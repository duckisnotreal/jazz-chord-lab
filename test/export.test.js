import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toMusicXML, fileName } from '../src/export/musicxml.js';
import { playedMidi, toMidi } from '../src/export/midi.js';
import { arrange } from '../src/arrange/arrange.js';
import { CHORD_TYPES, chordTones, parseSymbol } from '../src/music/chords.js';
import { iiVI, n } from './helpers.js';

// ---- small XML checks (test code only) ----

/** Throws unless every open tag is closed in order. */
function assertWellFormed(xml) {
  const body = xml.replace(/<\?xml[^>]*\?>/, '').replace(/<!DOCTYPE[^>]*>/, '');
  const stack = [];
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g)) {
    const [, close, name, , self] = m;
    if (self) continue;
    if (close) {
      const top = stack.pop();
      assert.equal(top, name, `</${name}> closes <${top}>`);
    } else stack.push(name);
  }
  assert.deepEqual(stack, [], 'unclosed tags');
  // nothing that looks like a tag was skipped by the regex
  const tags = body.match(/<[^>]*>/g) ?? [];
  const matched = body.match(/<(\/?)([A-Za-z][\w-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g) ?? [];
  assert.equal(matched.length, tags.length, 'malformed tag');
}

/** Per measure, per voice: summed durations of notes (chord notes counted once). */
function voiceSums(xml) {
  return [...xml.matchAll(/<measure number="(\d+)">([\s\S]*?)<\/measure>/g)].map(([, num, body]) => {
    const sums = {};
    for (const [, note] of body.matchAll(/<note(?: print-object="no")?>([\s\S]*?)<\/note>/g)) {
      if (note.includes('<chord/>') || /<grace[ \/]/.test(note)) continue; // take no time
      const voice = /<voice>(\d+)<\/voice>/.exec(note)[1];
      sums[voice] = (sums[voice] ?? 0) + Number(/<duration>(\d+)<\/duration>/.exec(note)[1]);
    }
    return { num: Number(num), sums };
  });
}

/** All checks every exported score must pass. */
function assertValidScore(xml) {
  assertWellFormed(xml);
  assert.equal(xml.match(/<measure /g).length, xml.match(/<\/measure>/g).length);
  for (const { num, sums } of voiceSums(xml)) {
    assert.ok('1' in sums && '5' in sums, `measure ${num} has voices 1 and 5`);
    for (const [v, d] of Object.entries(sums)) assert.equal(d, 4 * Number(/<divisions>(\d+)</.exec(xml)[1]), `measure ${num} voice ${v}`);
  }
  // Every <type> is a real note type; triplets carry 3:2.
  for (const [, note] of xml.matchAll(/<note(?: print-object="no")?>([\s\S]*?)<\/note>/g)) {
    assert.match(note, /<type>(whole|half|quarter|eighth|16th|32nd)<\/type>/);
  }
  // xmllint: always well-formedness; the XSD too when MUSICXML_XSD points at one.
  const lint = spawnSync('xmllint', ['--version']);
  if (lint.error) return;
  const dir = mkdtempSync(join(tmpdir(), 'mxl-'));
  try {
    const file = join(dir, 'score.musicxml');
    writeFileSync(file, xml);
    const args = ['--noout', '--nonet'];
    if (process.env.MUSICXML_XSD) args.push('--schema', process.env.MUSICXML_XSD);
    const r = spawnSync('xmllint', [...args, file], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const span = (start, end, symbol, unsure = false) => {
  const p = parseSymbol(symbol);
  return {
    start, end, notes: [], candidates: [], unsure,
    chord: { symbol, root: p.root, quality: p.quality, bass: p.bass, tones: chordTones(symbol), score: 1 },
  };
};

const arrOf = (fields) => ({
  bpm: 120, beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], key: { tonic: 0, mode: 'major', score: 1 },
  chords: [], melody: [], voicing: [], bass: [], split: 60, ...fields,
});

// ---- MusicXML ----

test('ii-V-I: two staves, three <harmony>, m9 / 13 / maj9 kinds, valid score', () => {
  const xml = toMusicXML(arrange(iiVI(), { bpm: 120 }), { title: 'ii-V-I' });
  assert.ok(xml.includes('<staves>2</staves>'));
  assert.equal(xml.match(/<harmony/g).length, 3);
  assert.ok(xml.includes('<kind text="m9">minor-ninth</kind>'));
  assert.ok(xml.includes('<kind text="13">dominant-13th</kind>'));
  assert.ok(xml.includes('<kind text="maj9">major-ninth</kind>'));
  assert.ok(xml.includes('<sign>G</sign>') && xml.includes('<sign>F</sign>'));
  assert.ok(xml.includes('<fifths>0</fifths>'));
  assert.ok(xml.includes('<beats>4</beats>') && xml.includes('<beat-type>4</beat-type>'));
  assert.ok(xml.includes('<divisions>12</divisions>'));
  assert.ok(xml.includes('<work-title>ii-V-I</work-title>'));
  assert.equal(xml.match(/<measure /g).length, 3);
  // melody E5 in voice 1 of staff 1; bass D2 in voice 5 of staff 2
  assert.match(xml, /<step>E<\/step><octave>5<\/octave><\/pitch><duration>48<\/duration><voice>1<\/voice><type>whole<\/type>/);
  assert.match(xml, /<step>D<\/step><octave>2<\/octave><\/pitch><duration>48<\/duration><voice>5<\/voice>/);
  assertValidScore(xml);
});

test('B-flat: fifths -2, Bb7 root B/-1, all pitches spelled with flats, unsure marked', () => {
  const arr = arrOf({
    key: { tonic: 10, mode: 'major', score: 1 },
    chords: [span(0, 2, 'Bb7', true), span(2, 4, 'Ebmaj7')],
    melody: [n(70, 0, 1), n(75, 1, 1), n(68, 2, 2)], // Bb4 Eb5 Ab4
    voicing: [n(62, 0, 2), n(68, 0, 2), n(63, 2, 2), n(67, 2, 2)],
    bass: [n(46, 0, 2), n(39, 2, 2)], // Bb2, Eb2
  });
  const xml = toMusicXML(arr);
  assert.ok(xml.includes('<fifths>-2</fifths>'));
  assert.ok(xml.includes('<mode>major</mode>'));
  assert.ok(xml.includes('<root><root-step>B</root-step><root-alter>-1</root-alter></root>'));
  assert.ok(xml.includes('<root><root-step>E</root-step><root-alter>-1</root-alter></root>'));
  assert.ok(xml.includes('<kind text="7">dominant</kind>'));
  assert.ok(!xml.includes('A#'));
  assert.ok(!xml.includes('<alter>1</alter>'));
  assert.match(xml, /<step>B<\/step><alter>-1<\/alter><octave>4<\/octave>/);
  assert.match(xml, /<step>A<\/step><alter>-1<\/alter><octave>4<\/octave>/);
  assert.match(xml, /<step>E<\/step><alter>-1<\/alter><octave>2<\/octave>/);
  assert.equal(xml.match(/<words>\?<\/words>/g).length, 1);
  assert.match(xml, /<direction placement="above"><direction-type><words>\?<\/words><\/direction-type>/);
  assertValidScore(xml);
});

test('minor key uses its relative major for <fifths>', () => {
  const xml = toMusicXML(arrOf({ key: { tonic: 7, mode: 'minor', score: 1 }, melody: [n(67, 0, 2)] }));
  assert.ok(xml.includes('<fifths>-2</fifths>')); // G minor -> Bb major
  assert.ok(xml.includes('<mode>minor</mode>'));
  assertValidScore(xml);
});

test('slash chord gets <bass>, altered dominants get <degree>s, harmony offset inside a note', () => {
  const arr = arrOf({
    chords: [span(0, 0.5, 'F/A'), span(0.5, 1, 'G7b9'), span(1, 1.5, 'C7alt'), span(1.5, 2, 'Fmaj7#11')],
    melody: [n(72, 0, 2)], // one whole note: harmonies 2-4 sit inside it with offsets
    bass: [n(45, 0, 0.5), n(43, 0.5, 0.5), n(36, 1, 0.5), n(41, 1.5, 0.5)],
  });
  const xml = toMusicXML(arr);
  assert.ok(xml.includes('<bass><bass-step>A</bass-step></bass>'));
  assert.match(xml, /<kind text="7b9">dominant<\/kind><degree><degree-value>9<\/degree-value><degree-alter>-1<\/degree-alter><degree-type>add<\/degree-type><\/degree>/);
  assert.ok(xml.includes('<kind text="7alt">dominant</kind>'));
  assert.ok(xml.includes('<degree-value>13</degree-value><degree-alter>-1</degree-alter>'));
  assert.ok(xml.includes('<degree-value>11</degree-value><degree-alter>1</degree-alter>'));
  assert.ok(xml.includes('<offset>12</offset>') && xml.includes('<offset>24</offset>') && xml.includes('<offset>36</offset>'));
  assertValidScore(xml);
});

test('every quality in the dictionary maps to a valid kind', () => {
  const qualities = CHORD_TYPES.map((t) => t.quality);
  assert.ok(qualities.length >= 38);
  const chords = qualities.map((q, i) => span(i * 0.5, (i + 1) * 0.5, `C${q}`));
  const xml = toMusicXML(arrOf({ chords, melody: [n(72, 0, qualities.length * 0.5)] }));
  assert.equal(xml.match(/<harmony/g).length, qualities.length);
  const kinds = [...xml.matchAll(/<kind text="([^"]*)">([^<]+)<\/kind>/g)];
  assert.deepEqual(kinds.map((k) => k[1]), qualities.map((q) => (q === 'mMaj7' ? 'm(maj7)' : q)));
  assert.ok(!kinds.some((k) => k[2] === 'other' || k[2] === 'none'));
  assertValidScore(xml);
});

test('barline crossing: a note from beat 3 to beat 6 is tied over the bar', () => {
  const xml = toMusicXML(arrOf({ melody: [n(72, 1, 1.5), n(74, 2.5, 1)], beats: [0] })); // divs 24 to 60, then on
  assert.equal(xml.match(/<measure /g).length, 2);
  assert.ok(xml.includes('<tie type="start"/>') && xml.includes('<tie type="stop"/>'));
  assert.ok(xml.includes('<tied type="start"/>') && xml.includes('<tied type="stop"/>'));
  assertValidScore(xml);
});

test('durations with no single type are tied; triplets get 3:2', () => {
  // 28 divisions (a half and a third of a beat) from 0, then the rest of that triplet
  const xml = toMusicXML(arrOf({ melody: [n(72, 0, 28 / 24), n(74, 28 / 24, 4 / 24), n(76, 32 / 24, 4 / 24)], beats: [0] }));
  assert.ok(xml.includes('<tie type="start"/>'));
  assert.ok(xml.includes('<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>'));
  assertValidScore(xml);
});

test('voicing notes sharing a start and duration are written as one <chord/>', () => {
  const xml = toMusicXML(arrOf({ melody: [n(76, 0, 2)], voicing: [n(64, 0, 2), n(67, 0, 2), n(71, 0, 2), n(52, 0, 2), n(55, 0, 2)], bass: [n(36, 0, 2)] }));
  const m = /<measure number="1">([\s\S]*?)<\/measure>/.exec(xml)[1];
  const notesOf = [...m.matchAll(/<note(?: print-object="no")?>([\s\S]*?)<\/note>/g)].map((x) => x[1]);
  // Same rhythm in a hand: one voice, one chord.
  const rh = notesOf.filter((x) => x.includes('<voice>1</voice>'));
  assert.equal(rh.length, 4);
  assert.equal(rh.filter((x) => x.includes('<chord/>')).length, 3);
  const lh = notesOf.filter((x) => x.includes('<voice>5</voice>'));
  assert.equal(lh.length, 3);
  assert.ok(!notesOf.some((x) => /<voice>[26]</.test(x)));
  for (const x of lh) assert.ok(x.includes('<staff>2</staff>'));
  assert.ok(xml.includes('<backup><duration>48</duration></backup>'));
  assertValidScore(xml);
});

test('a messy, off-grid performance still gives a valid score (fixed pseudo-random notes)', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const notes = [];
  for (let i = 0; i < 120; i++) {
    const start = rnd() * 20;
    notes.push(n(36 + Math.floor(rnd() * 50), start, 0.03 + rnd() * 1.5, 0.3 + rnd() * 0.7));
  }
  const arr = arrange(notes, { bpm: 97 });
  const xml = toMusicXML(arr);
  assert.ok(xml.match(/<measure /g).length >= 8);
  assertValidScore(xml);
  const bytes = toMidi(arr);
  assert.equal(chunks(bytes).length, 4);
});

test('toMusicXML(arrange([])) is a valid score with one measure of whole rests on both staves', () => {
  const xml = toMusicXML(arrange([]));
  assert.equal(xml.match(/<measure /g).length, 1);
  assert.equal(xml.match(/<rest measure="yes"\/>/g).length, 2);
  assert.ok(!xml.includes('<harmony'));
  assert.ok(!xml.includes('<pitch>'));
  assertValidScore(xml);
});

test('title is XML-escaped', () => {
  const xml = toMusicXML(arrange([]), { title: 'Tom & Jerry <live>' });
  assert.ok(xml.includes('<work-title>Tom &amp; Jerry &lt;live&gt;</work-title>'));
  assertValidScore(xml);
});

test('fileName: the title, without what a disk does not allow', () => {
  assert.equal(fileName('My Song! (Live)'), 'My Song! (Live)');
  assert.equal(fileName('  Đừng Hỏi Em:  piano / solo? '), 'Đừng Hỏi Em piano solo');
  assert.equal(fileName('Ro\u0302\u0300i Em Se\u0303'), 'Rồi Em Sẽ', 'letters and accents apart are put together');
  assert.equal(fileName('夜に駆ける'), '夜に駆ける');
  assert.equal(fileName('..\\..\\x\u0000\u202e.pdf.'), 'x .pdf');
  for (const empty of ['', undefined, '***', ' . ']) assert.equal(fileName(empty), 'Noctave transcription');
  assert.equal(fileName('x'.repeat(200)).length, 80);
  assert.equal([...fileName('🎹'.repeat(200))].length, 80, 'no half signs');
});

// ---- MIDI ----

/** Chunks of an SMF: [{id, data}] */
function chunks(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; ) {
    const id = String.fromCharCode(...bytes.slice(i, i + 4));
    const len = (bytes[i + 4] << 24) | (bytes[i + 5] << 16) | (bytes[i + 6] << 8) | bytes[i + 7];
    out.push({ id, data: bytes.slice(i + 8, i + 8 + len) });
    i += 8 + len;
  }
  return out;
}

/** Decode a track's events: [{tick, type, ...}] (running status not used by the writer). */
function events(data) {
  const out = [];
  let tick = 0;
  for (let i = 0; i < data.length; ) {
    let delta = 0;
    for (;;) {
      const b = data[i++];
      delta = (delta << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    tick += delta;
    const status = data[i++];
    if (status === 0xff) {
      const type = data[i++];
      const len = data[i++];
      out.push({ tick, meta: type, data: [...data.slice(i, i + len)] });
      i += len;
    } else {
      out.push({ tick, status: status & 0xf0, note: data[i], vel: data[i + 1] });
      i += (status & 0xf0) === 0xc0 ? 1 : 2; // which sound: one number only
    }
  }
  return out;
}

test('toMidi: MThd, type 1, 480 ticks, conductor + 2 note tracks, tempo and notes from the grid', () => {
  const arr = arrange(iiVI(), { bpm: 120 });
  const bytes = toMidi(arr);
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual([...bytes.slice(0, 4)], [0x4d, 0x54, 0x68, 0x64]);
  const [head, ...tracks] = chunks(bytes);
  assert.equal(head.id, 'MThd');
  assert.deepEqual([...head.data], [0, 1, 0, 3, 0x01, 0xe0]);
  assert.equal(tracks.length, 3);
  for (const t of tracks) assert.equal(t.id, 'MTrk');
  const evs = tracks.map((t) => events(t.data));
  const tempo = evs[0].find((e) => e.meta === 0x51);
  assert.deepEqual(tempo.data, [0x07, 0xa1, 0x20]); // 500000 us per quarter
  const noteTracks = evs.filter((e) => e.some((x) => x.status === 0x90));
  assert.ok(noteTracks.length >= 2);
  for (const e of evs) assert.deepEqual(e.at(-1), { tick: e.at(-1).tick, meta: 0x2f, data: [] });
  // right hand: E5 0-1920, D5 1920-3840 ...; left hand has the D2 bass at tick 0
  const rhOn = evs[1].filter((x) => x.status === 0x90);
  assert.deepEqual(rhOn.filter((x) => x.note >= 74).map((x) => [x.note, x.tick]), [[76, 0], [74, 1920], [76, 3840]]);
  for (const x of rhOn) assert.ok(x.note >= 55); // a chord just under the split stays in one hand
  const lhOn = evs[2].filter((x) => x.status === 0x90);
  assert.ok(lhOn.some((x) => x.note === 38 && x.tick === 0));
  for (const x of lhOn) assert.ok(x.note <= 65);
  // every note-on has a matching note-off later
  for (const e of evs.slice(1)) {
    const ons = e.filter((x) => x.status === 0x90).length;
    assert.equal(e.filter((x) => x.status === 0x80).length, ons);
  }
});

test('toMidi on an empty arrangement is a valid file with empty note tracks', () => {
  const bytes = toMidi(arrange([]));
  const [head, ...tracks] = chunks(bytes);
  assert.equal(head.id, 'MThd');
  assert.equal(tracks.length, 3);
  assert.equal(bytes.length, 14 + tracks.reduce((s, t) => s + 8 + t.data.length, 0));
});

test('score notes are spelled in their chord: C# in A7 (key of C), Cb with the right octave in Db7', () => {
  const chords = [span(0, 2, 'A7'), span(2, 4, 'Db7')];
  const xml = toMusicXML(arrOf({ chords, melody: [n(73, 0, 2), n(71, 2, 2)] }));
  assert.match(xml, /<step>C<\/step><alter>1<\/alter><octave>5<\/octave>/);
  assert.match(xml, /<step>C<\/step><alter>-1<\/alter><octave>5<\/octave>/);
  assertValidScore(xml);
});

test('Ebmaj7 in G major: symbol, harmony and notes all say Eb', () => {
  const bar = (t, midis) => midis.map((m) => n(m, t, 1.98, 0.5));
  const notes = [...bar(0, [43, 54, 59, 62]), ...bar(2, [39, 55, 58, 62]), ...bar(4, [45, 55, 60, 64]), ...bar(6, [38, 54, 60, 64])];
  const arr = arrange(notes, { bpm: 120 });
  assert.equal(arr.chords[1].chord.symbol, 'Ebmaj7');
  const xml = toMusicXML({ ...arr, key: { tonic: 7, mode: 'major', score: 1 } });
  assert.ok(xml.includes('<root><root-step>E</root-step><root-alter>-1</root-alter></root>'));
  assert.ok(!xml.includes('<step>D</step><alter>1</alter>'));
});

test('playedMidi: every note at its own time and as hard as it was struck, with the pedal', () => {
  const notes = [
    { start: 1.0104, end: 1.5, midi: 60, amp: 0.5 },
    { start: 0.25, end: 0.9, midi: 48, amp: 0.8 },
    { start: 1.3, end: 2, midi: 60, amp: 1 }, // struck again before the key was seen to go up
    { start: 1.3003, end: 1.4, midi: 60, amp: 0.3 }, // no key can do that
  ];
  const read = (bytes) => events(chunks(bytes)[2].data);
  const at = (s) => Math.round(s * 960);
  assert.deepEqual(read(playedMidi(notes, [{ start: 0.3, end: 1.9 }])).filter((e) => [0x80, 0x90, 0xb0].includes(e.status)).map((e) => [e.tick, e.status, e.note, e.vel]), [
    [at(0.25), 0x90, 48, 102],
    [at(0.3), 0xb0, 64, 127],
    [at(0.9), 0x80, 48, 0],
    [at(1.0104), 0x90, 60, 64],
    [at(1.3), 0x80, 60, 0],
    [at(1.3), 0x90, 60, 127],
    [at(1.9), 0xb0, 64, 0],
    [at(2), 0x80, 60, 0],
  ]);
  assert.equal(read(playedMidi([])).length, 3, 'name, sound and end only');
});
