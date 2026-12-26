import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PARTS, halved, planSegments, takeAllApart, takeApart, twice } from '../src/hear/parts.js';

const SR = 44100;
const SEGMENT = 343980;
const tone = (hz, n, sr = SR) => Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / sr));
const apart = (a, b, from = 0, to = a.length) => {
  let worst = 0;
  for (let i = from; i < to; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst;
};
/** A network that gives the picture back as the rest, and the sound as the voice. */
const echo = {
  async hear(picture, sound) {
    const n = PARTS.length;
    const out = { picture: new Float32Array(picture.length * n), sound: new Float32Array(sound.length * n) };
    for (let i = 0; i < picture.length / 2; i++) for (let k = 0; k < 2; k++) out.picture[i * 2 * n + k] = picture[2 * i + k];
    for (let i = 0; i < sound.length; i++) out.sound[i * n + PARTS.indexOf('voice')] = sound[i];
    return out;
  },
};

test('takeApart: the picture of the tones and the sound come back as they were', async () => {
  const sound = tone(440, SEGMENT);
  const [rest, , voice] = await takeApart(echo, sound);
  assert.ok(apart(rest, sound, 3000, SEGMENT - 3000) < 1e-3, 'from the picture');
  assert.ok(apart(voice, sound) < 1e-3, 'from the sound');
});

test('twice and halved: the same sound at another rate', () => {
  const low = tone(1000, 22050, 22050);
  const high = twice(low);
  assert.equal(high.length, 44100);
  assert.ok(apart(high, tone(1000, 44100), 200, 43900) < 2e-3);
  assert.ok(apart(halved(high), low, 200, 21850) < 2e-3);
});

test('planSegments: no gap, and nothing after the end', () => {
  assert.deepEqual(planSegments(1000), [0]);
  assert.deepEqual(planSegments(SEGMENT), [0]);
  const plan = planSegments(10 * SEGMENT);
  for (let i = 1; i < plan.length; i++) assert.ok(plan[i] < plan[i - 1] + SEGMENT && plan[i] > plan[i - 1]);
  assert.ok(plan.at(-1) < 10 * SEGMENT && plan.at(-1) + SEGMENT >= 10 * SEGMENT);
});

test('takeAllApart: one segment fades into the next; it can be stopped, and goes on where it was', async () => {
  const pcm = tone(440, 400_000, 22050);
  const seen = [];
  const heard = [];
  const { rest, bass } = await takeAllApart(echo, pcm, { heard, onProgress: (f) => seen.push(f) });
  assert.equal(bass, undefined, 'only what was asked for');
  assert.equal(rest.length, pcm.length);
  assert.ok(apart(rest, pcm, 3000, pcm.length - 3000) < 5e-3);
  assert.equal(seen.at(-1), 1);
  assert.equal(await takeAllApart(echo, pcm, { shouldStop: () => true }), null);
  const broken = { hear: async () => assert.fail('everything was heard already') };
  assert.ok(apart((await takeAllApart(broken, pcm, { heard })).rest, rest) === 0);
});

test('vendor/parts-model: every table of the network is there, in files that every server takes', () => {
  const at = new URL('../vendor/parts-model/', import.meta.url);
  const index = JSON.parse(readFileSync(new URL('weights.json', at), 'utf8'));
  const sizes = index.files.map((f) => readFileSync(new URL(f, at)).length);
  assert.equal(sizes.reduce((a, b) => a + b), index.bytes);
  assert.ok(Math.max(...sizes) < 25 * 2 ** 20);
  const names = new Set(index.weights.map((x) => x.name));
  for (const branch of ['encoder', 'tencoder', 'decoder', 'tdecoder']) for (let i = 0; i < 4; i++) for (const table of ['rewrite.weight', 'dconv.layers.1.6.scale', branch.endsWith('decoder') ? 'conv_tr.weight' : 'conv.weight']) assert.ok(names.has(`${branch}.${i}.${table}`), `${branch}.${i}.${table}`);
  for (const list of ['layers', 'layers_t']) for (let i = 0; i < 5; i++) assert.ok(names.has(`crosstransformer.${list}.${i}.${i % 2 ? 'cross_attn' : 'self_attn'}.in_proj_weight`));
  const shape = (name) => index.weights.find((x) => x.name === name).shape;
  assert.deepEqual(shape('encoder.0.conv.weight'), [8, 1, 2, 48]);
  assert.deepEqual(shape('decoder.3.conv_tr.weight'), [8, 1, 2 * PARTS.length, 48]);
});
