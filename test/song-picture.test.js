import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeOf } from '../src/ui/song-picture.js';

test('rangeOf: as wide as the song, but two octaves at least, and one stray note does not squeeze it', () => {
  assert.deepEqual(rangeOf([36, 60, 84].map((midi) => ({ midi }))), { low: 36, high: 84 });
  assert.deepEqual(rangeOf([60, 62].map((midi) => ({ midi }))), { low: 49, high: 73 });
  const many = Array.from({ length: 200 }, (_, i) => ({ midi: 48 + (i % 36) }));
  assert.ok(rangeOf([...many, { midi: 21 }]).low >= 48);
  assert.deepEqual(rangeOf([]), { low: 48, high: 72 });
});
