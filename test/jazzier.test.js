import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explain, goesWithTune, jazzier, keyOfChords, readChords, voiceChords } from '../src/music/jazzier.js';
import { CHORD_TYPES, chordTones, parseSymbol } from '../src/music/chords.js';
import { lineOf } from '../src/music/chord-ideas.js';
import { keyName, pc } from '../src/music/theory.js';

const make = (text, opts) => jazzier(readChords(text).chords, opts).map((s) => s.to).join(' ');

test('C becomes Cmaj7, Cmaj9, Cmaj13 by level', () => {
  assert.deepEqual([1, 2, 3].map((level) => make('C', { level })), ['Cmaj7', 'Cmaj9', 'Cmaj13']);
});

test('each chord keeps its job in the key', () => {
  assert.equal(make('C Am F G'), 'Cmaj9 Am9 Fmaj9 G13');
  assert.equal(make('Am Dm E Am'), 'Am9 Dm9 E7b9 Am9'); // E leads to a minor chord
  assert.equal(make('C Em F', { level: 3 }), 'Cmaj13 Em7 Fmaj7#11');
  assert.equal(make('Eb Cm Fm Bb7'), 'Ebmaj9 Cm9 Fm9 Bb13');
  assert.equal(make('C7 F7 C7 G7'), 'C13 F13 C13 G13'); // a blues stays a blues
});

test('passing chords are dominants of the next chord, and none is added where one leads already', () => {
  assert.equal(make('C Am F G', { passing: true }), 'Cmaj9 E7b9 Am9 C13 Fmaj9 G13');
  assert.equal(make('Dm G C', { passing: true }), 'Dm9 G13 Cmaj9');
});

test('every suggestion and choice keeps the notes that make the chord what it is', () => {
  for (const { quality, intervals } of CHORD_TYPES) {
    for (const root of ['C', 'F#', 'Bb']) {
      for (const level of [1, 2, 3]) {
        const [step] = jazzier(readChords(root + quality).chords, { level });
        for (const s of [step.to, ...step.options]) {
          const p = parseSymbol(s);
          assert.ok(p, `${s} is a chord the site knows`);
          assert.equal(p.root, parseSymbol(root).root);
          const have = chordTones(s);
          const must = quality === 'sus2' ? [2] : intervals.filter((i) => i !== 0 && i !== 7);
          for (const i of must) assert.ok(have.includes(pc(p.root + i)), `${root}${quality} -> ${s} keeps ${i}`);
          assert.ok(!/undefined|NaN/.test(explain(step, s)), explain(step, s));
        }
      }
    }
  }
});

test('reads the ways people write chords', () => {
  const read = (t) => readChords(t).chords.map((c) => c.symbol).join(' ');
  assert.equal(read('C - Am - F - G7'), 'C Am F G7');
  assert.equal(read('C-Am-F'), 'C Am F');
  assert.equal(read('| Dm7 | G7 | CM7 |'), 'Dm7 G7 Cmaj7');
  assert.equal(read('C-7, F7, B\u266D\u03947'), 'Cm7 F7 Bbmaj7');
  assert.equal(read('B\u00F8 E7(b9) Amin7 c'), 'Bm7b5 E7b9 Am7 C');
  assert.equal(read('F/A C/E'), 'F/A C/E');
  assert.deepEqual(readChords('C hello Hx'), { chords: readChords('C').chords, unknown: ['hello', 'Hx'] });
  assert.deepEqual(readChords('  '), { chords: [], unknown: [] });
});

test('a slash bass stays, and the key is found', () => {
  assert.equal(make('F/A Bb C7 F'), 'Fmaj9/A Bbmaj9 C13 Fmaj9');
  assert.equal(keyName(keyOfChords(readChords('Am Dm E Am').chords)), 'A minor');
  assert.equal(keyName(keyOfChords(readChords('Ebm Ab Db').chords)), 'Db major');
});

