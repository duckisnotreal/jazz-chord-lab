import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEcho, prepareAnswer } from '../src/audio/echo.js';
import { dice, hall, strings } from '../src/audio/resonance.js';
import { BLOCK, createConcert, stringUp } from '../src/audio/concert.js';
import { blockFor, choose, createDesk, createWidener } from '../src/audio/concert-desk.js';
import { fileOf } from '../src/audio/grand.js';

const RATE = 32000;
const random = dice(5);
const noise = (n, fade = Infinity) => Float32Array.from({ length: n }, (_, i) => (2 * random() - 1) * Math.exp(-i / fade));
const power = (x, from, to) => {
  let sum = 0;
  for (let i = Math.round(from * RATE); i < Math.round(to * RATE); i++) sum += x[i] * x[i];
  return sum / ((to - from) * RATE);
};
const dB = (a, b) => 10 * Math.log10(a / b);

test('echo: the same as working it out the long way, and nothing for nothing', () => {
  const block = 256;
  const answer = [noise(700, 200), noise(700, 200)];
  const sound = [noise(6 * block), noise(6 * block)].map((x) => x.fill(0, 600));
  const echo = createEcho(prepareAnswer(answer, block));
  const heard = [new Float32Array(6 * block), new Float32Array(6 * block)];
  for (let b = 0; b < 6; b++) {
    const part = (x) => x.subarray(b * block, (b + 1) * block);
    echo.through(part(sound[0]), part(sound[1]), (l, r) => [l, r].forEach((x, c) => heard[c].set(x, b * block)));
  }
  for (const c of [0, 1]) {
    for (let i = 0; i < 6 * block; i += 7) {
      let sum = 0;
      for (let k = 0; k <= i && k < 700; k++) sum += answer[c][k] * sound[c][i - k];
      assert.ok(Math.abs(sum - heard[c][i]) < 1e-3, `side ${c} at ${i}`);
    }
  }
  echo.through(new Float32Array(block), new Float32Array(block), () => {});
  assert.equal(echo.rings, false);
  echo.through(new Float32Array(block), new Float32Array(block), () => assert.fail('nothing sounds'));
});

test('echo: silence takes no memory', () => {
  const block = 64;
  const echo = createEcho(prepareAnswer([new Float32Array(200).fill(0.1), new Float32Array(200).fill(0.1)], block));
  const some = new Float32Array(block).fill(0.5);
  const none = new Float32Array(block);
  const made = [];
  const Real = globalThis.Float32Array;
  globalThis.Float32Array = class extends Real {
    constructor(...a) {
      super(...a);
      made.push(this.length);
    }
  };
  try {
    for (let i = 0; i < 40; i++) echo.through(i % 10 ? none : some, none, () => {});
    echo.clear();
    for (let i = 0; i < 40; i++) echo.through(i % 10 ? none : some, none, () => {});
  } finally {
    globalThis.Float32Array = Real;
  }
  assert.ok(made.filter((n) => n === 2 * block).length <= 10, `${made.length} arrays`);
});

test('hall: also for speakers that carry only low tones (a headset on the phone)', () => {
  for (const rate of [8000, 16000]) assert.ok(hall(rate).every((side) => side.every(Number.isFinite)), `${rate}`);
});

test('strings and hall: they die away, low tones last, no two sides the same', () => {
  for (const [name, make, long] of [['strings', strings, 3], ['hall', hall, 1]]) {
    const [left, right] = make(RATE);
    assert.ok(Math.abs(power(left, 0, left.length / RATE) * left.length + power(right, 0, right.length / RATE) * right.length - 2) < 1e-3, name);
    assert.ok(power(left, long, long + 0.3) < power(left, 0.1, 0.4) / 5, `${name} dies away`);
    assert.ok(Math.abs(left.at(-1)) < 1e-4, `${name} ends softly`);
    let same = 0;
    for (let i = 0; i < left.length; i++) same += left[i] * right[i];
    assert.ok(Math.abs(same) < 0.9, `${name} is wide`);
    assert.deepEqual(make(RATE)[0].subarray(0, 500), left.subarray(0, 500), 'the same for everybody');
  }
});

