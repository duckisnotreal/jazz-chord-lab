import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPcmBuffer, createResampler } from '../src/audio/pcm-buffer.js';

const sine = (hz, sr, sec) => Float32Array.from({ length: Math.round(sr * sec) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sr));
const join = (parts) => Float32Array.from(parts.flatMap((p) => [...p]));
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

function resample(input, from, to, size) {
  const r = createResampler(from, to);
  const out = [];
  for (let i = 0; i < input.length; i += size) out.push(r.push(input.slice(i, i + size)));
  out.push(r.flush());
  return join(out);
}

test('pcm buffer: appends in order, doubles, tail and take', () => {
  const b = createPcmBuffer(4);
  b.append(Float32Array.of(1, 2, 3));
  assert.equal(b.capacity, 4);
  b.append(Float32Array.of(4, 5, 6, 7, 8, 9));
  assert.equal(b.length, 9);
  assert.equal(b.capacity, 16);
  assert.deepEqual([...b.tail(3)], [7, 8, 9]);
  assert.deepEqual([...b.tail(99)], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual([...b.take()], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(b.length, 0);
  assert.equal(b.take().length, 0);
});

test('pcm buffer: 45 minutes at 22050 Hz takes at most twice its samples', () => {
  const b = createPcmBuffer();
  const chunk = new Float32Array(11025);
  for (let i = 0; i < 45 * 60 * 2; i++) b.append(chunk);
  assert.equal(b.length, 45 * 60 * 22050);
  assert.ok(b.capacity <= 2 * b.length);
});

for (const from of [48000, 44100]) {
  test(`resampler ${from} -> 22050: a 440 Hz tone keeps its pitch, phase and level`, () => {
    const out = resample(sine(440, from, 1), from, 22050, from / 2);
    assert.equal(out.length, 22050);
    const want = sine(440, 22050, 1);
    for (let i = 200; i < out.length - 200; i++) assert.ok(Math.abs(out[i] - want[i]) < 0.005, `sample ${i}`);
  });
}

test('resampler: where the chunks are cut makes no difference', () => {
  const input = sine(1000, 48000, 0.2);
  assert.deepEqual(resample(input, 48000, 22050, 777), resample(input, 48000, 22050, input.length));
});

test('resampler: sound above the new Nyquist is removed, not folded down', () => {
  assert.ok(rms(resample(sine(15000, 48000, 0.5), 48000, 22050, 24000).subarray(200, -200)) < 0.005);
});

test('resampler: equal rates pass through', () => {
  const c = Float32Array.of(1, 2);
  assert.equal(createResampler(22050, 22050).push(c), c);
});
