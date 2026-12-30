import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cover, place } from '../src/ui/eclipse.js';

test('cover: nothing beside the sun, everything in front of it, and never less on the way', () => {
  assert.equal(cover(0), 0);
  assert.equal(cover(0.12), 0, 'they only touch');
  assert.equal(cover(1), 1);
  let last = 0;
  for (let at = 0; at <= 1; at += 0.05) {
    assert.ok(cover(at) >= last);
    last = cover(at);
  }
});

test('place: a spark begins at the rim, ends far out and has turned on the way', () => {
  const spark = { angle: 0, far: 100, twist: Math.PI / 2 };
  assert.deepEqual(place(spark, 0, 13), [13, 0]);
  const [x, y] = place(spark, 1, 13);
  assert.ok(Math.abs(x) < 1e-9 && Math.abs(y - 113) < 1e-9);
});
