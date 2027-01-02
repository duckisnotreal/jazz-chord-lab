import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bothFacts, notesOfBoth, weighedByBoth } from '../src/hear/both.js';
import { FRAME, KEYS, LOW_MIDI, MELS } from '../src/hear/pocket.js';
import { lengthOf, playedNotes, weighedLeft } from '../src/hear/judge.js';
import { inTune } from '../src/hear/tune-line.js';

const judge = JSON.parse(readFileSync(new URL('../vendor/pocket-ear/judge.json', import.meta.url), 'utf8'));
const strike = (midi, start, sure) => ({ midi, start, sure, amp: 0.5, facts: new Float32Array(59) });
const round = (...strikes) => ({ strikes, light: strikes.filter((x) => x.sure > 0.5).map((x) => ({ ...x, end: x.start + 0.5 })) });
/** A singer who holds one pitch for 4 s. */
const line = (midi) => ({ at: 0, step: 0.02, midi: new Float32Array(200).fill(midi), loud: new Float32Array(200).fill(1) });

test('bothFacts: one row for a strike that both rounds heard, and as many facts as the network wants', () => {
  const rows = bothFacts([round(strike(60, 1, 0.9), strike(64, 1, 0.3)), round(strike(60, 1.02, 0.8), strike(67, 2, 0.04))], line(64));
  assert.deepEqual(rows.map((x) => [x.midi, x.start]), [[60, 1], [64, 1]], 'what no round believes in is no strike');
  for (const x of rows) assert.ok(x.facts.length === judge.both.mean.length && x.facts.every(Number.isFinite));
  assert.ok(rows[0].facts[1] > 1 && rows[1].facts[1] === -4, 'the second round knows nothing of the other key');
  assert.deepEqual(rows.map((x) => x.facts[10]), [0, 1], 'the singer sings the second one');
  assert.deepEqual(bothFacts([round(), round()], null), []);
  assert.equal(bothFacts([round(strike(60, 1, 0.9)), round()], null)[0].facts[10], 0, 'nobody knows what is sung');
});

test('bothFacts: each strike keeps its own facts, also where a key is struck again at once', () => {
  const rows = bothFacts([round(strike(60, 1, 0.9), strike(60, 1.12, 0.9), strike(48, 1, 0.9)), round(strike(60, 1.13, 0.9))], null);
  assert.deepEqual(rows.map((x) => [x.midi, x.start]), [[48, 1], [60, 1], [60, 1.12]]);
  assert.ok(rows[1].facts[1] === -4 && rows[2].facts[1] > 1);
});

test('the network on file: what both rounds hear counts, what only the singer could have sung does not', () => {
  const sure = (rounds, sung) => weighedByBoth(rounds, sung, judge).map((x) => x.sure);
  const heard = sure([round(strike(60, 1, 0.97)), round(strike(60, 1, 0.97))], null)[0];
  const sung = sure([round(strike(60, 1, 0.6)), round(strike(60, 1, 0.1))], line(60))[0];
  assert.ok(heard > 0.4 && sung < 0.4 && heard > sung, `${heard} ${sung}`);
});

test('notesOfBoth: lengths of the first round, and a note ends when its key is struck again', () => {
  const note = (midi, start, end) => ({ midi, start, end, rings: end + 1, amp: 0.5 });
  const notes = notesOfBoth([note(60, 1, 1.2), note(64, 1, 1.3), note(60, 1.5, 2)], [note(60, 1.01, 1.9), note(72, 1, 3)]);
  assert.deepEqual(notes.map((x) => [x.midi, x.start, x.end, x.rings]), [[60, 1, 1.5, 1.5], [64, 1, 1.3, 2.3], [60, 1.5, 2, 3]]);
});

test('inTune: a recording that is too high is played slower, and its singer is lower', () => {
  const tune = 2 ** (0.5 / 12);
  const low = inTune({ ...line(60.5), midi: Float32Array.of(60.5, 0) }, tune);
  assert.ok(Math.abs(low.midi[0] - 60) < 1e-4 && low.midi[1] === 0 && Math.abs(low.step - 0.02 * tune) < 1e-9);
});

test('weighedByBoth: the first round alone has its own network, and the singer makes it doubt', () => {
  const [free] = weighedByBoth([round(strike(60, 1, 0.9))], line(72), judge);
  const [sung] = weighedByBoth([round(strike(60, 1, 0.9))], line(60), judge);
  assert.ok(sung.sure < free.sure / 2, `${sung.sure} ${free.sure}`);
});

test('weighedByBoth: a full chord keeps the bass that the rounds heard, a bass note by itself has to be surer', () => {
  // A network that believes the first round, but never in a key below C3.
  const rows = bothFacts([round(strike(38, 1, 0.9), strike(60, 1, 0.9)), round()], null);
  const deep = rows[0].facts.findIndex((v, i) => i > 11 && v === 1 && rows[1].facts[i] === 0);
  const size = rows[0].facts.length;
  const row = Array.from({ length: size }, (_, i) => (i === 0 ? 1 : i === deep ? -9 : 0));
  const net = { mean: Array(size).fill(0), spread: Array(size).fill(1), layers: [{ m: [row], b: [0] }] };
  const kept = (...strikes) => weighedByBoth([round(...strikes), round(...strikes)], null, { both: net }).filter((x) => x.sure >= 0.4).map((x) => x.midi);
  const chord = [53, 57, 60].map((midi) => strike(midi, 1, 0.95));
  assert.deepEqual(kept(strike(38, 1, 0.9)), [], 'by itself');
  assert.deepEqual(kept(strike(38, 1, 0.9), ...chord.slice(1)), [57, 60], 'two keys are no full chord');
  assert.deepEqual(kept(strike(38, 1, 0.9), ...chord), [38, 53, 57, 60]);
  assert.deepEqual(kept(strike(38, 1, 0.2), ...chord), [53, 57, 60], 'the rounds did not hear it');
  assert.deepEqual(kept(strike(38, 1, 0.9), strike(43, 1, 0.9), ...chord), [38, 53, 57, 60], 'only the lowest one');
  assert.deepEqual(kept(strike(38, 1.3, 0.9), ...chord), [53, 57, 60], 'struck with the chord');
});

test('from the sound to the notes: what both rounds decide has lengths, as the notes of one round do', () => {
  const [frames, lead] = [120, 4];
  const heard = { frames, lead, struck: new Float32Array(frames * KEYS), ringing: new Float32Array(frames * KEYS), picture: new Float32Array(frames * MELS).fill(-40) };
  heard.picture.fill(-10, (lead + 30) * MELS, (lead + 70) * MELS);
  const light = [];
  for (const midi of [43, 59, 62, 67]) {
    [0.3, 0.97, 0.3].forEach((p, i) => (heard.struck[(lead + 29 + i) * KEYS + midi - LOW_MIDI] = p));
    for (let t = 30; t < 70; t++) heard.ringing[(lead + t) * KEYS + midi - LOW_MIDI] = 0.97;
    light.push({ midi, start: 30 * FRAME, end: 70 * FRAME, amp: 0.7 });
  }
  const strikes = weighedLeft(heard, light, judge);
  const length = (facts) => lengthOf(judge.length, facts);
  const alone = { strikes, light };
  const found = playedNotes(heard, light, { length }, weighedByBoth([alone, alone], null, judge));
  assert.deepEqual(found.map((x) => x.midi), [43, 59, 62, 67]);
  for (const x of found) assert.ok(x.end - x.start > 0.2 && x.end - x.start < 3 && x.rings >= x.end, `${x.midi}: ${x.start} to ${x.end}, rings to ${x.rings}`);
});
