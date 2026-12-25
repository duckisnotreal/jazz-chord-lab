import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OCTAVES, SPAN, filtersFor, octavesOf, placesIn, responseOf, toneBetween, widthOf } from '../src/audio/tone.js';

const RATE = 48000;
/** One tone in the middle of each octave, this many dB strong. */
const sound = (dB, rate = RATE, seconds = 3) => Float32Array.from({ length: seconds * rate }, (_, i) => dB.reduce((all, x, b) => all + 0.02 * 10 ** (x / 20) * Math.sin((2 * Math.PI * OCTAVES[b] * i) / rate), 0));
const near = (a, b, off, what) => assert.ok(Math.abs(a - b) <= off, `${what}: ${a} is not ${b}`);

test('tone: the octaves of a sound are measured, whatever its rate', () => {
  const wanted = [0, -3, 0, 4, 0, -6, 0, 2];
  for (const rate of [48000, 44100, 22050]) {
    const powers = octavesOf(sound(wanted, rate), rate);
    powers.forEach((p, b) => near(10 * Math.log10(p / powers[0]), wanted[b], 0.3, `${rate}: ${OCTAVES[b]} Hz`));
  }
});

test('tone: what makes the piano sound like the recording, within reason', () => {
  const flat = octavesOf(sound(OCTAVES.map(() => 0)), RATE);
  const dark = octavesOf(sound([0, 0, 0, 0, -2, -5, -9, -30].map((x) => x - 4)), RATE);
  const tone = toneBetween([{ ours: flat, theirs: dark }, { ours: flat, theirs: dark }]);
  assert.ok(tone);
  const { octaves, level } = tone;
  near(octaves[5] - octaves[2], -5, 0.3, '2000 Hz against 250 Hz');
  assert.equal(octaves[7], -12, 'not more than 12 dB');
  assert.ok(level < -4 && level > -7, `${level}`);
  assert.equal(toneBetween([{ ours: flat, theirs: OCTAVES.map(() => 0) }]), null, 'silence tells nothing');
  const [left, right] = [sound([0, 0, 0, 0, 0, 0, 0, 0]), sound([0, 0, 0, 0, 0, 0, 0, 0]).map((x) => -x / 2)];
  near(widthOf(left, left), 1, 1e-6, 'mono');
  assert.ok(widthOf(left, right) > 1.5);
  near(/** @type {any} */ (toneBetween([{ ours: flat, theirs: flat, wide: 2 }])).level, -3, 0.1, 'a wide piano is louder than its middle');
  const noBass = octavesOf(sound([-80, -80, 0, 0, 0, 0, 0, 0]), RATE);
  const rumble = octavesOf(sound([10, 10, 2, 0, 0, 0, 0, 0]), RATE);
  const found = /** @type {any} */ (toneBetween([{ ours: noBass, theirs: rumble }]));
  near(found.octaves[0], found.octaves[2], 1e-9, 'no low note was played: noise is no reason for more bass');
});

test('tone: the filters together do what is asked', () => {
  for (const wanted of [[0, 0, 0, 0, 0, 0, 0, 0], [-4, 2, 3, 0, -1, -4, -9, -12], [5, 0, -3, 1, 2, 4, 6, 7]]) {
    const filters = filtersFor(wanted, RATE);
    OCTAVES.forEach((hz, b) => near(filters.reduce((all, f) => all + responseOf(f, RATE, hz), 0), wanted[b], 0.6, `${hz} Hz`));
  }
});

test('tone: places to compare are spread over the song, where the most is heard', () => {
  const strikes = Array.from({ length: 200 }, (_, i) => ({ midi: 60, start: i / 4, until: i / 4 + 0.5, touch: i % 20 === 7 ? 100 : 40 }));
  const places = placesIn(strikes, 0, 50, 10);
  assert.equal(places.length, 10);
  for (const { at, strikes: here } of places) {
    assert.ok(here.some((x) => x.touch === 100 && x.start >= at && x.start < at + SPAN), `the loud note near ${at}`);
    assert.ok(here.every((x) => x.start < at + SPAN && x.until > at));
  }
  assert.ok(places.every((x, i) => !i || x.at > places[i - 1].at));
  assert.deepEqual(placesIn([], 0, 50, 10), []);
  assert.deepEqual(placesIn(strikes, 0, 1, 5), [], 'too short to compare');
});
