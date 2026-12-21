import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, makeQuestion, checkAnswer, INVERSIONS } from '../src/ear/drills.js';
import { progress } from '../src/ear/progress.js';
import { chordTones } from '../src/music/chords.js';
import { seededRng } from './helpers.js';

const pcs = (midis) => [...new Set(midis.map((m) => m % 12))].sort((a, b) => a - b);

function fakeStorage() {
  const m = new Map();
  globalThis.localStorage = {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, String(v)),
  };
}
beforeEach(fakeStorage);

test('levels are L1..L9 in order with plain names', () => {
  assert.deepEqual(LEVELS.map((l) => l.id), ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9']);
  assert.equal(LEVELS[0].name, 'Major or minor');
  assert.equal(LEVELS[8].name, 'ii\u2013V\u2013I altered');
});

test('L3 answers are seventh-chord qualities and choices contain the answer', () => {
  const rng = seededRng(7);
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    const q = makeQuestion('L3', rng);
    assert.ok(['maj7', 'm7', '7', 'm7b5', 'dim7'].includes(q.answer));
    assert.ok(q.choices.includes(q.answer));
    assert.equal(new Set(q.choices).size, q.choices.length);
    assert.ok(q.choices.length <= 4);
    assert.equal(q.play.length, 1);
    seen.add(q.answer);
  }
  assert.equal(seen.size, 5);
});

test('L1 has two choices; quality chords sound the right pitch classes', () => {
  const rng = seededRng(3);
  for (let i = 0; i < 30; i++) {
    const q = makeQuestion('L1', rng);
    assert.equal(q.choices.length, 2);
    assert.ok(q.answer === '' || q.answer === 'm');
    // root is the lowest note in a close triad
    const root = q.play[0][0] % 12;
    const names = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    assert.deepEqual(pcs(q.play[0]), chordTones(names[root] + q.answer).sort((a, b) => a - b));
    assert.ok(q.play[0].every((m) => m >= 50 && m <= 75));
  }
});

test('the same seed gives the same question', () => {
  assert.deepEqual(makeQuestion('L7', seededRng(11)), makeQuestion('L7', seededRng(11)));
});

test('inversions put the named chord tone in the bass', () => {
  const rng = seededRng(5);
  const seen = new Set();
  for (let i = 0; i < 80; i++) {
    const q = makeQuestion('L4', rng);
    assert.ok(INVERSIONS.includes(q.answer));
    assert.ok(q.choices.includes(q.answer));
    seen.add(q.answer);
    const k = INVERSIONS.indexOf(q.answer);
    const notes = q.play[0];
    assert.ok(k < notes.length, 'no 3rd inversion for triads');
    assert.equal(q.choices.length, notes.length === 3 ? 3 : 4);
    // symbol is in the prompt, e.g. "Which inversion is this Dbm7 chord?"
    const symbol = /this (\S+) chord/.exec(q.prompt)[1];
    const tones = chordTones(symbol); // root, 3rd, 5th, (7th) in order
    assert.equal(notes[0] % 12, tones[k], `${symbol} ${q.answer}`);
    assert.ok(notes[0] >= 48 && notes[0] <= 59, `bass ${notes[0]} in 48-59`);
    assert.ok(Math.max(...notes) <= 76, `top ${Math.max(...notes)}`);
    assert.ok(Math.max(...notes) - notes[0] < 12, 'close position');
  }
  assert.equal(seen.size, 4);
});

test('checkAnswer on choice questions', () => {
  const q = makeQuestion('L2', seededRng(2));
  assert.deepEqual(checkAnswer(q, q.answer), { correct: true });
  const wrong = q.choices.find((c) => c !== q.answer);
  assert.deepEqual(checkAnswer(q, wrong), { correct: false });
});

// Cmaj7 note question with a known answer
const cmaj7 = { kind: 'notes', answer: [0, 4, 7, 11], play: [[36, 59, 64, 67]] };

test('notes: missing tones are reported', () => {
  assert.deepEqual(checkAnswer(cmaj7, [60, 64, 67]), { correct: false, missing: [11] });
});

