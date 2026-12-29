// Band tab (browser): chords in, a small jazz band out. Hear it, switch players
// off and play along, take the full score with you.
import { arrangeBand, arrangeRounds, layOut, PLAYERS, STYLES } from '../band/parts.js';
import { readBars } from '../band/read-bars.js';
import { createBand } from '../band/player.js';
import { bandToMidi, bandToMusicXML } from '../band/score.js';
import { DIVISIONS } from '../export/engrave.js';
import { keyOfChords } from '../music/jazzier.js';
import { prettySymbol } from '../music/theory.js';
import { createScore } from './score.js';

const MIN_BPM = 40;
const MAX_BPM = 240;
const DRAW_MS = 250; // the score follows once the changes stop
const DRAW_AHEAD = 0.5; // s of music kept ready while the score is drawn, plus twice what the last one took
const VOLUME = 0.8;
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** @param {HTMLElement} root the #band section */
export function initBand(root) {
  const $ = (id) => /** @type {any} */ (root.querySelector(`#${id}`));
  const ui = {
    form: $('bd-form'), input: $('bd-input'), problem: $('bd-problem'), styles: $('bd-styles'), each: $('bd-each'), eachField: $('bd-each-field'),
    tempo: $('bd-tempo'), players: $('bd-players'), lead: $('bd-lead'), leadField: $('bd-lead-field'), result: $('bd-result'), play: $('bd-play'),
    loop: $('bd-loop'), count: $('bd-count'), again: $('bd-again'), status: $('bd-status'), bars: $('bd-bars'), more: $('bd-more'), print: $('bd-print'),
  };
  const state = {
    /** chords sent from the Transcribe tab with their places and the melody */ sent: null,
    song: null, /** the name of the sheet */ title: '', /** as written */ parts: null, /** as played, with or without another round */ rounds: null, /** the typed chords it was made from */ typed: '', style: STYLES[0], seed: 1, bpm: STYLES[0].bpm, /** the tempo was set by hand */ ownTempo: false,
    off: new Set(['strings']), volume: Object.fromEntries(PLAYERS.map((p) => [p.id, VOLUME])),
    timer: 0, /** the drawn score is out of date */ dirty: true, /** s the last drawing took */ drawing: 0, /** the bar that sounds */ bar: -1, /** the bar playing began at */ from: 0, loading: false,
  };
  const swing = () => state.style.swing;
  const heard = () => Object.fromEntries(Object.entries(state.parts).filter(([id]) => !state.off.has(id)));
  const score = createScore($('bd-score'), { xml: $('bd-dl-xml'), midi: $('bd-dl-midi'), pdf: $('bd-dl-pdf'), name: $('bd-name') }, {
    onName: (name) => { state.title = name; },
    toXml: (parts, meta) => bandToMusicXML(state.song, parts, { ...meta, swing: swing() }),
    toMid: (parts) => bandToMidi(state.song, parts, { swing: swing() }),
    names: true,
  });

  // --- Playing -----------------------------------------------------------------
  const showPlaying = () => {
    ui.play.textContent = state.loading ? 'Loading the band…' : band.playing ? '\u25A0 Stop' : '\u25B6 Play the band';
  };
  const inView = (e) => {
    const { top, bottom } = e.getBoundingClientRect();
    return top >= 0 && bottom <= window.innerHeight;
  };
  const light = (bar) => {
    if (bar === state.bar) return;
    // Follow the bars only for someone who is looking at them.
    const before = ui.bars.children[state.bar];
    const follow = !before || inView(before);
    state.bar = bar;
    ui.bars.style.setProperty('--lasts', `${(state.song.per * 60) / state.bpm}s`);
    ui.bars.querySelectorAll('.bd-bar').forEach((b, i) => b.classList.toggle('sounding', i === bar));
    const now = ui.bars.children[bar];
    if (now && follow && !inView(now)) now.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
  };
  const band = createBand({
    onBeat: (beat) => light(Math.floor(beat / state.song.per)),
    onEnd: () => {
      light(-1);
      showPlaying();
    },
  });
  const quiet = () => {
    state.loading = false;
    band.stop();
    light(-1);
    showPlaying();
  };
  const start = async (from = 0, countIn = 0) => {
    if (!state.song) return;
    ui.status.textContent = '';
    state.loading = true;
    state.from = Math.floor(from / state.song.per);
    showPlaying();
    try {
      // All parts, so a player can be switched on while the band plays.
      const { song } = state;
      const on = await band.play(state.rounds, { bpm: state.bpm, beats: song.total / DIVISIONS, swing: swing(), loop: ui.loop.checked, from, countIn });
      if (!on) return;
    } catch {
      ui.status.textContent = "Couldn't load the instruments. Check your connection and try again.";
    }
    state.loading = false;
    showPlaying();
  };
  const countIn = () => (ui.count.checked ? state.song.per : 0);
  ui.play.addEventListener('click', () => {
    if (band.playing || state.loading) return quiet();
    if (!state.sent && ui.input.value !== state.typed) compose(); // chords typed since the last time
    if (state.song) start(0, countIn());
  });
  ui.loop.addEventListener('change', () => band.set({ loop: ui.loop.checked }));

  // --- The chart -----------------------------------------------------------------
  const drawBars = () => {
    const { chords, total, per } = state.song;
    const bar = per * DIVISIONS;
    const items = [];
    for (let lo = 0; lo < total; lo += bar) {
      const n = lo / bar;
      const here = chords.filter((c) => c.start < lo + bar && c.start + c.len > lo);
      const b = el('button', 'bd-bar');
      b.type = 'button';
      b.setAttribute('aria-label', `Play from bar ${n + 1}`);
      for (const c of here) {
        const begins = Math.max(lo, c.start);
        const name = el('span', c.start < lo ? 'held' : '', prettySymbol(c.symbol));
        name.style.flexGrow = String((Math.min(lo + bar, c.start + c.len) - begins) / DIVISIONS);
        b.append(name);
      }
      b.addEventListener('click', () => start(n * per));
      const li = el('li');
      li.append(b);
      items.push(li);
    }
    ui.bars.replaceChildren(...items);
    state.bar = -1;
  };

  // --- The score -----------------------------------------------------------------
  /** Draw it now, if its panel is open; the downloads are always fresh. */
  const paint = async () => {
    clearTimeout(state.timer);
    if (!state.song) return;
    const parts = heard();
    ui.print.disabled = false;
    state.dirty = !ui.more.open;
    if (state.dirty) return void score.write(parts, state.title);
    const began = performance.now();
    band.getAhead(DRAW_AHEAD + 2 * state.drawing);
    try {
      await score.render(parts, state.title);
      state.drawing = (performance.now() - began) / 1000;
    } catch {
      ui.status.textContent = "Couldn't draw the score. The downloads still work.";
    }
  };
  const drawScore = () => {
    clearTimeout(state.timer);
    state.timer = setTimeout(paint, DRAW_MS);
  };
  ui.more.addEventListener('toggle', () => ui.more.open && state.dirty && drawScore());
  ui.print.addEventListener('click', async () => {
    ui.more.open = true;
    if (state.dirty) await paint();
    window.print();
  });

  // --- Arranging -----------------------------------------------------------------
  /** Write the parts again; a band that plays goes on with the new ones. */
  const arrange = () => {
    const going = band.playing || state.loading;
    const counting = state.bar < 0;
    const was = counting ? state.from : state.bar;
    quiet();
    ui.result.hidden = !state.song;
    if (!state.song) return score.clear();
    state.song.bpm = state.bpm;
    const how = { style: state.style.id, seed: state.seed, lead: ui.lead.value };
    state.parts = arrangeBand(state.song, how);
    state.rounds = arrangeRounds(state.song, how);
    drawBars();
    drawScore();
    const { per, total } = state.song;
    if (going) start(was * per * DIVISIONS < total ? was * per : 0, counting ? countIn() : 0);
  };

  const setTempo = (bpm) => {
    state.bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));
    ui.tempo.value = String(state.bpm);
    if (state.song) state.song.bpm = state.bpm;
    band.set({ bpm: state.bpm });
  };

  const compose = () => {
    const { per } = state.style;
    const sent = state.sent;
    state.typed = ui.input.value;
    if (sent) state.song = { ...sent.song };
    else {
      const { bars, unknown, chords, barred, slashed } = readBars(ui.input.value);
      ui.eachField.hidden = barred || slashed;
      const names = unknown.slice(0, 5).join(', ');
      ui.problem.textContent = unknown.length
        ? `I don't know ${names}${unknown.length > 5 ? ' and others' : ''}.${chords.length ? ' I left it out.' : ' Try something like C, Am or G7.'}`
        : !chords.length ? 'Type at least one chord, like C.'
          : barred && bars.some((b) => b.length > per) ? `A bar has room for ${per} chords. The rest went into a bar of its own.` : '';
      ui.input.setAttribute('aria-invalid', String(!chords.length || unknown.length > 0));
      const each = slashed ? 1 : { bar: per, half: per === 3 ? 3 : 2, two: 2 * per }[ui.each.value];
      state.song = chords.length ? { ...layOut(bars, per, barred ? undefined : each), per, key: keyOfChords(chords), bpm: state.bpm } : null;
    }
    ui.problem.hidden = sent || !ui.problem.textContent;
    if (sent) ui.eachField.hidden = true;
    ui.leadField.hidden = !state.song?.melody?.length;
    // A song keeps its own metre.
    for (const input of ui.styles.querySelectorAll('input')) input.disabled = Boolean(sent) && STYLES.find((s) => s.id === input.value).per !== sent.song.per;
    arrange();
  };

  const pickStyle = (style) => {
    state.style = style;
    ui.styles.querySelector(`[value="${style.id}"]`).checked = true;
    if (!state.ownTempo) setTempo(style.bpm);
  };

  // --- Options -------------------------------------------------------------------
  for (const style of STYLES) {
    const label = el('label');
    const radio = el('input', 'visually-hidden');
    radio.type = 'radio';
    radio.name = 'bd-style';
    radio.value = style.id;
    radio.addEventListener('change', () => {
      pickStyle(style);
      compose();
    });
    label.append(radio, el('span', '', style.name));
    ui.styles.append(label);
  }
  for (const { id, name } of PLAYERS) {
    const row = el('li', 'bd-player');
    const label = el('label', 'jz-check');
    const on = el('input');
    on.type = 'checkbox';
    on.value = id;
    on.checked = !state.off.has(id);
    label.append(on, el('span', '', name));
    const volume = el('input', 'bd-volume');
    volume.type = 'range';
    volume.min = '0';
    volume.max = '1';
    volume.step = '0.05';
    volume.value = String(VOLUME);
    volume.setAttribute('aria-label', `${name} volume`);
    const apply = () => {
      volume.disabled = !on.checked;
      band.setVolume(id, on.checked ? state.volume[id] : 0);
    };
    on.addEventListener('change', () => {
      if (on.checked) state.off.delete(id);
      else state.off.add(id);
      apply();
      drawScore();
    });
    volume.addEventListener('input', () => {
      state.volume[id] = Number(volume.value);
      apply();
    });
    apply();
    row.append(label, volume);
    ui.players.append(row);
  }
  ui.tempo.addEventListener('change', () => {
    state.ownTempo = ui.tempo.value !== '';
    setTempo(Number(ui.tempo.value) || state.style.bpm);
    drawScore();
  });
  ui.each.addEventListener('change', compose);
  ui.lead.addEventListener('change', arrange);
  ui.again.addEventListener('click', () => {
    state.seed++;
    arrange();
  });
  ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    compose();
  });
  ui.input.addEventListener('input', () => {
    if (!ui.input.value.trim()) state.title = ''; // room for another song
    if (!state.sent) return;
    // Edited chords are a new song: the melody no longer fits.
    state.sent = null;
    state.ownTempo = false;
  });

  // --- Chords from the other tabs --------------------------------------------------
  window.addEventListener('band:chords', (e) => {
    const { text, song } = /** @type {CustomEvent} */ (e).detail;
    ui.input.value = text;
    state.sent = song ? { song } : null;
    state.title = song?.title ?? '';
    state.ownTempo = Boolean(song);
    if (song) {
      setTempo(song.bpm);
      pickStyle(song.per === 3 ? STYLES.find((s) => s.per === 3) : STYLES.find((s) => s.id === (song.bpm < 90 ? 'ballad' : 'swing')));
    }
    compose();
  });
  window.addEventListener('hashchange', () => {
    if (band.playing || state.loading) quiet();
  });

  pickStyle(state.style);
  showPlaying();
  compose();
  root.dataset.ready = 'true';
}
