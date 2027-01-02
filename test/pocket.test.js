import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FRAME, KEYS, LOW_MIDI, MELS, POCKET_SR, bandAt, melFrames, toPocketRate } from '../src/hear/pocket.js';
import { chanceOf, lengthOf, ownStrikes, playedNotes, possible, ringFacts, weighedLeft } from '../src/hear/judge.js';
import { unpackWeights } from '../src/hear/weights.js';
import { pack } from '../scripts/pack-pocket-ear.mjs';
import { n } from './helpers.js';

const tone = (hz, sr, seconds = 1) => Float32Array.from({ length: sr * seconds }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / sr));
const loudest = (row) => row.indexOf(Math.max(...row));
const LEAD = 16;

/** What the pocket ear would say: strikes as {midi, t (s), chance, long (s), db}. */
function heardOf(strikes, seconds = 4) {
  const frames = LEAD + Math.round(seconds / FRAME);
  const heard = { frames, lead: LEAD, struck: new Float32Array(frames * KEYS), ringing: new Float32Array(frames * KEYS), picture: new Float32Array(frames * MELS).fill(-60) };
  for (const { midi, t, chance = 0.9, long = 0.5, db = 0 } of strikes) {
    const at = LEAD + Math.round(t / FRAME);
    heard.struck[at * KEYS + midi - LOW_MIDI] = chance;
    for (let u = at; u < Math.min(frames, at + long / FRAME); u++) {
      heard.ringing[u * KEYS + midi - LOW_MIDI] = 0.95;
      for (const k of [1, 2, 3, 4]) heard.picture[u * MELS + bandAt(440 * 2 ** ((midi - 69) / 12) * k)] = db - k * 3;
    }
  }
  return heard;
}

test('melFrames: a tone is loudest in its own band, 31.25 times a second', () => {
  for (const hz of [110, 440, 1760]) {
    const frames = melFrames(tone(hz, POCKET_SR));
    assert.equal(frames.length / MELS, 32);
    assert.ok(Math.abs(loudest(frames.subarray(16 * MELS, 17 * MELS)) - bandAt(hz)) <= 1, `${hz} Hz`);
  }
});

test('melFrames: a part of the recording is the same as in the whole', () => {
  const pcm = tone(300, POCKET_SR);
  const whole = melFrames(pcm);
  assert.deepEqual(melFrames(pcm, 5, 9), whole.slice(5 * MELS, 9 * MELS));
});

test('toPocketRate: 16 kHz, and a sharp piano is brought in tune', () => {
  const same = toPocketRate(tone(440, 22050), 22050);
  assert.equal(same.length, POCKET_SR);
  const tune = 2 ** (100 / 1200);
  const flat = toPocketRate(tone(440 * tune, 22050), 22050, tune);
  assert.equal(flat.length, Math.floor(POCKET_SR * tune));
  for (const pcm of [same, flat]) {
    let crossings = 0;
    for (let i = 1; i < pcm.length; i++) if (pcm[i - 1] < 0 && pcm[i] >= 0) crossings++;
    assert.ok(Math.abs((crossings * POCKET_SR) / pcm.length - 440) < 2);
  }
});

test('possible: every note that one of the ears heard, once, at its time', () => {
  const heard = heardOf([{ midi: 60, t: 0 }, { midi: 64, t: 1, chance: 0.1 }]);
  const list = possible(heard, [n(60, 0.01, 0.5, 0.6), n(67, 2, 0.5, 0.6)]);
  assert.deepEqual(list.map((x) => x.midi), [60, 64, 67]);
  assert.ok(Math.abs(list[0].start) < 0.02 && Math.abs(list[1].start - 1) < 0.03 && list[2].start === 2);
  assert.ok(list.every((x) => x.facts.length === list[0].facts.length && x.facts.every(Number.isFinite)));
  assert.deepEqual(ownStrikes(heard).map((x) => x.midi), [60]);
});

test('possible: a key struck harder is louder', () => {
  const [soft, hard] = possible(heardOf([{ midi: 60, t: 0.5, db: -25 }, { midi: 60, t: 2, db: 0 }]), []);
  assert.ok(hard.amp > soft.amp + 0.1);
});

test('playedNotes: what the judge believes, ending when the key stops or is struck again', () => {
  const heard = heardOf([{ midi: 60, t: 0.5, long: 1 }, { midi: 60, t: 2, long: 1.9 }, { midi: 60, t: 3 }, { midi: 72, t: 0.5, chance: 0.3 }]);
  const notes = playedNotes(heard, [], { chance: (facts) => (facts[1] > 0.5 ? 0.9 : 0.1), length: (facts) => facts[1] });
  assert.deepEqual(notes.map((x) => x.midi), [60, 60, 60]);
  assert.ok(Math.abs(notes[0].end - 1.5) < 0.06);
  assert.ok(Math.abs(notes[1].end - notes[2].start) < 1e-9);
  assert.deepEqual(playedNotes(heardOf([]), [], { chance: () => 1, length: () => 0 }), []);
});

test('playedNotes: one strike that both ears place a little differently is one note', () => {
  const heard = heardOf([{ midi: 60, t: 1 }]);
  assert.equal(playedNotes(heard, [n(60, 1.05, 0.5, 0.6)], { chance: () => 0.9, length: () => 0 }).length, 1);
});