test('notes: any octave counts, duplicates ignored', () => {
  assert.deepEqual(checkAnswer(cmaj7, [48, 52, 67, 83, 72]), { correct: true });
});

test('notes: extra tones are reported', () => {
  assert.deepEqual(checkAnswer(cmaj7, [60, 62, 64, 67, 71]), { correct: false, extra: [2] });
  assert.deepEqual(checkAnswer(cmaj7, [60, 62, 64]), { correct: false, missing: [7, 11], extra: [2] });
});

test('L5 and L6 notes questions answer with the sounding pitch classes', () => {
  for (const id of ['L5', 'L6']) {
    const rng = seededRng(9);
    for (let i = 0; i < 40; i++) {
      const q = makeQuestion(id, rng);
      assert.equal(q.kind, 'notes');
      assert.deepEqual(q.answer, pcs(q.play[0]));
      assert.deepEqual(checkAnswer(q, q.play[0]), { correct: true });
      if (id === 'L6') assert.ok(q.answer.length >= 3 && q.play[0].length >= 4);
    }
  }
});

// Bass 36-52 on its own, right hand centred around C4-C5 (lowest 55-64, within 55-79).
function assertComfortable(notes) {
  const [bass, ...rh] = [...notes].sort((a, b) => a - b);
  assert.ok(bass >= 36 && bass <= 52, `bass ${bass}`);
  assert.ok(Math.min(...rh) >= 55 && Math.min(...rh) <= 64, `lowest rh ${Math.min(...rh)}`);
  assert.ok(Math.max(...rh) <= 79, `top ${Math.max(...rh)}`);
}

test('L3, L6 and L7 voicings sit in a comfortable register', () => {
  for (const id of ['L3', 'L6', 'L7']) {
    const rng = seededRng(13);
    for (let i = 0; i < 200; i++) assertComfortable(makeQuestion(id, rng).play[0]);
  }
});

test('L7 extension chords: answers come from the level and are voiced fully', () => {
  const q = makeQuestion('L7', seededRng(4));
  assert.ok(['maj9', 'm9', '9', '13', '7b9', '7#9', 'm11'].includes(q.answer));
  assert.ok(q.play[0].length >= 4);
  assertComfortable(q.play[0]);
});

