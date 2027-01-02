import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BINS, createCamera, createPrinter, findNoise, pictures } from '../src/clear/noise.js';
import { LONG, withoutClicks } from '../src/clear/clicks.js';
import { createLimiter, LOUD, loudness } from '../src/clear/loud.js';
import { forNetwork, partsOf, singer, withoutNoise, withoutRoom } from '../src/clear/parts.js';
import { asItWas, createMixer, heard } from '../src/clear/mix.js';
import { toWav } from '../src/clear/encode.js';
import { seededRng } from './helpers.js';

const RATE = 48000;
const db = (x) => 20 * Math.log10(x);
const rms = (x, from = 0, to = x.length) => Math.sqrt(x.subarray(from, to).reduce((s, v) => s + v * v, 0) / (to - from));
const tone = (hz, seconds, loud = 0.1, rate = RATE) => Float32Array.from({ length: seconds * rate }, (_, i) => loud * Math.sin((2 * Math.PI * hz * i) / rate));
const plus = (...lists) => lists[0].map((_, i) => lists.reduce((s, x) => s + x[i], 0));

/** Something like a piano: a new chord every second, which dies away, with a breath before the next. */
function keys(seconds, rate = RATE) {
  const chords = [[130.8, 329.6, 392, 659.3], [146.8, 349.2, 440, 698.5], [98, 246.9, 392, 587.3], [110, 261.6, 329.6, 523.3]];
  return Float32Array.from({ length: seconds * rate }, (_, i) => {
    const t = i / rate;
    const into = t % 1;
    const fade = Math.exp(-4 * into) * Math.min(1, into / 0.004) * (into > 0.9 ? 0 : 1);
    return 0.06 * fade * chords[Math.floor(t) % 4].reduce((s, f) => s + [1, 2, 3, 4, 6].reduce((x, h) => x + Math.sin(2 * Math.PI * f * h * t) / h ** 1.3, 0), 0);
  });
}
const hiss = (seconds, loud, seed = 1, rate = RATE) => {
  const next = seededRng(seed);
  return Float32Array.from({ length: seconds * rate }, () => loud * (next() + next() + next() - 1.5) * 2);
};

const keys24 = keys(24);
/** Nothing above 16 kHz, like most files from a phone. */
function without16(x) {
  const out = x.slice();
  const [camera, print] = [createCamera([out]), createPrinter([out])];
  const gains = Float32Array.from({ length: BINS }, (_, k) => ((k * RATE) / 4096 < 16000 ? 1 : 0));
  for (let t = 0; t < pictures(x.length); t++) {
    camera.look(t);
    print(t, camera, gains);
  }
  return out;
}

test('a recording that is taken apart into pictures and printed over itself is the same again', () => {
  const [left, right] = [plus(keys(2), hiss(2, 0.01)), tone(700, 2)];
  const was = [left.slice(), right.slice()];
  const camera = createCamera([left, right]);
  const print = createPrinter([left, right]);
  for (let t = 0; t < pictures(left.length); t++) {
    camera.look(t);
    print(t, camera, new Float32Array(BINS).fill(1));
  }
  const off = Math.max(...[left, right].map((x, c) => x.reduce((m, v, i) => Math.max(m, Math.abs(v - was[c][i])), 0)));
  assert.ok(off < 1e-5, `${off}`);
});

test('loudness: what the norm says of a tone, and silence between the music does not count', () => {
  const sine = tone(997, 5, 10 ** (-20 / 20));
  assert.ok(Math.abs(loudness([sine, sine], RATE) - -20) < 0.1, `${loudness([sine, sine], RATE)}`); // EBU Tech 3341, signal 1, at another level
  const paused = new Float32Array(15 * RATE);
  paused.set(sine, 5 * RATE);
  assert.ok(Math.abs(loudness([paused, paused], RATE) - -20) < 0.5);
  assert.equal(loudness([new Float32Array(RATE)], RATE), -Infinity);
});

test('the limiter keeps the top, and leaves alone what is under it', () => {
  const sound = tone(220, 2, 0.5);
  for (let i = RATE; i < RATE + 4800; i++) sound[i] *= 3; // whole waves, so that the sound itself has no crack
  const out = sound.slice();
  const limiter = createLimiter(1, RATE, 0.9);
  for (let at = 0; at < out.length; at += 1000) limiter.run([out.subarray(at, at + 1000)]);
  assert.ok(out.every((v) => Math.abs(v) <= 0.9 + 1e-6));
  for (let i = limiter.late; i < RATE / 2; i++) assert.ok(Math.abs(out[i] - sound[i - limiter.late]) < 1e-5);
  let step = 0;
  for (let i = 1; i < out.length; i++) step = Math.max(step, Math.abs(out[i] - out[i - 1]));
  assert.ok(step < 0.05, `no crack (${step})`);
});

