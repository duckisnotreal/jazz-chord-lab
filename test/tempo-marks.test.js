import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempoMarks } from '../src/arrange/tempo-marks.js';

const steady = (n) => Array.from({ length: n }, (_, i) => 0.6 * (1 + 0.04 * Math.sin(i)));

test('tempoMarks: a player who only breathes gets no marks', () => {
  assert.deepEqual(tempoMarks(steady(64)), []);
  assert.deepEqual(tempoMarks([]), []);
});

test('tempoMarks: slowing down inside the piece, and going on', () => {
  const beats = [...steady(32), 0.7, 0.8, 0.9, 1, ...steady(32)];
  assert.deepEqual(tempoMarks(beats), [{ beat: 32, mark: 'rit.' }, { beat: 36, mark: 'a tempo' }]);
});

test('tempoMarks: at the end nothing comes back', () => {
  assert.deepEqual(tempoMarks([...steady(32), 0.7, 0.8, 0.95, 1.2]), [{ beat: 32, mark: 'rit.' }]);
});

test('tempoMarks: one long beat is a breath, and two places close together get one mark', () => {
  assert.deepEqual(tempoMarks([...steady(20), 0.9, ...steady(20)]), []);
  const twice = tempoMarks([...steady(32), 0.7, 0.8, 0.9, ...steady(8), 0.75, 0.9, 1, 1, ...steady(32)]);
  assert.deepEqual(twice.map((x) => x.mark), ['rit.', 'a tempo']);
  assert.equal(twice[0].beat, 43); // the clearer one
});
