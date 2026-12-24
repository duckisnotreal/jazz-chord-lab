import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { arrangeBand, arrangeRounds, DRUM, layOut, PLAYERS, STYLES } from '../src/band/parts.js';
import { bandToMidi, bandToMusicXML } from '../src/band/score.js';
import { drumSound } from '../src/band/drum-sounds.js';
import { inOrder, played, swingAt } from '../src/band/player.js';
import { songForBand } from '../src/band/from-song.js';
import { readBars } from '../src/band/read-bars.js';
import { DIVISIONS as Q } from '../src/export/engrave.js';
import { chordTones, parseSymbol } from '../src/music/chords.js';
import { pc } from '../src/music/theory.js';

const C = { tonic: 0, mode: 'major' };
const TUNES = [
  'Dm9 | G13 | Cmaj9 | Cmaj9',
  'Dm9 | G13 | Cmaj9 | A7b9 | Dm7 G7 | Em7b5 A7alt | Dm9 G7sus4 | C69',
  'F7 | Bb7 | F7 | Cm7 F7 | Bb7 | Bdim7 | F7/C | D7b9 | Gm7 | C7 | F7 D7 | Gm7 C7',
  'C | Am | F | G',
  'Ebmaj7#11 | Abm6 | Dbmaj7 | Gbsus2 Gb Baug E7#9',
  'C',
];
const songOf = (text, style, more = {}) => ({ ...layOut(readBars(text).bars, style.per), per: style.per, bpm: style.bpm, key: C, ...more });
const each = (run) => {
  for (const style of STYLES) for (const text of TUNES) for (const seed of [1, 2, 3]) {
    const song = songOf(text, style);
    run(song, arrangeBand(song, { style: style.id, seed }), `${style.id} ${seed} ${text}`, style);
  }
};

test('band: every player stays in the song, in its range and plays one thing at a time', () => {
  each((song, parts, name) => {
    for (const { id, low, high } of PLAYERS) {
      let end = 0;
      assert.ok(parts[id].length, `${name}: ${id} plays`);
      for (const e of parts[id]) {
        assert.ok(e.startDiv >= end, `${name}: ${id} overlaps at ${e.startDiv}`);
        assert.ok(Number.isInteger(e.startDiv) && Number.isInteger(e.durDiv) && e.durDiv > 0, `${name}: ${id} ${JSON.stringify(e)}`);
        end = e.startDiv + e.durDiv;
        for (const n of e.notes) assert.ok(n.midi >= low && n.midi <= high && n.amp > 0 && n.amp <= 1, `${name}: ${id} ${n.midi}`);
        assert.equal(new Set(e.notes.map((n) => n.midi)).size, e.notes.length, `${name}: ${id} doubles a note`);
      }
      assert.ok(end <= song.total, `${name}: ${id} goes on after the end`);
    }
  });
});

test('band: the bass plays the root (or the slash bass) where a new chord starts', () => {
  each((song, parts, name) => {
    song.chords.forEach((c, i) => {
      if (c.symbol === song.chords[i - 1]?.symbol) return;
      const { root, bass } = parseSymbol(c.symbol);
      const note = parts.bass.find((e) => e.startDiv <= c.start && e.startDiv + e.durDiv > c.start).notes[0].midi;
      assert.equal(pc(note), bass ?? root, `${name}: ${c.symbol}`);
    });
  });
});

test('band: a walking bass moves by step into the next chord and never leaps wildly', () => {
  const song = songOf(TUNES[1], STYLES[0]);
  for (let seed = 1; seed < 30; seed++) {
    const line = arrangeBand(song, { style: 'swing', seed }).bass.map((e) => e.notes[0].midi);
    assert.equal(line.length, 28 + 1, 'four in a bar, and the last bar rings');
    for (let i = 1; i < line.length; i++) assert.ok(Math.abs(line[i] - line[i - 1]) <= 12, `seed ${seed}: ${line}`);
  }
});

