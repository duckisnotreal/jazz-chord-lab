import test from 'node:test';
import assert from 'node:assert/strict';
import { keyCenter } from '../src/ui/keyboard.js';
import { stringLength } from '../src/ui/strings.js';

test('keyCenter: every string stands over its own key', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ~ ${b}`);
  near(keyCenter(21), 0.5 / 52);
  near(keyCenter(22), 1 / 52); // a black key stands between two white ones
  near(keyCenter(108), 51.5 / 52);
  for (let m = 22; m <= 108; m++) assert.ok(keyCenter(m) > keyCenter(m - 1), `${m}`);
});

test('stringLength: long in the bass, short in the treble, always inside the frame', () => {
  for (let i = 0; i <= 100; i++) {
    const long = stringLength(i / 100);
    assert.ok(long > 0.3 && long <= 1, `${long}`);
    if (i) assert.ok(long < stringLength((i - 1) / 100));
  }
});
