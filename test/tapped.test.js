import test from 'node:test';
import assert from 'node:assert/strict';
import { tappedBeats } from '../src/analysis/tapped.js';
import { arrange } from '../src/arrange/arrange.js';
import { n } from './helpers.js';

/** A player who breathes: the beats of some bars, and a bass, a chord and a tune on them with eighths between. */
function rubato(bars, seed = 1) {
  let s = seed;
  const random = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const beats = [1];
  for (let b = 1; b <= 4 * bars; b++) beats.push(beats.at(-1) + 0.7 * (1 + 0.22 * Math.sin(b / 5) + (b % 16 > 13 ? 0.35 : 0)));
  const notes = beats.slice(0, -1).flatMap((t, b) => {
    const long = beats[b + 1] - t;
    const root = [36, 41, 43, 36][Math.floor(b / 4) % 4];
    return [...(b % 4 === 0 ? [n(root, t, 2 * long, 0.8)] : [n(root + 12, t, long, 0.5), n(root + 16, t + 0.01, long, 0.5)]), n(72 + ((b * 5) % 9), t, long / 2, 0.7), n(74 + ((b * 7) % 9), t + long / 2, long / 2, 0.6)];
  });
  const finger = (late, uneven = 0.03) => beats.slice(0, -1).map((t) => t + late + (random() - 0.5) * 2 * uneven);
  return { beats, notes, finger, random };
}
const share = (found, beats, off = 0.05) => beats.filter((t) => found.some((x) => Math.abs(x - t) < off)).length / beats.length;

test('tappedBeats: a late and uneven finger, double and missing taps', () => {
  for (const late of [-0.03, 0.05, 0.12, 0.18]) {
    const { beats, notes, finger } = rubato(16);
    const taps = finger(late).flatMap((t, i) => (i % 23 === 11 ? [] : i % 17 === 5 ? [t, t + 0.08] : [t]));
    const { beats: found, bar, bpm } = tappedBeats(taps, notes, { beats: [] });
    assert.ok(share(found, beats.slice(0, -1)) > 0.97, `${late}: ${share(found, beats.slice(0, -1))}`);
    assert.ok(Math.abs(found[bar.first] - beats[0]) < 0.05, 'the first tap is a beat 1');
    assert.equal(bar.perBar, 4);
    assert.ok(bpm > 60 && bpm < 100);
  }
});

test('tappedBeats: only the part that was wrong; what was found before and after it stays', () => {
  const { beats, notes, finger } = rubato(16);
  const wrong = beats.map((t, b) => (b >= 20 && b < 40 ? t + 0.33 : t)); // off the beat in the middle
  const taps = finger(0.06).slice(20, 40);
  const { beats: found, bar } = tappedBeats(taps, notes, { beats: wrong.slice(0, -1), bar: { perBar: 4, first: 0 } });
  assert.ok(share(found, beats.slice(0, -1)) > 0.97, `${share(found, beats.slice(0, -1))}`);
  assert.equal(bar.first % 4, 0);
  assert.ok(Math.abs(found.length - (beats.length - 1)) <= 1, `${found.length}`);
});

test('tappedBeats: a few taps are enough to go on from, fewer are none', () => {
  const { beats, notes, finger } = rubato(8);
  assert.equal(tappedBeats(finger(0).slice(0, 3), notes, { beats: [] }), null);
  assert.equal(tappedBeats([], notes, { beats: [] }), null);
  assert.equal(tappedBeats([1, 2, 3, 4, 5], [], { beats: [] }), null);
  const { beats: found } = tappedBeats(finger(0.04).slice(4, 14), notes, { beats: [] });
  assert.ok(share(found, beats.slice(0, 14)) > 0.9, `${share(found, beats.slice(0, 14))}`);
  assert.ok(found[0] < beats[1] && found.at(-1) > beats.at(-4), 'from the first note to the last');
  for (let i = 1; i < found.length; i++) assert.ok(found[i] > found[i - 1] + 0.2);
});

test('arrange: a tapped beat is taken as it is', () => {
  const { notes, finger } = rubato(8);
  const given = tappedBeats(finger(0.05), notes, { beats: [] });
  const arr = arrange(notes, { given });
  assert.deepEqual(arr.beats, given.beats);
  assert.deepEqual(arr.bar, given.bar);
  assert.equal(arr.bpm, given.bpm);
  assert.equal(arr.followed, true);
});
