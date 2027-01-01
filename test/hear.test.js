import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageScores, bestNotes, possibleNotes, settle, settlePedal, settleTwice, withoutOvertones } from '../src/hear/decode.js';
import { fromHalf, unpackWeights } from '../src/hear/weights.js';
import { readFileSync } from 'node:fs';
import { PIECE, STEP, hearAll, hearTogether, planPieces } from '../src/hear/hear.js';
import { loadKernels } from '../src/hear/kernels.js';
import { TUNE, hearsRight, tuneSound } from '../src/hear/check.js';
import { FRAME, HOP } from '../src/hear/features.js';
import { createLive } from '../src/hear/live.js';
import { agreement, hearsPiano } from '../src/hear/agree.js';
import { createGuard, noticeCrash, tooMuch } from '../src/hear/ears.js';
import { estimateTuning } from '../src/analysis/chroma.js';
import { retune } from '../src/audio/detect.js';
import { chordNet } from './chord-net-helper.js';

/** Possible notes [first, last, score] as the model lists them. */
const list = (...notes) => {
  const s = [...notes].sort((a, b) => a[0] - b[0]);
  return { b: s.map((x) => x[0]), e: s.map((x) => x[1]), s: s.map((x) => x[2]) };
};

test('bestNotes: the notes that score best together, never two at once on a key', () => {
  assert.deepEqual(bestNotes(list([0, 10, 5], [2, 6, 3], [6, 9, 1], [11, 20, 2])), [[0, 10], [11, 20]]);
  assert.deepEqual(bestNotes(list([0, 10, 3], [0, 4, 2], [4, 10, 2])), [[0, 4], [4, 10]], 'two short ones beat a long one');
  assert.deepEqual(bestNotes(list([0, 10, -1])), []);
  assert.deepEqual(bestNotes(list([0, 10, -0.5]), 0.75), [[0, 10]], 'in doubt the note is written');
  assert.deepEqual(bestNotes({ b: [], e: [], s: [] }), []);
});

test('possibleNotes: reads [key][last][first] and drops the hopeless ones', () => {
  const frames = 3;
  const scores = new Float32Array(2 * 9).fill(-50);
  scores[0 * 9 + 2 * 3 + 1] = 4; // key 0: frames 1 to 2
  scores[1 * 9 + 0 * 3 + 0] = -1; // key 1: frame 0
  const [low, high] = possibleNotes(scores, frames, 100);
  assert.deepEqual(low, { b: [101], e: [102], s: [4] });
  assert.deepEqual(high, { b: [100], e: [100], s: [-1] });
});

test('averageScores: a note heard in one of two pieces counts half', () => {
  const heard = [{ at: 0, scores: list([350, 400, 8]) }, { at: 344, scores: list([350, 400, 6], [360, 420, 6]) }];
  const { b, s } = averageScores(heard, 690, 2000);
  assert.deepEqual([...b], [350, 360]);
  assert.deepEqual([...s], [7, 0]); // (8 + 6) / 2, (6 - 6) / 2
});

test('averageScores: a note cut by the edge of a piece is left to the other piece', () => {
  const heard = [{ at: 0, scores: list([600, 690, 9]) }, { at: 344, scores: list([600, 800, 7]) }];
  const out = averageScores(heard, 690, 2000);
  assert.deepEqual([out.b, out.e, out.s], [[600], [800], [7]]);
  const last = averageScores([{ at: 0, scores: list([600, 690, 9]) }], 690, 690);
  assert.deepEqual(last.e, [690], 'the end of the recording is a real end');
});

test('settle: seconds, loudness from the piece that heard the note best', () => {
  const none = () => Array.from({ length: 88 }, () => ({ b: [], e: [], s: [] }));
  const empty = () => Array.from({ length: 88 }, () => []);
  const possible = none();
  const touches = empty();
  possible[39] = list([100, 200, 9]);
  touches[39] = [{ first: 100, last: 200, amp: 0.7, start: 0.25, end: -0.5, inside: 100 }];
  const [note, ...rest] = settle([{ at: 0, possible, touches }], 690, 690);
  assert.equal(rest.length, 0);
  assert.equal(note.midi, 60);
  assert.equal(note.amp, 0.7);
  assert.ok(Math.abs(note.start - 100.25 * FRAME) < 1e-9 && Math.abs(note.end - 199.5 * FRAME) < 1e-9);
});

