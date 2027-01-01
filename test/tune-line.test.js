import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSung, sungLine, withoutTune } from '../src/hear/tune-line.js';

const SR = 22050;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
/** A voice: many overtones, a tremble, and a glide from note to note. */
function voice(notes, seconds, overtones = [1, 0.7, 0.5, 0.3]) {
  let phase = 0;
  let midi = notes[0][0];
  return Float32Array.from({ length: seconds * SR }, (_, i) => {
    const t = i / SR;
    const now = notes.find(([, from, to]) => t >= from && t < to);
    if (now) midi += (now[0] - midi) * 0.001;
    phase += hz(midi + 0.3 * Math.sin(2 * Math.PI * 5.5 * t)) / SR;
    return now ? overtones.reduce((sum, a, k) => sum + 0.2 * a * Math.sin(2 * Math.PI * (k + 1) * phase), 0) : 0;
  });
}
const note = (midi, start, end = start + 0.4) => ({ midi, start, end });
const sung = [[62, 0.5, 1.4], [65, 1.5, 2.4], [69, 3, 3.9]];
const line = sungLine(voice(sung, 5));

test('sungLine: the pitch of a voice, and nothing where nobody sings', () => {
  const at = (t) => line.midi[Math.round((t - line.at) / line.step)];
  for (const [midi, from, to] of sung) assert.ok(Math.abs(at((from + to) / 2) - midi) < 0.5, `${midi}: ${at((from + to) / 2)}`);
  assert.equal(at(2.7), 0);
  assert.equal(at(4.5), 0);
  assert.ok(sungLine(new Float32Array(3 * SR)).midi.every((m) => m === 0));
  assert.equal(sungLine(new Float32Array(10)).midi.length, 0);
});

test('withoutTune: what is sung is gone, also from chords; the rest of the piano stays', () => {
  const chord = [note(48, 0.6), note(57, 0.6), note(62, 0.6)];
  const alone = [note(65, 1.6), note(67, 2.6, 2.9), note(69, 3.1), note(76, 3.3)];
  assert.deepEqual(withoutTune([...chord, ...alone], line).map((x) => x.midi), [48, 57, 67, 76]);
  assert.ok(isSung(note(65, 1.6), line) > 0.8 && isSung(note(77, 1.6), line) === 0);
  // On the way from one note to the next: only when it stands alone.
  assert.deepEqual(withoutTune([note(64, 1.6)], line), []);
  assert.equal(withoutTune([note(64, 1.6), note(60, 1.6)], line).length, 2);
  // What is low is not the singer.
  assert.equal(withoutTune([note(45, 0.6)], sungLine(voice([[45, 0.5, 1.4]], 2))).length, 1);
  assert.equal(withoutTune(alone, null), alone, 'nobody sings');
});

test('withoutTune: what the piano surely plays together with the singer stays', () => {
  const sure = (x, how) => ({ ...x, sure: how });
  assert.deepEqual(withoutTune([sure(note(65, 1.6), 9)], line).map((x) => x.midi), [65], 'on the pitch of the singer, and very sure');
  assert.deepEqual(withoutTune([sure(note(65, 1.6), 3)], line), [], 'that could be the singer');
  // Less is asked of a note that the singer only comes past.
  const past = [[65, 1.5, 1.7], [60, 1.7, 2.4]];
  const gliding = sungLine(voice(past, 3));
  const share = isSung(note(65, 1.6), gliding);
  assert.ok(share > 0.3 && share < 0.8, `on its pitch for ${share}`);
  assert.equal(withoutTune([note(65, 1.6)], gliding).length, 0);
  assert.equal(withoutTune([sure(note(65, 1.6), 2.5 + 4 * share)], gliding).length, 1);
});

test('withoutTune: a recording that is not in tune', () => {
  const sharp = { ...line, midi: line.midi.map((m) => (m ? m + 0.9 : 0)) };
  assert.equal(withoutTune([note(65, 1.6)], sharp, 2 ** (0.9 / 12)).length, 0);
});

test('sungLine: a voice whose octave is louder than itself is not followed an octave too high', () => {
  const thin = sungLine(voice(sung, 5, [0.25, 1, 0.1, 0.25]));
  for (const [midi, from, to] of sung) {
    const heard = [...thin.midi].filter((_, k) => thin.at + k * thin.step > from + 0.2 && thin.at + k * thin.step < to - 0.1);
    assert.ok(heard.length > 20 && heard.every((m) => Math.abs(m - midi) < 1), `${midi}: ${heard.find((m) => Math.abs(m - midi) >= 1)}`);
  }
  assert.deepEqual(withoutTune([note(62, 0.6), note(74, 0.6)], thin).map((x) => x.midi), [74], 'the octave above the singer is the piano');
});
