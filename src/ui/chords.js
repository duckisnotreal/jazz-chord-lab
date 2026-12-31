// Chords tab (browser): a row of chords, one keyboard that shows what sounds, and three things to do with the chosen chord:
// another voicing, a chord after it, passing chords to the next one. A tap lets you hear it, "Add" puts it in the row.
import { transpose } from '../arrange/transpose.js';
import { piano } from '../audio/piano.js';
import { afterInJazz, afterInPop, afterInSong, fitsTune, keyAround, lineOf, passingChords } from '../music/chord-ideas.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { keyOfChords, readChords } from '../music/jazzier.js';
import { keyName, prettySymbol, spellRoot } from '../music/theory.js';
import { defaultHands, handsFor, voicingBook } from '../music/voicing-book.js';
import { calm } from './motion.js';
import { createStage } from './voicing-panel.js';

/** @typedef {{symbol:string, added?:boolean, picked?:string, tune?:{at:number, pc:number}[]}} Item added: a passing chord, it shares the bar of the one before */
/** @typedef {import('../music/voicing-book.js').Hands} Hands */

const BEAT = 1; // s for each chord of a row
const STYLES = { soft: 'Soft', jazzy: 'Jazzy', spicy: 'Spicy' };
const KINDS = ['', 'm', '7', 'maj7', 'm7', '6', 'sus4', 'add9', '9', 'maj9', 'm9', '7b9', 'dim', 'dim7', 'm7b5', 'aug'];
const OPEN = 'open'; // the song on the Transcribe tab
const TYPED = '';

const el = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const button = (cls, text, onClick) => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};
const same = (a, b) => [...a.lh, ...a.rh].join() === [...b.lh, ...b.rh].join();

/**
 * @param {HTMLElement} root the #chords section
 * @param {ReturnType<typeof import('../library/library.js').createLibrary>} library
 */
