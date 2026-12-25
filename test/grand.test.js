import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { LAYERS, USUAL, asPlayed, brightnessOf, dampingOf, feetOf, fileOf, layerFor, levelOf, ratioOf, recordedFor, ringing, stretchOf, touches, pedalFrom } from '../src/audio/grand.js';
import { HIGH, LOUDER, RECORDED } from '../src/audio/grand-levels.js';
import { answer, firstSound } from '../src/audio/room.js';

const KEYS = Array.from({ length: 88 }, (_, i) => 21 + i);

test('grand: every key has a recording at most one and a half tones away, in every layer', () => {
  assert.ok(LAYERS.includes(USUAL));
  for (const midi of KEYS) {
    const from = recordedFor(midi);
    assert.ok(Math.abs(from - midi) <= 1, `${midi} is played by ${from}`);
    for (const layer of LAYERS) assert.ok(existsSync(new URL(`../vendor/piano/${fileOf(from, layer)}`, import.meta.url)), fileOf(from, layer));
  }
  for (const layer of LAYERS) assert.equal(LOUDER[layer].length, RECORDED.length);
  assert.equal(HIGH.length, RECORDED.length);
  assert.equal(fileOf(21, 61), '61/A0.mp3');
  assert.equal(fileOf(63, 40), '40/Eb4.mp3');
  assert.equal(fileOf(108, 109), '109/C8.mp3');
});

test('grand: harder is always louder, also where another recording takes over', () => {
  for (const from of RECORDED) {
    // What is heard: the level the file is played at, times how loud the file is.
    const heard = (touch) => 20 * Math.log10(levelOf(from, layerFor(touch), touch)) + LOUDER[layerFor(touch)][RECORDED.indexOf(from)];
    for (let touch = 13; touch < 124; touch++) assert.ok(heard(touch + 1) - heard(touch) > 0.1, `${from} at ${touch}`);
    assert.ok(Math.abs(heard(122) - heard(61) - 12.04) < 0.01, 'twice the touch is four times as loud');
  }
  assert.ok(brightnessOf(61, 70) > 0 && brightnessOf(93, 86) < 0);
  assert.ok(dampingOf(30) > dampingOf(80), 'long strings are quiet later');
  assert.ok(dampingOf(100) > dampingOf(30), 'the highest strings have no dampers');
});

test('touches: a quiet player stays soft and is heard all the same; the quick ear does not jump', () => {
  const song = (amps) => touches(amps.map((amp) => ({ amp })));
  const soft = song([0.2, 0.28, 0.37, 0.47, 0.57]);
  assert.ok(Math.abs(soft.of({ amp: 0.37 }) - 47) < 1);
  assert.ok(soft.of({ amp: 0.2 }) < soft.of({ amp: 0.57 }));
  assert.ok(soft.level > 1.2 && song([0.8, 0.85, 0.9, 0.95]).level < 1);
  const jumpy = song([0.1, 0.1, 0.5, 0.95, 0.95]);
  assert.ok(jumpy.of({ amp: 0.95 }) - jumpy.of({ amp: 0.1 }) < 31);
  assert.equal(touches([]).level, 1);
  assert.ok(song([1, 1, 1]).of({ amp: 1 }) <= 127);
});

test('ringing: the foot holds the chord until the next one, and lets go of what is beside it', () => {
  const span = (start, end, tones, bass = null) => ({ start, end, chord: { tones, bass } });
  const chords = [span(0, 2, [0, 4, 7]), span(2, 4, [5, 9, 0])];
  const x = (start, end, midi) => ({ start, end, midi });
  const notes = [x(0, 0.5, 48), x(0.5, 1, 64), x(1, 1.5, 65), x(1.5, 2, 64), x(2, 2.5, 53)];
  const heard = ringing(notes, { chords, bars: [0, 2], pedal: true });
  assert.ok(heard[0].until > 2 && heard[0].until < 2.2, 'the bass rings until the foot goes up');
  assert.ok(Math.abs(heard[1].until - 1.5) < 1e-9, 'a key that is struck again');
  assert.ok(heard[2].until < 1.6, 'a note beside the chord does not blur it');
  assert.ok(heard[4].until > 4, 'the last chord rings out');
  assert.deepEqual(heard.map(({ start, end, midi }) => x(start, end, midi)), notes, 'the written notes stay as they are');
  const dry = ringing(notes, { chords, bars: [0, 2], pedal: false });
  dry.forEach((y, i) => assert.ok(y.until <= notes[i].end + 0.05 && y.until >= notes[i].end - 1e-9));
});

test('ringing: a pedal that was heard is followed', () => {
  const x = (start, end, midi) => ({ start, end, midi });
  const until = (notes, pedal) => ringing(notes, { chords: [], bars: [0, 2, 4], pedal }).map((y) => Math.round(100 * y.until) / 100);
  const pedal = [{ start: 0.1, end: 2.05 }, { start: 2.15, end: 3.9 }];
  assert.deepEqual(until([x(0, 0.5, 48), x(1, 1.5, 64), x(2, 2.5, 50)], pedal), [2.05, 2.05, 3.9]);
  assert.deepEqual(until([x(0, 0.5, 48)], []), [0.54], 'played without it');
  assert.deepEqual(until([x(1, 2.2, 60)], pedal), [2.24], 'written a little too long: the next pedal is not for this note');
  assert.deepEqual(until([x(0, 0.5, 48), x(1, 1.5, 48)], pedal), [1, 2.05], 'a key that is struck again');
});

