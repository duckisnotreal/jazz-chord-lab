import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leading } from '../src/ui/keyboard.js';

test('leading: every voice goes to the nearest key, and none crosses another', () => {
  assert.deepEqual(leading([48, 64, 67, 72], [48, 65, 69, 72]), [[48, 48], [64, 65], [67, 69], [72, 72]], 'C to F over C');
  assert.deepEqual(leading([67, 60, 64], [62, 65, 69]), [[60, 62], [64, 65], [67, 69]], 'in any order');
});

test('leading: with more or fewer notes a voice splits or two meet; nobody is left out', () => {
  for (const [from, to] of [[[48, 60, 64, 67], [48, 59, 62, 64, 67]], [[36, 59, 62, 64, 67], [36, 60, 64]], [[60], [60, 64, 67]]]) {
    const pairs = leading(from, to);
    assert.deepEqual([...new Set(pairs.map(([a]) => a))], from);
    assert.deepEqual([...new Set(pairs.map(([, b]) => b))], to);
  }
  assert.deepEqual(leading([], [60]), []);
  assert.deepEqual(leading([60], []), []);
});