const BEGINS = 60;
/** A string: a tone with overtones that dies away. */
function recordingOf(hz, seconds = 3) {
  const tone = (i) => 12000 * Math.exp(-i / RATE) * (Math.sin((2 * Math.PI * hz * i) / RATE) + 0.4 * Math.sin((4 * Math.PI * hz * i) / RATE));
  const left = Int16Array.from({ length: seconds * RATE }, (_, i) => (i < BEGINS ? 0 : tone(i - BEGINS)));
  return { left, right: left, rate: RATE, begins: BEGINS };
}
const DRY = { strings: -200, hall: -200 };
/** The same as the page gives it to the desk: a little silence before it, numbers up to 1. */
const sent = ({ left, rate }, seconds = 2.5) => {
  const [l, r] = [0, 1].map(() => Float32Array.from({ length: left.length + 400 }, (_, i) => (i < 400 ? 0 : left[i - 400] / 32767)));
  return { left: l, right: r, rate, seconds };
};
function play({ strikes, feet = [], from = 0, mix = DRY, seconds = 3, ratio = 1, recording = recordingOf(220), rate = RATE }) {
  const concert = createConcert({ rate, strikes, feet, from, mix, voiceFor: () => ({ recording, ratio, gain: 1, bright: 0 }), dampingOf: () => 0.05 });
  const n = Math.ceil((seconds * rate) / BLOCK);
  const out = [new Float32Array(n * BLOCK), new Float32Array(n * BLOCK)];
  for (let b = 0; b < n; b++) concert.next().forEach((x, c) => out[c].set(x, b * BLOCK));
  return { left: out[0], right: out[1], concert };
}

test('concert: a note is its recording, moved to its key, and ends when the damper falls', () => {
  const strikes = [{ midi: 57, start: 0.5, until: 1.5, touch: 60 }];
  const { left } = play({ strikes });
  assert.ok(power(left, 0, 0.49) < 1e-15);
  const want = recordingOf(220).left;
  for (const t of [0.6, 1, 1.4]) {
    const i = Math.round(t * RATE);
    assert.ok(Math.abs(left[i] - want[i - RATE / 2 + BEGINS] / 32768) < 0.01, `at ${t}`);
  }
  assert.ok(dB(power(left, 1.9, 2), power(left, 1.4, 1.5)) < -40, 'the damper');
  const higher = play({ strikes, ratio: 1.5 }).left;
  const crossings = (x) => {
    let n = 0;
    for (let i = RATE; i < 1.4 * RATE; i++) if (x[i] <= 0 && x[i + 1] > 0) n++;
    return n / 0.4;
  };
  assert.ok(Math.abs(crossings(higher) - 330) < 4, `${crossings(higher)}`);
});

test('concert: it begins anywhere as if it had always played, and no block shows its edges', () => {
  const strikes = [{ midi: 57, start: 0, until: 2.8, touch: 60 }];
  const whole = play({ strikes }).left;
  const later = play({ strikes, from: 1 }).left;
  for (const t of [1.1, 1.5, 2.2]) assert.ok(Math.abs(whole[Math.round(t * RATE)] - later[Math.round((t - 1) * RATE)]) < 0.01, `at ${t}`);
  for (let i = 100; i < 2.7 * RATE; i++) assert.ok(Math.abs(whole[i] - 2 * whole[i - 1] + whole[i - 2]) < 0.005, `a corner at ${i}`);
});

test('concert: with the pedal the other strings ring along, and stop when it goes up', () => {
  let steps = 1;
  while (stringUp(RATE)) steps++;
  assert.ok(steps > 88, 'a step for each key at least: whoever asks for sound need not wait for all of them');
  const strikes = [{ midi: 57, start: 0.2, until: 0.6, touch: 60 }];
  const mix = { strings: -10, hall: -200 };
  const dry = play({ strikes, mix }).left;
  const held = play({ strikes, mix, feet: [{ start: 0, end: 2 }] }).left;
  assert.ok(dB(power(held, 1.3, 1.9), power(dry, 0.2, 0.5)) > -45, 'they ring');
  assert.ok(power(dry, 1.3, 1.9) < power(held, 1.3, 1.9) / 1000, 'not without it');
  assert.ok(dB(power(held, 2.8, 2.9), power(held, 1.8, 1.9)) < -40, 'the dampers fall');
  const { concert } = play({ strikes, feet: [{ start: 0, end: 2 }], seconds: 12, mix: { strings: -10, hall: -10 } });
  assert.equal(concert.goesOn, false, 'at last it is quiet and costs nothing');
  const { concert: empty } = play({ strikes: [], feet: [{ start: 0, end: 2 }], seconds: 3 });
  assert.equal(empty.goesOn, false, 'nor does a pedal through which nothing sounds');
});