test('settleTwice: both rounds together decide, also before the recording begins', () => {
  const round = (notes, at = 0) => {
    const possible = Array.from({ length: 88 }, () => ({ b: [], e: [], s: [] }));
    for (const [midi, ...note] of notes) possible[midi - 21] = list(note);
    return { at, possible, touches: Array.from({ length: 88 }, () => []) };
  };
  const heard = (first, again) => settleTwice([round(first)], [round(again)], 690, 690).map((x) => x.midi);
  assert.deepEqual(heard([[60, 100, 200, 5]], [[60, 100, 200, 5]]), [60]);
  assert.deepEqual(heard([[60, 100, 200, -1]], [[60, 100, 200, 4]]), [60], 'covered by the voice');
  assert.deepEqual(heard([[60, 100, 200, 9]], [[60, 100, 200, -2]]), [], 'sure in the first round only: it may be a rest of the singing');
  assert.deepEqual(heard([[60, 100, 200, -4]], [[60, 100, 200, 9]]), [], 'the first round has not heard it at all');
  // In a very fast passage the rounds miss more than they make up: there one of them is enough.
  const quick = Array.from({ length: 44 }, (_, i) => [61 + i, 90 + i, 92 + i, 5]);
  assert.ok(heard([...quick, [60, 100, 200, 9]], [...quick, [60, 100, 200, -2]]).includes(60), 'damaged when the voice was taken out');
  assert.deepEqual(heard([[60, 100, 200, 5]], []), [], 'the singer');
  assert.deepEqual(heard([], [[60, 100, 200, 2]]), [], 'only what was left of the voice');
  // Some singing was left: then the second round must hear the note by itself, and the first one must have an idea of it.
  const strict = (first, again) => settleTwice([round(first)], [round(again)], 690, 690, false).map((x) => x.midi);
  assert.deepEqual(strict([[60, 100, 200, 5]], [[60, 100, 200, 5]]), [60]);
  assert.deepEqual(strict([[60, 100, 200, 5]], [[60, 100, 200, -2]]), []);
  assert.deepEqual(strict([[60, 100, 200, -5]], [[60, 100, 200, 6]]), []);
  assert.ok(!strict([...quick, [60, 100, 200, 9]], [...quick, [60, 100, 200, -2]]).includes(60), 'also in a fast passage');
  // The bass of a chord stays, once.
  assert.deepEqual(heard([[40, 100, 200, 3]], []), [40]);
  assert.deepEqual(heard([[40, 100, 200, 3]], [[40, 101, 200, 3]]), [40]);
  // A short one only when the piano alone has an idea of it, too: else it was a consonant of the singer.
  assert.deepEqual(heard([[40, 100, 108, 3]], []), []);
  assert.deepEqual(heard([[40, 100, 108, 3]], [[40, 101, 108, -4]]), [40]);
  const early = round([[60, -3, 200, 5]], -344);
  const notes = settleTwice([early], [early], 690, 690);
  assert.deepEqual(notes.map((x) => [x.midi, x.start]), [[60, 0]]);
  assert.ok(Math.abs(notes[0].end - 200 * FRAME) < 1e-9);
  // Where both rounds are the same, it is the same as one.
  const same = round([[60, 100, 200, 3], [62, 50, 90, 1], [62, 90, 140, 2]]);
  const twice = settleTwice([same], [same], 690, 690);
  assert.deepEqual(twice.map(({ sure: _, ...note }) => note), settle([same], 690, 690));
  // How sure both are, for the notes that the singer sings too.
  assert.deepEqual(twice.map((x) => [x.midi, x.sure]), [[62, 2], [60, 3]]);
  assert.equal(settleTwice([round([[60, 100, 200, 1]])], [round([[60, 100, 200, 4]])], 690, 690)[0].sure, 2.5);
});

