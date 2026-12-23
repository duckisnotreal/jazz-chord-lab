// Transcribe tab (browser): listen to a shared tab or an uploaded file, show
// the current jazz chord and its notes live, then write a checked two-hand
// piano score with downloads and print.
import { canCaptureTabAudio, describeCaptureFailure, openAndCapture, retryUrl } from '../input/capture.js';
import { decodeFile } from '../input/file.js';
import { BP_SR, detectNotes, toBasicPitchRate } from '../audio/detect.js';
import { estimateTuning } from '../analysis/chroma.js';
import { createPcmBuffer, createResampler } from '../audio/pcm-buffer.js';
import { piano } from '../audio/piano.js';
import { loadScript } from '../audio/load-script.js';
import { tapTempo } from '../analysis/tempo.js';
import { currentChord, withMemory } from '../analysis/live.js';
import { estimateKey } from '../music/key.js';
import { noteName, prettySymbol } from '../music/theory.js';
import { createKeyboard } from './keyboard.js';
import { createScore } from './score.js';
import { createVoicingPanel } from './voicing-panel.js';
import { arrangeAndCheck } from './arrange-client.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */
/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const LIVE_HOP = 2; // s of new audio between live analyses
const LIVE_WINDOW = 4; // s analysed each time (the newest)
const LIVE_MEMORY = 2; // s of earlier notes that help to name the chord
const LIVE_TUNE = 20; // s of audio that tell how the piano is tuned
const LIVE_NOW = 2; // s; a chord that ended longer ago than this is not the current one
const LIVE_KEEP = 200; // notes looked back at
const SPLIT_LOW = 48; // C3
const SPLIT_HIGH = 72; // C5
const DEFAULT_SPLIT = 60;
const TAP_RESET_MS = 2000;
const TAP_SETTLE_MS = 800;
const MIN_BPM = 40;
const MAX_BPM = 240;