test('band: piano and strings play notes of the chord that sounds', () => {
  each((song, parts, name) => {
    for (const id of ['piano', 'strings']) {
      for (const e of parts[id]) {
        const at = song.chords.findIndex((c) => e.startDiv >= c.start && e.startDiv < c.start + c.len);
        // An eighth early belongs to the next chord.
        const fits = [song.chords[at], song.chords[at + 1]].filter(Boolean).some((c) => {
          const { root } = parseSymbol(c.symbol);
          const colours = [...chordTones(c.symbol), pc(root + 2), pc(root + 9)]; // a 9th or 13th is welcome
          return e.notes.every((n) => colours.includes(pc(n.midi)));
        });
        assert.ok(fits, `${name}: ${id} at ${e.startDiv / Q}: ${e.notes.map((n) => pc(n.midi))} over ${song.chords[at].symbol}`);
      }
    }
  });
});

test('band: the same seed gives the same band, another seed another one', () => {
  const song = songOf(TUNES[1], STYLES[0]);
  const make = (seed) => JSON.stringify(arrangeBand(song, { style: 'swing', seed }));
  assert.equal(make(4), make(4));
  assert.notEqual(make(4), make(5));
});

test('band: a melody goes to its player, one note at a time and in range', () => {
  const melody = [[0, 12, 88], [12, 24, 91], [36, 6, 60]].map(([startDiv, durDiv, midi]) => ({ startDiv, durDiv, notes: [{ midi, amp: 1 }, { midi: midi - 4, amp: 1 }] }));
  const song = songOf(TUNES[0], STYLES[0], { melody });
  for (const lead of ['sax', 'trumpet', 'strings']) {
    const { low, high } = PLAYERS.find((p) => p.id === lead);
    const part = arrangeBand(song, { style: 'swing', lead })[lead];
    assert.deepEqual(part.map((e) => pc(e.notes[0].midi)), [4, 7, 0]);
    assert.ok(part.every((e) => e.notes.length === 1 && e.notes[0].midi >= low && e.notes[0].midi <= high));
  }
  const without = arrangeBand(song, { style: 'swing', lead: '' });
  assert.deepEqual(without, arrangeBand({ ...song, melody: [] }, { style: 'swing' }));
});

test('band: chords fill the bars they were typed in', () => {
  const lens = (text, per, eachBeats) => layOut(readBars(text).bars, per, eachBeats).chords.map((c) => `${c.symbol}:${c.start / Q}+${c.len / Q}`).join(' ');
  assert.equal(lens('Dm7 G7 | C', 4), 'Dm7:0+2 G7:2+2 C:4+4');
  assert.equal(lens('Dm7 G7 | C', 3), 'Dm7:0+2 G7:2+1 C:3+3');
  assert.equal(lens('C D E F G', 4), 'C:0+1 D:1+1 E:2+1 F:3+1 G:4+4');
  assert.equal(lens('C Am F', 4, 4), 'C:0+4 Am:4+4 F:8+4');
  assert.equal(lens('C Am F', 4, 2), 'C:0+2 Am:2+2 F:4+4');
  assert.equal(lens('| C | % | G |', 4), 'C:0+4 C:4+4 G:8+4');
  assert.equal(lens('C | | F', 4), 'C:0+4 C:4+4 F:8+4', 'an empty bar repeats');
  assert.equal(lens('|: C | F || G :|', 4), 'C:0+4 F:4+4 G:8+4', 'double lines and repeat signs are no bars');
  assert.equal(lens('Dm7 / G7 / | Cmaj7', 4), 'Dm7:0+2 G7:2+2 Cmaj7:4+4', 'a slash is a beat more');
  assert.equal(lens('C | N.C. | F', 4), 'C:0+8 F:8+4', 'a bar I cannot read keeps its place');
  assert.deepEqual(readBars('Dm7 / G7 /').unknown, []);
  assert.deepEqual(readBars('C | H7 | G').unknown, ['H7']);
  assert.equal(readBars('C G').barred, false);
  assert.equal(readBars('C\nG').barred, true);
});

test('band score: every bar of every player is exactly full', () => {
  each((song, parts, name, style) => {
    const xml = bandToMusicXML(song, parts, { swing: style.swing });
    const bars = song.total / (style.per * Q);
    const staves = xml.split('<part id=').slice(1);
    assert.equal(staves.length, PLAYERS.length);
    for (const staff of staves) {
      const measures = staff.split('<measure ').slice(1);
      assert.equal(measures.length, bars, name);
      for (const m of measures) {
        const notes = [...m.matchAll(/<note[^>]*>(.*?)<\/note>/g)].map((x) => x[1]).filter((x) => !x.includes('<chord/>'));
        assert.equal(notes.reduce((s, x) => s + Number(/<duration>(\d+)</.exec(x)[1]), 0), style.per * Q, name);
      }
    }
  });
});