test('withoutOvertones: only a doubtful note above a much surer one that sounds already goes', () => {
  const note = (midi, start, end, sure) => ({ midi, start, end, sure });
  const low = note(48, 1, 2, 6);
  const left = (x, ...more) => withoutOvertones([low, x, ...more]).includes(x);
  assert.equal(left(note(60, 1.01, 1.4, 1)), false, 'an octave above');
  assert.equal(left(note(67, 1.5, 1.8, 1)), false, 'a twelfth above, while it sounds');
  assert.equal(left(note(60, 1.01, 1.4, 1.8)), true, 'sure enough: an octave that is played');
  assert.equal(left(note(64, 1.01, 1.4, 1)), true, 'not an overtone');
  assert.equal(left(note(60, 0.8, 1.4, 1)), true, 'it was there first');
  assert.equal(left(note(60, 2.1, 2.4, 1)), true, 'the low one is over');
  assert.equal(left(note(36, 1, 2, 1)), true, 'below');
  assert.equal(left(note(60, 1.01, 1.4, undefined)), true, 'nobody says how sure');
  assert.equal(withoutOvertones([note(48, 1, 2, 4.5), note(60, 1, 2, 1)]).length, 2, 'the low one is not so sure either');
});

test('planPieces: every moment is heard twice, the first piece starts in silence', () => {
  assert.equal(PIECE, 690, 'the model misses notes at any other length');
  const plan = planPieces(60 * 22050);
  assert.equal(plan[0], -STEP);
  for (let hop = 0; hop < (60 * 22050) / HOP; hop += 50) assert.ok(plan.filter((at) => at <= hop && hop < at + PIECE).length >= 2, `hop ${hop}`);
});

test('fromHalf and unpackWeights: 16-bit floats', () => {
  assert.deepEqual([...fromHalf(Uint16Array.of(0x3c00, 0xc000, 0x3800, 0, 0x0001))], [1, -2, 0.5, 0, Math.fround(2 ** -24)]);
  const w = unpackWeights({ type: 'f16', weights: [{ name: 'a', shape: [2], at: 0 }, { name: 'b', shape: [1, 1], at: 4 }] }, Uint16Array.of(0x3c00, 0x4000, 0xbc00, 0).buffer);
  assert.deepEqual([...w.a.data], [1, 2]);
  assert.deepEqual([[...w.b.data], w.b.shape], [[-1], [1, 1]]);
});

// ---- tuning ----

/** A few piano-like tones, `tune` times as high as they should be. */
function chordAt(tune, seconds = 6, sr = 22050) {
  const out = new Float32Array(seconds * sr);
  for (const midi of [57, 60, 64, 67, 71]) for (let k = 1; k < 5; k++) {
    const f = 440 * 2 ** ((midi - 69) / 12) * k * tune;
    for (let i = 0; i < out.length; i++) out[i] += (0.1 / k) * Math.sin((2 * Math.PI * f * i) / sr);
  }
  return out;
}

test('estimateTuning: flat and sharp recordings, and 1 for one in tune', () => {
  for (const cents of [-35, -15, 20, 45]) {
    const heard = 1200 * Math.log2(estimateTuning(chordAt(2 ** (cents / 1200)), 22050));
    assert.ok(Math.abs(heard - cents) < 5, `${cents} cents, heard ${heard.toFixed(1)}`);
  }
  assert.equal(estimateTuning(chordAt(1), 22050), 1);
  assert.equal(estimateTuning(new Float32Array(50000), 22050), 1, 'silence');
  assert.equal(estimateTuning(new Float32Array(0), 22050), 1, 'nothing');
});

test('retune: brings a sharp recording back in tune', () => {
  const tune = 2 ** (40 / 1200);
  assert.equal(estimateTuning(retune(chordAt(tune), tune), 22050), 1);
});

// ---- two ears ----

test('agreement: what the quick ear is sure of, the close one should have', () => {
  const quick = Array.from({ length: 10 }, (_, i) => ({ start: i, end: i + 1, midi: 60 + i, amp: 0.8 }));
  assert.equal(agreement(quick, quick.map((x) => ({ ...x, start: x.start + 0.03 }))), 1);
  assert.equal(agreement(quick, quick.slice(0, 3)), 0.3);
  assert.equal(agreement(quick.map((x) => ({ ...x, amp: 0.1 })), []), 1, 'nothing sure to compare with');
  assert.equal(agreement(quick.slice(0, 3), []), 0, 'a short clip that is no piano keeps its first sheet');
  assert.equal(agreement(quick.slice(0, 3), quick.slice(4, 6)), 1, 'too few to tell');
});