test('explain says what was added in plain words', () => {
  const [step] = jazzier(readChords('C').chords);
  assert.equal(explain(step), 'Adds the major 7th (B) and the 9th (D).');
  const g = jazzier(readChords('Dm G C').chords)[1];
  assert.ok(g.options.includes('Db9'));
  assert.equal(explain(g, 'Db9'), 'Replaces G. The bass slides down a half step to C.');
});

test('voicings can be played: right hand within a tenth-ish, over the bass, only chord notes, colour included', () => {
  const symbols = CHORD_TYPES.flatMap((t) => ['C', 'E', 'Ab', 'B'].map((r) => r + t.quality));
  voiceChords([...symbols, 'F/A', 'G13/B']).forEach(({ lh, rh }, i) => {
    const s = [...symbols, 'F/A', 'G13/B'][i];
    assert.ok(Math.max(...rh) - Math.min(...rh) <= 16, `${s} span`);
    assert.ok(Math.min(...rh) > Math.max(...lh), `${s} hands do not cross`);
    for (const m of [...lh, ...rh]) assert.ok(chordTones(s).includes(pc(m)), `${s}: ${m}`);
  });
});

test('a sus2 chord follows the key', () => {
  assert.equal(make('Csus2 F G C'), 'Cmaj9 Fmaj9 G13 Cmaj9');
  assert.equal(make('F Gsus2 C7 F'), 'Fmaj9 Gm9 C13 Fmaj9');
});

test('a chord written once per bar keeps one job', () => {
  assert.equal(make('C C A A Dm Dm G G C C'), 'Cmaj9 Cmaj9 A7b9 A7b9 Dm9 Dm9 G13 G13 Cmaj9 Cmaj9');
});

test("'A- D-' is minor; a dash between chords still separates", () => {
  const read = (t) => readChords(t).chords.map((c) => c.symbol).join(' ');
  assert.equal(read('A- D- G7 C'), 'Am Dm G7 C');
  assert.equal(read('C -Am -F'), 'C Am F');
  assert.equal(read('CMA7 CMI7 C^7 C\u22067 C7(#5) Cmaj7(#11) C-7(b5) C-maj7'), 'Cmaj7 Cm7 Cmaj7 Cmaj7 C7#5 Cmaj7#11 Cm7b5 CmMaj7');
  assert.equal(read('C7(#9, b13) (G7) A minor D min 7 E major'), 'C7alt G7 Am Dm7 E');
});

test('the key of songs that begin or end at home, also a blues', () => {
  const key = (t) => keyName(keyOfChords(readChords(t).chords));
  assert.equal(key('C7 C7 C7 C7 F7 F7 C7 C7 G7 F7 C7 C7'), 'C major');
  assert.equal(key('C Fm7 Bb7 C'), 'C major');
  assert.equal(key('C E7 Am C7 F G C'), 'C major');
  assert.equal(key('Dm7 G7 Cmaj7 Am7'), 'C major');
  assert.equal(key('Ebmaj7 Bbm7 Eb7 Abmaj7 Abm7 Db7 Ebmaj7 Cm7 Fm7 Bb7 Gm7 C7 Fm7 Bb7'), 'Eb major');
  assert.equal(key('Ebm Bbm7 Ebm Bbm7'), 'Eb minor');
});

test('altered notes only where the chord resolves', () => {
  const spicy = (t) => make(t, { level: 3 });
  assert.equal(spicy('Dm7 G7 Cmaj7'), 'Dm11 G13b9 Cmaj13');
  assert.equal(spicy('Dm7 Db7 Cmaj7'), 'Dm11 Db13#11 Cmaj13');
  assert.equal(spicy('Am G F E'), 'Am11 G13 Fmaj7#11 E7alt');
  assert.equal(make('G+ Cm'), 'G7#5 Cm9');
});