test('band score: names, clefs, an octave up for the bass, crosses for cymbals; absent players are left out', () => {
  const song = songOf(TUNES[0], STYLES[0]);
  const parts = arrangeBand(song, { style: 'swing' });
  const xml = bandToMusicXML(song, { bass: parts.bass, drums: parts.drums }, { title: 'A & B', swing: true });
  assert.deepEqual([...xml.matchAll(/<part-name>(.*?)</g)].map((m) => m[1]), ['Bass', 'Drums']);
  assert.match(xml, /<work-title>A &amp; B</);
  assert.match(xml, /<octave-change>-1</);
  assert.match(xml, /<words>Swing</);
  assert.match(xml, /<notehead>x</);
  assert.match(xml, /<midi-unpitched>52</);
  const lowest = Math.min(...parts.bass.map((e) => e.notes[0].midi));
  const written = [...xml.matchAll(/<octave>(\d)</g)].map((m) => Number(m[1]));
  assert.equal(Math.min(...written), Math.floor(lowest / 12) - 1 + 1);
});

test('band MIDI: a track per player, drums on channel 10', () => {
  const song = songOf(TUNES[0], STYLES[0]);
  const midi = bandToMidi(song, arrangeBand(song, { style: 'swing' }), { swing: true });
  const text = Buffer.from(midi).toString('latin1');
  assert.equal(text.split('MTrk').length - 1, PLAYERS.length + 1);
  assert.equal(midi[11], PLAYERS.length + 1);
  const drums = text.split('MTrk')[PLAYERS.length + 1];
  assert.ok(drums.includes('Drums') && [...drums].some((c) => c.charCodeAt(0) === 0x99));
});

test('band: the second eighth swings, the rest is as written', () => {
  assert.equal(played(6, true, 120), 0.667);
  assert.equal(played(6, false, 120), 0.5);
  assert.equal(played(12, true, 120), 1);
  assert.equal(played(16, true, 120), 1 + 4 / 12);
  assert.ok(swingAt(240) > 0.55 && swingAt(240) < swingAt(140) && swingAt(140) <= 0.667);
  const song = songOf(TUNES[1], STYLES[0]);
  const notes = inOrder(arrangeBand(song, { style: 'swing' }));
  assert.ok(notes.every((n, i) => !i || notes[i - 1].div <= n.div));
});

test('drum sounds: start at once, end in silence, never clip', () => {
  for (const midi of Object.values(DRUM)) {
    const x = drumSound(midi, 22050);
    const top = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    assert.ok(top > 0.3 && top <= 1, `${midi}: ${top}`);
    assert.ok(Math.abs(x.at(-1)) < 1e-6);
    assert.ok(x.subarray(0, 441).some((v) => Math.abs(v) > top / 4), `${midi} starts late`);
  }
});