test('hearsPiano: a singer is one line that the close ear leaves out; another instrument is more, or nothing else', () => {
  const at = (midi, start, length = 0.4) => ({ midi, start, end: start + length, amp: 0.7 });
  // a chord on every beat, and the notes in between that only the close ear hears
  const beats = Array.from({ length: 24 }, (_, i) => i / 2);
  const chords = beats.flatMap((t) => [at(48, t), at(55, t), at(64, t)]);
  const inner = beats.map((t) => at(60, t + 0.25, 0.2));
  const voice = beats.flatMap((t, i) => [at(70 + (i % 5), t + 0.1, 0.2), at(72 + (i % 4), t + 0.35, 0.15)]);
  const piano = [...chords, ...inner];
  assert.deepEqual(hearsPiano(chords, piano), { piano: true, sung: false });
  assert.deepEqual(hearsPiano([...chords, ...voice], piano), { piano: true, sung: true });
  // The singer is so loud that the quick ear hears hardly anything else.
  assert.deepEqual(hearsPiano([...chords.slice(0, 12), ...voice], piano), { piano: true, sung: true });
  // The quick ear also strikes again what only goes on ringing, and hears overtones: that is still the piano.
  const low = beats.map((t) => at(43, t, 0.45));
  const echoes = beats.filter((t) => t % 1 === 0).flatMap((t) => [at(43, t + 0.2, 0.3), at(43 + 19, t)]);
  assert.deepEqual(hearsPiano([...chords, ...low, ...echoes, ...voice], [...piano, ...low]), { piano: true, sung: true });
  // An organ: of each chord only one note is recognised.
  assert.deepEqual(hearsPiano(chords, chords.filter((x) => x.midi === 48)), { piano: false, sung: false });
  // A singer alone: next to nothing for the close ear.
  assert.deepEqual(hearsPiano(voice, inner.slice(0, 5)), { piano: false, sung: false });
  // Two voices and a guitar.
  const second = voice.map((x) => ({ ...x, midi: x.midi - 4 }));
  assert.deepEqual(hearsPiano([...chords.slice(0, 12), ...voice, ...second], piano), { piano: false, sung: false });
});

// ---- live ----

const chord = (start, end, midis) => midis.map((midi) => ({ start, end, midi, amp: 0.6 }));
const TWO_FIVE_ONE = [...chord(0, 2, [38, 53, 57, 60, 64]), ...chord(2, 4, [43, 53, 57, 59, 64]), ...chord(4, 8, [36, 52, 55, 59, 62])];

/** Listen as the page does: every second the newest seconds, cut off at now; only what changed is replaced. */
function listenTo(notes, until, seconds = 16) {
  const live = createLive(chordNet());
  let chart = [];
  let current;
  for (let now = 1; now <= until; now++) {
    const from = Math.max(0, now - seconds);
    const window = notes.filter((x) => x.start < now - 0.05 && x.end > from).map((x) => ({ ...x, start: Math.max(from, x.start), end: Math.min(now, x.end) }));
    const heard = live.hear(window, from, now);
    assert.ok(heard.keep <= chart.length);
    chart = [...chart.slice(0, heard.keep), ...heard.chart];
    current = heard.current;
  }
  return { chart, current, notes: live.notes };
}

test('live: names the chord that sounds now and keeps the chart', () => {
  const { chart, current } = listenTo(TWO_FIVE_ONE, 7);
  assert.deepEqual(chart.map((s) => s.chord.symbol), ['Dm9', 'G13', 'Cmaj9']);
  assert.equal(current.chord.symbol, 'Cmaj9');
  assert.ok(Math.abs(chart[1].start - 2) < 0.3 && Math.abs(chart[2].start - 4) < 0.3);
});

test('live: a long song keeps its first chords, in order and without gaps', () => {
  const song = Array.from({ length: 6 }, (_, k) => TWO_FIVE_ONE.map((x) => ({ ...x, start: x.start + 8 * k, end: x.end + 8 * k }))).flat();
  for (const seconds of [16, 4]) { // the close ear, the quick ear
    const { chart, notes } = listenTo(song, 47, seconds);
    assert.equal(notes.length, song.length, 'no note twice, none lost');
    assert.equal(chart.map((s) => s.chord.symbol).join(' '), Array(6).fill('Dm9 G13 Cmaj9').join(' '));
    for (let i = 1; i < chart.length; i++) assert.ok(chart[i].start >= chart[i - 1].end - 1e-6 && chart[i].start - chart[i - 1].end < 0.3);
  }
});