export function initChords(root, library) {
  const $ = (id) => /** @type {any} */ (root.querySelector(`#${id}`));
  const ui = {
    song: $('ci-song'), key: $('ci-key'), line: $('ci-line'), name: $('ci-name'), change: $('ci-change'), play: $('ci-play'), saidLine: $('ci-said-line'), said: $('ci-said'), undo: $('ci-undo'),
    picker: $('ci-picker'), roots: $('ci-roots'), kinds: $('ci-kinds'), remove: $('ci-remove'), form: $('ci-form'), input: $('ci-input'), problem: $('ci-problem'),
    views: $('ci-views'), options: $('ci-options'), more: $('ci-more'), band: $('ci-band'), jazzier: $('ci-jazzier'),
  };
  const stage = createStage($('ci-kb'), $('ci-notes'));
  /** The song on the Transcribe tab: {title, song, chords, melody, key}, null when there is none. */
  let there = null;
  let cards = [];
  let asked = 0; // a sheet is on its way
  const state = {
    /** @type {Item[]} */ items: [{ symbol: 'C' }], /** its key, when a song tells */ key: null, at: 0,
    /** voicings, next or passing */ view: 'voicings', /** where the passing chords lead */ to: '', /** what was heard last */ heard: '',
    /** what lies over the options: '', 'picker' or 'type' */ open: '',
    /** the row before each change @type {{items:Item[], at:number}[]} */ before: [], /** the player's own row, while a song is there */ mine: null, timers: [], turn: 0,
  };

  const chord = () => state.items[state.at].symbol;
  const found = () => state.key ?? (state.items.length > 1 ? keyOfChords(readChords(state.items.map((x) => x.symbol).join(' ')).chords) : keyAround(chord()));
  const key = () => {
    const [tonic, mode] = ui.key.value.split(' ');
    return mode ? { tonic: Number(tonic), mode } : found();
  };
  const asChord = (symbol) => ({ symbol, ...parseSymbol(symbol), tones: chordTones(symbol) });
  const hands = () => handsFor(state.items, key());

  // --- Playing -------------------------------------------------------------------
  const all = (v) => [...v.lh, ...v.rh];
  const light = (i) => ui.line.querySelectorAll('.chart-chord').forEach((b, k) => {
    b.classList.toggle('sounding', k === i);
    if (k === i) bring(b.closest('li'));
  });
  /** The name and the keys of a chord. @param {string} symbol @param {Hands} v @param {{passing?:boolean, sounds?:boolean}} [opts] */
  const show = (symbol, v, { passing = false, sounds = false } = {}) => {
    ui.name.textContent = prettySymbol(symbol);
    stage.show(v, { key: key(), chord: asChord(symbol), cls: passing ? 'new' : '', sounds });
  };
  const rest = () => show(chord(), hands()[state.at]);
  const quiet = () => {
    state.turn++;
    state.timers.forEach(clearTimeout);
    state.timers = [];
    light(-1);
    ui.play.textContent = '\u25B6 Play';
    ui.play.dataset.on = 'false';
    piano.stop();
  };
  /**
   * Play chords one after the other, each with its keys.
   * @param {{symbol:string, hands:Hands, passing?:boolean, at?:number}[]} steps at: its place in the row
   */
  const perform = async (steps) => {
    quiet();
    const { turn } = state;
    const step = (i) => {
      const { symbol, passing } = steps[i];
      show(symbol, steps[i].hands, { passing, sounds: true });
      light(steps[i].at ?? -1);
    };
    if (steps.length === 1) {
      step(0);
      light(-1);
      piano.playChord(all(steps[0].hands), 2).catch(() => {});
      return;
    }
    show(steps[0].symbol, steps[0].hands);
    const begun = await piano.playSequence(steps.map((x) => all(x.hands)), BEAT).catch(() => false);
    if (turn !== state.turn) return;
    if (!begun) { // no sound on this device just now: the button must not go on saying Stop
      quiet();
      return rest();
    }
    steps.forEach((_, i) => state.timers.push(setTimeout(() => step(i), i * BEAT * 1000)));
    state.timers.push(setTimeout(() => {
      quiet();
      rest();
    }, steps.length * BEAT * 1000 + 500));
  };
  /** From the chosen chord to others that are not in the row. @param {string[]} symbols */
  const wayTo = (symbols) => {
    const row = state.items.slice(0, state.at + 1);
    const way = handsFor([...row, ...symbols.map((symbol) => ({ symbol }))], key()).slice(state.at);
    return [chord(), ...symbols].map((symbol, i) => ({ symbol, hands: way[i], passing: i > 0 && i < symbols.length }));
  };
  const playRow = () => {
    if (ui.play.dataset.on === 'true') {
      quiet();
      return rest();
    }
    const from = state.at === state.items.length - 1 ? 0 : state.at;
    const row = hands();
    perform(state.items.map(({ symbol, added }, i) => ({ symbol, hands: row[i], passing: added, at: i })).slice(from));
    if (state.items.length < 2) return;
    ui.play.textContent = '\u25A0 Stop';
    ui.play.dataset.on = 'true';
  };

  // --- The row -------------------------------------------------------------------
  let drawn = [];
  /** A part of the row comes to the middle, the page stays. @param {HTMLElement} first @param {HTMLElement} [last] */
  const bring = (first, last = first) => {
    const [left, right] = [first.offsetLeft, last.offsetLeft + last.offsetWidth];
    ui.line.scrollTo({ left: Math.min(left - 16, (left + right - ui.line.clientWidth) / 2), behavior: calm() ? 'auto' : 'smooth' });
  };
  const drawLine = () => {
    const now = state.items.map((x) => `${x.symbol}${x.added ? '+' : ''}`);
    if (now.join(' ') !== drawn.join(' ')) {
      drawn = now;
      ui.line.replaceChildren(...state.items.flatMap(({ symbol, added }, i) => {
        const li = el('li');
        const b = button(`chart-chord${added ? ' added' : ''}`, prettySymbol(symbol), () => {
          choose(i);
          perform([{ symbol, hands: hands()[i] }]);
        });
        b.dataset.symbol = symbol;
        li.append(b);
        const next = state.items[i + 1]?.symbol;
        if (!next) return [li];
        const gap = el('li');
        const plus = button('btn ci-plus', '+', () => {
          choose(i);
          look('passing');
        });
        plus.setAttribute('aria-label', `Passing chords from ${prettySymbol(symbol)} to ${prettySymbol(next)}`);
        gap.append(plus);
        return [li, gap];
      }));
      const end = el('li', 'ci-end');
      const more = button('btn', '+ Next chord', () => {
        choose(state.items.length - 1);
        look('next');
      });
      const type = button('btn ci-type', 'Type them', () => {
        open(state.open === 'type' ? '' : 'type');
        if (state.open) ui.input.focus();
      });
      type.setAttribute('aria-expanded', 'false');
      type.setAttribute('aria-controls', 'ci-form');
      end.append(more, type);
      ui.line.append(end);
    }
    const keys = ui.line.querySelectorAll('.chart-chord');
    keys.forEach((b, i) => b.setAttribute('aria-pressed', String(i === state.at)));
    ui.line.querySelector('.ci-type').hidden = ui.song.value !== TYPED;
    const last = state.at === state.items.length - 1;
    bring(keys[state.at].closest('li'), last ? ui.line.lastElementChild : undefined);
  };

  // --- What to do with the chosen chord --------------------------------------------
  /**
   * One thing to choose: a tap lets you hear it.
   * @param {{name:string, why?:string, badge?:string, chosen:boolean, data:Record<string,string>, add?:()=>void}} what @param {()=>void} hear
   */
  const option = ({ name, why = '', badge = '', chosen, data, add }, hear) => {
    const li = el('li', 'ci-option');
    const b = button('btn ci-hear', '', () => {
      ui.options.querySelectorAll('.ci-hear').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      hear();
    });
    Object.assign(b.dataset, data);
    b.setAttribute('aria-pressed', String(chosen));
    const head = el('span', 'ci-option-head');
    head.append(el('strong', '', name));
    if (badge) head.append(el('span', 'ci-badge', badge));
    b.append(head);
    if (why) b.append(el('small', '', why));
    li.append(b);
    if (add) {
      const put = button('btn ci-add', 'Add', add);
      put.setAttribute('aria-label', `Add ${name}`);
      li.append(put);
    }
    return li;
  };
  const list = (items, cls = '') => {
    const ul = el('ul', `ci-list ${cls}`.trim());
    ul.append(...items);
    return ul;
  };

  const voicings = () => {
    const symbol = chord();
    const from = hands()[state.at - 1]?.rh ?? null;
    const own = defaultHands(symbol, from);
    const book = voicingBook(symbol, { from, key: key() });
    const twin = book.find((s) => same(s, own));
    const first = twin ?? { name: 'Smooth', why: from ? 'The hand hardly moves from the chord before.' : 'Close together, in the middle of the piano.', ...own };
    const { picked } = state.items[state.at];
    return [list([first, ...book.filter((s) => s !== twin)].map((shape) => option({
      name: shape.name, why: shape.why, data: { shape: shape.name }, chosen: picked && book.some((s) => s.name === picked) ? picked === shape.name : shape === first,
    }, () => {
      state.items[state.at].picked = shape === first ? undefined : shape.name;
      perform([{ symbol, hands: shape }]);
    })))];
  };

  const next = () => {
    const symbol = chord();
    const after = state.items[state.at + 1]?.symbol;
    const group = (title, cls, found) => {
      if (!found.length) return [];
      return [el('h4', '', title), list(found.map(({ to, badge, why }) => option({
        name: prettySymbol(to), badge, why, data: { symbol: to }, chosen: state.heard === to, add: to === after ? undefined : () => putIn([], to),
      }, () => {
        state.heard = state.to = to;
        perform(wayTo([to]));
      })), cls)];
    };
    return [
      ...group('In this song', 'short', ui.song.value === TYPED ? [] : afterInSong(state.items.map((x) => x.symbol), symbol).map(({ symbol: to, times }) => ({ to, badge: times === 1 ? 'once' : `${times} times` }))),
      ...group('In pop songs', 'short', afterInPop(symbol, key()).map(({ symbol: to, share }) => ({ to, badge: `${share}%` }))),
      ...group('In jazz', '', afterInJazz(symbol, key()).map(({ symbol: to, why }) => ({ to, why }))),
      button('btn ci-other', 'Another chord', () => {
        putIn([], usual()[0]);
        open('picker');
      }),
    ];
  };

  /** Where the chosen chord may go when nothing follows it in the row. */
  const usual = () => {
    const symbol = chord();
    const goals = [state.items.length > 1 ? state.items[0].symbol : '', ...afterInPop(symbol, key()).slice(0, 4).map((x) => x.symbol), ...afterInJazz(symbol, key()).map((x) => x.symbol)];
    return [...new Set(goals)].filter((x) => x && x !== symbol).slice(0, 5);
  };
  const passing = () => {
    const from = chord();
    const after = state.items[state.at + 1]?.symbol;
    const goals = after ? [after] : usual();
    if (after || !state.to || state.to === from) state.to = after ?? goals[0];
    else if (!goals.includes(state.to)) goals.unshift(state.to);
    const { to } = state;
    const top = [el('h4', 'ci-way', `Passing chords from ${prettySymbol(from)} to ${prettySymbol(to)}`)];
    if (!after) {
      const row = el('div', 'ci-goals');
      row.append(...goals.map((goal) => {
        const b = button('btn small', prettySymbol(goal), () => {
          state.to = goal;
          drawOptions();
          ui.options.querySelector(`.ci-goals [data-goal="${goal}"]`).focus({ preventScroll: true });
          perform(wayTo([goal]));
        });
        b.dataset.goal = goal;
        b.dataset.sounds = '';
        b.setAttribute('aria-pressed', String(goal === to));
        return b;
      }));
      top.push(row);
    }
    const tune = state.items[state.at].tune;
    const ideas = passingChords(from, to, key()).map((idea) => ({ ...idea, fits: after ? fitsTune(idea.chords, tune) : null }));
    ideas.sort((a, b) => Number(a.fits === false) - Number(b.fits === false));
    return [...top, list(ideas.map(({ chords, style, why, fits }) => {
      const li = option({
        name: chords.map(prettySymbol).join(' '), badge: STYLES[style], why, data: { chords: chords.join(' ') }, chosen: state.heard === chords.join(' '), add: () => putIn(chords, to),
      }, () => {
        state.heard = chords.join(' ');
        perform(wayTo([...chords, to]));
      });
      if (fits !== null) li.firstChild.append(el('small', `ci-tune ${fits ? 'fits' : 'rubs'}`, fits ? 'Goes with the tune.' : 'Rubs against the tune here.'));
      return li;
    }))];
  };

  const drawOptions = () => {
    ui.views.querySelector(`[value="${state.view}"]`).checked = true;
    ui.options.dataset.view = state.view;
    ui.options.replaceChildren(...{ voicings, next, passing }[state.view]());
  };
  const look = (view) => {
    state.view = view;
    drawOptions();
  };
  /** One of the chords of the row. */
  const choose = (i) => {
    quiet();
    Object.assign(state, { at: i, to: '', heard: '' });
    ui.key.options[0].textContent = `Key: ${keyName(found())}`;
    drawLine();
    if (state.open === 'picker') drawPicker();
    drawOptions();
    rest();
  };

  // --- Changing the row --------------------------------------------------------------
  const own = () => ui.song.value === TYPED;
  const keep = () => state.before.push({ items: state.items.map((x) => ({ ...x })), at: state.at });
  const changed = (text, at) => {
    if (own()) ui.input.value = state.items.map((x) => x.symbol).join(' ');
    problem('');
    ui.saidLine.hidden = false;
    ui.undo.disabled = !state.before.length;
    ui.said.textContent = text;
    choose(at);
    if (ui.line.getBoundingClientRect().top < 0) ui.line.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' }); // to see where it went
  };
  /** Chords between the chosen one and the next, and the next as well when it is not there yet. @param {string[]} chords @param {string} to */
  const putIn = (chords, to) => {
    const { at } = state;
    const follows = state.items[at + 1]?.symbol === to && chords.length > 0;
    const way = wayTo([...chords, to]);
    keep();
    const more = [...chords.map((symbol) => ({ symbol, added: true })), ...(follows ? [] : [{ symbol: to }])];
    state.items[at] = { ...state.items[at], tune: [] }; // the time of this chord is shared now
    state.items.splice(at + 1, 0, ...more);
    changed(`${more.map((x) => prettySymbol(x.symbol)).join(' ')}: now in your chords.`, at + chords.length + 1);
    perform(way);
  };
  ui.undo.addEventListener('click', () => {
    const { items, at } = state.before.pop();
    state.items = items;
    changed('As it was before.', at);
  });
  ui.remove.addEventListener('click', () => {
    keep();
    const [gone] = state.items.splice(state.at, 1);
    open('');
    changed(`${prettySymbol(gone.symbol)}: taken out.`, Math.max(0, state.at - 1));
  });

  /** Lay something over the options: '', 'picker' or 'type'. */
  const open = (what) => {
    state.open = what;
    ui.picker.hidden = what !== 'picker';
    ui.form.hidden = what !== 'type';
    ui.views.hidden = ui.options.hidden = ui.more.hidden = Boolean(what);
    ui.change.setAttribute('aria-expanded', String(what === 'picker'));
    ui.change.textContent = what === 'picker' ? 'Done' : 'Change';
    ui.line.querySelector('.ci-type')?.setAttribute('aria-expanded', String(what === 'type'));
    if (what === 'picker') drawPicker();
  };
  /** Any chord, by its root and its kind. */
  const drawPicker = () => {
    const { root: at, quality } = parseSymbol(chord());
    const name = spellRoot(at, key());
    const pick = (symbol, group) => {
      if (symbol !== chord()) {
        keep();
        state.items[state.at] = { symbol, added: state.items[state.at].added };
        changed('', state.at);
        ui.saidLine.hidden = true;
      }
      group.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      perform([{ symbol, hands: hands()[state.at] }]);
    };
    const keyFor = (symbol, text, on, group) => {
      const b = button('btn small', text, () => pick(symbol, group));
      b.dataset.symbol = symbol;
      b.dataset.sounds = '';
      b.setAttribute('aria-pressed', String(on));
      return b;
    };
    ui.roots.replaceChildren(...Array.from({ length: 12 }, (_, p) => {
      const to = p === at ? name : spellRoot(p, key());
      return keyFor(to + quality, prettySymbol(to), p === at, ui.roots);
    }));
    ui.kinds.replaceChildren(...KINDS.map((kind) => keyFor(name + kind, prettySymbol(name + kind), kind === quality, ui.kinds)));
    ui.remove.hidden = state.items.length < 2;
  };
  ui.change.addEventListener('click', () => {
    open(state.open === 'picker' ? '' : 'picker');
    if (!state.open && state.before.length) ui.saidLine.hidden = false;
  });

  // --- What is asked -----------------------------------------------------------------
  /** @param {Item[]} items @param {import('../music/theory.js').Key|null} [own] */
  const take = (items, own = null, at = 0) => {
    if (!items.length) return false;
    Object.assign(state, { items, key: own, before: [] });
    ui.saidLine.hidden = true;
    choose(Math.min(at, items.length - 1));
    return true;
  };
  const problem = (text) => {
    ui.problem.textContent = text;
    ui.problem.hidden = !text;
  };
  const read = () => {
    const { chords, unknown } = readChords(ui.input.value);
    problem(unknown.length ? `I don't know ${unknown.slice(0, 5).join(', ')}.${chords.length ? ' I left it out.' : ' Try something like C, Am or G7.'}` : chords.length ? '' : 'Type at least one chord, like C.');
    ui.input.setAttribute('aria-invalid', String(!chords.length || unknown.length > 0));
    const row = chords.map((c) => c.symbol);
    take(row.filter((x, i) => parseSymbol(x) && x !== row[i - 1]).map((symbol) => ({ symbol })));
    return chords.length > 0 && !unknown.length;
  };
  ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    asked++;
    ui.input.blur(); // puts the phone's keyboard away
    if (read()) open('');
  });
  ui.views.addEventListener('change', (e) => look(/** @type {HTMLInputElement} */ (e.target).value));

  ui.key.add(new Option('Find it for me', ''));
  for (const mode of ['major', 'minor']) for (let tonic = 0; tonic < 12; tonic++) ui.key.add(new Option(keyName({ tonic, mode }), `${tonic} ${mode}`));
  ui.key.addEventListener('change', () => choose(state.at));

  const drawSongs = () => {
    const chosen = there?.song && ui.song.value === there.song ? OPEN : ui.song.value; // a kept sheet that has been opened
    ui.song.replaceChildren(
      new Option('My own chords', TYPED),
      ...(there ? [new Option(there.title || 'Your recording', OPEN)] : []),
      ...cards.filter((card) => card.id !== there?.song).map((card) => new Option(card.name || 'Your recording', card.id)),
    );
    ui.song.value = [...ui.song.options].some((o) => o.value === chosen) ? chosen : TYPED;
  };
  const back = () => {
    const { mine } = state;
    state.mine = null;
    ui.song.value = TYPED;
    drawn = [];
    if (mine) take(mine.items, null, mine.at);
    else read();
  };
  const chooseSong = async (id, at = 0) => {
    const run = ++asked;
    open('');
    problem('');
    ui.key.value = '';
    if (id === TYPED) return back();
    state.mine ??= { items: state.items, at: state.at };
    const show = (song) => take(lineOf(song), song.key, at) || (problem('No chords were heard in this song.'), back());
    if (id === OPEN) return there && show(there);
    try {
      const { arr, by } = await library.open(id);
      if (run === asked) show(transpose(arr, by)); // in the key it was left in
    } catch {
      if (run !== asked) return;
      back();
      ui.saidLine.hidden = false;
      ui.undo.disabled = true;
      ui.said.textContent = "This sheet can't be opened now. Check your connection.";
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
    if (was || ui.song.value === OPEN) chooseSong(there ? OPEN : TYPED);
  });
  // "Passing chords", over there.
  window.addEventListener('chords:show', (e) => {
    if (!there) return;
    ui.song.value = OPEN;
    const { at } = /** @type {CustomEvent} */ (e).detail;
    state.view = 'passing';
    // The place in the line, where a chord that is held counts once.
    chooseSong(OPEN, Math.max(0, lineOf({ chords: there.chords.slice(0, at + 1) }).length - 1));
  });
  ui.play.addEventListener('click', playRow);
  // To the other tabs (the links themselves open them). A bar for each chord, shared with those that were put in after it.
  ui.band.addEventListener('click', () => {
    const text = state.items.reduce((all, { symbol, added }, i) => all + (i ? (added ? ' ' : ' | ') : '') + symbol, '');
    window.dispatchEvent(new CustomEvent('band:chords', { detail: { text } }));
  });
  ui.jazzier.addEventListener('click', () => window.dispatchEvent(new CustomEvent('jazzier:chords', { detail: { chords: state.items.map((x) => x.symbol), key: key() } })));
  window.addEventListener('hashchange', () => {
    if (!state.timers.length) return;
    quiet();
    rest();
  });

  drawSongs();
  open('');
  read();
  root.dataset.ready = 'true';
}