test('band sounds: every file the player asks for is there', () => {
  const code = readFileSync(new URL('../src/band/player.js', import.meta.url), 'utf8');
  const lists = [...code.matchAll(/^ {2}\w+: \{ from: '([\w/]+)', files: \[(.*?)\]/gm)];
  assert.equal(lists.length, 5);
  for (const [, from, files] of lists) for (const f of files.match(/\w+/g)) assert.ok(existsSync(new URL(`../vendor/${from}/${f}.mp3`, import.meta.url)), `${from}/${f}`);
});

test('a transcribed song goes to the band with its bars, chords and melody', () => {
  const span = (symbol, start, end) => ({ start, end, chord: { symbol, ...parseSymbol(symbol), tones: chordTones(symbol) } });
  const note = (midi, start, end) => ({ midi, start, end, amp: 0.7 });
  const arr = {
    chords: [span('Dm7', 0, 2), span('G7', 2, 4), span('Cmaj7', 4, 8)], key: C, bpm: 120, split: 60,
    beats: Array.from({ length: 17 }, (_, i) => i * 0.5),
    melody: [note(77, 0, 1), note(74, 1, 2), note(71, 2, 4), note(72, 4, 8)], voicing: [], bass: [note(38, 0, 2), note(43, 2, 4), note(36, 4, 8)],
  };
  const { text, song } = songForBand(arr, 'Tune');
  assert.equal(text, 'Dm7 | G7 | Cmaj7 | %');
  assert.deepEqual([song.per, song.bpm, song.total / Q, song.title], [4, 120, 16, 'Tune']);
  assert.deepEqual(song.chords.map((c) => c.len / Q), [4, 4, 8]);
  const parts = arrangeBand(song, { style: 'swing', lead: 'sax' });
  assert.deepEqual(parts.sax.map((e) => pc(e.notes[0].midi)), [5, 2, 11, 0]);
  assert.equal(songForBand({ ...arr, chords: [] }), null);
});

test('band: while it repeats the groove goes on, and only the last round ends', () => {
  for (const style of STYLES) for (const text of ['Dm7 | G7', 'C7', 'Dm7 G7 | Cmaj7 | A7 | D7']) {
    const song = songOf(text, style);
    const opts = { style: style.id, seed: 3 };
    const rounds = arrangeRounds(song, opts);
    const written = arrangeBand(song, opts);
    const bar = style.per * Q;
    for (const id of Object.keys(written)) {
      const { more, end } = { more: rounds[id].filter((e) => e.only !== 'end'), end: rounds[id].filter((e) => e.only !== 'more') };
      assert.deepEqual(end.map(({ only, ...e }) => e), written[id], `${style.id} ${id}: the last round is the written one`);
      const inOrderNow = [...more].sort((a, b) => a.startDiv - b.startDiv);
      inOrderNow.slice(1).forEach((e, i) => assert.ok(inOrderNow[i].startDiv + inOrderNow[i].durDiv <= e.startDiv, `${style.id} ${id}: no overlap`));
      assert.ok(more.every((e) => e.startDiv + e.durDiv <= song.total), `${style.id} ${id}: inside the round`);
    }
    const lastBar = (list) => list.filter((e) => e.only === 'more' && e.startDiv >= song.total - bar);
    assert.ok(lastBar(rounds.drums).length >= 3, `${style.id}: the drums play on in the last bar`);
    if (style.id === 'swing') assert.equal(lastBar(rounds.bass).length, 4, 'the bass walks back to the start');
  }
});

test('band: the melody is the tune alone, without the chords under its rests', () => {
  const b = 0.5;
  const notes = [];
  [[38, 53, 57, 60], [43, 53, 59, 64], [36, 52, 55, 59], [36, 52, 55, 59]].forEach((c, i) => c.forEach((midi) => notes.push({ midi, start: 4 * i * b, end: 4 * (i + 1) * b - 0.05, amp: 0.5 })));
  const melody = [72, 74, 76, 79].map((midi, i) => ({ midi, start: i * b, end: (i + 1) * b - 0.02, amp: 0.8 }));
  const voicing = [59, 62, 64, 67].flatMap((midi) => [8, 10].map((q) => ({ midi, start: q * b, end: (q + 1.8) * b, amp: 0.5 })));
  const arr = { melody, voicing: [...notes.filter((x) => x.midi > 50), ...voicing], bass: notes.filter((x) => x.midi <= 50), chords: ['Dm7', 'G7', 'Cmaj9', 'Cmaj9'].map((symbol, i) => ({ start: 4 * i * b, end: 4 * (i + 1) * b, chord: { symbol } })), beats: Array.from({ length: 17 }, (_, i) => i * b), bpm: 120, split: 60, key: C };
  assert.deepEqual(songForBand(arr).song.melody.map((e) => e.notes.map((n) => n.midi)), [[72], [74], [76], [79]]);
});

test('band: a two-beat bass answers an altered chord with its root, not its sharp fifth', () => {
  for (const style of ['bossa', 'ballad']) {
    const song = songOf('G7#5 | C', STYLES.find((s) => s.id === style));
    const first = arrangeBand(song, { style, seed: 1 }).bass.filter((e) => e.startDiv < 3 * Q).map((e) => pc(e.notes[0].midi));
    assert.ok(!first.includes(3), `${style}: ${first}`);
  }
});