test('the noise goes, and the piano stays', () => {
  const music = keys(12).map((v, i) => ((i / RATE) % 4 < 3 ? v : 0)); // every fourth second is a rest
  const noise = hiss(12, 0.004);
  const given = plus(music, noise);
  const { channels: [clean] } = withoutNoise([given], RATE);
  const pause = (x) => rms(x, 7.3 * RATE, 7.8 * RATE);
  assert.ok(db(pause(noise) / pause(clean)) > 20, `${db(pause(noise) / pause(clean))} dB less where nothing sounds`);
  const struck = (x) => rms(x, Math.round(6 * RATE), Math.round(6.3 * RATE));
  assert.ok(Math.abs(db(struck(clean) / struck(music))) < 0.5, `${db(struck(clean) / struck(music))} dB while a chord sounds`);
  const error = clean.map((v, i) => v - music[i]);
  assert.ok(rms(error) < 0.6 * rms(noise), 'nearer to the piano than it was');
  assert.equal(clean, given, 'in the same memory');
});

test('the noise is found under music that never rests, also when it changes and when the file ends at 16 kHz', () => {
  const music = keys(24).map((v, i) => v + 0.3 * (i >= RATE / 2 ? keys24[i - RATE / 2] : 0)); // a second hand half a second later: no rest
  const louder = (i) => 10 ** ((4 * Math.sin((2 * Math.PI * i) / (12 * RATE))) / 20); // a microphone that turns itself up and down
  const noise = without16(hiss(24, 0.004, 3)).map((v, i) => v * louder(i));
  const { at } = findNoise([plus(music, noise)], RATE);
  const camera = createCamera([noise]);
  const power = new Float32Array(BINS);
  for (const [from, to] of [[200, 800], [2000, 6000], [8000, 12000], [13500, 15500]]) {
    for (const s of [3, 9, 15, 21]) { // loudest, quietest, loudest, quietest
      const [a, b] = [from, to].map((f) => Math.round((f * 4096) / RATE));
      const all = (x) => x.subarray(a, b).reduce((v, y) => v + y, 0);
      let [is, found] = [0, 0];
      for (let t = Math.round((s * RATE) / 1024) - 20; t < Math.round((s * RATE) / 1024) + 20; t++) {
        camera.look(t);
        camera.power(power);
        is += all(power);
        found += all(at(t));
      }
      const off = db(found / is) / 2;
      assert.ok(Math.abs(off) < 3, `${off.toFixed(1)} dB off at ${from} Hz, second ${s}`);
    }
  }
});

test('a knock does not open the door for the noise around it', () => {
  const noise = hiss(10, 0.004);
  const given = noise.slice();
  for (let i = 0; i < 480; i++) given[5 * RATE + i] += 0.4 * Math.exp(-i / 80) * (i % 7 < 3 ? 1 : -1);
  const { channels: [clean] } = withoutNoise([given], RATE);
  const at = (x, s) => rms(x, Math.round(s * RATE), Math.round((s + 0.05) * RATE));
  assert.ok(db(at(clean, 5) / at(given, 5)) > -3, 'the knock is still there');
  for (const s of [4.75, 4.85, 5.15, 5.25]) assert.ok(db(at(noise, s) / at(clean, s)) > 15, `${db(at(noise, s) / at(clean, s)).toFixed(1)} dB less at ${s}`);
});

/** Bursts in the high tones at these seconds. */
function bursts(seconds, at, long, loud) {
  const next = seededRng(5);
  const out = new Float32Array(seconds * RATE);
  for (const s of at) {
    let was = 0;
    for (let i = 0; i < long * RATE; i++) {
      const v = next() * 2 - 1;
      out[Math.round(s * RATE) + i] = loud * (v - was) * Math.sin((Math.PI * i) / (long * RATE));
      was = v;
    }
  }
  return out;
}
/** How loud the high tones are there, dB: three times the difference from one value to the next. */
function high(x, at, long) {
  let sum = 0;
  for (const s of at) for (let i = Math.round(s * RATE), end = i + long * RATE; i < end; i++) sum += (x[i + 3] - 3 * x[i + 2] + 3 * x[i + 1] - x[i]) ** 2;
  return 10 * Math.log10(sum / (at.length * long * RATE));
}

