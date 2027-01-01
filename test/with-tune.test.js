import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowForBand } from '../src/band/from-song.js';
import { lineOf } from '../src/music/chord-ideas.js';
import { chordTones } from '../src/music/chords.js';
import { jazzier, readChords } from '../src/music/jazzier.js';
import { pc } from '../src/music/theory.js';
import { handsUnder, lifted, playedWithTune, timesOf, TOUCH, tuneOf } from '../src/music/with-tune.js';

const sung = (midi, start, end) => ({ midi, start, end });
/** Two seconds for each bar of four beats; the tune begins one beat early. */
const song = (up = 0) => {
  const row = ['C', 'Am', 'F', 'F', 'G', 'C'];
  const melody = [[67, 1.5, 2], [72, 2, 3], [76, 3, 4], [72, 4, 6], [69, 6, 8], [72, 8, 10], [74, 10, 11], [71, 11, 12], [72, 12, 14]].map(([m, s, e]) => sung(m + up, s, e));
  return /** @type {any} */ ({
    bpm: 120, split: 60, key: { tonic: 0, mode: 'major' }, bar: { perBar: 4, first: 0 }, beats: Array.from({ length: 29 }, (_, i) => i / 2), melody, voicing: [], bass: [],
    chords: row.map((symbol, i) => ({ start: 2 + i * 2, end: 4 + i * 2, chord: { symbol } })),
  });
};

test('with the tune: each chord knows when it sounds, one that was put in shares the time of the one before, from a beat on', () => {
  assert.deepEqual(timesOf([{ start: 0, end: 4 }, {}, { start: 4, end: 6 }], [0, 1, 2.1, 3, 4]), [{ start: 0, end: 2.1 }, { start: 2.1, end: 4 }, { start: 4, end: 6 }]);
  const three = timesOf([{ start: 0, end: 4 }, {}, {}], [0, 1, 2, 3, 4]);
  assert.deepEqual(three.map((x) => x.start), [0, 2, 3]);
  assert.equal(three.at(-1).end, 4);
  assert.deepEqual(timesOf([{ start: 0, end: 0.5 }, {}], [0, 0.5]).map((x) => x.start), [0, 0.25], 'no beat inside: in the middle');
  assert.equal(timesOf([{}, { start: 1, end: 2 }]), null, 'typed chords have no time');
});

test('with the tune: it is played high enough for the chords, and all of it moves together', () => {
  assert.deepEqual(lifted([sung(76, 0, 1), sung(79, 1, 2)]).map((n) => n.midi), [76, 79]);
  assert.deepEqual(lifted([sung(60, 0, 1), sung(67, 1, 2)]).map((n) => n.midi), [72, 79]);
  assert.deepEqual(lifted([sung(60, 0, 1), sung(90, 1, 2)]).map((n) => n.midi), [60, 90], 'not out of the keyboard');
  assert.equal(tuneOf({ ...song(), melody: [] }), null);
});

test('with the tune: the hands stay under it and keep what makes the chord', () => {
  const symbols = ['Cmaj9', 'Am9', 'Fmaj9', 'G13'];
  const spans = symbols.map((_, i) => ({ start: i, end: i + 1 }));
  const notes = [72, 76, 72, 71].map((m, i) => sung(m, i, i + 1));
  handsUnder(symbols, spans, notes).forEach(({ lh, rh }, i) => {
    assert.ok(Math.max(...rh) < notes[i].midi, `${symbols[i]}: ${rh} is under ${notes[i].midi}`);
    assert.ok(Math.min(...rh) > Math.max(...lh), `${symbols[i]}: the hands do not cross`);
    const has = [...lh, ...rh].map(pc);
    const [third, seventh] = [chordTones(symbols[i])[1], chordTones(symbols[i])[3]];
    assert.ok(has.includes(third) && has.includes(seventh), `${symbols[i]}: ${has}`);
  });
  assert.ok(handsUnder(symbols, spans, [])[0].rh.length >= 3, 'where the tune rests nothing is held back');
});

test('with the tune: what the piano plays, the upbeat first, the chord soft, the tune over it', () => {
  const arr = song();
  const line = lineOf(arr);
  assert.deepEqual(line.map((x) => [x.symbol, x.start, x.end]), [['C', 2, 4], ['Am', 4, 6], ['F', 6, 10], ['G', 10, 12], ['C', 12, 14]], 'the line of a song knows its times');
  const tune = tuneOf(arr);
  const spans = timesOf(line, tune.beats);
  const hands = handsUnder(line.map((x) => x.symbol), spans, tune.notes);
  const all = playedWithTune({ spans, hands, tune });
  assert.ok(all.every((e, i) => !i || e.at >= all[i - 1].at), 'in order');
  assert.ok(all[0].sung && all[0].at === 0, 'the tune begins before the first chord');
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.02, `${a} is about ${b}`);
  const chords = all.filter((e) => !e.sung);
  assert.deepEqual(chords.map((e) => e.card), [0, 1, 2, undefined, 3, 4], 'a chord of two bars is struck again in the second');
  chords.forEach((e, i) => near(e.at, 0.5 + i * 2));
  assert.ok(chords.every((e) => e.touch < TOUCH.tune));
  assert.equal(all.filter((e) => e.sung).length, arr.melody.length);
  // One chord alone: only its piece of the tune, and not for long.
  const one = playedWithTune({ spans, hands, tune, from: 2, to: 2, most: 3 });
  assert.ok(one.every((e) => e.at >= 0 && e.at + e.dur <= 3.001));
  assert.deepEqual(one.filter((e) => e.sung).length, 2);
  near(one[0].at, 0);
});

test('with the tune: the band gets the new chords, and the tune and the bars of the song', () => {
  const arr = song();
  const line = lineOf(arr);
  const steps = jazzier(line.flatMap(({ symbol, ...rest }) => readChords(symbol).chords.map((c) => ({ ...c, ...rest }))), { level: 2, passing: false });
  const row = steps.map((s, i) => ({ symbol: s.to, added: s.added, start: line[i].start, end: line[i].end }));
  const { text, song: whole } = rowForBand(row, { arr, title: 'Mine' });
  for (const { symbol } of row) assert.ok(text.includes(symbol), `${symbol} in ${text}`);
  assert.equal(whole.title, 'Mine');
  assert.equal(whole.melody.length, arr.melody.length);
  assert.deepEqual(whole.chords.filter((c) => c.symbol).map((c) => c.symbol).filter((c, i, all) => c !== all[i - 1]), row.map((x) => x.symbol));
  assert.deepEqual(rowForBand([{ symbol: 'C' }, { symbol: 'G7', added: true }, { symbol: 'F' }]), { text: 'C G7 | F' }, 'typed chords: only them');
  assert.equal(rowForBand([{ symbol: 'C' }, { symbol: 'F' }], { arr, title: 'Mine' }).song, undefined, 'and without times as well');
});