const flat = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const sharp = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const rootOf = (sym) => sym.match(/^[A-G][#b]?/)[0];
const pcOfName = (sym) => Math.max(flat.indexOf(rootOf(sym)), sharp.indexOf(rootOf(sym)));
const qualityOf = (sym) => sym.replace(/^[A-G][#b]?/, '');
// what each chord sounds like: sorted pitch classes (octaves ignored)
const sounds = (play) => play.map((c) => c.map((m) => m % 12).sort((a, b) => a - b).join(','));

for (const id of ['L8', 'L9']) {
  test(`${id} progression: three chords, four choices, answer among them`, () => {
    const rng = seededRng(21);
    for (let i = 0; i < 40; i++) {
      const q = makeQuestion(id, rng);
      assert.equal(q.play.length, 3);
      assert.equal(q.choices.length, 4);
      assert.equal(new Set(q.choices).size, 4);
      assert.ok(q.choices.includes(q.answer));
      const [ii, v, one] = q.answer.split(' ');
      assert.equal((pcOfName(ii) - pcOfName(one) + 12) % 12, 2);
      assert.equal((pcOfName(v) - pcOfName(one) + 12) % 12, 7);
      if (id === 'L9') assert.match(qualityOf(v), /^7(b9|#9|alt)$/);
      else assert.match(qualityOf(v), /^(7|9|13|13sus4)$/);
      assert.deepEqual(checkAnswer(q, q.answer), { correct: true });
      assert.ok(q.play.every((c) => c.length >= 4 && c[0] < 48), 'bass plus rootless voicing');
    }
  });

  test(`${id}: the answer names what is played and no distractor sounds the same`, () => {
    for (let seed = 1; seed <= 300; seed++) {
      const q = makeQuestion(id, seededRng(seed));
      const at = q.choices.indexOf(q.answer);
      assert.deepEqual(q.choicePlays[at], q.play);
      // each chord's pitch classes are all tones of the chord it is named as
      q.answer.split(' ').forEach((sym, i) => {
        const tones = chordTones(sym);
        for (const m of q.play[i]) assert.ok(tones.includes(m % 12), `${q.answer}: ${m} not in ${sym}`);
      });
      const want = sounds(q.play);
      q.choices.forEach((c, i) => {
        if (i === at) return;
        const got = sounds(q.choicePlays[i]);
        assert.notDeepEqual(got, want, `seed ${seed}: "${c}" sounds like "${q.answer}"`);
        // and the distractor's own name matches its notes
        c.split(' ').forEach((sym, j) => {
          const tones = chordTones(sym);
          for (const m of q.choicePlays[i][j]) assert.ok(tones.includes(m % 12), `${c}: ${m} not in ${sym}`);
        });
      });
      assert.equal(new Set(q.choices.map((_, i) => sounds(q.choicePlays[i]).join('|'))).size, 4);
    }
  });
}

test('L9 uses all three altered dominants over many questions', () => {
  const rng = seededRng(1);
  const seen = new Set();
  for (let i = 0; i < 80; i++) seen.add(qualityOf(makeQuestion('L9', rng).answer.split(' ')[1]));
  assert.deepEqual([...seen].sort(), ['7#9', '7alt', '7b9']);
});

// ---- progress ----
test('default state', () => {
  const s = progress.load();
  assert.deepEqual(s, { levels: {}, streak: 0, best: 0, current: 'L1' });
  assert.deepEqual(progress.unlocked(s), ['L1']);
});

function answerMany(levelId, correctCount, total = 20) {
  let s;
  for (let i = 0; i < total; i++) s = progress.record(levelId, i < correctCount);
  return s;
}

test('16 of 20 on L1 unlocks L2', () => {
  const s = answerMany('L1', 16);
  assert.ok(progress.unlocked(s).includes('L2'));
  assert.ok(!progress.unlocked(s).includes('L3'));
});

test('15 of 20 on L1 does not', () => {
  const s = answerMany('L1', 15);
  assert.deepEqual(progress.unlocked(s), ['L1']);
});

test('only the last 20 answers count', () => {
  for (let i = 0; i < 20; i++) progress.record('L1', false);
  let s;
  for (let i = 0; i < 20; i++) s = progress.record('L1', true);
  assert.equal(s.levels.L1.history.length, 20);
  assert.equal(s.levels.L1.total, 40);
  assert.equal(s.levels.L1.correct, 20);
  assert.ok(progress.unlocked(s).includes('L2'));
});

test('streak, best and persistence', () => {
  progress.record('L1', true);
  progress.record('L1', true);
  progress.record('L1', true);
  let s = progress.record('L1', false);
  assert.equal(s.streak, 0);
  assert.equal(s.best, 3);
  s = progress.record('L1', true);
  assert.equal(s.streak, 1);
  const again = progress.load();
  assert.equal(again.best, 3);
  assert.equal(again.levels.L1.total, 5);
});

test('a level stays unlocked once played', () => {
  let s = answerMany('L1', 20);
  s = progress.record('L2', true);
  for (let i = 0; i < 20; i++) s = progress.record('L1', false);
  assert.ok(progress.unlocked(s).includes('L2'));
});

test('storage that throws gives the default state and does not throw', () => {
  globalThis.localStorage = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
  };
  assert.deepEqual(progress.load(), { levels: {}, streak: 0, best: 0, current: 'L1' });
  let s = progress.load();
  for (let i = 0; i < 20; i++) s = progress.record('L1', true, s); // works in memory
  assert.ok(progress.unlocked(s).includes('L2'));
  delete globalThis.localStorage;
  assert.doesNotThrow(() => progress.load());
});

test('corrupt storage falls back to the default state', () => {
  globalThis.localStorage.setItem('jcl-ear-v1', '{not json');
  assert.deepEqual(progress.load().levels, {});
  globalThis.localStorage.setItem('jcl-ear-v1', JSON.stringify({ levels: { L1: { history: 'x' } }, streak: -3, current: 'L99' }));
  const s = progress.load();
  assert.equal(s.current, 'L1');
  assert.equal(s.streak, 0);
});
