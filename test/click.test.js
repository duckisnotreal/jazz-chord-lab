import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clickOf } from '../src/analysis/click.js';
import { snareOf, strokes } from '../src/analysis/drums.js';
import { arrange } from '../src/arrange/arrange.js';
import { engrave } from '../src/export/engrave.js';
import { renderNotes } from '../src/audio/render.js';
import { beatNet, handsNet } from './beat-net-helper.js';
import { chordNet } from './chord-net-helper.js';
import { seededRng } from './helpers.js';

const SR = 22050;
const BEAT = 0.6;
const FROM = 0.4; // where the first bar begins
// A pop ballad at 100: each chord on beat 1, and longer on the "and" of 2; so the notes alone put the beat between the beats.
const LOOP = [[[39, 51], [58, 62, 67]], [[38, 50], [56, 60, 65]], [[36, 48], [58, 63, 67]], [[34, 46], [56, 61, 65]], [[32, 44], [55, 60, 63]], [[31, 43], [58, 62, 65]], [[29, 41], [56, 60, 63]], [[34, 46], [56, 60, 63]]];
const at = (beat) => FROM + beat * BEAT;

/** @param {number} [bars] @param {number} [loose] s, so far a finger may be beside the click @param {number} [drift] s that each bar is longer than the one before */
function ballad(bars = 16, loose = 0.012, drift = 0) {
  const rng = seededRng(3);
  const notes = [];
  let slow = 0;
  const add = (beat, length, midis, amp) => midis.forEach((midi) => {
    const start = at(beat) + slow + (rng() - 0.5) * 2 * loose;
    notes.push({ midi, start, end: start + length * BEAT, amp });
  });
  for (let b = 0; b < bars; b++) {
    const [low, high] = LOOP[b % LOOP.length];
    add(4 * b, 1.4, [...low, ...high], 0.6);
    add(4 * b + 1.5, 2.4, [...low, ...high], 0.7);
    if (b % 2) add(4 * b + 3.5, 0.4, [high[2] + 2], 0.5);
    slow += drift * b;
  }
  return notes.sort((a, b) => a.start - b.start);
}

/** The recording: a piano, and a drummer when he is there. */
async function sound(notes, drums) {
  const pcm = Float32Array.from(await renderNotes(notes, SR, notes.at(-1).end + 0.5));
  const rng = seededRng(5);
  const hit = (beat, long, loud, tone) => {
    const from = Math.round(at(beat) * SR);
    for (let i = 0; i < long * SR && from + i < pcm.length; i++) pcm[from + i] += loud * (tone ? Math.sin((2 * Math.PI * tone * i) / SR) : 2 * rng() - 1) * Math.exp((-6 * i) / (long * SR));
  };
  for (let b = 0; drums && at(b) < notes.at(-1).start; b++) {
    if (b % 2) hit(b, 0.15, 0.3);
    else hit(b, 0.2, 0.4, 55);
    hit(b, 0.03, 0.05);
    hit(b + 0.5, 0.03, 0.05);
  }
  return { pcm, sr: SR };
}

test('clickOf: the grid of a recording made to a click, and none of a player who breathes', () => {
  const click = clickOf(ballad().map((x) => x.start));
  assert.ok(click.strength > 0.8);
  assert.ok(Math.abs(click.gap - BEAT / 2) < 0.0005, `${click.gap}`);
  const off = (click.first - FROM) / click.gap;
  assert.ok(Math.abs(off - Math.round(off)) < 0.05);
  assert.equal(clickOf(ballad(16, 0.012, 0.02).map((x) => x.start)), null);
  assert.equal(clickOf(ballad(4).map((x) => x.start)), null, 'too short to tell');
});

test('snareOf: the drummer strikes 2 and 4; a piano alone has no drummer', async () => {
  const notes = ballad();
  const click = clickOf(notes.map((x) => x.start));
  const heard = async (drums) => { const { pcm, sr } = await sound(notes, drums); return snareOf(strokes(pcm, sr), click, notes); };
  const snare = await heard(true);
  assert.ok(Math.abs(snare.every - 2 * BEAT) < 0.002);
  const beat = (snare.first - FROM) / BEAT;
  assert.ok(Math.abs(beat - Math.round(beat)) < 0.06 && Math.abs(Math.round(beat)) % 2 === 1, `${beat}`);
  assert.equal(await heard(false), null);
});

test('arrange: with a drummer the bars begin where he says, and without the recording as well once he was heard', async () => {
  const notes = ballad();
  const nets = { net: chordNet(), beatNet: beatNet(), handsNet: handsNet(), heard: notes };
  const right = (arr) => {
    assert.ok(Math.abs(arr.bpm - 100) < 0.2 && arr.bar.perBar === 4 && !arr.doubt, `${arr.bpm}`);
    const bar = (arr.beats[arr.bar.first] - FROM) / (4 * BEAT);
    assert.ok(Math.abs(bar - Math.round(bar)) < 0.03, `bars begin ${bar}`);
    assert.ok(engrave(arr).chords.filter((c) => c.div % 48 === 0).length > 13);
  };
  const arr = arrange(notes, { ...nets, sound: await sound(notes, true) });
  right(arr);
  right(arrange(notes, { ...nets, snare: arr.snare }));
});