test('live: silence has no chord', () => {
  const live = createLive(chordNet());
  assert.deepEqual(live.hear([], 0, 2), { keep: 0, chart: [], current: null });
});

test('the piano ear rests after it crashed this tab, not because another tab uses it', () => {
  const store = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const day = 24 * 3600 * 1000;
  const old = [globalThis.localStorage, globalThis.sessionStorage].map((v, i) => [['localStorage', 'sessionStorage'][i], v]);
  const use = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  try {
    use('localStorage', store());
    use('sessionStorage', store());
    noticeCrash(0);
    assert.equal(tooMuch(0), false, 'a first visit');
    sessionStorage.setItem('piano-ear-3', 'working');
    const crashed = sessionStorage;
    use('sessionStorage', store()); // another tab opens
    noticeCrash(0);
    assert.equal(tooMuch(0), false);
    use('sessionStorage', crashed); // the first tab comes back after a crash
    noticeCrash(10 * day);
    assert.equal(tooMuch(11 * day), true);
    assert.equal(tooMuch(41 * day), false, 'another chance after a month');
    // In another app: a phone may drop the page there, which is no crash.
    const guard = createGuard('test-ear');
    const mark = () => sessionStorage.getItem('test-ear');
    guard.left(true);
    guard.left(false);
    assert.equal(mark(), null, 'nothing works');
    guard.run(() => new Promise(() => {}));
    assert.equal(mark(), 'working');
    guard.left(true);
    assert.equal(mark(), null);
    guard.left(false);
    assert.equal(mark(), 'working', 'back in sight');
    assert.equal(guard.tooMuch(50 * day), false);
    guard.giveUp(50 * day);
    assert.equal(guard.tooMuch(51 * day), true, 'a phone that cannot run it is not asked again tomorrow');
  } finally {
    for (const [name, value] of old) use(name, value);
  }
});

test('an engine that has to start again goes on where it was', async () => {
  const heard = [];
  const asked = [];
  const seen = [];
  const hear = (breaks) => async (k) => {
    asked.push(k);
    if (k === breaks) throw new Error('the graphics chip is gone');
    return k === 1 ? null : { at: k };
  };
  const opts = { heard, onProgress: (f) => seen.push(f) };
  await assert.rejects(hearAll(4, hear(2), opts), /gone/);
  assert.deepEqual(await hearAll(4, hear(-1), opts), [{ at: 0 }, null, { at: 2 }, { at: 3 }]);
  assert.deepEqual(asked, [0, 1, 2, 2, 3]);
  // An engine that was given up answers after all, while the next one works on the same piece.
  const both = [];
  const late = (ms) => async (k) => (await new Promise((resolve) => setTimeout(resolve, ms)), { at: k });
  for (const [slow, fast] of [[30, 8], [9, 8], [0, 0]]) {
    both.length = 0;
    await Promise.all([hearAll(3, late(slow), { heard: both }), hearAll(3, late(fast), { heard: both })]);
    assert.deepEqual(both, [{ at: 0 }, { at: 1 }, { at: 2 }], 'every piece once, in order');
  }
  assert.deepEqual(seen, [0.25, 0.5, 0.75, 1]);
  let stop = false;
  assert.equal(await hearAll(3, async () => { stop = true; return {}; }, { shouldStop: () => stop }), null);
});

test('the test tune: a device that hears it wrong is found out', () => {
  const pcm = tuneSound(PIECE);
  assert.equal(pcm.length, PIECE * 512);
  const loudest = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(loudest > 0.05 && loudest < 1, `loudest ${loudest}`);
  const right = TUNE.map(([midi, start]) => ({ midi, start: start - 0.006 }));
  assert.equal(hearsRight(right), true);
  assert.equal(hearsRight(right.slice(1)), true); // one may be missing
  assert.equal(hearsRight(right.slice(2)), false);
  assert.equal(hearsRight([]), false);
  assert.equal(hearsRight(right.map((x) => ({ ...x, start: x.start + 0.1 }))), false);
  assert.equal(hearsRight(right.map((x, i) => (i % 5 ? x : { ...x, midi: x.midi + 1 }))), false);
  assert.equal(hearsRight([...right, { midi: 90, start: 3 }, { midi: 30, start: 5 }]), false);
});

