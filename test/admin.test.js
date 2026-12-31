import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysUntil, earned } from '../src/ui/admin.js';

test('the admin panel: the last 14 days, each from midnight to midnight', () => {
  const now = new Date(2026, 11, 31, 14, 5);
  const starts = daysUntil(now);
  assert.equal(starts.length, 15);
  assert.equal(starts[0], new Date(2026, 11, 18).getTime());
  assert.equal(starts.at(-2), new Date(2026, 11, 31).getTime()); // today
  assert.equal(starts.at(-1), new Date(2027, 0, 1).getTime());
  assert.equal(starts.at(-8), new Date(2026, 11, 25).getTime()); // seven days, with today
});

test('the admin panel: money that came in, without presents and what was looked after by hand', () => {
  const at = (month, day) => new Date(2026, month, day).getTime();
  const payments = [
    { uid: 'a', songs: 2, price: 10_000, at: at(11, 30) },
    { uid: 'a', songs: 4, price: 20_000, at: at(11, 1) },
    { uid: 'b', songs: 2, price: 10_000, at: at(10, 30) },
    { uid: 'c', songs: 12, price: 0, at: at(11, 5) }, // a present
    { uid: 'd', songs: 0, price: 5000, at: at(11, 6) }, // too little for a song
    { uid: 'a', price: 10_000, done: true, at: at(11, 30) }, // told twice by the bank
  ];
  assert.deepEqual(earned(payments, new Date(2026, 11, 31)), { all: 40_000, month: 30_000, buyers: 2 });
  assert.deepEqual(earned([], new Date()), { all: 0, month: 0, buyers: 0 });
});
