// Jazzier tab (browser): type chords, get a jazzier version of each, hear both.
import { piano } from '../audio/piano.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { explain, jazzier, keyOfChords, LEVELS, readChords, voiceChords } from '../music/jazzier.js';
import { keyName, noteName, pc, prettySymbol } from '../music/theory.js';
import { createKeyboard } from './keyboard.js';

const KB_LOW = 36; // C2
const KB_HIGH = 84; // C6
const BEAT_SEC = 1.3; // one chord of the progression
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const LONG = 8; // with more chords than this none is open at first

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const button = (cls, text, onClick) => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};

/** @param {HTMLElement} root the #jazzier section */
export function initJazzier(root) {
  const $ = (id) => /** @type {any} */ (root.querySelector(`#${id}`));
  const ui = {
    form: $('jz-form'), input: $('jz-input'), problem: $('jz-problem'), levels: $('jz-levels'), key: $('jz-key'),
    passing: $('jz-passing'), result: $('jz-result'), list: $('jz-list'), detail: $('jz-detail'),
    playNew: $('jz-play-new'), playOld: $('jz-play-old'), copy: $('jz-copy'), band: $('jz-band'), copied: $('jz-copied'), hint: $('jz-hint'),
  };
  const state = {
    chords: [], steps: [], /** what each step is now: the suggestion or the user's pick */ picks: [],
    /** the user's own picks, by place(step) */ mine: new Map(),
    level: 2, /** -1 = no chord is open */ selected: 0, timers: [], turn: 0, playing: null,
  };

  // --- Options ---------------------------------------------------------------
  for (const { id, name, hint } of LEVELS) {
    const label = el('label');
    const radio = el('input', 'visually-hidden');
    radio.type = 'radio';
    radio.name = 'jz-level';
    radio.value = String(id);
    radio.checked = id === state.level;
    radio.addEventListener('change', () => {
      state.level = id;
      suggest();
    });
    label.append(radio, el('span', '', name), el('small', '', hint));
    ui.levels.append(label);
  }
  ui.key.add(new Option('Find it for me', ''));
  for (const mode of ['major', 'minor']) {
    for (let tonic = 0; tonic < 12; tonic++) ui.key.add(new Option(keyName({ tonic, mode }), `${tonic} ${mode}`));
  }
  const chosenKey = () => {
    const [tonic, mode] = ui.key.value.split(' ');
    return mode ? { tonic: Number(tonic), mode } : keyOfChords(state.chords);
  };

  // --- Playing -----------------------------------------------------------------
  /** Turn the button of the row that plays into a Stop button. */
  const showPlaying = (button) => {
    state.playing = button;
    for (const [b, text] of [[ui.playNew, 'Play jazzier'], [ui.playOld, 'Play original']]) {
      b.textContent = b === button ? '\u25A0 Stop' : `\u25B6 ${text}`;
    }
  };
  const quiet = () => {
    state.turn++; // a row still loading its sounds gives up
    state.timers.forEach(clearTimeout);
    state.timers = [];
    piano.stop();
    showPlaying(null);
    ui.list.querySelectorAll('.sounding').forEach((b) => b.classList.remove('sounding'));
  };
  const all = (v) => [...v.lh, ...v.rh];
  const playOne = (midis) => {
    quiet();
    piano.playChord(midis, 2).catch(() => {});
  };
  /** Play chords in a row and light the card of each (`cards` = its place in the list). */
  const playRow = async (button, symbols, cards) => {
    const again = state.playing === button;
    quiet();
    if (again) return;
    showPlaying(button);
    const { turn } = state;
    const row = voiceChords(symbols).map(all);
    await piano.playSequence(row, BEAT_SEC).catch(() => {});
    if (turn !== state.turn || root.hidden) return;
    const light = (n) => ui.list.querySelectorAll('.jz-chord').forEach((b, i) => b.classList.toggle('sounding', i === n));
    ui.list.style.setProperty('--lasts', `${BEAT_SEC}s`);
    cards.forEach((card, i) => state.timers.push(setTimeout(() => light(card), i * BEAT_SEC * 1000)));
    state.timers.push(setTimeout(quiet, cards.length * BEAT_SEC * 1000 + 300));
  };

  // --- Cards -------------------------------------------------------------------
  // The details open right under the row of the chord that was tapped.
  const open = el('li', 'jz-open');
  open.append(ui.detail);
  const placeDetail = () => {
    const cards = [...ui.list.children].filter((x) => x !== open);
    if (state.selected < 0 || !cards.length) return open.remove();
    const columns = getComputedStyle(ui.list).gridTemplateColumns.split(' ').length;
    const last = cards[Math.min(cards.length, (Math.floor(state.selected / columns) + 1) * columns) - 1];
    if (last.nextElementSibling !== open) last.after(open);
  };
  new ResizeObserver(placeDetail).observe(ui.list);
  /** Which chord of the text a step is: the same after an option changes. */
  const place = (i) => `${state.steps.slice(0, i).filter((s) => !s.added).length}${state.steps[i].added ? '+' : ''}`;

  const drawList = () => {
    ui.list.replaceChildren(
      ...state.steps.map((step, i) => {
        const to = state.picks[i];
        const b = button(`jz-chord${step.added ? ' added' : ''}`, undefined, () => {
          state.selected = i;
          drawList();
          drawDetail();
          playOne(all(voiceChords(state.picks)[i]));
          const card = ui.list.querySelectorAll('.jz-chord')[i];
          card.focus();
          // Bring the details into view, but never push the chord itself out.
          const below = ui.detail.getBoundingClientRect().bottom + 12 - window.innerHeight;
          if (below > 0) window.scrollBy({ top: Math.min(below, card.getBoundingClientRect().top - 12), behavior: calm.matches ? 'auto' : 'smooth' });
        });
        b.dataset.symbol = to;
        b.setAttribute('aria-pressed', String(i === state.selected));
        b.append(el('span', 'jz-from', step.added ? 'added' : `${prettySymbol(step.from)} \u2192`), el('span', 'jz-to', prettySymbol(to)));
        const li = el('li');
        li.append(b);
        return li;
      }),
    );
    ui.hint.hidden = state.selected >= 0;
    placeDetail();
  };

  let shown = null; // {place, midis}: the chord whose details were open last
  const kbCard = (title, symbol, voicing, isNew, from) => {
    const box = el('article', 'voicing-card');
    const head = el('div', 'voicing-head');
    const play = button('play', '\u25B6', () => {
      playOne(notes);
      kb.press(notes);
    });
    play.setAttribute('aria-label', `Play ${title}`);
    head.append(el('h4', '', title), play);
    const kbEl = el('div', 'kb-wrap mini');
    const kb = createKeyboard(kbEl, { low: Math.min(KB_LOW, ...voicing.lh), high: KB_HIGH, labels: false });
    const notes = all(voicing);
    kb.highlight(notes.map((midi) => ({ midi, amp: 1, cls: isNew(midi) ? 'new' : voicing.lh.includes(midi) ? 'lh' : '' })));
    if (from) kb.glide(from);
    const parsed = { symbol, ...parseSymbol(symbol), tones: chordTones(symbol) };
    box.append(head, kbEl, el('p', 'voicing-notes', notes.map((m) => prettySymbol(noteName(m, undefined, parsed))).join(' ')));
    return box;
  };

  const drawDetail = () => {
    const i = state.selected;
    if (i < 0) return;
    const step = state.steps[i];
    const to = state.picks[i];
    const parts = [el('h3', '', step.added ? prettySymbol(to) : `${prettySymbol(step.from)} \u2192 ${prettySymbol(to)}`), el('p', '', prettySymbol(explain(step, to)))];
    const pair = el('div', 'jz-pair');
    const before = step.from ? chordTones(step.from) : null;
    if (before) pair.append(kbCard(prettySymbol(step.from), step.from, voiceChords([step.from])[0], () => false));
    const isNew = (midi) => Boolean(before) && parseSymbol(to).root === parseSymbol(step.from).root && !before.includes(pc(midi));
    const voicing = voiceChords(state.picks)[i];
    // From the plain chord to the jazzy one; from one choice to the next while this chord stays open.
    const from = shown?.place === place(i) ? shown.midis : step.from ? all(voiceChords([step.from])[0]) : undefined;
    pair.append(kbCard(prettySymbol(to), to, voicing, isNew, from));
    shown = { place: place(i), midis: all(voicing) };
    parts.push(pair);
    if (all(voicing).some(isNew)) {
      const legend = el('p', 'jz-legend');
      legend.append(el('span', 'jz-dot'), 'new notes');
      parts.push(legend);
    }
    const choices = el('div', 'jz-choices');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', 'Other choices');
    for (const option of new Set([...step.options, to])) {
      const b = button('btn', prettySymbol(option), () => {
        state.picks[i] = option;
        if (option === step.to) state.mine.delete(place(i));
        else state.mine.set(place(i), { from: state.chords[parseInt(place(i), 10)]?.symbol, to: option });
        ui.copied.textContent = '';
        drawList();
        drawDetail();
        playOne(all(voiceChords(state.picks)[i]));
        [...ui.detail.querySelectorAll('.jz-choices .btn')].find((x) => x.dataset.symbol === option)?.focus();
      });
      b.dataset.symbol = option;
      b.setAttribute('aria-pressed', String(option === to));
      choices.append(b);
    }
    const more = el('div');
    more.append(el('p', 'eyebrow', 'Try another'), choices);
    parts.push(more);
    ui.detail.replaceChildren(...parts);
  };

  // --- Suggesting ----------------------------------------------------------------
  const suggest = () => {
    quiet();
    ui.copied.textContent = '';
    ui.key.options[0].textContent = state.chords.length ? `Find it for me (${keyName(keyOfChords(state.chords))})` : 'Find it for me';
    ui.result.hidden = !state.chords.length;
    if (!state.chords.length) return;
    const was = state.selected >= 0 && state.steps[state.selected] ? place(state.selected) : null;
    state.steps = jazzier(state.chords, { level: state.level, key: chosenKey(), passing: ui.passing.checked });
    state.picks = state.steps.map((s, i) => state.mine.get(place(i))?.to ?? s.to);
    // The same chord stays open; with a new text the first one, or none of a long song.
    if (was !== null) state.selected = Math.max(0, state.steps.findIndex((_, i) => place(i) === was));
    else if (state.selected >= 0) state.selected = state.steps.length > LONG ? -1 : 0;
    drawList();
    drawDetail();
  };

  const read = () => {
    const { chords, unknown } = readChords(ui.input.value);
    const same = chords.map((c) => c.symbol).join(' ') === state.chords.map((c) => c.symbol).join(' ');
    state.chords = chords;
    if (!same) {
      // A pick stays with its chord when more is typed after it.
      for (const [k, pick] of state.mine) if (chords[parseInt(k, 10)]?.symbol !== pick.from) state.mine.delete(k);
      state.steps = [];
      state.selected = 0;
    }
    const names = unknown.slice(0, 5).join(', ');
    ui.problem.textContent = unknown.length
      ? `I don't know ${names}${unknown.length > 5 ? ' and others' : ''}.${chords.length ? ' I left it out.' : ' Try something like C, Am or G7.'}`
      : chords.length ? '' : 'Type at least one chord, like C.';
    ui.problem.hidden = !ui.problem.textContent;
    ui.input.setAttribute('aria-invalid', String(!chords.length || unknown.length > 0));
    suggest();
  };

  ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    read();
  });
  // The key of a transcribed song is not the key of the next one typed.
  ui.input.addEventListener('input', () => {
    if (!state.sentKey) return;
    state.sentKey = false;
    ui.key.value = '';
  });
  ui.key.addEventListener('change', () => {
    state.sentKey = false;
    suggest();
  });
  ui.passing.addEventListener('change', suggest);
  ui.playNew.addEventListener('click', () => playRow(ui.playNew, state.picks, state.picks.map((_, i) => i)));
  ui.playOld.addEventListener('click', () => {
    const cards = state.steps.flatMap((s, i) => (s.added ? [] : [i]));
    playRow(ui.playOld, cards.map((i) => state.steps[i].from), cards);
  });
  ui.copy.addEventListener('click', async () => {
    const text = state.picks.join(' ');
    // Pages without https have no clipboard: show the chords to copy by hand.
    const ok = await (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => true, () => false);
    ui.copied.textContent = ok ? 'Copied' : text;
  });

  // To the Band tab: a bar for each chord, shared with the passing chord after it.
  ui.band.addEventListener('click', () => {
    const text = state.picks.reduce((all, chord, i) => all + (i ? (state.steps[i].added ? ' ' : ' | ') : '') + chord, '');
    window.dispatchEvent(new CustomEvent('band:chords', { detail: { text } }));
  });

  // Chords sent from the Transcribe tab.
  window.addEventListener('jazzier:chords', (e) => {
    const { chords, key } = /** @type {CustomEvent} */ (e).detail;
    ui.input.value = chords.join(' ');
    ui.key.value = key ? `${key.tonic} ${key.mode}` : '';
    read();
    state.sentKey = Boolean(key);
  });
  window.addEventListener('hashchange', () => {
    if (state.playing || state.timers.length) quiet();
  });

  read();
  root.dataset.ready = 'true';
}
