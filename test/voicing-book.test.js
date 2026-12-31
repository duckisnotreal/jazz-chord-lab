// The voicing book: shapes that a pianist can play, that say what they are, and that lead into each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHORD_TYPES, chordTones, parseSymbol } from '../src/music/chords.js';
import { fitsTune, lineOf } from '../src/music/chord-ideas.js';
import { distance } from '../src/music/jazzier.js';
import { pc } from '../src/music/theory.js';
import { defaultHands, handsFor, HIGHEST, LOWEST, voicingBook } from '../src/music/voicing-book.js';

const ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const every = ROOTS.flatMap((root) => CHORD_TYPES.map((t) => root + t.quality));
const row = (text) => text.split(' ').map((symbol) => ({ symbol }));

test('every chord has shapes that two hands can play', () => {
  for (const symbol of every) {
    const book = voicingBook(symbol);
    assert.ok(book.length >= 2, `${symbol}: ${book.length} shapes`);
    assert.equal(new Set(book.map((s) => s.name)).size, book.length, `${symbol}: a name twice`);
    for (const { name, lh, rh, why } of book) {
      const all = [...lh, ...rh];
      assert.ok(all.every((m, i) => m >= LOWEST && m <= HIGHEST && (!i || m > all[i - 1])), `${symbol} ${name}: ${all}`);
      assert.ok(lh.length && lh.length <= 3 && rh.length >= 2 && rh.length <= 5, `${symbol} ${name}: ${lh} | ${rh}`);
      assert.ok(rh.at(-1) - rh[0] <= 16, `${symbol} ${name}: the right hand reaches too far, ${rh}`);
      assert.ok(why, `${symbol} ${name}: no word about it`);
    }
  }
});

test('the notes that name a chord are in every shape', () => {
  for (const symbol of ['C', 'Am', 'Dm7', 'G7', 'Fmaj7', 'Bm7b5', 'C6', 'Dm9', 'G13', 'Ebmaj9']) {
    const { root, quality } = parseSymbol(symbol);
    const { intervals } = CHORD_TYPES.find((t) => t.quality === quality);
    const needed = intervals.filter((i) => [3, 4, 9, 10, 11].includes(i) && (i !== 9 || quality === '6')).map((i) => pc(root + i));
    for (const { name, lh, rh } of voicingBook(symbol)) {
      const has = new Set([...lh, ...rh].map(pc));
      assert.ok(needed.every((p) => has.has(p)), `${symbol} ${name}: ${[...lh, ...rh]}`);
    }
  }
});

test('nobody chose: the hand goes the short way, turned over if need be', () => {
  const pop = handsFor(row('C Am F G'));
  for (let i = 1; i < pop.length; i++) assert.ok(distance(pop[i].rh, pop[i - 1].rh) <= 2.5, `${pop[i - 1].rh} to ${pop[i].rh}`);
  assert.deepEqual(handsFor(row('C G'))[1].rh, [59, 62, 67]);
  for (const symbol of every) {
    const { lh, rh } = defaultHands(symbol, [60, 64, 67]);
    assert.ok(rh.every((m, i) => m > (i ? rh[i - 1] : lh.at(-1))), `${symbol}: ${lh} | ${rh}`);
    const tones = chordTones(symbol);
    assert.ok([...lh, ...rh].filter((m) => tones.includes(pc(m))).length >= 3, `${symbol}: ${lh} | ${rh}`);
  }
});

test('a shape that was picked stays, and the next chord follows it', () => {
  const picked = handsFor([{ symbol: 'C', picked: 'Big' }, { symbol: 'F' }]);
  const big = voicingBook('C').find((s) => s.name === 'Big');
  assert.deepEqual(picked[0], { lh: big.lh, rh: big.rh });
  assert.deepEqual(picked[1], defaultHands('F', big.rh));
  assert.deepEqual(handsFor([{ symbol: 'C', picked: 'no such shape' }]), handsFor(row('C')));
});

test('the line of a song: a chord that is held counts once and keeps its tune', () => {
  const span = (start, end, symbol) => ({ start, end, chord: { symbol } });
  const line = lineOf({ chords: [span(0, 1, 'C'), span(1, 2, 'C'), span(2, 3, ''), span(3, 5, 'Am')], melody: [{ midi: 64, start: 0, end: 1 }, { midi: 67, start: 1, end: 2 }, { midi: 72, start: 3, end: 4 }, { midi: 69, start: 4, end: 5 }] });
  assert.deepEqual(line.map((x) => x.symbol), ['C', 'Am']);
  assert.ok(line[0].tune.some((n) => n.pc === 7) && line[1].tune.map((n) => n.pc).join() === '9'); // only the second half, where a passing chord would stand
  // Where the tune rests in the second half, its last note still rings.
  assert.deepEqual(lineOf({ chords: [span(0, 2, 'C')], melody: [{ midi: 60, start: 0, end: 0.3 }, { midi: 64, start: 0.4, end: 0.8 }] })[0].tune, [{ at: 0, pc: 4 }]);
  assert.deepEqual(lineOf({ chords: [] }), []);
});

test('a passing chord goes with the tune or rubs against it', () => {
  const late = (p) => [{ at: 0.6, pc: p }, { at: 0.8, pc: p }];
  assert.equal(fitsTune(['E7'], late(4)), true); // E over E7
  assert.equal(fitsTune(['E7'], late(5)), true); // F over E7: the flat nine, a colour that a dominant takes
  assert.equal(fitsTune(['E7'], late(9)), false); // A over E7 rubs against its third
  assert.equal(fitsTune(['E7'], []), null);
  assert.equal(fitsTune(['E7'], undefined), null);
});
