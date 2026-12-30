// Ear Training tab (browser): level list, Play / Replay, answer buttons or a
// keyboard for "find every note", feedback on the keyboard, score and streak.
import { LEVELS, makeQuestion, checkAnswer, qualityLabel } from '../ear/drills.js';
import { progress, recentAccuracy, HISTORY } from '../ear/progress.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { createKeyboard } from './keyboard.js';
import { piano } from '../audio/piano.js';
import { pc, spellNote, spellPc, prettySymbol } from '../music/theory.js';

const BEAT = 0.9; // seconds per chord when a progression plays
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** @param {HTMLElement} root the #ear section */
export function initEar(root) {
  const $ = (id) => root.querySelector(`#${id}`);
  const ui = {
    list: $('ear-level-list'), levelName: $('ear-level-name'), prompt: $('ear-prompt'),
    play: $('ear-play'), replay: $('ear-replay'), choices: $('ear-choices'),
    row: $('ear-row'), history: $('ear-history'), check: $('ear-check'), clear: $('ear-clear'), picked: $('ear-picked'),
    kb: $('ear-keyboard'), feedback: $('ear-feedback'), result: $('ear-result'), detail: $('ear-detail'),
    next: $('ear-next'), score: $('ear-score'), streak: $('ear-streak'), best: $('ear-best'),
    accuracy: $('ear-accuracy'),
  };

  piano.prepare(); // so that the first tap on any tab plays at once

  let state = progress.load();
  let question = null;
  let answered = false;
  let picked = new Set(); // MIDI notes tapped on the keyboard
  let timers = [];

  // One keyboard, always there: nothing jumps when the answer comes.
  const keyboard = createKeyboard(ui.kb, { low: 36, high: 88, onTap });
  /** What can be done now, always in the same place: Play, Check or Next, and none while an answer is chosen. */
  const offer = (what) => {
    for (const b of [ui.play, ui.check, ui.next]) b.hidden = b !== what;
    ui.clear.hidden = what !== ui.check;
  };

  const level = () => LEVELS.find((l) => l.id === state.current) ?? LEVELS[0];

  function sound(play) {
    piano.stop(); // never layer a new chord over the old one
    const p = play.length > 1 ? piano.playSequence(play, BEAT) : piano.playChord(play[0]);
    p.catch(() => {}); // no audio never blocks the drill
  }
  const stopTimers = () => {
    timers.forEach(clearTimeout);
    timers = [];
    piano.stop();
  };

  // ---- levels and stats ----
  function renderLevels() {
    ui.list.replaceChildren(
      ...LEVELS.map((l, i) => {
        const li = el('li');
        const b = el('button', 'ear-level');
        b.type = 'button';
        b.dataset.level = l.id;
        if (l.id === state.current) b.setAttribute('aria-current', 'true');
        const acc = recentAccuracy(state, l.id);
        b.append(
          el('span', 'ear-level-num', String(i + 1)),
          el('span', 'ear-level-name', l.name),
          el('span', 'ear-level-meta muted', acc === null ? 'New' : `${Math.round(acc * 100)}%`),
        );
        b.addEventListener('click', () => {
          chooseLevel(l.id);
          const top = root.querySelector('.ear-main');
          if (top.getBoundingClientRect().top < 0) top.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        });
        li.append(b);
        return li;
      }),
    );
  }

  function renderStats() {
    const l = state.levels[state.current];
    ui.score.textContent = `${l?.correct ?? 0} / ${l?.total ?? 0}`;
    ui.streak.textContent = String(state.streak);
    ui.best.textContent = String(state.best);
    const acc = recentAccuracy(state, state.current);
    ui.accuracy.textContent = acc === null ? '\u2014' : `${Math.round(acc * 100)}% (last ${Math.min(HISTORY, l?.history.length ?? 0)})`;
    ui.row.textContent = state.streak > 1 ? `${state.streak} in a row` : '';
    // The last answers as strings: a long one was right.
    ui.history.replaceChildren(...Array.from({ length: HISTORY }, (_, i) => el('span', { true: 'right', false: 'wrong' }[l?.history[i]] ?? '')));
    ui.levelName.textContent = `Level ${LEVELS.indexOf(level()) + 1}: ${level().name}`;
  }

  function chooseLevel(id) {
    state = progress.select(id, state);
    resetQuestion();
    renderLevels();
    renderStats();
  }

  // ---- question flow ----
  function resetQuestion() {
    stopTimers();
    question = null;
    answered = false;
    picked = new Set();
    ask('Press Play to hear a chord.');
    ui.choices.replaceChildren();
    keyboard.clear();
    offer(ui.play);
    ui.replay.disabled = true;
  }

  /** The question; the answer takes its place later. */
  function ask(text) {
    ui.prompt.textContent = text;
    ui.prompt.hidden = false;
    ui.picked.textContent = '';
    ui.feedback.hidden = true;
  }

  function onTap(midi) {
    if (!question || answered || question.kind !== 'notes') return;
    if (picked.has(midi)) picked.delete(midi);
    else {
      picked.add(midi);
      piano.playChord([midi], 0.8).catch(() => {});
    }
    renderPicked();
  }

  function renderPicked() {
    keyboard.highlight([...picked].map((midi) => ({ midi, amp: 1 })));
    const names = [...new Set([...picked].map((m) => spellPc(m)))];
    ui.picked.textContent = picked.size ? `You picked: ${prettySymbol(names.join(' '))}` : 'Tap the keys you hear.';
    ui.check.disabled = picked.size === 0;
    ui.clear.disabled = picked.size === 0;
  }

  function nextQuestion() {
    stopTimers();
    question = makeQuestion(state.current);
    answered = false;
    picked = new Set();
    ask(question.prompt);
    keyboard.clear();
    ui.replay.disabled = false;
    ui.choices.replaceChildren();
    offer(question.kind === 'notes' ? ui.check : null);
    if (question.kind === 'notes') {
      renderPicked();
    } else {
      question.choices.forEach((c, i) => {
        const b = el('button', 'btn ear-choice');
        b.type = 'button';
        b.dataset.answer = c;
        b.append(el('span', 'ear-choice-key', String(i + 1)));
        const label = question.kind === 'progression' ? prettySymbol(c) : question.kind === 'inversion' ? c : qualityLabel(c);
        b.append(el('span', 'ear-choice-label', label));
        // Room for "Correct answer" is there from the start.
        const symbol = (question.kind === 'quality' || question.kind === 'extension') && c;
        b.append(el('span', 'ear-choice-sym muted', symbol ? prettySymbol(c) : '\u00a0'));
        b.addEventListener('click', () => answer(c, b));
        ui.choices.append(b);
      });
    }
    sound(question.play);
  }

  function finish(result, extra) {
    answered = true;
    state = progress.record(state.current, result.correct, state);
    ui.result.textContent = result.correct ? 'Correct' : 'Not quite';
    ui.result.className = `ear-result ${result.correct ? 'right' : 'wrong'}`;
    ui.detail.textContent = extra;
    ui.feedback.hidden = false;
    ui.prompt.hidden = true;
    offer(ui.next);
    renderLevels();
    renderStats();
    ui.history.querySelector(':is(.right, .wrong):not(:has(~ :is(.right, .wrong)))')?.classList.add('new');
    ui.next.focus({ preventScroll: true });
  }

  function answer(given, button) {
    if (!question || answered) return;
    const result = checkAnswer(question, given);
    for (const b of ui.choices.children) {
      b.disabled = true;
      const mark = (cls, text) => {
        b.classList.add(cls);
        b.append(el('span', 'ear-mark', text));
      };
      if (b.dataset.answer === String(question.answer)) mark('right', 'Correct answer');
      else if (b === button) mark('wrong', 'Your answer');
    }
    finish(result, `It was ${prettySymbol(question.explain)}.`);
    showAnswerOnKeyboard();
  }

  function showAnswerOnKeyboard() {
    const chords = question.play;
    const light = (i) => {
      keyboard.highlight(chords[i].map((midi) => ({ midi, amp: 1 })));
      if (i) keyboard.glide(chords[i - 1]);
      keyboard.press(chords[i], BEAT);
    };
    light(0);
    sound(chords);
    if (chords.length > 1) {
      for (let i = 1; i < chords.length; i++) timers.push(setTimeout(() => light(i), 50 + i * BEAT * 1000));
    }
  }

  function checkNotes() {
    if (!question || answered || !picked.size) return;
    const given = [...picked];
    const result = checkAnswer(question, given);
    const played = question.play[0];
    const missing = new Set(result.missing ?? []);
    const extra = new Set(result.extra ?? []);
    keyboard.highlight([
      ...played.map((midi) => ({ midi, amp: 1, cls: missing.has(pc(midi)) ? 'missing' : 'ok' })),
      ...given.filter((m) => extra.has(pc(m))).map((midi) => ({ midi, amp: 1, cls: 'extra' })),
    ]);
    const chord = { ...parseSymbol(question.explain), symbol: question.explain, tones: chordTones(question.explain) };
    const names = (set) => prettySymbol([...set].map((p) => spellNote(p, undefined, chord)).join(' '));
    const parts = [`The chord was ${prettySymbol(question.explain)}: ${names(new Set(played.map(pc)))}.`];
    if (missing.size) parts.push(`Missing: ${names(missing)}.`);
    if (extra.size) parts.push(`Extra: ${names(extra)}.`);
    finish(result, parts.join(' '));
    ui.picked.textContent = '';
    sound(question.play);
  }

  // ---- wiring ----
  const replay = () => {
    if (question) sound(question.play);
  };
  ui.play.addEventListener('click', nextQuestion);
  ui.next.addEventListener('click', nextQuestion);
  ui.replay.addEventListener('click', replay);
  ui.check.addEventListener('click', checkNotes);
  ui.clear.addEventListener('click', () => {
    picked = new Set();
    renderPicked();
  });

  const typing = (t) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName));
  document.addEventListener('keydown', (e) => {
    if (root.hidden || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (e.key === ' ' && question) {
      e.preventDefault(); // also stops a focused button from "clicking"
      if (!e.repeat) replay();
    } else if (/^[1-4]$/.test(e.key) && question && !answered) {
      ui.choices.children[Number(e.key) - 1]?.click();
    }
  });
  document.addEventListener('keyup', (e) => {
    if (!root.hidden && e.key === ' ' && question && e.target instanceof HTMLButtonElement) e.preventDefault();
  });

  renderLevels();
  renderStats();
  resetQuestion();
  root.dataset.ready = 'true';
}