test('the judge on file fits its facts: sure notes are kept, a faint overtone is not', () => {
  const judge = JSON.parse(readFileSync(new URL('../vendor/pocket-ear/judge.json', import.meta.url), 'utf8'));
  const strikes = [0.5, 1.5, 2.5].flatMap((t) => [{ midi: 48, t, long: 0.9 }, { midi: 60, t, long: 0.9 }, { midi: 64, t, long: 0.9 }, { midi: 67, t, long: 0.9 }, { midi: 79, t, chance: 0.06, long: 0.1, db: -30 }]);
  const light = strikes.filter((x) => x.midi < 79).map((x) => n(x.midi, x.t, 0.9, 0.6));
  const list = possible(heardOf(strikes), light);
  assert.equal(list[0].facts.length, judge.chance.mean.length);
  assert.equal(ringFacts(heardOf(strikes), light, list)[0].length, judge.length.mean.length);
  const notes = playedNotes(heardOf(strikes), light, { chance: (facts) => chanceOf(judge.chance, facts), length: (facts) => lengthOf(judge.length, facts) });
  assert.deepEqual(notes.map((x) => x.midi), [48, 60, 64, 67, 48, 60, 64, 67, 48, 60, 64, 67]);
  assert.ok(notes.every((x) => x.end - x.start > 0.45 && x.end - x.start < 1.1), 'and they last about as long as they ring');
  assert.ok(notes.every((x) => x.rings >= x.end && Math.abs(x.rings - x.start - 0.9) < 0.1), 'the strings themselves are heard to the end');
});

test('weighedLeft: the second network speaks up where the music is calm, and is silent in a storm of notes', () => {
  const always = (odds) => ({ mean: [], spread: [], layers: [{ m: [[]], b: [odds] }] });
  const nets = { chance: always(1), left: always(-3) }; // one believes everything, the other nothing
  const every = (gap) => heardOf(Array.from({ length: Math.floor(3.6 / gap) }, (_, i) => ({ midi: 48 + ((i * 7) % 40), t: 0.2 + i * gap })), 4);
  const [calm, storm] = [every(0.25), every(0.06)].map((heard) => weighedLeft(heard, [], nets).filter((x) => x.start > 1.5 && x.start < 2.3));
  assert.ok(calm.length && storm.length);
  assert.ok(calm.every((x) => Math.abs(x.sure - 1 / (1 + Math.exp(1))) < 1e-6), 'half and half');
  assert.ok(storm.every((x) => Math.abs(x.sure - 1 / (1 + Math.exp(-1))) < 1e-6), 'the first one alone');
  const [bass, tune] = weighedLeft(heardOf([{ midi: 47, t: 1 }, { midi: 60, t: 1 }]), [], nets).sort((a, b) => a.midi - b.midi);
  assert.ok(bass.sure > 0.7 && tune.sure < 0.3, 'a chord keeps its bass');
});

test('the second network on file fits the same facts and keeps sure notes too', () => {
  const judge = JSON.parse(readFileSync(new URL('../vendor/pocket-ear/judge.json', import.meta.url), 'utf8'));
  const strikes = [0.5, 1.5, 2.5].flatMap((t) => [48, 60, 64, 67].map((midi) => ({ midi, t, long: 0.9 })));
  const light = strikes.map((x) => n(x.midi, x.t, 0.9, 0.6));
  const list = weighedLeft(heardOf(strikes), light, judge);
  assert.equal(list[0].facts.length, judge.left.mean.length);
  assert.equal(list.filter((x) => x.sure > 0.6).length, strikes.length);
});

test('the judge for noisy recordings fits the same facts, and keeps sure notes too', () => {
  const judge = JSON.parse(readFileSync(new URL('../vendor/pocket-ear/judge.json', import.meta.url), 'utf8'));
  const strikes = [0.5, 1.5, 2.5].flatMap((t) => [48, 60, 64, 67].map((midi) => ({ midi, t, long: 0.9 })));
  const list = possible(heardOf(strikes), strikes.map((x) => n(x.midi, x.t, 0.9, 0.6)));
  assert.equal(list[0].facts.length, judge.noisy.mean.length);
  assert.equal(list.filter((x) => chanceOf(judge.noisy, x.facts) > 0.6).length, strikes.length);
});

test('playedNotes: no note lasts longer than the recording or into the next strike of its key', () => {
  const heard = heardOf([{ midi: 60, t: 1 }, { midi: 60, t: 2 }, { midi: 64, t: 2.7 }], 3);
  const notes = playedNotes(heard, [], { chance: (facts) => (facts[1] > 0.5 ? 0.9 : 0.1), length: () => Math.log(5) });
  assert.deepEqual(notes.map((x) => x.midi), [60, 60, 64]);
  assert.equal(notes[0].end, notes[1].start);
  assert.ok(notes.every((x) => x.end < 3 + FRAME && x.end > x.start)); // the last frame may be half empty
});

test('pack and unpackWeights: 8 bits with a scale for each column', () => {
  const big = Float32Array.from({ length: 30_000 }, (_, i) => Math.sin(i) * (i % 3 === 0 ? 100 : 0.01));
  const { index, bytes } = pack({ big: { shape: [10_000, 3], data: big }, small: { shape: [2], data: Float32Array.of(1.25, -3) } });
  const w = unpackWeights(index, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  assert.deepEqual([...w.small.data], [1.25, -3]);
  assert.deepEqual(w.big.shape, [10_000, 3]);
  assert.ok(w.big.data.every((v, i) => Math.abs(v - big[i]) <= (i % 3 === 0 ? 100 : 0.01) / 254 + 1e-6));
  assert.equal(bytes.length, index.bytes);
});
