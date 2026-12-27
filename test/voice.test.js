import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BINS, FRAMES, filtered } from '../src/hear/voice.js';
import { agreed, createSingerCheck, heardTwice, voiceWasThere } from '../src/hear/singing.js';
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

test('filtered: a look that only wants to see it changes nothing and is told which picture it is', async () => {
  const pcm = tone(440, 20);
  const numbers = [];
  const out = await filtered(pcm, async (_, k) => (numbers.push(k), null));
  assert.deepEqual(numbers, numbers.map((_, i) => i));
  assert.ok(numbers.length > 1 && out.length === pcm.length && out.every((v) => v === 0));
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

test('heardTwice: what is heard only together with the singer is not the piano, but the bass of a chord stays', () => {
  const note = (midi, start) => ({ midi, start, end: start + 0.5, amp: 0.5 });
  const [bass, chord, late, sung] = [note(41, 1), note(60, 1), note(64, 1), note(70, 2)];
  const all = [bass, chord, late, sung];
  assert.deepEqual(heardTwice(all, [{ midi: 60, start: 1.03 }, { midi: 64, start: 1.2 }, { midi: 71, start: 2 }]), [bass, chord]);
  assert.deepEqual(heardTwice(all, all), all);
  assert.deepEqual(heardTwice(all, []), [bass]);
});

for (const folder of ['voice-model', 'parts/rest', 'parts/voice', 'parts/drums', 'parts/bass']) test(`vendor/${folder}: every table of the network is there`, () => {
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

test('agreed: two rounds that are nearly sure count, two that just let a note pass do not', () => {
  const x = (midi, start, sure, end = start + 1) => ({ midi, start, end, sure, amp: 0.5 });
  const round = (...strikes) => ({ strikes, notes: strikes.filter((s) => s.sure >= 0.4) });
  const first = round(x(60, 1, 0.38), x(64, 1, 0.45), x(67, 1, 0.9), x(72, 1, 0.99), x(40, 1, 0.8), x(41, 3, 0.5));
  const again = round(x(60, 1.02, 0.97), x(64, 1.01, 0.45), x(67, 1.01, 0.6), x(76, 2, 0.9));
  assert.deepEqual(agreed(first, again).map((n) => n.midi), [40, 67, 60], '72 and 76 are heard only once');
  assert.deepEqual(agreed(round(), round()), []);
});

test('agreed: a note ends when its key is struck again, and a strike is written once', () => {
  const x = (start, end) => ({ midi: 60, start, end, rings: end + 1, sure: 0.95, amp: 0.5 });
  const notes = agreed({ notes: [x(1, 1.9)], strikes: [x(1, 1.9), x(1.5, 2)] }, { notes: [x(1.02, 1.4), x(1.5, 2)], strikes: [x(1.02, 1.4), x(1.5, 2)] });
  assert.deepEqual(notes.map((n) => [n.start, n.end, n.rings]), [[1, 1.5, 1.5], [1.5, 2, 3]]);
});