test('grand: in tune as a grand is, octaves do not beat, every string is put right', () => {
  for (const midi of KEYS) {
    const from = recordedFor(midi);
    const sounds = 100 * (from - midi) + HIGH[RECORDED.indexOf(from)] + 1200 * Math.log2(ratioOf(from, midi));
    assert.ok(Math.abs(sounds - stretchOf(midi)) < 1e-9, `${midi}`);
  }
  assert.ok(Math.abs(stretchOf(69)) < 2 && stretchOf(21) < -8 && stretchOf(108) > 15);
  for (let midi = 21; midi < 97; midi++) assert.ok(stretchOf(midi + 12) >= stretchOf(midi) - 1e-9);
});

test('asPlayed: the foot holds what was struck, until it goes up or the key is struck again', () => {
  const x = (start, end, midi) => ({ start, end, midi });
  const feet = [{ start: 0.1, end: 2 }, { start: 2.1, end: 4 }];
  const until = (notes) => asPlayed(notes, feet).map((y) => y.until);
  assert.deepEqual(until([x(0, 0.5, 48), x(1, 1.5, 64), x(2, 2.06, 50), x(4.2, 4.4, 60)]), [2, 2, 2.06, 4.4]);
  assert.deepEqual(until([x(0, 3, 40), x(0.2, 0.3, 41), x(0.6, 1, 41)]), [4, 0.6, 2], 'a long note is for the next pedal');
  assert.deepEqual(asPlayed([x(0, 1, 50)], []).map((y) => y.until), [1], 'without a pedal');
});

test('feetOf: down after each chord, up with the next; as heard when it was heard; never in swing', () => {
  const song = { chords: [{ start: 0 }, { start: 2 }], bars: [0, 2], pedal: true };
  const feet = feetOf(song, 4);
  assert.equal(feet.length, 2);
  assert.ok(feet[0].start > 0 && feet[0].start < 0.2 && feet[0].end > 2 && feet[0].end < feet[1].start && feet[1].end > 4);
  assert.deepEqual(feetOf({ ...song, pedal: false }, 4), []);
  const heard = [{ start: 1, end: 2 }];
  assert.equal(feetOf({ ...song, pedal: heard }, 4), heard);
});

test('room: walls first, then an echo that dies away, not the same on both sides', () => {
  let seed = 7;
  const [left, right] = answer(8000, 1, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
  const power = (x, from, to) => x.subarray(from * 8000, to * 8000).reduce((s, v) => s + v * v, 0);
  assert.equal(power(left, 0, 0.008), 0);
  assert.ok(power(left, 0.1, 0.3) > 8 * power(left, 0.5, 0.7));
  assert.ok(Math.abs(left.at(-1)) < 1e-3);
  assert.notDeepEqual([...left.subarray(800, 900)], [...right.subarray(800, 900)]);
});

test('firstSound: the silence that some browsers put before an MP3 is left out', () => {
  const buffer = (silence) => {
    const data = Float32Array.from({ length: 16000 }, (_, i) => (i < silence ? 1e-5 : Math.sin(i / 5) * Math.exp(-i / 9000)));
    return { numberOfChannels: 1, length: data.length, sampleRate: 32000, getChannelData: () => data };
  };
  assert.ok(Math.abs(firstSound(buffer(1105)) - (1105 / 32000 - 0.002)) < 0.001);
  assert.equal(firstSound(buffer(0)), 0);
  assert.equal(firstSound({ numberOfChannels: 1, length: 100, sampleRate: 32000, getChannelData: () => new Float32Array(100) }), 0);
});

test('pedalFrom: strings that ring on after their keys tell of the pedal, falling silent together of its end', () => {
  const chord = (at, end, rings) => [48, 60, 64].map((midi, i) => ({ midi, start: at, end: end + i * 0.05, rings }));
  const notes = [...chord(0, 0.5, 1.98), ...chord(1, 1.5, 2.02), ...chord(2.05, 2.5, 4), { midi: 80, start: 5, end: 5.5, rings: 5.55 }];
  const feet = pedalFrom(notes);
  assert.equal(feet.length, 2, JSON.stringify(feet));
  assert.ok(Math.abs(feet[0].start - 0.5) < 1e-9 && Math.abs(feet[0].end - 2.02) < 0.06);
  assert.ok(feet[1].start > 2.02 && Math.abs(feet[1].end - 4) < 1e-9);
  const held = Array.from({ length: 8 }, (_, i) => ({ midi: 60 + i, start: i / 2, end: i / 2 + 0.3, rings: 5 }));
  assert.deepEqual(pedalFrom(held), [{ start: 0.3, end: 5 }], 'one pedal under all of them');
  assert.deepEqual(pedalFrom([{ midi: 60, start: 0, end: 1 }]), []);
  assert.deepEqual(asPlayed(chord(0, 0.5, 1.98), []).map((x) => x.until), [1.98, 1.98, 1.98], 'every string is heard as long as it rang');
});
