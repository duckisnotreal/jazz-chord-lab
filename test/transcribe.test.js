import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartEntries, normalizeUrl } from '../src/ui/transcribe.js';
import { n } from './helpers.js';

const span = (symbol, start, end, unsure = false, notes = []) => ({
  start, end, notes, unsure, candidates: [], chord: { symbol, root: 0, quality: '', bass: null, tones: [], score: 0 },
});

test('chartEntries: neighbouring spans with the same chord become one entry', () => {
  const spans = [
    span('Dm9', 0, 2, false, [n(38, 0, 2)]),
    span('G13', 2, 3.7, false, [n(43, 2, 1.7)]),
    span('Cmaj9', 3.7, 5.4, false, [n(36, 3.7, 1.7)]),
    span('Cmaj9', 5.4, 6, true, [n(36, 5.4, 0.6)]),
  ];
  const e = chartEntries(spans);
  assert.deepEqual(e.map((x) => [x.chord.symbol, x.start, x.end, x.unsure]), [
    ['Dm9', 0, 2, false],
    ['G13', 2, 3.7, false],
    ['Cmaj9', 3.7, 6, true],
  ]);
  assert.equal(e[2].notes.length, 2);
  assert.equal(spans[2].end, 5.4); // inputs untouched
});

test('chartEntries: no-chord spans are left out and split entries', () => {
  const e = chartEntries([span('C', 0, 1), span('', 1, 2), span('C', 2, 3)]);
  assert.deepEqual(e.map((x) => [x.chord.symbol, x.start, x.end]), [['C', 0, 1], ['C', 2, 3]]);
  assert.deepEqual(chartEntries([]), []);
});

test('normalizeUrl: adds https, keeps http(s), rejects junk', () => {
  assert.equal(normalizeUrl('  '), '');
  assert.equal(normalizeUrl('youtube.com/watch?v=abc'), 'https://youtube.com/watch?v=abc');
  assert.equal(normalizeUrl('http://example.com/a'), 'http://example.com/a');
  assert.equal(normalizeUrl('https://www.youtube.com/watch?v=x'), 'https://www.youtube.com/watch?v=x');
  assert.equal(normalizeUrl('not a link'), null);
  assert.equal(normalizeUrl('hello'), null); // no dot in the host
  assert.equal(normalizeUrl('ftp://example.com/x'), null);
});
