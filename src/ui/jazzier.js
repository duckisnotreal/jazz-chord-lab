// Jazzier tab (browser): the chords of a song or typed ones, a jazzier version of each, and both to hear.
import { piano } from '../audio/piano.js';
import { rowForBand } from '../band/from-song.js';
import { lineOf } from '../music/chord-ideas.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { explain, goesWithTune, jazzier, keyOfChords, LEVELS, readChords, voiceChords } from '../music/jazzier.js';
import { keyName, pc, prettySymbol } from '../music/theory.js';
import { handsUnder, playedWithTune, timesOf, tuneOf } from '../music/with-tune.js';
import { calm, inView } from './motion.js';
import { OPEN, songList, TYPED } from './songs.js';
import { createStage } from './voicing-panel.js';

const BEAT_SEC = 1.3; // one chord of a row without a tune
const MOST = 4; // s of the tune that a tapped chord plays
const LONG = 8; // a longer row plays from the chosen chord on, a shorter one always from the first
const WIDE = 5; // letters: a longer name is set narrower

/** @typedef {import('../music/jazzier.js').Chord} Chord */
/** @typedef {import('../music/jazzier.js').Step} Step */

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
const all = (hands) => [...hands.lh, ...hands.rh];

/**
 * @param {HTMLElement} root the #jazzier section
 * @param {ReturnType<typeof import('../library/library.js').createLibrary>} library
 */
