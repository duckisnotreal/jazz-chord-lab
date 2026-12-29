import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRAME, KEYS, LOW_MIDI, MELS } from '../src/hear/pocket.js';
import { createFollower, judge, strikesOf, together } from '../src/practice/by-ear.js';
import { EAR_SR, createKeyEar } from '../src/practice/key-ear.js';
import { createWaiter } from '../src/practice/parts.js';

const strike = (midi, at, sure = 0.9, rise = 30) => ({ midi, at, sure, rise });

test('strikesOf: every peak of a key, and how much louder it gets there', () => {
  const [frames, lead] = [40, 4];
  const heard = { frames, lead, struck: new Float32Array(frames * KEYS), ringing: new Float32Array(0), picture: new Float32Array(frames * MELS).fill(-40) };
  [0.1, 0.8, 0.3].forEach((p, i) => (heard.struck[(14 + i) * KEYS + 60 - LOW_MIDI] = p));
  heard.struck[20 * KEYS + 64 - LOW_MIDI] = 0.01;
  heard.picture.fill(-10, 15 * MELS);
  const all = strikesOf(heard);
  assert.deepEqual(all.map((x) => [x.midi, Math.round(x.at / FRAME), Math.round(x.sure * 10), x.rise]), [[60, 11, 8, 30]], 'the faint one is not told');
});

test('together: a strike that is heard again and again is one, as sure as it ever was', () => {
  const all = together([strike(60, 1, 0.3), strike(64, 1)], [strike(60, 1.03, 0.8), strike(60, 1.4, 0.5)]);
  assert.deepEqual(all.map((x) => [x.midi, x.at, x.sure]), [[64, 1, 0.9], [60, 1.03, 0.8], [60, 1.4, 0.5]]);
});

test('judge: what counts, and what is only a neighbour, a ringing string or the edge of the sound', () => {
  const ask = (strikes, missing = [60], more = {}) => {
    const { got, wrong } = judge(strikes, missing, { from: 0, now: 2, ...more });
    return [got.map((x) => x.midi), wrong.map((x) => x.midi)];
  };
  assert.deepEqual(ask([strike(60, 1)]), [[60], []]);
  assert.deepEqual(ask([strike(60, 1, 0.12)]), [[60], []], 'hardly heard, but nothing else was struck');
  assert.deepEqual(ask([strike(60, 1, 0.12), strike(61, 1, 0.8)]), [[], [61]], 'hardly heard because the key next to it was struck');
  assert.deepEqual(ask([strike(60, 1.95, 0.12)]), [[], []], 'at the edge the ear flutters');
  assert.deepEqual(ask([strike(60, 1)], [60], { from: 1.5 }), [[], []], 'that was for the step before');
  const used = new Map([[60, 0.6]]);
  assert.deepEqual(ask([strike(60, 1, 0.3, 1)], [60], { used }), [[], []], 'it only rings');
  assert.deepEqual(ask([strike(60, 1, 0.3, 14)], [60], { used }), [[60], []], 'struck once more: it gets louder');
  assert.deepEqual(ask([strike(60, 1, 0.9, 1)], [60], { used }), [[60], []], 'or it is very clear');
  assert.deepEqual(ask([strike(60, 0.65)], [60], { used }), [[], []], 'the same strike');
  assert.deepEqual(ask([strike(72, 1), strike(50, 1)], [60]), [[], []], 'far away: not called a mistake');
  assert.deepEqual(ask([strike(49, 1), strike(61, 1)], [60]), [[], []], 'an octave rings along');
  assert.deepEqual(ask([strike(62, 1)], [60], { soon: [62] }), [[], []], 'somebody is ahead');
});

const steps = (...all) => all.map((keys) => ({ at: 0, keys: keys.map((midi) => ({ midi })) }));

test('createFollower: goes on step by step, also several at once, and a repeated key needs a new strike', () => {
  const waiter = createWaiter(steps([60, 64], [60], [60], [67]));
  const pressed = [];
  const follower = createFollower({ waiter: () => waiter, press: (midi) => pressed.push([midi, waiter.press(midi)]) });
  follower.begin(0);
  follower.take([strike(60, 1)], 1.3);
  assert.deepEqual([waiter.done, waiter.missing], [0, [64]], 'one key of two');
  follower.take([strike(60, 1), strike(60, 1.05, 0.3, 0), strike(65, 1.4)], 1.7);
  assert.deepEqual(pressed.at(-1), [65, 'wrong']);
  follower.take([strike(65, 1.42)], 1.9);
  assert.equal(waiter.wrong, 1, 'a mistake is told once');
  follower.take([strike(64, 9)], 9.3); // long after: somebody looked for the key
  assert.equal(waiter.done, 1);
  follower.take([strike(64, 9), strike(60, 9.6), strike(60, 10.1), strike(67, 10.5)], 10.8);
  assert.equal(waiter.done, 4, 'three steps in one stretch of sound');
  follower.take([strike(67, 10.5)], 11);
  assert.equal(waiter.step, null);
  // Begun anew: what was struck before does not count.
  const again = createWaiter(steps([67]));
  const other = createFollower({ waiter: () => again, press: (midi) => again.press(midi) });
  other.begin(11);
  other.take([strike(67, 10.5)], 11.1);
  assert.equal(again.done, 0);
});

test('createKeyEar: asks when something is struck, gives times since it began, and does not hear the page itself', async () => {
  const asked = [];
  const heard = [];
  let answer = () => {};
  const ear = createKeyEar({
    ask: (pcm) => new Promise((resolve) => {
      asked.push(pcm.length / EAR_SR);
      answer = () => resolve([strike(60, 0.1), strike(64, pcm.length / EAR_SR - 0.3)]);
    }),
    onHeard: (strikes, now) => heard.push([strikes.map((x) => [x.midi, +x.at.toFixed(2)]), +now.toFixed(2)]),
  });
  const chunk = Math.round(EAR_SR / 20);
  const sound = (loud) => Float32Array.from({ length: chunk }, () => (Math.random() - 0.5) * loud);
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  for (let i = 0; i < 60; i++) ear.push(sound(1e-5));
  assert.equal(asked.length, 0, 'silence');
  for (let i = 0; i < 6; i++) ear.push(sound(0.4));
  assert.equal(asked.length, 1, 'only one question at a time');
  assert.ok(asked[0] <= 1.61);
  answer();
  await settle();
  assert.equal(heard[0][0].length, 1, 'where a stretch begins, strings seem to be struck');
  const now = heard[0][1];
  assert.deepEqual(heard[0][0][0], [64, +(now - 0.3).toFixed(2)]);
  assert.equal(asked.length, 2, 'and on with what is new');
  answer();
  await settle();
  const before = asked.length;
  ear.ignore(1);
  for (let i = 0; i < 18; i++) ear.push(sound(0.4));
  assert.equal(asked.length, before, 'the page plays');
  for (let i = 0; i < 4; i++) ear.push(sound(0.5));
  assert.equal(asked.length, before + 1);
  ear.close();
  answer();
  await settle();
  assert.equal(heard.length, 2, 'closed: nothing more is told');
});
