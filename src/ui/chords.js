// Chords tab (browser): for one chord, alone or in a song, its voicings, where it often goes, and the chords that pass there.
import { piano } from '../audio/piano.js';
import { afterInJazz, afterInPop, afterInSong, keyAround, passingChords } from '../music/chord-ideas.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { keyOfChords, readChords, voiceChords } from '../music/jazzier.js';
import { keyName, prettySymbol } from '../music/theory.js';
import { suggestVoicings } from '../music/voicings.js';
import { rememberVoicings, voicingCard } from './voicing-panel.js';

const BEAT = 1; // s for each chord of a row
const STYLES = { soft: 'Soft', jazzy: 'Jazzy', spicy: 'Spicy' };
const OPEN = 'open'; // the song on the Transcribe tab
const TYPED = '';

const el = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const button = (cls, text, onClick) => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};
/** The chords as they follow each other: a chord that is held over a barline is one. */
const line = (symbols) => symbols.filter((x, i) => parseSymbol(x) && x !== symbols[i - 1]);

/**
 * @param {HTMLElement} root the #chords section
 * @param {ReturnType<typeof import('../library/library.js').createLibrary>} library
 */
export function initChords(root, library) {
  const $ = (id) => /** @type {any} */ (root.querySelector(`#${id}`));
  const ui = {
    form: $('ci-form'), input: $('ci-input'), problem: $('ci-problem'), song: $('ci-song'), key: $('ci-key'), line: $('ci-line'), result: $('ci-result'),
    voicingsOf: $('ci-voicings-of'), voicings: $('ci-voicings'), nextOf: $('ci-next-of'), next: $('ci-next'), passOf: $('ci-pass-of'), pass: $('ci-pass'), target: $('ci-target'), targetForm: $('ci-target-form'),
    row: $('ci-row'), playAll: $('ci-play'), undo: $('ci-undo'), band: $('ci-band'), jazzier: $('ci-jazzier'), said: $('ci-said'), add: $('ci-add'),
  };
  /** The song on the Transcribe tab: {title, chords, key}, null when there is none. */
  let there = null;
  let cards = [];
  let asked = 0; // a sheet is on its way
  const state = {
    /** @type {string[]} */ chords: ['C'], /** which of them were put in: they share the bar of the one before @type {boolean[]} */ added: [false], /** its key, when a song tells */ key: null, at: 0, to: '', opened: -1,
    /** the row before each change @type {{chords:string[], added:boolean[], at:number}[]} */ before: [], timers: [], turn: 0,
  };

  // --- Playing -------------------------------------------------------------------
  const all = (v) => [...v.lh, ...v.rh];
  const light = (i) => ui.line.querySelectorAll('.chart-chord').forEach((b, k) => b.classList.toggle('sounding', k === i));
  const quiet = () => {
    state.turn++;
    state.timers.forEach(clearTimeout);
    state.timers = [];
    light(-1);
    ui.playAll.textContent = '\u25B6 Play from here';
    ui.playAll.dataset.on = 'false';
    piano.stop();
  };
  const play = (symbols) => {
    quiet();
    const row = voiceChords(symbols).map(all);
    (row.length > 1 ? piano.playSequence(row, BEAT) : piano.playChord(row[0], 2)).catch(() => {});
  };
  /** The row from the chosen chord on. A chord that was put in shares the time of the one before. */
  const playRow = async () => {
    const again = ui.playAll.dataset.on === 'true';
    quiet();
    if (again) return;
    ui.playAll.textContent = '\u25A0 Stop';
    ui.playAll.dataset.on = 'true';
    const { turn, at } = state;
    const row = voiceChords(state.chords.slice(at)).map(all);
    const begun = await piano.playSequence(row, BEAT).catch(() => false);
    if (turn !== state.turn || !begun) return;
    row.forEach((_, i) => state.timers.push(setTimeout(() => light(at + i), i * BEAT * 1000)));
    state.timers.push(setTimeout(quiet, row.length * BEAT * 1000 + 300));
  };
  const playNotes = (midis) => {
    quiet();
    piano.playChord(midis, 2).catch(() => {});
  };

  // --- Drawing -------------------------------------------------------------------
  const chord = () => state.chords[state.at];
  const key = () => {
    const [tonic, mode] = ui.key.value.split(' ');
    if (mode) return { tonic: Number(tonic), mode };
    return state.key ?? (state.chords.length > 1 ? keyOfChords(readChords(state.chords.join(' ')).chords) : keyAround(chord()));
  };
  const asChord = (symbol) => ({ symbol, ...parseSymbol(symbol), tones: chordTones(symbol) });

  const drawLine = () => {
    ui.line.hidden = ui.row.hidden = state.chords.length < 2;
    ui.undo.disabled = !state.before.length;
    ui.line.replaceChildren(...state.chords.map((symbol, i) => {
      const b = button(`chart-chord${state.added[i] ? ' added' : ''}`, prettySymbol(symbol), () => {
        choose(i);
        play([symbol]);
      });
      b.dataset.symbol = symbol;
      b.setAttribute('aria-pressed', String(i === state.at));
      const li = el('li');
      li.append(b);
      return li;
    }));
    const now = ui.line.children[state.at];
    ui.line.scrollTo({ left: now.offsetLeft - (ui.line.clientWidth - now.offsetWidth) / 2 });
  };

  const before = rememberVoicings();
  const drawVoicings = () => {
    const symbol = chord();
    ui.voicingsOf.textContent = `Voicings for ${prettySymbol(symbol)}`;
    ui.voicings.replaceChildren(...suggestVoicings(symbol).map((v) => {
      const notes = [...v.lh.map((midi) => ({ midi, amp: 1, cls: 'lh' })), ...v.rh.map((midi) => ({ midi, amp: 1 }))];
      return voicingCard(v.name, notes, key(), asChord(symbol), playNotes, '', before(v.name, notes.map((x) => x.midi)));
    }));
  };

  /** Where the chord goes, with what is known about each. */
  const drawNext = () => {
    const symbol = chord();
    ui.nextOf.textContent = `Where ${prettySymbol(symbol)} often goes`;
    const group = (title, list) => {
      if (!list.length) return [];
      const box = el('div', 'ci-group');
      const row = el('div', 'ci-choices');
      row.append(...list.map(({ to, note }) => {
        const b = button('btn ci-to', '', () => {
          aim(to);
          play([symbol, to]);
        });
        b.dataset.symbol = to;
        b.setAttribute('aria-pressed', String(to === state.to));
        b.append(el('span', '', prettySymbol(to)), el('small', '', note));
        return b;
      }));
      box.append(el('h4', '', title), row);
      return [box];
    };
    ui.next.replaceChildren(
      ...group('In this song', state.chords.length > 1 ? afterInSong(state.chords, symbol).map(({ symbol: to, times }) => ({ to, note: times === 1 ? 'once' : `${times} times` })) : []),
      ...group('In pop songs', afterInPop(symbol, key()).map(({ symbol: to, share }) => ({ to, note: `${share}%` }))),
      ...group('In jazz', afterInJazz(symbol, key()).map(({ symbol: to, why }) => ({ to, note: why }))),
    );
  };

  const drawPassing = () => {
    const from = chord();
    const { to } = state;
    ui.passOf.textContent = `Passing chords from ${prettySymbol(from)} to ${prettySymbol(to)}`;
    ui.target.value = to;
    ui.add.hidden = state.chords[state.at + 1] === to || from === to;
    ui.add.textContent = `Add ${prettySymbol(to)} to my chords`;
    const ideas = from === to ? [] : passingChords(from, to, key());
    ui.pass.replaceChildren(...ideas.map(({ chords, style, why }, i) => {
      const row = [from, ...chords, to];
      const li = el('li', 'ci-idea');
      const open = i === state.opened;
      const b = button('ci-idea-head', '', () => {
        state.opened = open ? -1 : i;
        if (!open) play(row);
        drawPassing();
        ui.pass.children[i].querySelector('button').focus({ preventScroll: true });
      });
      b.setAttribute('aria-expanded', String(open));
      b.dataset.chords = chords.join(' ');
      const text = el('span', 'ci-idea-text');
      text.append(el('strong', '', chords.map(prettySymbol).join(' ')), el('span', 'muted', why));
      b.append(text, el('span', `badge ci-${style}`, STYLES[style]));
      li.append(b);
      if (open) {
        const more = el('div', 'ci-idea-more');
        const again = button('btn small', '\u25B6 Play again', () => play(row));
        const put = button('btn small primary', 'Put it in my chords', () => putIn(chords));
        const buttons = el('div', 'ci-choices');
        buttons.append(put, again);
        const grid = el('div', 'voicing-grid');
        voiceChords(row).forEach((v, k) => {
          const notes = [...v.lh.map((midi) => ({ midi, amp: 1, cls: 'lh' })), ...v.rh.map((midi) => ({ midi, amp: 1, cls: k > 0 && k <= chords.length ? 'new' : '' }))];
          grid.append(voicingCard(prettySymbol(row[k]), notes, undefined, asChord(row[k]), playNotes));
        });
        more.append(buttons, grid);
        li.append(more);
      }
      return li;
    }));
    if (!ideas.length) ui.pass.append(el('li', 'muted', 'Choose another next chord: this one is the same.'));
  };

  /** The chord that comes next. */
  const aim = (to) => {
    state.to = to;
    state.opened = -1;
    drawNext();
    drawPassing();
  };
  /** One of the chords of the line. */
  const choose = (i) => {
    state.at = i;
    const symbol = chord();
    ui.key.options[0].textContent = `Find it for me (${keyName(state.key ?? (state.chords.length > 1 ? keyOfChords(readChords(state.chords.join(' ')).chords) : keyAround(symbol)))})`;
    drawLine();
    drawVoicings();
    aim(state.chords[i + 1] ?? (state.chords.length > 1 && state.chords[0] !== symbol ? state.chords[0] : afterInPop(symbol, key())[0]?.symbol ?? afterInJazz(symbol, key())[0].symbol));
    ui.result.hidden = false;
  };
  /** Chords between the chosen one and the next, and the next as well when it is not there yet. @param {string[]} chords */
  const putIn = (chords) => {
    const { at, to } = state;
    const there = state.chords[at + 1] === to;
    state.before.push({ chords: state.chords, added: state.added, at });
    const into = (list, ...more) => [...list.slice(0, at + 1), ...more, ...list.slice(at + 1)];
    state.chords = into(state.chords, ...chords, ...(there ? [] : [to]));
    state.added = into(state.added, ...chords.map(() => true), ...(there ? [] : [false]));
    changed(`${[...chords, ...(there ? [] : [to])].map(prettySymbol).join(' ')}: now in your chords.`, at + (there ? 0 : chords.length + 1));
  };
  const changed = (text, at) => {
    if (ui.song.value === TYPED) ui.input.value = state.chords.join(' ');
    say('');
    quiet();
    choose(at);
    ui.said.textContent = text;
  };
  const take = (chords, own = null, at = 0) => {
    const mine = line(chords);
    if (!mine.length) return false;
    Object.assign(state, { chords: mine, added: mine.map(() => false), key: own, before: [] });
    ui.said.textContent = '';
    choose(Math.min(at, mine.length - 1));
    return true;
  };

  // --- What is asked -----------------------------------------------------------------
  const say = (text) => {
    ui.problem.textContent = text;
    ui.problem.hidden = !text;
  };
  const read = () => {
    const { chords, unknown } = readChords(ui.input.value);
    say(unknown.length ? `I don't know ${unknown.slice(0, 5).join(', ')}.${chords.length ? ' I left it out.' : ' Try something like C, Am or G7.'}` : chords.length ? '' : 'Type at least one chord, like C.');
    ui.input.setAttribute('aria-invalid', String(!chords.length || unknown.length > 0));
    ui.song.value = TYPED;
    take(chords.map((c) => c.symbol));
  };
  ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    asked++;
    ui.input.blur(); // puts the phone's keyboard away
    read();
  });
  ui.targetForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const [to] = readChords(ui.target.value).chords;
    ui.target.setAttribute('aria-invalid', String(!to));
    if (!to) return;
    ui.target.blur();
    aim(to.symbol);
    play([chord(), to.symbol]);
  });

  ui.key.add(new Option('Find it for me', ''));
  for (const mode of ['major', 'minor']) for (let tonic = 0; tonic < 12; tonic++) ui.key.add(new Option(keyName({ tonic, mode }), `${tonic} ${mode}`));
  ui.key.addEventListener('change', () => choose(state.at));

  const drawSongs = () => {
    const chosen = ui.song.value;
    const option = (text, value) => {
      const o = new Option(text, value);
      return o;
    };
    ui.song.replaceChildren(
      option('No song, my own chords', TYPED),
      ...(there ? [option(there.title || 'Your recording', OPEN)] : []),
      ...cards.filter((card) => card.id !== there?.song).map((card) => option(card.name || 'Your recording', card.id)),
    );
    ui.song.value = [...ui.song.options].some((o) => o.value === chosen) ? chosen : TYPED;
  };
  const chooseSong = async (id, at = 0) => {
    const mine = ++asked;
    say('');
    ui.key.value = '';
    if (id === TYPED) return read();
    if (id === OPEN) return there && take(there.chords, there.key, at);
    try {
      const { arr } = await library.open(id);
      if (mine !== asked) return;
      if (!take(arr.chords.map((s) => s.chord.symbol), arr.key)) say('No chords were heard in this song.');
    } catch {
      if (mine !== asked) return;
      ui.song.value = TYPED;
      say("This sheet can't be opened now. Check your connection.");
    }
  };
  ui.song.addEventListener('change', () => chooseSong(ui.song.value));
  library.watch?.((list) => {
    cards = list;
    drawSongs();
  });
  // The song on the Transcribe tab: known as soon as its sheet is there.
  window.addEventListener('song:chords', (e) => {
    const was = ui.song.value === OPEN;
    there = /** @type {CustomEvent} */ (e).detail;
    drawSongs();
    if (was) chooseSong(there ? OPEN : TYPED);
  });
  // "Ideas for this chord", over there.
  window.addEventListener('chords:show', (e) => {
    if (!there) return;
    ui.song.value = OPEN;
    const { at } = /** @type {CustomEvent} */ (e).detail;
    // The place in the line, where a chord that is held counts once.
    chooseSong(OPEN, Math.max(0, line(there.chords.slice(0, at + 1)).length - 1));
  });
  ui.playAll.addEventListener('click', playRow);
  ui.add.addEventListener('click', () => putIn([]));
  ui.undo.addEventListener('click', () => {
    const { at, ...row } = state.before.pop();
    Object.assign(state, row);
    changed('As it was before.', at);
  });
  // To the other tabs (the links themselves open them). A bar for each chord, shared with those that were put in after it.
  ui.band.addEventListener('click', () => {
    const text = state.chords.reduce((all, symbol, i) => all + (i ? (state.added[i] ? ' ' : ' | ') : '') + symbol, '');
    window.dispatchEvent(new CustomEvent('band:chords', { detail: { text } }));
  });
  ui.jazzier.addEventListener('click', () => window.dispatchEvent(new CustomEvent('jazzier:chords', { detail: { chords: state.chords, key: key() } })));
  window.addEventListener('hashchange', () => state.timers.length && quiet());

  drawSongs();
  read();
  root.dataset.ready = 'true';
}