test('the pedal: held over the edge of a piece it is one, and each moment is told by the piece that has it in its middle', () => {
  const size = PIECE;
  const pieces = [
    { at: 0, pedal: [[10, 100], [480, 689]] },
    { at: STEP, pedal: [[480, 700], [702, 800], [1020, 1033]] }, // the last one is only half heard at the edge
    { at: 2 * STEP, pedal: [[688, 800], [1000, 1200]] },
  ];
  const s = (f) => Math.round(f * FRAME * 1000);
  assert.deepEqual(settlePedal(pieces, size).map(({ start, end }) => [Math.round(start * 1000), Math.round(end * 1000)]), [[10, 100], [480, 700], [702, 800], [1000, 1200]].map((p) => p.map(s)));
  assert.deepEqual(settlePedal([], size), []);
});

test('hearTogether: several share the pieces, in their right order, and a helper that fails gives its piece back', async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const by = [[], [], []];
  const hearer = (i, ms, fails = false) => async (k) => {
    await wait(ms);
    if (fails && by[i].length) throw new Error('gone');
    by[i].push(k);
    return k === 3 ? null : { at: k };
  };
  const told = [];
  const heard = [];
  const all = await hearTogether(9, [hearer(0, 12), hearer(1, 12), hearer(2, 12, true)], { heard, onProgress: (f) => told.push(f) });
  assert.deepEqual(all, Array.from({ length: 9 }, (_, k) => (k === 3 ? null : { at: k })));
  assert.equal(heard.length, 9);
  assert.ok(by[0].length > 1 && by[1].length > 1 && by[2].length === 1);
  assert.deepEqual([...told].sort((a, b) => a - b), told);
  assert.equal(told.at(-1), 1);
  let stop = false;
  assert.equal(await hearTogether(9, [hearer(0, 1), async () => { stop = true; return {}; }], { shouldStop: () => stop }), null);
  stop = false;
  const never = () => new Promise(() => {});
  assert.equal(await hearTogether(9, [async () => { stop = true; return {}; }, never], { shouldStop: () => stop }), null, 'it does not wait for a helper');
  await assert.rejects(hearTogether(3, [async () => { throw new Error('first'); }, hearer(1, 1)]), /first/);
});

test('kernels: attention and GELU are the same as when they are written out', async () => {
  const { attend, gelu } = await loadKernels(readFileSync(new URL('../src/hear/kernels.wasm', import.meta.url)));
  let seed = 7;
  const random = (n) => Float32Array.from({ length: n }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 4 - 2);
  const [groups, size] = [3, 13];
  const [q, k, v] = [0, 1, 2].map(() => random(groups * size * 256));
  const got = attend(q, k, v, groups, size);
  let worst = 0;
  for (let g = 0; g < groups; g++) for (let h = 0; h < 8; h++) for (let r = 0; r < size; r++) {
    const at = (row, d) => (g * size + row) * 256 + h * 32 + d;
    const fits = Array.from({ length: size }, (_, c) => Math.exp(Array.from({ length: 32 }, (_, d) => q[at(r, d)] * k[at(c, d)]).reduce((a, b) => a + b) / Math.sqrt(32)));
    const all = fits.reduce((a, b) => a + b);
    for (let d = 0; d < 32; d++) worst = Math.max(worst, Math.abs(got[at(r, d)] - fits.reduce((sum, x, c) => sum + (x / all) * v[at(c, d)], 0)));
  }
  assert.ok(worst < 5e-6, `${worst}`);
  const x = Float32Array.from({ length: 70_001 }, (_, i) => (i - 35_000) / 3500);
  const y = gelu(x);
  assert.equal(y.length, x.length);
  for (const [at, right] of [[-10, 0], [-1, -0.158655], [0, 0], [1, 0.841345], [2, 1.9545], [10, 10]]) assert.ok(Math.abs(y[35_000 + at * 3500] - right) < 1e-5, `${at}`);
  assert.equal(await loadKernels(new Uint8Array(8)), null, 'where it cannot start, there is the slow way');
});