test('desk: the nearest recording plays until the right one is here; two performances at a time, none after its end', () => {
  const has = new Set([fileOf(60, 61), fileOf(60, 109), fileOf(72, 93)]);
  assert.deepEqual(choose({ midi: 61, touch: 90 }, (f) => has.has(f)), { from: 60, layer: 109 });
  assert.deepEqual(choose({ midi: 72, touch: 90 }, (f) => has.has(f)), { from: 72, layer: 93 });
  assert.equal(choose({ midi: 72, touch: 90 }, () => false), null);
  const answers = [];
  let done = 0;
  const desk = createDesk((message, give) => (message.done ? done++ : answers.push({ ...message, give })));
  desk({ do: 'open', id: 0, rate: RATE, strikes: [{ midi: 57, start: 0, until: 1, touch: 61 }], feet: [], from: 0 });
  desk({ do: 'more', id: 0 });
  assert.ok(dB(power(answers.pop().left, 0, 0.5), 1) > -40, 'a simple tone when there is no recording at all');
  desk({ do: 'sound', file: fileOf(57, 61), ...sent(recordingOf(220)) });
  const song = { strikes: [{ midi: 57, start: 0, until: 1, touch: 61 }], feet: [], from: 0, rate: RATE };
  desk({ do: 'open', id: 1, ...song });
  desk({ do: 'more', id: 1 });
  desk({ do: 'open', id: 2, ...song, level: 0.5 });
  desk({ do: 'more', id: 2 });
  desk({ do: 'more', id: 1 });
  desk({ do: 'close', id: 1 });
  desk({ do: 'more', id: 1 });
  desk({ do: 'more', id: 2 });
  assert.deepEqual(answers.map((x) => x.id), [1, 2, 1, 2]);
  assert.equal(done, 11, 'it says when it is done with something: a busy worker is not a dead one');
  assert.equal(answers[0].left.length, BLOCK);
  assert.equal(answers[0].give.length, 2);
  assert.ok(Math.abs(dB(power(answers[0].left, 0, 0.5), power(answers[1].left, 0, 0.5)) - 6) < 0.1);
  assert.ok(power(answers[2].left, 0, 0.25) < power(answers[0].left, 0, 0.25) / 2, 'each goes on where it was');
  assert.ok(power(answers[0].left, 0.002, 0.01) > power(answers[0].left, 0.1, 0.2) / 3, 'the silence before a recording is left out');
  desk({ do: 'sound', file: fileOf(57, 61), ...sent(recordingOf(220), 0.3) });
  desk({ do: 'open', id: 3, ...song });
  desk({ do: 'more', id: 3 });
  assert.ok(power(answers.at(-1).left, 0.2, 0.25) > 0 && power(answers.at(-1).left, 0.32, 0.4) < power(answers.at(-1).left, 0.2, 0.25) / 20, 'only what is heard of it is kept: then the hall echoes');
});

test('desk: speakers with a very high rate get points between, without edges', () => {
  assert.deepEqual([44100, 48000, 96000, 192000].map((rate) => blockFor(rate) / BLOCK), [1, 1, 2, 4]);
  const widen = createWidener(2);
  const wave = (i) => Math.sin(i / 9);
  const parts = [0, 1].map((b) => widen([0, 1].map(() => Float32Array.from({ length: 500 }, (_, i) => wave(b * 500 + i))))[0]);
  const all = [...parts[0], ...parts[1]];
  assert.equal(all.length, 2000);
  for (let i = 10; i < 2000; i++) assert.ok(Math.abs(all[i] - wave(i / 2 - 2)) < 1e-3, `at ${i}`);
});

test('desk: a piece of the recording is compared with the same notes on this piano', () => {
  const answers = [];
  const desk = createDesk((message) => message.done || answers.push(message));
  desk({ do: 'sound', file: fileOf(57, 61), ...sent(recordingOf(220)) });
  const pcm = Float32Array.from({ length: 32768 }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 220 * i) / 22050));
  desk({ do: 'compare', id: 7, strikes: [{ midi: 57, start: 3, until: 9, touch: 61 }], at: 3, level: 1, tune: 1, pcm, rate: 22050 });
  const [{ id, ours, theirs }] = answers;
  assert.equal(id, 7);
  for (const powers of [ours, theirs]) assert.equal(powers.indexOf(Math.max(...powers)), 2, 'an A at 220 Hz is in the octave around 250 Hz');
  assert.ok(Math.abs(dB(theirs[2], 0.1 ** 2 / 4)) < 1, `${theirs[2]}`);
});