const overlaps = (x, a, b) => Math.min(x.end, b) > Math.max(x.start, a);
const fmtTime = (t) => {
  const s = Math.round(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const nextFrame = () => new Promise((r) => setTimeout(r, 0));

/** Text with **bold** parts as DOM nodes. */
function richText(text) {
  return text.split(/\*\*(.+?)\*\*/).map((part, i) => {
    if (i % 2 === 0) return document.createTextNode(part);
    const b = document.createElement('strong');
    b.textContent = part;
    return b;
  });
}

/** A link with https:// added when the scheme is missing; '' stays ''; null when invalid. */
export function normalizeUrl(raw) {
  const text = raw.trim();
  if (!text) return '';
  if (/\s/.test(text)) return null; // some browsers would accept 'https://not a link'
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    const web = url.protocol === 'https:' || url.protocol === 'http:';
    return web && (url.hostname.includes('.') || url.hostname === 'localhost') ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Chord chart entries: spans with a chord, neighbours with the same symbol
 * joined into one entry (unsure if any part is). Spans with no chord split
 * entries. The spans are not changed.
 * @param {ChordSpan[]} spans
 * @returns {ChordSpan[]}
 */
export function chartEntries(spans) {
  const out = [];
  let cur = null;
  for (const s of spans) {
    if (!s.chord.symbol) {
      cur = null;
    } else if (cur && cur.chord.symbol === s.chord.symbol) {
      cur.end = s.end;
      cur.notes = [...cur.notes, ...s.notes];
      cur.unsure = cur.unsure || s.unsure;
    } else {
      cur = { ...s, notes: [...s.notes], unsure: Boolean(s.unsure) };
      out.push(cur);
    }
  }
  return out;
}

/** @param {HTMLElement} root the #transcribe section */
export function initTranscribe(root) {
  const $ = (id) => /** @type {any} */ (root.querySelector(`#${id}`));
  const ui = {
    form: $('tx-listen-form'), link: $('tx-link'), listen: $('tx-listen'), stop: $('tx-stop'),
    steps: $('tx-steps'), unsupported: $('tx-unsupported'), file: $('tx-file'),
    status: $('tx-status'), statusText: $('tx-status-text'), progress: $('tx-progress'), retry: $('tx-retry'),
    now: $('tx-now'), nowSymbol: $('tx-now-symbol'), nowBadge: $('tx-now-badge'), nowNotes: $('tx-now-notes'),
    empty: $('tx-empty'), audio: $('tx-audio'), chart: $('tx-chart'),
    tempo: $('tx-tempo'), tap: $('tx-tap'), split: $('tx-split'), print: $('tx-print'),
    unsureNote: $('tx-unsure-note'), jazzier: $('tx-jazzier'),
  };

  // Load Tone.js now (no gesture needed) so the first click plays at once.
  loadScript(new URL('../../vendor/Tone.js', import.meta.url)).catch(() => {});
  const play = (midis) => piano.playChord(midis).catch(() => {});

  const keyboard = createKeyboard($('tx-keyboard'), { onTap: (midi) => play([midi]) });
  const score = createScore($('tx-score'), { xml: $('tx-dl-xml'), midi: $('tx-dl-midi') });
  const panel = createVoicingPanel($('tx-voicings'), { onPlay: play });

  for (let m = SPLIT_LOW; m <= SPLIT_HIGH; m++) {
    const opt = new Option(m === 60 ? 'C4 (middle C)' : noteName(m), String(m), m === DEFAULT_SPLIT, m === DEFAULT_SPLIT);
    ui.split.add(opt);
  }

  const state = {
    /** @type {{stop:()=>void}|null} */ capture: null,
    /** captured audio at BP_SR */ pcm: createPcmBuffer(), resampler: null,
    captured: 0, liveBusy: false, liveDone: 0, liveNotes: [], liveChart: [],
    runId: 0, arrangeId: 0,
    /** @type {{notes:Note[], src:{pcm:Float32Array, sr:number}, title:string}|null} */ cache: null,
    /** @type {Arrangement|null} */ arr: null, /** @type {ChordSpan[]} */ entries: [],
    /** @type {ChordSpan|null} */ heroSpan: null, selected: null,
    fileMode: false, audioUrl: '', rafId: 0, retry: null,
    split: DEFAULT_SPLIT, bpm: /** @type {number|undefined} */ (undefined), taps: [], tapTimer: 0,
  };

  // --- Status line ---------------------------------------------------------
  const setStatus = (text, { progress = null, retry = null, error = false } = {}) => {
    ui.status.hidden = !text;
    ui.status.classList.toggle('error', error);
    ui.statusText.replaceChildren(...richText(text || ''));
    ui.progress.hidden = progress === null;
    if (progress !== null) ui.progress.value = Math.round(progress);
    state.retry = retry;
    ui.retry.hidden = !retry;
  };
  ui.retry.addEventListener('click', () => state.retry?.());

  // --- Hero, chart, panel ---------------------------------------------------
  const key = () => state.arr?.key ?? (state.liveNotes.length ? estimateKey(state.liveNotes) : undefined);

  const setHero = (span, { showNotes = true } = {}) => {
    state.heroSpan = span;
    const symbol = span?.chord.symbol ?? '';
    ui.nowSymbol.textContent = symbol ? prettySymbol(symbol) : state.capture ? 'Listening' : 'Ready';
    ui.nowBadge.hidden = !(symbol && span.unsure);
    ui.now.disabled = !symbol;
    const notes = span ? span.notes.filter((x) => overlaps(x, span.start, span.end)) : [];
    const names = [...new Set(notes.map((x) => x.midi))].sort((a, b) => a - b).map((m) => prettySymbol(noteName(m, key(), span?.chord)));
    if (span) ui.nowNotes.textContent = names.length ? names.join('\u2002') : '';
    if (showNotes) keyboard.highlight(notes);
  };

  const showEmpty = (on) => {
    ui.empty.hidden = !on;
  };

  const markSelected = () => {
    for (const b of ui.chart.querySelectorAll('.chart-chord')) {
      if (b._span === state.selected) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
  };

  const selectSpan = (span) => {
    state.selected = span;
    panel.show(span, key());
    markSelected();
    if (span && state.fileMode && !ui.audio.hidden) {
      ui.audio.currentTime = Math.min(span.start + 0.02, (span.start + span.end) / 2);
      followAudio();
    }
  };

  /** @param {ChordSpan[]} spans chart entries (each with a chord) */
  const renderChart = (spans) => {
    const items = spans.map((s) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chart-chord';
      b.dataset.symbol = s.chord.symbol;
      b.dataset.unsure = String(Boolean(s.unsure));
      b._span = s;
      const name = document.createElement('span');
      name.className = 'chart-symbol';
      name.textContent = prettySymbol(s.chord.symbol);
      const time = document.createElement('span');
      time.className = 'chart-time';
      time.textContent = fmtTime(s.start);
      b.append(name);
      if (s.unsure) {
        const badge = document.createElement('span');
        badge.className = 'badge unsure';
        badge.textContent = 'unsure';
        b.append(badge);
      }
      b.append(time);
      b.setAttribute('aria-label', `${prettySymbol(s.chord.symbol)}${s.unsure ? ', unsure' : ''}, at ${fmtTime(s.start)}`);
      b.addEventListener('click', () => selectSpan(s));
      li.append(b);
      return li;
    });
    ui.chart.replaceChildren(...items);
    ui.jazzier.hidden = !spans.length;
    markSelected();
    ui.chart.lastElementChild?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };

  // Hand the chart to the Jazzier tab (the link itself opens it).
  ui.jazzier.addEventListener('click', () => {
    const chords = [...ui.chart.querySelectorAll('.chart-chord')].map((b) => b.dataset.symbol);
    window.dispatchEvent(new CustomEvent('jazzier:chords', { detail: { chords, key: key() } }));
  });

  ui.now.addEventListener('click', () => state.heroSpan && selectSpan(state.heroSpan));

  // --- Reset between sessions -------------------------------------------------
  const resetResults = () => {
    state.runId++;
    state.arrangeId++;
    state.cache = null;
    state.arr = null;
    state.entries = [];
    state.selected = null;
    state.liveNotes = [];
    state.liveChart = [];
    renderChart([]);
    panel.show(null);
    score.clear();
    ui.print.disabled = true;
    ui.unsureNote.hidden = true;
    showEmpty(false);
    setHero(null);
    ui.nowNotes.textContent = '';
  };

  const stopAudio = () => {
    cancelAnimationFrame(state.rafId);
    ui.audio.pause();
    ui.audio.hidden = true;
    ui.audio.removeAttribute('src');
    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
    state.audioUrl = '';
    state.fileMode = false;
  };

  // --- Full pipeline: detect -> arrange -> verify -> render ------------------
  let detecting = Promise.resolve(); // never two detections at once
  const exclusive = (fn) => {
    const run = detecting.then(fn, fn);
    detecting = run.catch(() => {});
    return run;
  };

  const rearrange = async () => {
    const cache = state.cache;
    if (!cache) return;
    const run = ++state.arrangeId;
    if (!cache.notes.length) {
      setStatus('');
      showEmpty(true);
      setHero(null);
      ui.nowNotes.textContent = '';
      return;
    }
    setStatus('Arranging', { progress: 85 });
    await nextFrame();
    let arr;
    try {
      arr = await arrangeAndCheck(cache.src, cache.notes, state.split, state.bpm, () => {
        if (run === state.arrangeId) setStatus('Checking against the recording', { progress: 90 });
      });
    } catch (err) {
      if (run === state.arrangeId) setStatus(`Couldn't arrange the score: ${err.message}`, { error: true, retry: rearrange });
      return;
    }
    if (run !== state.arrangeId) return;
    state.arr = arr;
    state.entries = chartEntries(arr.chords);
    ui.tempo.placeholder = `${Math.round(arr.bpm)} auto`;
    renderChart(state.entries);
    const first = state.fileMode ? (spanAt(ui.audio.currentTime) ?? state.entries[0]) : state.entries.at(-1);
    setHero(first ?? null);
    if (state.selected) {
      const t = state.selected.start;
      state.selected = state.entries.find((s) => s.start <= t + 1e-6 && t < s.end) ?? null;
      panel.show(state.selected, arr.key);
      markSelected();
    }
    setStatus('Writing the score', { progress: 96 });
    await nextFrame();
    try {
      const drawn = await score.render(arr, cache.title, () => run === state.arrangeId);
      if (!drawn) return;
    } catch (err) {
      if (run === state.arrangeId) setStatus(`Couldn't draw the score: ${err.message}`, { error: true, retry: rearrange });
      return;
    }
    if (run !== state.arrangeId) return;
    ui.print.disabled = false;
    ui.unsureNote.hidden = !arr.chords.some((c) => c.unsure);
    setStatus('');
  };

  const runPipeline = async (pcm, sr, title) => {
    const run = ++state.runId;
    state.arrangeId++;
    setStatus('Finding notes 0%', { progress: 0 });
    try {
      const pcm22 = await toBasicPitchRate(pcm, sr);
      const tune = estimateTuning(pcm22, BP_SR);
      const notes = await exclusive(() =>
        detectNotes(
          pcm22,
          (f) => {
            if (run === state.runId) setStatus(`Finding notes ${Math.round(f * 100)}%`, { progress: f * 80 });
          },
          { shouldStop: () => run !== state.runId, tune }, // a newer file or session takes over
        ),
      );
      if (run !== state.runId) return;
      state.cache = { notes, src: { pcm: pcm22, sr: BP_SR, tune }, title };
    } catch (err) {
      if (run === state.runId) {
        setStatus(`Couldn't analyse the recording: ${err.message}`, { error: true, retry: () => runPipeline(pcm, sr, title) });
      }
      return;
    }
    await rearrange();
  };

  // --- File mode ---------------------------------------------------------------
  const spanAt = (t) => state.entries.find((s) => s.start <= t && t < s.end) ?? null;

  const followAudio = () => {
    if (!state.arr || !state.cache) return;
    const t = ui.audio.currentTime;
    const span = spanAt(t);
    if (span !== state.heroSpan) setHero(span, { showNotes: false });
    keyboard.highlight(state.cache.notes.filter((x) => x.start <= t && t < x.end));
  };
  const loop = () => {
    followAudio();
    if (!ui.audio.paused && !ui.audio.ended) state.rafId = requestAnimationFrame(loop);
  };
  ui.audio.addEventListener('play', () => {
    cancelAnimationFrame(state.rafId);
    state.rafId = requestAnimationFrame(loop);
  });
  ui.audio.addEventListener('seeked', followAudio);

  ui.file.addEventListener('change', async () => {
    const file = ui.file.files?.[0];
    ui.file.value = '';
    if (!file) return;
    stopListening({ discard: true });
    stopAudio();
    resetResults();
    const run = state.runId;
    setStatus(`Reading ${file.name}\u2026`, { progress: 0 });
    let decoded;
    try {
      decoded = await decodeFile(file);
    } catch {
      if (run === state.runId) setStatus("Couldn't read that file. Try an MP3, WAV or MP4 file.", { error: true });
      return;
    }
    if (run !== state.runId) return;
    state.fileMode = true;
    state.audioUrl = URL.createObjectURL(file);
    ui.audio.src = state.audioUrl;
    ui.audio.hidden = false;
    await runPipeline(decoded.pcm, decoded.sr, file.name.replace(/\.[^.]+$/, ''));
  });

  // --- Live mode -----------------------------------------------------------------
  const liveStats = () => {
    if (!state.capture) return;
    const behind = Math.max(0, state.captured - state.liveDone);
    setStatus(`Listening \u00B7 analysing\u2026 ${behind.toFixed(1)} s behind`);
  };

  const runLive = async () => {
    const cap = state.capture;
    state.liveBusy = true;
    const end = state.captured;
    const start = Math.max(0, end - LIVE_WINDOW);
    try {
      const win = state.pcm.tail(Math.round((end - start) * BP_SR)).slice(); // a copy: the buffer keeps growing
      const tune = estimateTuning(state.pcm.tail(LIVE_TUNE * BP_SR), BP_SR);
      const found = await exclusive(() => detectNotes(win, undefined, { shouldStop: () => cap !== state.capture, tune }));
      if (cap !== state.capture) return;
      const notes = found.map((x) => ({ ...x, start: x.start + start, end: x.end + start }));
      const before = state.liveNotes.slice(-LIVE_KEEP);
      state.liveNotes.push(...notes.filter((x) => x.start >= state.liveDone - 0.05 || state.liveDone === 0));
      // The newest chord of the window, unless it stopped sounding a while ago.
      const cur = currentChord(withMemory(before, notes, start, start - LIVE_MEMORY), key(), state.split);
      const span = cur?.chord.symbol && cur.end > end - LIVE_NOW ? cur : null;
      showEmpty(!span && !state.liveChart.length);
      setHero(span);
      if (!span) ui.nowNotes.textContent = 'Listening\u2026';
      if (span) {
        const last = state.liveChart.at(-1);
        if (last && last.chord.symbol === span.chord.symbol) {
          last.notes.push(...span.notes.filter((x) => x.start >= last.end));
          last.end = Math.max(last.end, span.end);
        } else {
          state.liveChart.push({ ...span, start: Math.max(span.start, last?.end ?? 0), notes: [...span.notes] });
        }
        renderChart(state.liveChart);
      }
      state.liveDone = end;
    } catch {
      if (cap === state.capture) state.liveDone = end; // skip this window; the next one may work
    } finally {
      state.liveBusy = false;
    }
    if (cap === state.capture) {
      liveStats();
      // Behind? Jump to the newest window instead of queueing old ones.
      if (state.captured - state.liveDone >= LIVE_HOP) runLive();
    }
  };

  const onPcm = (chunk, sr) => {
    if (!state.capture) return;
    state.resampler ??= createResampler(sr, BP_SR);
    state.pcm.append(state.resampler.push(chunk));
    state.captured = state.pcm.length / BP_SR;
    liveStats();
    if (!state.liveBusy && state.captured - state.liveDone >= LIVE_HOP) runLive();
  };

  const setListening = (on) => {
    ui.listen.hidden = on;
    ui.stop.hidden = !on;
    ui.link.disabled = on;
    root.classList.toggle('listening', on);
  };

  function stopListening({ discard = false } = {}) {
    const cap = state.capture;
    if (!cap) return;
    state.capture = null;
    cap.stop();
    setListening(false);
    if (state.resampler) state.pcm.append(state.resampler.flush());
    state.resampler = null;
    const pcm = state.pcm.take();
    if (discard) return;
    state.arr = null;
    if (!pcm.length) {
      state.cache = { notes: [], src: { pcm, sr: BP_SR }, title: '' };
      rearrange();
      return;
    }
    runPipeline(pcm, BP_SR, '');
  }

  // Must run inside the click: openAndCapture opens the tab before awaiting.
  const startListening = (url) => {
    stopAudio();
    resetResults();
    state.captured = 0;
    state.liveDone = 0;
    const run = state.runId;
    ui.listen.disabled = true; // one share box at a time
    const pending = openAndCapture(url, onPcm);
    setStatus("Pick the video's tab in Chrome's box and switch on **Also share tab audio**.");
    pending.then(
      (cap) => {
        ui.listen.disabled = false;
        if (run !== state.runId) return cap.stop(); // a file was picked meanwhile
        state.capture = cap;
        setListening(true);
        setHero(null);
        ui.nowNotes.textContent = 'Listening\u2026';
        liveStats();
        cap.ended.then(() => {
          if (state.capture === cap) stopListening(); // the user pressed "Stop sharing"
        });
      },
      (err) => {
        ui.listen.disabled = false;
        if (run !== state.runId) return;
        setStatus(describeCaptureFailure(err), { error: true, retry: () => startListening(retryUrl(err, url)) });
      },
    );
  };

  if (canCaptureTabAudio()) {
    ui.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const url = normalizeUrl(ui.link.value);
      if (url === null) {
        setStatus("That doesn't look like a link. Paste the video's address, e.g. https://www.youtube.com/watch?v=\u2026", { error: true });
        return;
      }
      startListening(url);
    });
    ui.stop.addEventListener('click', () => stopListening());
  } else {
    ui.form.hidden = true;
    ui.steps.hidden = true;
    ui.unsupported.hidden = false;
  }

  // --- Score controls -----------------------------------------------------------
  ui.split.addEventListener('change', () => {
    state.split = Number(ui.split.value);
    rearrange();
  });
  ui.tempo.addEventListener('change', () => {
    const v = Number(ui.tempo.value);
    state.bpm = ui.tempo.value && v >= MIN_BPM && v <= MAX_BPM ? v : undefined;
    if (!state.bpm) ui.tempo.value = '';
    rearrange();
  });
  ui.tap.addEventListener('click', () => {
    const now = performance.now();
    if (state.taps.length && now - state.taps.at(-1) > TAP_RESET_MS) state.taps = [];
    state.taps.push(now);
    const bpm = tapTempo(state.taps.map((t) => t / 1000));
    if (bpm >= MIN_BPM && bpm <= MAX_BPM) {
      state.bpm = Math.round(bpm);
      ui.tempo.value = String(state.bpm);
      clearTimeout(state.tapTimer);
      state.tapTimer = setTimeout(rearrange, TAP_SETTLE_MS);
    }
  });
  ui.print.addEventListener('click', () => window.print());
  root.dataset.ready = 'true';
  for (const a of [$('tx-dl-xml'), $('tx-dl-midi')]) {
    a.addEventListener('click', (e) => a.hasAttribute('href') || e.preventDefault());
  }
}
