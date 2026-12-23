// Ear Training tab (browser): level list, Play / Replay, answer buttons or a
// keyboard for "find every note", feedback on the keyboard, score and streak.
import { LEVELS, makeQuestion, checkAnswer, qualityLabel } from '../ear/drills.js';
import { progress, recentAccuracy, HISTORY } from '../ear/progress.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { createKeyboard } from './keyboard.js';
import { piano } from '../audio/piano.js';
import { loadScript } from '../audio/load-script.js';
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
    notesBar: $('ear-notes-bar'), check: $('ear-check'), clear: $('ear-clear'), picked: $('ear-picked'),
    kb: $('ear-keyboard'), feedback: $('ear-feedback'), result: $('ear-result'), detail: $('ear-detail'),
    next: $('ear-next'), score: $('ear-score'), streak: $('ear-streak'), best: $('ear-best'),
    accuracy: $('ear-accuracy'),
  };

  // Load Tone.js now (no gesture needed) so the first Play sounds at once.
  loadScript(new URL('../../vendor/Tone.js', import.meta.url)).catch(() => {});

  let state = progress.load();
  let question = null;
  let answered = false;
  let picked = new Set(); // MIDI notes tapped on the keyboard
  let keyboard = null;
  let timers = [];

  const level = () => LEVELS.find((l) => l.id === state.current) ?? LEVELS[0];
  const isOpen = (id) => progress.unlocked(state).includes(id);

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
    const open = progress.unlocked(state);
    ui.list.replaceChildren(
      ...LEVELS.map((l, i) => {
        const li = el('li');
        const b = el('button', 'ear-level');
        b.type = 'button';
        b.dataset.level = l.id;
        const locked = !open.includes(l.id);
        b.disabled = locked;
        if (locked) b.classList.add('locked');
        if (l.id === state.current) b.setAttribute('aria-current', 'true');
        const acc = recentAccuracy(state, l.id);
        b.append(
          el('span', 'ear-level-num', String(i + 1)),
          el('span', 'ear-level-name', l.name),
          el('span', 'ear-level-meta muted', locked ? 'Locked' : acc === null ? 'New' : `${Math.round(acc * 100)}%`),
        );
        b.addEventListener('click', () => chooseLevel(l.id));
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
    ui.levelName.textContent = `Level ${LEVELS.indexOf(level()) + 1}: ${level().name}`;
  }

  function chooseLevel(id) {
    if (!isOpen(id)) return;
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
    ui.prompt.textContent = 'Press Play to hear a chord.';
    ui.choices.replaceChildren();
    ui.notesBar.hidden = true;
    ui.kb.hidden = true;
    ui.feedback.hidden = true;
    ui.play.hidden = false;
    ui.play.disabled = false;
    ui.replay.disabled = true;
  }

  function showKeyboard() {
    ui.kb.hidden = false;
    keyboard = createKeyboard(ui.kb, { low: 36, high: 88, onTap });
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
    ui.prompt.textContent = question.prompt;
    ui.feedback.hidden = true;
    ui.play.hidden = true;
    ui.replay.disabled = false;
    ui.choices.replaceChildren();
    ui.notesBar.hidden = question.kind !== 'notes';
    ui.kb.hidden = true;
    if (question.kind === 'notes') {
      showKeyboard();
      renderPicked();
    } else {
      question.choices.forEach((c, i) => {
        const b = el('button', 'btn ear-choice');
        b.type = 'button';
        b.dataset.answer = c;
        b.append(el('span', 'ear-choice-key', String(i + 1)));
        const label = question.kind === 'progression' ? prettySymbol(c) : question.kind === 'inversion' ? c : qualityLabel(c);
        b.append(el('span', 'ear-choice-label', label));
        if (question.kind === 'quality' || question.kind === 'extension') {
          if (c) b.append(el('span', 'ear-choice-sym muted', prettySymbol(c)));
        }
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
    ui.check.disabled = true;
    ui.clear.disabled = true;
    renderLevels();
    renderStats();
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
    showKeyboard();
    const chords = question.play;
    const light = (i) => keyboard.highlight(chords[i].map((midi) => ({ midi, amp: 1 })));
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
    showKeyboard();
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
