import test from 'node:test';
import assert from 'node:assert/strict';
import { keyOf, spot } from '../src/ui/press.js';

test('a ring from a corner is wide enough to fill the button', () => {
  const box = { left: 100, top: 50, width: 80, height: 60 };
  assert.deepEqual(spot(box, 100, 50), { x: 0, y: 0, size: 200 });
  assert.deepEqual(spot(box, 140, 80), { x: 40, y: 30, size: 100 });
});

test('a press with the keyboard has no place: the ring starts in the middle', () => {
  assert.deepEqual(spot({ left: 100, top: 50, width: 80, height: 60 }, 0, 0), { x: 40, y: 30, size: 100 });
});

test('a button that cannot be pressed does not answer', () => {
  const at = (disabled, aria) => ({ closest: () => ({ disabled, getAttribute: () => aria }) });
  assert.equal(keyOf(at(true, null)), null);
  assert.equal(keyOf(at(false, 'true')), null);
  assert.ok(keyOf(at(false, null)));
  assert.equal(keyOf(null), null);
});