test('a sharp 11 is heard, and a tritone sub is spelled the usual way', () => {
  for (const root of ['C', 'F#', 'Bb']) {
    for (const q of ['7#11', '9#11', '13#11', 'maj7#11']) {
      const [{ rh }] = voiceChords([root + q]);
      assert.ok(rh.some((m) => pc(m) === pc(parseSymbol(root).root + 6)), root + q);
      assert.ok(Math.max(...rh) - Math.min(...rh) <= 14, root + q);
    }
  }
  assert.ok(jazzier(readChords('Bb7 Eb').chords)[0].options.includes('E9'));
});

test('loops that end on the V, and a home chord typed with and without its 7th', () => {
  assert.equal(make('Dm G'), 'Dm9 G13');
  assert.equal(make('F C Dm G'), 'Fmaj9 Cmaj9 Dm9 G13');
  assert.equal(make('Gm C'), 'Gm9 C13');
  assert.equal(make('C E7 Am C7 F').split(' ')[0], 'Cmaj9');
  assert.equal(make('C7 C7 F7 F7 C7', { level: 3 }), 'C13 C13b9 F13#11 F13#11 C13#11');
});

test('brackets with a space before them belong to the chord', () => {
  const read = (t) => readChords(t).chords.map((c) => c.symbol).join(' ');
  assert.equal(read('C7 (b9) F'), 'C7b9 F');
  assert.equal(read('Am7 (b5) D7 (#9, b13) (G7)'), 'Am7b5 D7alt G7');
  assert.equal(read('G sus4 C minor7 Dm7-5 C7(13)'), 'Gsus4 Cm7 Dm7b5 C13');
});

/** The chords of a song of two seconds each, with one long note of the tune over each. */
const song = (row, ...options) => {
  const chords = row.map(([symbol], i) => ({ start: 2 * i, end: 2 * i + 2, chord: { symbol } }));
  const melody = row.map(([, midi], i) => ({ midi, start: 2 * i, end: 2 * i + 1.9 }));
  return jazzier(lineOf({ chords, melody }).flatMap(({ symbol, over, tune }) => readChords(symbol).chords.map((c) => ({ ...c, over, tune }))), ...options);
};

test('a jazzier chord does not rub against the tune of the song', () => {
  // The tune holds a C: no major 7th (B) under it, and no 9th (B) in Am.
  assert.deepEqual(song([['C', 72], ['Am', 72], ['F', 72]]).map((s) => s.to), ['C69', 'Am7', 'Fmaj9']);
  // On an E, both are as jazzy as without a song.
  assert.equal(song([['C', 76]])[0].to, 'Cmaj9');
});

test('which choices go with the tune', () => {
  const [step] = song([['C', 72]]);
  assert.equal(goesWithTune(step, 'Cmaj9'), false);
  assert.equal(goesWithTune(step, 'C69'), true);
  assert.equal(goesWithTune(step, 'C'), true, 'what was written is never held against it');
  assert.equal(goesWithTune(jazzier(readChords('C').chords)[0], 'Cmaj9'), null, 'without a tune nobody knows');
});

test('a note that only passes in the tune does not count', () => {
  const chords = [{ start: 0, end: 2, chord: { symbol: 'C' } }];
  const melody = [{ midi: 72, start: 0, end: 0.2 }, { midi: 76, start: 0.2, end: 2 }];
  const [{ over, tune }] = lineOf({ chords, melody });
  assert.deepEqual(over.map((x) => [x.pc, Math.round(x.share * 10)]), [[0, 1], [4, 9]]);
  assert.equal(goesWithTune({ over, tune }, 'Cmaj9'), true);
});

test('passing chords go with the tune, or stay away', () => {
  for (const level of [1, 2, 3]) {
    for (let midi = 60; midi < 72; midi++) {
      for (const s of song([['C', midi], ['Am', midi], ['F', midi], ['G', midi], ['C', midi]], { level, passing: true })) {
        if (s.added) assert.notEqual(goesWithTune(s, s.to), false, `${s.to} under ${midi}`);
      }
    }
  }
});
