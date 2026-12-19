import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixDown } from '../src/input/file.js';

test('mixDown: averages channels; mono passes through; none is empty', () => {
  const l = new Float32Array([1, 0, 0.5]);
  const r = new Float32Array([0, 1, 0.5]);
  assert.deepEqual(Array.from(mixDown([l, r])), [0.5, 0.5, 0.5]);
  assert.equal(mixDown([l]), l);
  assert.equal(mixDown([]).length, 0);
});