test('clicks go, and the keys that are struck stay', () => {
  const at = [0.52, 1.37, 1.41, 2.6, 3.7, 4.45, 5.3]; // two of them close together
  const struck = [1, 2, 3, 4, 5];
  const music = plus(keys(6), hiss(6, 0.0004));
  const click = bursts(6, at, 0.006, 0.06);
  const x = plus(music, click);
  const { many } = withoutClicks([x], RATE);
  assert.ok(many >= 6 && many <= 9, `${many} found`);
  const [before, after] = [high(plus(music, click), at, 0.006), high(x, at, 0.006)];
  assert.ok(after < before - 14, `the clicks went from ${before.toFixed(1)} to ${after.toFixed(1)} dB`);
  assert.ok(Math.abs(high(x, struck, 0.02) - high(music, struck, 0.02)) < 0.3, 'the strikes are as they were');
  const same = music.slice();
  assert.equal(withoutClicks([same], RATE).many, 0);
  assert.ok(same.every((v, i) => v === music[i]));
});

test('a sleeve is taken away too, but not where a key is struck', () => {
  const music = plus(keys(6), hiss(6, 0.0004));
  const [alone, struck] = [[1.5, 3.55], [4.98]];
  const noise = bursts(6, [...alone, ...struck], 0.07, 0.03);
  const was = plus(music, noise);
  const x = was.slice();
  withoutClicks([x], RATE, undefined, LONG);
  assert.ok(high(x, alone, 0.07) < high(was, alone, 0.07) - 8, `${high(was, alone, 0.07).toFixed(1)} to ${high(x, alone, 0.07).toFixed(1)} dB`);
  assert.ok(Math.abs(high(x, struck, 0.07) - high(was, struck, 0.07)) < 0.5);
});

test('only a recording of a room is searched for clicks: a finished song has drums', () => {
  const ticks = bursts(8, [1.3, 2.4, 3.6, 4.3, 5.5, 6.6], 0.006, 0.06);
  assert.equal(withoutNoise([plus(keys(8), ticks)], RATE).clicks, 0);
  assert.ok(withoutNoise([plus(keys(8), ticks, hiss(8, 0.003))], RATE).clicks >= 5);
});

test('for the ear that looks for notes: a noisy recording loses its noise, a clean one is not touched', () => {
  const music = keys(12).map((v, i) => ((i / RATE) % 4 < 3 ? v : 0));
  const noise = hiss(12, 0.004);
  const steps = [];
  const clean = withoutRoom(plus(music, noise), RATE, (f) => steps.push(f));
  const pause = (x) => rms(x, 7.3 * RATE, 7.8 * RATE);
  assert.ok(db(pause(noise) / pause(clean)) > 15, `${db(pause(noise) / pause(clean))} dB less`);
  assert.equal(clean.length, music.length);
  assert.ok(steps.length > 2 && steps.every((f, i) => f >= (steps[i - 1] ?? 0) && f <= 1), 'it says how far it is');
  const same = music.slice();
  assert.ok(withoutRoom(same, RATE) === null, 'nothing to do');
  assert.ok(same.every((v, i) => v === music[i]));
  assert.ok(withoutRoom(new Float32Array(3 * RATE), RATE) === null);
});

test('a clean recording stays as it is, and a silent one is no trouble', () => {
  const music = keys(8);
  const { channels: [clean] } = withoutNoise([music.slice()], RATE);
  assert.ok(rms(clean.map((v, i) => v - music[i])) < 0.03 * rms(music));
  const silent = partsOf(withoutNoise([new Float32Array(3 * RATE)], RATE), RATE, null);
  assert.ok(createMixer(silent).pull(0, 2000)[0].every((v) => Number.isFinite(v) && Math.abs(v) < 1e-6));
});

/** A singer over the piano, and what a perfect network would say. */
function song(seconds, loud) {
  const piano = keys(seconds);
  const voice = tone(415, seconds, loud).map((v, i) => (i % (4 * RATE) < 2 * RATE ? v * Math.min(1, (i % (4 * RATE)) / 2000, (2 * RATE - (i % (4 * RATE))) / 2000) : 0));
  const clean = withoutNoise([plus(piano, voice), plus(piano, voice)], RATE);
  return { piano, voice, clean, heard: { all: forNetwork(clean.channels, RATE), left: forNetwork([piano], RATE) } };
}