export function initJazzier(root, library) {
  const $ = (id) => /** @type {any} */ (root.querySelector(`#${id}`));
  const ui = {
    song: $('jz-song'), change: $('jz-change'), form: $('jz-form'), input: $('jz-input'), problem: $('jz-problem'), lost: $('jz-lost'),
    levels: $('jz-levels'), key: $('jz-key'), passing: $('jz-passing'), result: $('jz-result'),
    stage: $('jz-stage'), playNew: $('jz-play-new'), playOld: $('jz-play-old'), tune: $('jz-tune'), tuneLine: $('jz-tune-line'), name: $('jz-name'), why: $('jz-why'), legend: $('jz-legend'), choices: $('jz-choices'),
    hint: $('jz-hint'), list: $('jz-list'), copy: $('jz-copy'), band: $('jz-band'), copied: $('jz-copied'),
  };
  const stage = createStage($('jz-kb'), $('jz-notes'));
  const state = {
    /** @type {Chord[]} */ chords: [], /** its key, when a song or another tab tells */ own: null, /** they came from there and are as they came */ sent: false,
    /** the player's own chords, while a song is there */ typed: '',
    /** the song they are from @type {{arr:any, title:string}|null} */ song: null, /** its tune @type {import('../music/with-tune.js').Tune|null} */ tune: null,
    /** when each step sounds in it @type {import('../music/with-tune.js').Span[]|null} */ spans: null,
    /** @type {Step[]} */ steps: [], /** what each step is now: the suggestion or the user's pick */ picks: [],
    /** the user's own picks, by place(step) */ mine: new Map(), /** passing chords that are left out, by place(step) */ out: new Set(),
    level: 2, at: 0, /** the button of the row that plays */ playing: null, /** the chosen chord plays with its tune */ stretch: false,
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
  const found = () => state.own ?? keyOfChords(state.chords);
  const key = () => {
    const [tonic, mode] = ui.key.value.split(' ');
    return mode ? { tonic: Number(tonic), mode } : found();
  };

  // --- The chosen chord: its name, its keys, its other choices ---------------------
  /** Which chord of the text a step is: the same after an option changes. */
  const placeIn = (steps, i) => `${steps.slice(0, i).filter((s) => !s.added).length}${steps[i].added ? '+' : ''}`;
  const place = (i) => placeIn(state.steps, i);

  const withTune = () => Boolean(state.tune && state.spans && ui.tune.checked);
  /** The row as it sounds: which steps are in it, two hands for each, and when, if the tune is played. @param {boolean} plain as it was written */
  const rowOf = (plain) => {
    const cards = state.steps.flatMap((s, i) => (plain && s.added ? [] : [i]));
    const symbols = cards.map((i) => (plain ? state.steps[i].from : state.picks[i]));
    const spans = !withTune() ? null : plain ? timesOf(state.chords, state.tune.beats) : state.spans;
    return { cards, spans, hands: spans ? handsUnder(symbols, spans, state.tune.notes) : voiceChords(symbols) };
  };
  /** @param {{plain?:boolean, sounds?:boolean, hands?:{lh:number[], rh:number[]}}} [how] plain: the chord as it was written */
  const drawStage = ({ plain = false, sounds = false, hands } = {}) => {
    const step = state.steps[state.at];
    const to = plain ? step.from : state.picks[state.at];
    const parsed = { symbol: to, ...parseSymbol(to), tones: chordTones(to) };
    const before = step.from && parsed.root === parseSymbol(step.from).root ? chordTones(step.from) : null;
    const isNew = (midi) => Boolean(before) && !before.includes(pc(midi));
    hands ??= rowOf(false).hands[state.at];
    ui.name.textContent = prettySymbol(to);
    ui.why.replaceChildren(
      el('span', '', prettySymbol(plain ? 'As it was written.' : explain(step, to))),
      ...(goesWithTune(step, to) === false ? [' ', el('span', '', 'It rubs against the tune here.')] : []),
    );
    stage.show(all(hands).map((midi) => ({ midi, amp: 1, cls: isNew(midi) ? 'new' : hands.lh.includes(midi) ? 'lh' : '' })), { key: key(), chord: parsed, sounds });
    ui.legend.hidden = !all(hands).some(isNew);
    return all(hands);
  };
  const drawChoices = () => {
    const { at } = state;
    const step = state.steps[at];
    const to = state.picks[at];
    // As it was written, then what goes with the tune, then the rest.
    const rest = [...new Set([...step.options, to])].filter((x) => x !== step.from);
    const row = [...(step.from ? [step.from] : []), ...rest.filter((x) => goesWithTune(step, x) !== false), ...rest.filter((x) => goesWithTune(step, x) === false)];
    ui.choices.replaceChildren(...row.map((option) => {
      const b = button('btn', prettySymbol(option), () => {
        quiet();
        state.picks[at] = option;
        if (option === step.to) state.mine.delete(place(at));
        else state.mine.set(place(at), { from: state.chords[parseInt(place(at), 10)]?.symbol, to: option });
        ui.copied.textContent = '';
        drawCard(at);
        for (const x of ui.choices.children) x.setAttribute('aria-pressed', String(x === b));
        playChosen();
      });
      b.dataset.symbol = option;
      b.dataset.sounds = '';
      b.setAttribute('aria-pressed', String(option === to));
      return b;
    }));
    if (step.added) {
      ui.choices.append(button('btn', 'Leave it out', () => {
        state.out.add(place(at));
        state.at = Math.max(0, at - 1);
        suggest();
        ui.list.children[state.at].firstChild.focus({ preventScroll: true });
      }));
    }
    ui.choices.scrollLeft = 0;
    const on = ui.choices.querySelector('[aria-pressed="true"]');
    if (on && on.offsetLeft + on.offsetWidth > ui.choices.clientWidth) ui.choices.scrollLeft = on.offsetLeft - ui.choices.clientWidth / 2;
  };

  // --- The row of chords ---------------------------------------------------------
  const drawCard = (i) => {
    const step = state.steps[i];
    const to = state.picks[i];
    const b = ui.list.children[i].firstChild;
    b.dataset.symbol = to;
    const name = el('span', 'jz-to', prettySymbol(to));
    name.classList.toggle('long', to.length > WIDE);
    b.replaceChildren(el('span', 'jz-from', step.added ? 'added' : prettySymbol(step.from)), name);
  };
  const mark = () => [...ui.list.children].forEach((li, i) => li.firstChild.setAttribute('aria-pressed', String(i === state.at)));
  const drawList = () => {
    ui.list.replaceChildren(...state.steps.map((step, i) => {
      const li = el('li');
      const b = button(`jz-chord${step.added ? ' added' : ''}`, undefined, () => {
        quiet();
        state.at = i;
        mark();
        drawChoices();
        playChosen();
      });
      b.dataset.sounds = '';
      li.append(b);
      return li;
    }));
    state.steps.forEach((_, i) => drawCard(i));
    mark();
  };

  // --- Playing -----------------------------------------------------------------
  /** Turn the button of the row that plays into a Stop button. */
  const showPlaying = (which) => {
    state.playing = which;
    for (const [b, text] of [[ui.playNew, 'Play jazzier'], [ui.playOld, 'Play original']]) {
      b.textContent = b === which ? '\u25A0 Stop' : `\u25B6 ${text}`;
    }
    ui.why.setAttribute('aria-live', which ? 'off' : 'polite');
  };
  const quiet = () => {
    piano.stop(); // a row still loading its sounds gives up, too
    stage.sing(null);
    state.stretch = false;
    showPlaying(null);
    ui.list.querySelectorAll('.sounding').forEach((b) => b.classList.remove('sounding'));
  };
  /** The keys that the tune needs are there before it begins. */
  const makeRoom = () => stage.reach(withTune() ? state.tune.notes.map((n) => n.midi) : []);
  /** A note of the tune moves the ball. */
  const sung = (e) => ({ ...e, on: () => stage.sing(e.midis[0], e.dur) });
  /** The chosen chord, under its piece of the tune. */
  const playChosen = () => {
    const { at, tune } = state;
    const { spans, hands } = rowOf(false);
    const midis = drawStage({ sounds: true, hands: hands[at] });
    state.stretch = Boolean(spans);
    const started = spans
      ? piano.playPiece(playedWithTune({ spans, hands, tune, from: at, to: at, most: MOST }).map((e) => (e.sung ? sung(e) : e)))
      : piano.playChord(midis, 2);
    started.catch(() => {});
  };
  /** The row from one chord on; whoever stops it can change the chord that sounded last. @param {boolean} plain as it was written */
  const playRow = (plain) => {
    const which = plain ? ui.playOld : ui.playNew;
    const again = state.playing === which;
    if (state.playing) rest();
    if (again) return;
    quiet();
    showPlaying(which);
    const { at: start, tune } = state;
    const { cards, spans, hands } = rowOf(plain);
    const first = state.steps.length > LONG && start < state.steps.length - 1 ? start : 0;
    const from = cards.filter((i) => i <= first).length - 1;
    /** @type {{at:number, midis:number[], dur:number, touch?:number, card?:number, sung?:boolean}[]} */
    const events = spans
      ? playedWithTune({ spans, hands, tune, from })
      : hands.slice(from).map((h, n) => ({ at: n * BEAT_SEC, midis: all(h), dur: BEAT_SEC * 0.95, card: from + n }));
    const light = (n) => {
      const before = ui.list.querySelector('.sounding');
      const follow = !before || inView(before, ui.stage); // only for someone who is looking at them
      before?.classList.remove('sounding');
      state.at = cards[n];
      const card = ui.list.children[state.at].firstChild;
      ui.list.style.setProperty('--lasts', `${spans ? spans[n].end - spans[n].start : BEAT_SEC}s`);
      card.classList.add('sounding');
      mark();
      drawStage({ plain, sounds: true, hands: hands[n] });
      drawChoices();
      if (n > from && follow && !inView(card, ui.stage)) card.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
    };
    const over = () => {
      state.at = start;
      rest();
    };
    const end = events.reduce((last, e) => Math.max(last, e.at + e.dur), 0);
    piano.playPiece([
      ...events.map((e) => (e.sung ? sung(e) : e.card === undefined ? e : { ...e, on: () => light(e.card) })),
      { at: end + 0.3, on: over },
    ]).catch(over);
  };
  /** Nothing plays any more: what one sees is the chosen chord. */
  const rest = () => {
    quiet();
    mark();
    drawStage();
    drawChoices();
  };

  // --- Suggesting ----------------------------------------------------------------
  const suggest = () => {
    quiet();
    ui.copied.textContent = '';
    ui.key.options[0].textContent = state.chords.length ? `Key: ${keyName(found())}` : 'Find it for me';
    ui.result.hidden = !state.chords.length;
    if (!state.chords.length) return;
    const was = state.steps[state.at] ? place(state.at) : '0';
    const steps = jazzier(state.chords, { level: state.level, key: key(), passing: ui.passing.checked });
    state.steps = steps.filter((_, i) => !state.out.has(placeIn(steps, i)));
    state.picks = state.steps.map((s, i) => state.mine.get(place(i))?.to ?? s.to);
    state.at = Math.max(0, state.steps.findIndex((_, i) => place(i) === was)); // the same chord stays chosen
    state.spans = state.tune && timesOf(state.steps.map((s, i) => (s.added ? {} : state.chords[parseInt(place(i), 10)])), state.tune.beats);
    ui.tuneLine.hidden = !state.spans;
    ui.hint.textContent = state.chords.some((c) => c.over?.length)
      ? 'They go with the tune. Tap one for other choices.'
      : 'Tap a chord to see its notes and other choices.';
    drawList();
    makeRoom();
    drawStage();
    drawChoices();
  };
  /** Other chords. A pick stays with its chord when more is typed after it, but not in another song. @param {Chord[]} chords @param {boolean} another */
  const use = (chords, another) => {
    const same = chords.map((c) => c.symbol).join(' ') === state.chords.map((c) => c.symbol).join(' ');
    state.chords = chords;
    if (!same) {
      for (const [k, pick] of state.mine) if (another || chords[parseInt(k, 10)]?.symbol !== pick.from) state.mine.delete(k);
      state.out.clear();
      state.steps = [];
      state.at = 0;
    }
    suggest();
  };

  // --- What is asked ---------------------------------------------------------------
  const showForm = (on) => {
    ui.form.hidden = !on;
    ui.change.setAttribute('aria-expanded', String(on));
  };
  const say = (text) => {
    ui.lost.textContent = text;
    ui.lost.hidden = !text;
  };
  const read = (another = false) => {
    const { chords, unknown } = readChords(ui.input.value);
    const names = unknown.slice(0, 5).join(', ');
    ui.problem.textContent = unknown.length
      ? `I don't know ${names}${unknown.length > 5 ? ' and others' : ''}.${chords.length ? ' I left it out.' : ' Try something like C, Am or G7.'}`
      : chords.length ? '' : 'Type at least one chord, like C.';
    ui.problem.hidden = !ui.problem.textContent;
    ui.input.setAttribute('aria-invalid', String(!chords.length || unknown.length > 0));
    showForm(Boolean(ui.problem.textContent));
    use(chords, another);
  };
  /** Chords from a song or from another tab. @param {{symbol:string, over?:any[], tune?:any[]}[]} line @param {any} [own] their key @param {{arr:any, title:string}|null} [song] */
  const take = (line, own = null, song = null) => {
    const chords = line.flatMap(({ symbol, over, tune, start, end }) => readChords(symbol).chords.map((c) => ({ ...c, ...(over ? { over } : {}), ...(tune ? { tune } : {}), start, end })));
    if (!chords.length) return false;
    Object.assign(state, { own, sent: true, song, tune: song && tuneOf(song.arr) });
    ui.key.value = '';
    ui.input.value = chords.map((c) => c.symbol).join(' ');
    ui.problem.hidden = true;
    ui.input.removeAttribute('aria-invalid');
    showForm(false);
    use(chords, true);
    return true;
  };
  const back = () => {
    Object.assign(state, { own: null, sent: false, song: null, tune: null });
    ui.key.value = '';
    ui.input.value = state.typed;
    read(true);
  };

  ui.change.addEventListener('click', () => {
    showForm(ui.form.hidden);
    if (!ui.form.hidden) ui.input.focus();
  });
  ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    ui.input.blur(); // puts the phone's keyboard away
    say('');
    if (state.sent) showForm(false);
    else read();
  });
  ui.input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    ui.form.requestSubmit();
  });
  // Edited chords are a new row: the key and the tune of the song no longer fit, and no sheet that is on its way takes it over.
  ui.input.addEventListener('input', () => {
    songs.typed();
    if (!state.sent) return;
    Object.assign(state, { own: null, sent: false, song: null, tune: null });
    ui.key.value = '';
  });
  ui.key.addEventListener('change', suggest);
  ui.passing.addEventListener('change', () => {
    state.out.clear();
    suggest();
  });
  ui.tune.addEventListener('change', () => {
    quiet();
    makeRoom();
    rest();
  });
  ui.playNew.addEventListener('click', () => playRow(false));
  ui.playOld.addEventListener('click', () => playRow(true));
  ui.copy.addEventListener('click', async () => {
    const text = state.picks.join(' ');
    // Pages without https have no clipboard: show the chords to copy by hand.
    const ok = await (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => true, () => false);
    ui.copied.textContent = ok ? 'Copied' : text;
  });

  // To the Band tab: the chords as they are now, and the tune when there is one.
  ui.band.addEventListener('click', () => {
    const row = state.steps.map(({ added }, i) => ({ symbol: state.picks[i], added, ...state.spans?.[i] }));
    window.dispatchEvent(new CustomEvent('band:chords', { detail: rowForBand(row, state.spans && state.song) }));
  });

  const songs = songList(ui.song, library, {
    begin: () => {
      quiet();
      say('');
      if (!state.sent && ui.song.value !== TYPED) state.typed = ui.input.value;
    },
    show: ({ arr, title }) => take(lineOf(arr), arr.key, { arr, title }),
    back,
    say,
  });
  // From the Transcribe tab, the song there; from the Chords tab, its row.
  window.addEventListener('jazzier:chords', (e) => {
    const { line, key: own, song } = /** @type {CustomEvent} */ (e).detail;
    say('');
    if (!line) return void songs.choose(OPEN);
    songs.typed();
    if (take(line, own, song)) state.typed = ui.input.value;
  });
  window.addEventListener('hashchange', () => {
    if (state.playing || state.stretch) rest();
  });

  read();
  root.dataset.ready = 'true';
}
