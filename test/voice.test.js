import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BINS, FRAMES, filtered } from '../src/hear/voice.js';
import { createSingerCheck, notSung, voiceWasThere } from '../src/hear/singing.js';
import { unpackWeights } from '../src/hear/weights.js';

const SR = 22050;
const tone = (hz, seconds) => Float32Array.from({ length: Math.round(SR * seconds) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / SR));
const mix = (a, b) => a.map((v, i) => v + b[i]);
const far = (a, b) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);

test('filtered: when everything stays, it is the same recording, also where two pictures meet', async () => {
  const pcm = mix(tone(220, 15), tone(3000, 15));
  const heard = [];
  const out = await filtered(pcm, async (picture) => new Float32Array(picture.length).fill(1), { onProgress: (f) => heard.push(f) });
  assert.equal(out.length, pcm.length);
  assert.ok(far(out, pcm) < 1e-4, `${far(out, pcm)}`);
  assert.deepEqual([heard.length, heard.at(-1)], [2, 1]);
});

test('filtered: a tone that is taken out is gone, and the other one stays', async () => {
  const [low, high] = [tone(440, 4), tone(2500, 4)];
  const out = await filtered(mix(low, high), async () => Float32Array.from({ length: FRAMES * BINS }, (_, i) => (((i % BINS) * SR) / 2 / BINS > 1200 ? 0 : 1)));
  assert.ok(far(out.subarray(SR / 2, 3 * SR), low.subarray(SR / 2, 3 * SR)) < 0.002);
});

test('filtered: the picture shows how loud each tone is, and Stop stops', async () => {
  let row;
  await filtered(tone(1000, 3), async (picture) => {
    row = picture.subarray(50 * BINS, 51 * BINS);
    return new Float32Array(picture.length);
  });
  assert.ok(Math.abs((row.indexOf(Math.max(...row)) * SR) / 2 / BINS - 1000) < 12);
  assert.equal(await filtered(tone(440, 2), async () => assert.fail('not looked at'), { shouldStop: () => true }), null);
});

/** What the quick ear follows: for each moment the strength of three lines for every key. */
const lines = (path) => path.map((at) => Float32Array.from({ length: 264 }, (_, b) => Math.max(0, 1 - Math.abs(b - at) / 2)));
const MIDDLE = 3 * 40 + 1; // of a key
const check = (...stretches) => {
  const singer = createSingerCheck();
  for (const path of stretches) singer.take(lines(path));
  return singer;
};

test('createSingerCheck: a string stands still, also in a trill; a voice trembles and glides', () => {
  const held = Array.from({ length: 400 }, () => MIDDLE);
  assert.equal(check(held).moving, 0);
  const trill = Array.from({ length: 400 }, (_, i) => MIDDLE + (i % 24 < 12 ? 0 : 6));
  assert.equal(check(trill).sings, false);
  const voice = Array.from({ length: 400 }, (_, i) => MIDDLE + Math.round(1.4 * Math.sin(i / 2.5) + i / 40));
  assert.ok(check(voice).moving > 0.1);
  assert.equal(check(held, held, held, voice).sings, true, 'only in a part of the song');
  assert.equal(check(voice.slice(0, 50)).sings, false, 'too short to tell');
  assert.equal(check(voice).surely, false, 'a few seconds are not enough to stop listening');
  assert.equal(check(...Array(12).fill(voice)).surely, true);
  assert.equal(check(...Array(12).fill(held)).surely, false);
  assert.equal(check(held, held.map((b) => b + 1)).moving, 0, 'from one stretch to the next nothing goes on');
});

test('voiceWasThere: when next to nothing was taken out, nobody sang', () => {
  const piano = tone(220, 1);
  assert.equal(voiceWasThere(piano, piano.map((v) => v * 0.95)), false);
  assert.equal(voiceWasThere(mix(piano, tone(400, 1)), piano), true);
});

test('notSung: what is heard only together with the singer is the singer, unless it lasts and its sound is all still there', () => {
  const key = (midi) => 440 * 2 ** ((midi - 69) / 12);
  const note = (midi, start, long) => ({ midi, start, end: start + long, amp: 0.5 });
  const [low, high, voice] = [tone(key(48), 4), tone(key(60), 4), tone(key(70), 4)];
  const left = mix(low, high);
  const pcm = mix(left, voice);
  const [bass, chord, sung, tiny, soft] = [note(48, 1, 0.5), note(60, 1, 0.5), note(70, 2, 0.6), note(70, 2.5, 0.04), note(60, 3, 0.05)];
  const all = [bass, chord, sung, tiny, soft];
  assert.deepEqual(notSung(all, [{ midi: 48, start: 1.02 }], pcm, left), [bass, chord], 'the chord was missed the second time, but it is there');
  assert.deepEqual(notSung(all, [{ midi: 48, start: 1.02 }, { midi: 60, start: 3.01 }], pcm, left), [bass, chord, soft], 'heard again: also when it is short');
  assert.deepEqual(notSung(all, all, pcm, left), all);
  // A recording that is a quarter tone sharp.
  const sharp = (midi) => tone(key(midi) * 1.03, 4);
  assert.deepEqual(notSung([chord, sung], [], mix(sharp(60), sharp(70)), sharp(60), 1.03), [chord]);
});

for (const folder of ['voice-model', 'singer-model']) test(`vendor/${folder}: every table of the network is there`, () => {
  const at = new URL(`../vendor/${folder}/`, import.meta.url);
  const index = JSON.parse(readFileSync(new URL('weights.json', at), 'utf8'));
  const file = readFileSync(new URL('weights.bin', at));
  assert.equal(file.length, index.bytes);
  const w = unpackWeights(index, file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  assert.deepEqual(w['down0.filter'].shape, [5, 5, 1, 16]);
  assert.deepEqual(w['up5.filter'].shape, [5, 5, 1, 32]);
  assert.deepEqual(w['mask.filter'].shape, [4, 4, 1, 2]);
  for (const [name, { data, shape }] of Object.entries(w)) assert.ok(data.length === shape.reduce((a, b) => a * b) && data.every(Number.isFinite), name);
});