test('a singer is found, and piano alone is not taken for one', () => {
  const { heard: sung } = song(8, 0.08);
  assert.ok(Math.abs(singer(sung).share - 0.5) < 0.45);
  const alone = forNetwork([keys(8)], RATE);
  assert.equal(singer({ all: alone, left: alone.map((v) => v * 0.95) }), null);
  assert.equal(singer({ all: new Float32Array(50000), left: new Float32Array(50000) }), null);
});

test('singer and piano come apart, and together they are the whole', () => {
  const { clean, heard: sung } = song(8, 0.08);
  const parts = partsOf(clean, RATE, sung);
  assert.ok(parts.voice);
  // At 1 s both sound, at 3 s only the piano.
  const at = (wish, t) => rms(createMixer(parts, wish).pull(Math.round(t * RATE), RATE / 4)[0]);
  assert.ok(db(at({ balance: -1 }, 3.1) / at({ balance: 1 }, 3.1)) > 20, 'no voice while only the piano plays');
  assert.ok(at({ balance: 1 }, 1.5) > 3 * at({ balance: 1 }, 3.5), 'the voice is heard where somebody sings');
  const gains = heard(parts, { balance: 0 });
  assert.ok(gains.voice / gains.piano >= 1 && gains.voice / gains.piano <= 10 ** (4 / 20) + 1e-9);
  assert.equal(heard(parts, { balance: -1 }).voice, 0);
  assert.equal(heard(parts, { balance: 1 }).piano, 0);
});

test('the result is as loud as other music, whatever it was, and the loudest place is not torn', () => {
  for (const loud of [0.2, 1]) {
    const parts = partsOf(withoutNoise([keys(6).map((v) => v * loud)], RATE), RATE, null);
    const out = createMixer(parts).pull(0, parts.length);
    assert.ok(Math.abs(loudness(out, RATE) - LOUD) < 2, `${loudness(out, RATE)} LUFS`);
    assert.ok(out[0].every((v) => Math.abs(v) <= 10 ** (-1 / 20) + 1e-6));
    assert.ok(Math.abs(parts.gained - (LOUD - loudness([keys(6).map((v) => v * loud)], RATE))) < 1);
  }
});

test('the mixer gives the same in pieces, after a jump, and without a crack when a slider moves', () => {
  const { clean, heard: sung } = song(4, 0.08);
  const parts = partsOf(clean, RATE, sung);
  const whole = createMixer(parts).pull(0, 3 * RATE);
  const mixer = createMixer(parts);
  for (let at = 0; at < 3 * RATE; at += 12000) {
    const piece = mixer.pull(at, 12000)[1];
    for (let i = 0; i < 12000; i++) assert.ok(Math.abs(piece[i] - whole[1][at + i]) < 1e-6);
  }
  const jump = mixer.pull(RATE, 4000)[0];
  for (let i = 0; i < 4000; i++) assert.ok(Math.abs(jump[i] - whole[0][RATE + i]) < 1e-3);
  const biggest = (x) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : 0), 0);
  const slid = createMixer(parts);
  const before = slid.pull(0, RATE)[0];
  slid.set({ balance: -1, tone: 1 });
  const after = slid.pull(RATE, RATE / 2)[0];
  assert.ok(Math.abs(after[0] - before.at(-1)) <= 1.5 * biggest(whole[0]), 'goes on where it was');
  assert.ok(rms(after) > 0);
});

test('before is the recording as it was', () => {
  const was = asItWas({ rate: RATE, length: 3, whole: [Int16Array.of(32767, 0, -16384)], unit: 0.5 / 32767 });
  const [x] = was.pull(1, 4);
  assert.deepEqual([...x].map((v) => +v.toFixed(3)), [0, -0.25, 0, 0]);
});

test('a WAV file is written whole', async () => {
  const sound = tone(440, 1.5, 0.5);
  const made = toWav({ rate: RATE, channels: 2, length: sound.length, pull: (from, count) => [0, 1].map(() => Float32Array.from({ length: count }, (_, i) => sound[from + i] ?? 0)) });
  const v = new DataView(await made.arrayBuffer());
  assert.equal(v.byteLength, 44 + 4 * sound.length);
  assert.equal(v.getUint32(4, true), v.byteLength - 8);
  assert.equal(v.getUint32(24, true), RATE);
  for (const i of [0, 1, 999, sound.length - 1]) assert.ok(Math.abs(v.getInt16(44 + 4 * i, true) / 32767 - sound[i]) < 2e-4);
});
