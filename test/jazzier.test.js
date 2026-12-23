import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explain, jazzier, keyName, keyOfChords, readChords, voiceChords } from '../src/music/jazzier.js';
import { CHORD_TYPES, chordTones, parseSymbol } from '../src/music/chords.js';
import { pc } from '../src/music/theory.js';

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
