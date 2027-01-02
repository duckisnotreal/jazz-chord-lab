// Transcribe tab (browser): listen to a shared tab or an uploaded file, show
// the current jazz chord and its notes live, then write a checked two-hand
// piano score with downloads and print.
import { canCaptureTabAudio, canUseMicrophone, describeCaptureFailure, describeMicFailure, openAndCapture, openMicrophone, retryUrl } from '../input/capture.js';
import { linkIn, sharedLink, youtubePlayer } from '../input/video.js';
import { decodeFile } from '../input/file.js';
import { clock } from './clock.js';
import { BP_SR, detectNotes, loadEngine, toBasicPitchRate } from '../audio/detect.js';
import { estimateTuning } from '../analysis/chroma.js';
import { createSingerCheck } from '../hear/singing.js';
import { singerNotes } from '../hear/sung-notes.js';
import { withoutRoomNoise } from '../clear/quiet.js';
import { withoutTune } from '../hear/tune-line.js';
import { canFollow, follow as followPiano, heardByBoth, hearBass, hearClosely, hearInPocket, hearSinger, isPhone, LIVE_SECONDS, onlyInstruments, timeFor, unsure, warmPocket, warmUp } from '../hear/ears.js';
import { createPcmBuffer, createResampler } from '../audio/pcm-buffer.js';
import { piano } from '../audio/piano.js';
import { tapTempo } from '../analysis/tempo.js';
import { currentChord, withMemory } from '../analysis/live.js';
import { estimateKey } from '../music/key.js';
import { keyAt } from '../music/key-changes.js';
import { noteName, prettySymbol, shortKey } from '../music/theory.js';
import { createKeyboard } from './keyboard.js';
import { createStrings } from './strings.js';
import { tappedBeats } from '../analysis/tapped.js';
import { createBarFix } from './bar-fix.js';
import { createTapAlong } from './tap-along.js';
import { createCompare } from './compare.js';
import { createListening } from './listening.js';
import { createPractice } from './practice.js';
import { createScore } from './score.js';
import { calm } from './motion.js';
import { createVoicingPanel } from './voicing-panel.js';
import { easyVersion } from '../arrange/easy.js';
import { moveKey, moveNotes, SHIFTS, transpose } from '../arrange/transpose.js';
import { arrangeAndCheck, networkReady, readLive } from './arrange-client.js';
import { download, within } from '../hear/download.js';
import { OPEN } from '../account/account.js';
import { newSongMark, songMark } from '../account/marks.js';
import { NO_LIBRARY } from '../library/library.js';
import { asKept } from '../library/pack.js';
import { initLibrary } from './library.js';
import { playedMidi, toMidi } from '../export/midi.js';
import { toMusicXML } from '../export/musicxml.js';
import { LINES, lineToMidi, lineToMusicXML } from '../export/line-sheet.js';
import { linePart, moveLine } from '../arrange/line-part.js';
import { songBelow } from './keys-below.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */
/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const FEW_NOTES = 8; // of a bass or a singer: then there is none

// The parts of others than the pianist, each on its own sheet.
const PARTS = {
  bass: {
    heading: 'Bass score',
    none: 'Nobody plays a bass in this recording.',
    failed: "The bass can't be heard this time. Check your connection and try again.",
    hear: hearBass,
    onFinding: (f) => [`Taking the bass out ${Math.round(f * 100)}%`, f * 70],
    onNotes: (f) => [`Writing down the bass ${Math.round(f * 100)}%`, 70 + f * 30],
  },
  singer: {
    heading: "Singer's melody",
    none: 'Nobody sings in this recording.',
    failed: "The singer can't be heard this time. Check your connection and try again.",
    hear: hearSinger,
    onFinding: (f) => [`Listening to the singer ${Math.round(f * 100)}%`, f * 100],
  },
};
const LIVE_HOP = 2; // s of new audio between live analyses
const LIVE_WINDOW = 4; // s analysed each time (the newest)
const LIVE_MEMORY = 2; // s of earlier notes that help to name the chord
const LIVE_TUNE = 20; // s of audio that tell how the piano is tuned
const QUIET = 0.003; // peaks under this are a silent room
const QUIET_SECONDS = 8; // of silence before we say that nothing is heard
const PATIENCE = 4000; // ms the piano ear may take to get ready before the quick one starts
const STUCK = 12_000; // ms without progress before a first version is made
const SOON = 90; // s: a sheet that takes longer than this gets a quick first version
const ALMOST = 12_000; // ms: worth waiting for before a first version is shown
const STARTS = 2000; // ms the pocket ear may take to start listening for that
const SLOW_LINE = 6000; // ms: when the small files take longer, the big one waits until the listening is over
const LOAD_AFTER = 1000; // ms after the page is there
const LIVE_PATIENCE = 8000; // ms for one live answer
const TOO_LONG = 40 * 60; // s: not worth waiting for
const TOO_LONG_PHONE = 20 * 60; // it has to stay in sight, and it gets warm
const LIVE_NOW = 2; // s; a chord that ended longer ago than this is not the current one
const LIVE_KEEP = 200; // notes looked back at
const LIVE_COUNTS = 20; // s of listening after which it counts as a song
const SHEET = 1; // the form of the sheets that are kept: older ones are written again from their notes
const EARS = ['quick', 'pocket', 'close']; // the best one last
const COUNTS_FROM = 10; // notes; a finished song with fewer, a cough or a test, is free
const SPLIT_LOW = 48; // C3
const SPLIT_HIGH = 72; // C5
const DEFAULT_SPLIT = 60;
const TAP_RESET_MS = 2000;
const TAP_SETTLE_MS = 800;
const MIN_BPM = 40;
const MAX_BPM = 240;

const overlaps = (x, a, b) => Math.min(x.end, b) > Math.max(x.start, a);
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

/**
 * @param {HTMLElement} root the #transcribe section
 * @param {typeof OPEN} account who may make a sheet (ui/account.js)
 * @param {any} library where the sheets are kept (library/library.js)
 */
export function initTranscribe(root, account = OPEN, library = NO_LIBRARY) {
  const $ = (id) => /** @type {any} */ (root.querySelector(`#${id}`));
  const ui = {
    form: $('tx-listen-form'), link: $('tx-link'), paste: $('tx-paste'), listen: $('tx-listen'), stop: $('tx-stop'),
    steps: $('tx-steps'), micSteps: $('tx-mic-steps'), player: $('tx-player'), playerHelp: $('tx-player-help'), file: $('tx-file'),
    status: $('tx-status'), statusText: $('tx-status-text'), progress: $('tx-progress'), retry: $('tx-retry'),
    now: $('tx-now'), nowSymbol: $('tx-now-symbol'), nowBadge: $('tx-now-badge'), nowNotes: $('tx-now-notes'),
    empty: $('tx-empty'), chart: $('tx-chart'), chartWrap: $('tx-chart-wrap'),
    record: $('tx-record'), songName: $('tx-song-name'), songLength: $('tx-song-length'), songEar: $('tx-song-ear'), songKept: $('tx-song-kept'), songNoise: $('tx-song-noise'), cancel: $('tx-cancel'), fresh: $('tx-new'), tools: $('tx-tools'), toolsOpen: $('tx-tools-open'),
    tempo: $('tx-tempo'), half: $('tx-half'), double: $('tx-double'), tap: $('tx-tap'), split: $('tx-split'), key: $('tx-key'), print: $('tx-print'),
    unsureNote: $('tx-unsure-note'), jazzier: $('tx-jazzier'), ideas: $('tx-ideas'), next: $('tx-next'), band: $('tx-band'),
  };

  const play = (midis) => piano.playChord(midis).catch(() => {});

  const keys = createKeyboard($('tx-keyboard'), { onTap: (midi) => play([midi]) });
  const strings = createStrings($('tx-strings'), $('tx-keyboard'));
  const keyboard = {
    /** The sheet knows the hand of its notes; what is only heard is split where the hands usually meet. */
    highlight(heard) {
      const split = state.arr?.split ?? DEFAULT_SPLIT;
      const notes = heard.map((n) => ({ ...n, cls: n.cls ?? (n.midi < split ? 'lh' : '') }));
      keys.highlight(notes);
      strings.highlight(notes);
    },
  };
  const score = createScore($('tx-score'), { xml: $('tx-dl-xml'), midi: $('tx-dl-midi'), played: $('tx-dl-played'), pdf: $('tx-dl-pdf'), name: $('tx-name') }, {
    toXml: (arr, meta) => (arr.part ? lineToMusicXML : toMusicXML)(arr, meta),
    toMid: (arr) => (arr.part ? lineToMidi : toMidi)(arr),
    toPlayed: () => (LINES[version()] ? playedMidi(heard(), [], LINES[version()]) : playedMidi(heard(), state.cache?.pedal)),
    covered: () => {
      const tops = [$('tx-compare'), root.querySelector('.tx-piano')].filter((e, i) => !e.hidden && (i === 0 || getComputedStyle(e).position === 'sticky')).map((e) => e.getBoundingClientRect().top);
      return Math.min(window.innerHeight, ...tops);
    },
    above: () => ui.chartWrap.offsetHeight, // the row of chords stays at the top
    onBar: (bar) => (practice.on ? practice.goTo(bar) : barFix.on ? barFix.pick(compare.startOf(bar)) : compare.playBar(bar)),
    onName: (name) => {
      state.cache.title = name;
      ui.songName.textContent = name;
      library.rename(state.cache.song, name);
    },
  });
  /** The chords of the sheet for the Chords tab, at one of them. */
  const showIdeas = (span) => {
    const at = state.arr ? state.arr.chords.findIndex((s) => s.end > (span?.start ?? 0) + 0.01) : 0;
    window.dispatchEvent(new CustomEvent('chords:show', { detail: { at: Math.max(0, at) } }));
  };
  const panel = createVoicingPanel($('tx-voicings'), { onPlay: play, onIdeas: showIdeas });

  for (let m = SPLIT_LOW; m <= SPLIT_HIGH; m++) {
    const opt = new Option(m === 60 ? 'C4 (middle C)' : noteName(m), String(m), m === DEFAULT_SPLIT, m === DEFAULT_SPLIT);
    ui.split.add(opt);
  }

  const state = {
    /** @type {{stop:()=>void}|null} */ capture: null,
    /** captured audio at BP_SR */ pcm: createPcmBuffer(), resampler: null,
    /** the mark of the song that is listened to live */ song: '', counted: false,
    captured: 0, /** listening through the microphone, not to a tab */ mic: false, /** when music was last heard */ loudAt: 0, liveBusy: false, liveDone: 0, liveHop: LIVE_HOP, closeEar: true, /** who follows the music, and its part of the chart */ follower: { ear: '', session: 0, chart: [] }, /** @type {ChordSpan[]} what was heard before that */ earlyChart: [], liveNotes: [], liveChart: [],
    runId: 0, arrangeId: 0, /** the run whose arrangement is on its way */ arranging: 0, /** the quick ear is loaded */ ready: false, slowLine: false, /** something was worked out in this session */ following: false,
    /** @type {{notes:Note[], src:{pcm:Float32Array, sr:number}, title:string, song:string, seconds:number, owner:string, before?:string, cleaned?:any}|null} song: its mark; owner: whose it is; before: which ear wrote the sheet of an earlier time */ cache: null,
    /** @type {Arrangement|null} the song in the key that was chosen */ arr: null, /** @type {Arrangement|null} the same in its own key */ own: null, /** semitones from there to the chosen one */ by: 0, /** the arrangement that is in "My sheets" */ kept: null, /** the visitor has changed the sheet */ byHand: false, /** @type {ChordSpan[]} */ entries: [],
    /** @type {ChordSpan|null} */ heroSpan: null, selected: null,
    retry: null, /** a recording is being worked on */ working: false,
    split: DEFAULT_SPLIT, bpm: /** @type {number|undefined} */ (undefined), taps: [], tapTimer: 0,
  };

  // --- What the page is about now --------------------------------------------
  // start: choose a song; busy: it is worked on; done. `results`: there is something to show.
  const listening = createListening($('tx-listening'));
  $('tx-score').addEventListener('animationend', () => delete $('tx-score').dataset.fresh);
  const setStage = (stage) => {
    root.dataset.stage = stage;
    if (stage !== 'busy') listening.end();
    ui.cancel.textContent = state.arr ? 'Keep this version' : 'Cancel';
  };
  const showResults = (on) => {
    if (on && root.dataset.results !== 'true') $('tx-score').dataset.fresh = 'true'; // it is written before one's eyes, once
    root.dataset.results = String(on);
    if (on) listening.end();
  };
  const setSong = (name, seconds = 0) => {
    ui.songName.textContent = name;
    ui.songLength.textContent = seconds ? clock(Math.round(seconds)) : '';
    ui.songEar.textContent = '';
    ui.songKept.hidden = ui.songNoise.hidden = true;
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
  const key = (t = state.heroSpan?.start ?? 0) => (state.arr ? keyAt(state.arr, t) : state.liveNotes.length ? estimateKey(state.liveNotes) : undefined);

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

  // --- Play the sheet and compare it with the recording ----------------------
  const compare = createCompare($, {
    score,
    onTime: (t, written) => state.arr && state.cache && follow(t, written),
    onSeek: (t) => barFix.on && barFix.pick(t),
    onEnd: () => tapAlong.ended(),
  });
  const barFix = createBarFix($, { onMove: (arr, t) => redraw(arr, t), onPick: (t) => (t === null ? score.mark(null) : compare.seek(t)), numberAt: compare.numberAt });

  /** The sheet is written with this beat, or with the one that the site finds itself (undefined). */
  const withBeat = (given) => {
    state.cache.given = given;
    state.bpm = undefined;
    ui.tempo.value = '';
    state.byHand = true;
    rearrange();
  };
  const practice = createPractice($, { stage: () => compare.stage(), pause: () => compare.pause(), mark: (bar, follow) => score.mark(bar, follow), light: (bars, fresh) => score.light(bars, fresh) });
  const tapAlong = createTapAlong($, {
    start: () => compare.along(),
    stop: () => compare.pause(),
    heardAt: (e) => compare.heardAt(e),
    onTaps: (taps) => withBeat(tappedBeats(taps, state.cache.notes, state.own) ?? state.cache.given),
    onAutomatic: () => withBeat(undefined),
  });

  const selectSpan = (span) => {
    state.selected = span;
    panel.show(span, key(span?.start));
    markSelected();
    if (!span) return;
    compare.seek(span.start);
    // Its voicings are above the sheet: come to them, but don't take a sheet away that is being played from.
    if (state.arr && $('tx-cmp-play').dataset.on !== 'true' && $('tx-voicings').getBoundingClientRect().top < ui.chartWrap.offsetHeight) $('tx-voicings').scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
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
      time.textContent = clock(s.start);
      if (s.unsure) {
        const mark = document.createElement('span');
        mark.className = 'chart-unsure';
        mark.textContent = '?';
        name.append(mark);
      }
      b.append(name, time);
      b.setAttribute('aria-label', `${prettySymbol(s.chord.symbol)}${s.unsure ? ', unsure' : ''}, at ${clock(s.start)}`);
      b.addEventListener('click', () => selectSpan(s));
      li.append(b);
      return li;
    });
    ui.chart.replaceChildren(...items);
    ui.next.hidden = !spans.length;
    ui.band.hidden = !state.arr;
    markSelected();
    state.sounding = null;
    // The newest chord while listening, the first one of a finished song.
    ui.chartWrap.scrollLeft = state.capture ? ui.chartWrap.scrollWidth : 0;
  };

  /** Mark the chord that sounds and keep it in sight, without moving the page. */
  const markSounding = (span) => {
    if (span === state.sounding) return;
    state.sounding = span;
    for (const b of ui.chart.querySelectorAll('.chart-chord')) {
      b.classList.toggle('sounding', b._span === span);
      if (b._span !== span) continue;
      const box = ui.chartWrap.getBoundingClientRect();
      const own = b.getBoundingClientRect();
      if (own.left < box.left || own.right > box.right - own.width) ui.chartWrap.scrollBy({ left: own.left - box.left - own.width / 2, behavior: 'smooth' });
    }
  };

  // The song, with its tune, to the Jazzier tab (the link itself opens it).
  ui.jazzier.addEventListener('click', () => {
    if (!state.arr) return;
    tellChords(); // under the name it has now
    window.dispatchEvent(new CustomEvent('jazzier:chords', { detail: {} }));
  });

  ui.ideas.addEventListener('click', () => showIdeas(state.selected));

  // The finished song, melody included, to the Band tab.
  ui.band.addEventListener('click', () => {
    if (!state.arr) return;
    tellChords(); // under the name it has now
    window.dispatchEvent(new CustomEvent('band:chords', { detail: {} }));
  });

  ui.now.addEventListener('click', () => state.heroSpan && selectSpan(state.heroSpan));

  /** Half and twice the tempo, where that is still a tempo; 0 = there is no song. */
  const offerTempos = (bpm) => {
    ui.half.disabled = !(bpm / 2 >= MIN_BPM);
    ui.double.disabled = !(bpm && bpm * 2 <= MAX_BPM);
  };

  // --- Reset between sessions -------------------------------------------------
  const resetResults = () => {
    state.runId++;
    state.working = false;
    state.arrangeId++;
    state.partRun = 0;
    if (PARTS[versions.querySelector(':checked').value]) choose('full');
    state.cache = null;
    tellChords();
    state.file = null; // the recording, when it was uploaded
    state.arr = state.own = null;
    state.by = 0;
    state.byHand = false;
    state.entries = [];
    state.selected = null;
    state.liveNotes = [];
    state.liveChart = [];
    renderChart([]);
    panel.show(null);
    compare.clear();
    barFix.clear();
    tapAlong.clear();
    practice.clear();
    score.clear();
    offerVersions(false);
    ui.print.disabled = true;
    // The tempo set for one song means nothing for the next.
    state.bpm = undefined;
    ui.tempo.value = '';
    ui.tempo.placeholder = 'auto';
    offerTempos(0);
    ui.unsureNote.hidden = true;
    showEmpty(false);
    showResults(false);
    setHero(null);
    ui.nowNotes.textContent = '';
  };

  // --- Loading --------------------------------------------------------------
  // The small files (quick ear, chord and beat network) come first and early; the big
  // piano model only after them, so that a weak line is not blocked by it.
  let small = null;
  const prepare = () => {
    small ??= (async () => {
      const began = performance.now();
      const networks = Promise.all(['chords', 'beat', 'hands'].map((name) => networkReady(name).catch(() => false))); // a sheet can be made without them
      await loadEngine();
      state.ready = true;
      await networks;
      state.slowLine = performance.now() - began > SLOW_LINE;
    })().catch(() => {
      small = null; // try again when it is needed
    });
    return small;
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
      state.arr = state.own = null;
      state.entries = [];
      renderChart([]);
      compare.clear();
      barFix.clear();
      tapAlong.clear();
      practice.clear();
      score.clear();
      offerVersions(false);
      ui.print.disabled = true;
      offerTempos(0);
      ui.unsureNote.hidden = true;
      setStatus('');
      showResults(true);
      showEmpty(true);
      setHero(null);
      ui.nowNotes.textContent = '';
      return;
    }
    setStatus('Arranging', { progress: 85 });
    state.arranging = run;
    await nextFrame();
    let arr;
    try {
      ({ cleaned: cache.cleaned, ...arr } = await arrangeAndCheck(cache.src, cache, state.split, state.bpm, () => {
        if (run === state.arrangeId) setStatus('Checking against the recording', { progress: 90 });
      }));
      if (cache.pedal) arr.pedal = cache.pedal;
    } catch (err) {
      if (run === state.arrangeId) setStatus(`Couldn't arrange the score: ${err.message}`, { error: true, retry: rearrange });
      return;
    } finally {
      if (state.arranging === run) state.arranging = 0;
    }
    if (run !== state.arrangeId) return;
    present(arr);
    setStatus('Writing the score', { progress: 96 });
    await nextFrame();
    await write(run);
    // A network was still on its way: once more when it is here.
    for (const name of arr.missing) networkReady(name).then(() => cache === state.cache && state.arr?.missing.includes(name) && !state.arranging && rearrange(), () => {});
  };

  /** Everything around the score for a new arrangement. moves: of its barlines, when it is opened again. */
  const present = (found, moves) => {
    state.own = barFix.take(found, moves);
    showInKey();
  };
  /** The same for another key. */
  const showInKey = () => {
    const arr = transpose(state.own, state.by);
    state.arr = arr;
    offerKeys(state.own.key);
    state.entries = chartEntries(arr.chords);
    showResults(true);
    setStage(root.dataset.stage);
    if (!state.bpm) ui.tempo.placeholder = `${Math.round(arr.bpm)} auto`;
    offerTempos(arr.bpm);
    renderChart(state.entries);
    setHero(state.entries[0] ?? null);
    if (state.selected) {
      const t = state.selected.start;
      state.selected = state.entries.find((s) => s.start <= t + 1e-6 && t < s.end) ?? null;
      panel.show(state.selected, key(t));
      markSelected();
    }
  };

  /** What was chosen: 'full', 'easy', or one of PARTS. Those only once they were heard. */
  const versions = $('tx-version');
  const version = () => {
    const { value } = versions.querySelector(':checked');
    return PARTS[value] && !state.cache?.[value] ? 'full' : value;
  };
  const choose = (value) => (versions.querySelector(`[value="${value}"]`).checked = true);
  /** The version of an arrangement that is shown: all that was played, the tune with simple chords, or the part of the bass player or the singer. */
  const made = new WeakMap();
  const shown = (arr) => {
    const which = version();
    if (which === 'full') return arr;
    if (!made.has(arr)) made.set(arr, {});
    return (made.get(arr)[which] ??= which === 'easy' ? easyVersion(arr) : linePart(which, arr, moveLine(which, state.cache[which], state.by)));
  };
  versions.addEventListener('change', () => {
    if (!state.arr) return;
    const { value } = versions.querySelector(':checked');
    if (PARTS[value] && !state.cache[value]) return listenTo(value);
    if (state.partRun) stopPart();
    if (!state.arranging) write(state.arrangeId);
  });

  /** A part is only listened to when somebody asks for it: that takes a while, and most pianists play alone. */
  const stopPart = () => {
    state.partRun = 0;
    setStatus('');
    stayAwake();
  };
  const listenTo = async (part) => {
    const { cache } = state;
    const { hear, onFinding, onNotes, none, failed } = PARTS[part];
    const run = (state.partRun = ++partRuns);
    const stale = () => run !== state.partRun || cache !== state.cache;
    const say = ([text, progress]) => !stale() && setStatus(text, { progress });
    stayAwake();
    say(onFinding(0));
    let notes = null;
    try {
      notes = await hear(cache.src.pcm, cache.src.tune ?? 1, { exclusive, shouldStop: stale, onFinding: (f) => say(onFinding(f)), onNotes: (f) => say(onNotes(f)) });
    } catch {
      if (stale()) return;
      stopPart();
      choose('full');
      return setStatus(failed, { error: true, retry: () => (choose(part), listenTo(part)) });
    }
    if (stale()) return;
    stopPart();
    if (notes.length < FEW_NOTES) {
      choose('full');
      return setStatus(none);
    }
    cache[part] = asKept(notes);
    if (await write(state.arrangeId)) keepAgain();
  };
  let partRuns = 0;

  /** Full, easy or one of the parts, and in which key: where there is a sheet. */
  const offerVersions = (on) => {
    versions.hidden = $('tx-key-field').hidden = !on;
    if (on) offerParts();
  };
  /** A part needs the recording, and an ear that has nothing else to do. */
  const offerParts = () => {
    for (const part of Object.keys(PARTS)) {
      $(`tx-${part}`).hidden = !(state.cache?.[part] || state.cache?.src.pcm.length);
      $(`tx-${part}`).querySelector('input').disabled = state.working && !state.cache?.[part];
    }
  };
  /** Every key; the one without a number is the key of the recording. */
  const offerKeys = (own) => {
    const name = (by) => prettySymbol(shortKey(moveKey(own, by))) + (by ? ` (${by > 0 ? '+' : '\u2212'}${Math.abs(by)})` : '');
    const names = SHIFTS.map(name);
    if (names.join() !== [...ui.key.options].map((o) => o.text).join()) ui.key.replaceChildren(...SHIFTS.map((by, i) => new Option(names[i], String(by), by === 0)));
    ui.key.value = String(state.by);
  };
  ui.key.addEventListener('change', async () => {
    state.by = Number(ui.key.value);
    state.byHand = true;
    if (!state.arr || state.arranging) return; // what is on its way will be in this key
    const run = state.arrangeId;
    showInKey();
    await nextFrame(); // the new key is seen at once, the sheet takes a moment
    await write(run);
  });
  const heardIn = { of: null, by: 0, notes: [] };
  /** What was heard, in the key of the sheet: of the piano, or of the part that is shown. */
  const heard = () => {
    const part = PARTS[version()] && version();
    const of = state.cache?.[part || 'notes'] ?? [];
    if (heardIn.of !== of || heardIn.by !== state.by) Object.assign(heardIn, { of, by: state.by, notes: part ? moveLine(part, of, state.by) : moveNotes(of, state.by) });
    return heardIn.notes;
  };

  /** The Chords tab knows which song is open. */
  const tellChords = () => window.dispatchEvent(new CustomEvent('song:chords', { detail: state.arr && state.cache ? { title: state.cache.title, song: state.cache.song, chords: state.arr.chords, melody: state.arr.melody, key: state.arr.key, arr: state.arr } : null }));
  /** Draw the arrangement there is; false when a newer one is on its way. */
  const write = async (run) => {
    const { arr, cache } = state;
    if (run !== state.arrangeId) return false;
    const sheet = shown(arr);
    try {
      if (!(await score.render(sheet, cache.title, () => run === state.arrangeId))) return false;
    } catch (err) {
      if (run === state.arrangeId) setStatus(`Couldn't draw the score: ${err.message}`, { error: true, retry: rearrange });
      return false;
    }
    if (run !== state.arrangeId) return false;
    const mine = sheet.part ? { notes: cache[sheet.part], by: sheet.part } : { notes: cache.notes, pedal: cache.pedal };
    $('tx-score-heading').textContent = sheet.part ? PARTS[sheet.part].heading : 'Piano score';
    compare.show(sheet, cache.src, { ...mine, moved: heard() }, state.file, state.by ? prettySymbol(shortKey(state.own.key)) : '');
    tellChords();
    practice.take(compare.sheet, `${cache.song || cache.title} ${version()}`, sheet.key ?? arr.key);
    offerVersions(true);
    tapAlong.take({ given: Boolean(cache.given), can: cache.notes.length > 0, doubt: Boolean(arr.doubt) });
    const ear = cache.second ? 'pocket' : cache.close ? 'close' : 'quick'; // which ear wrote it
    $('tx-score-area').dataset.ear = ear;
    ui.print.disabled = false;
    ui.unsureNote.hidden = !arr.chords.some((c) => c.unsure);
    setStatus('');
    if (arr !== state.kept) keep(arr, cache, ear);
    return true;
  };

  /** Whether a kept sheet was changed by hand: its beat, bars, hands or key. When it cannot be opened, it may have been. */
  const byHandBefore = (song) => library.open(song).then(
    ({ given, bpm, moves, split, by }) => Boolean(given || bpm || moves?.length || by || (split ?? DEFAULT_SPLIT) !== DEFAULT_SPLIT),
    () => true,
  );

  /** Into "My sheets". A sheet that cannot be kept (a full phone) is still on the page. */
  const keep = async (arr, { song, title, seconds, notes, close, second, cleaned, given, pedal, bass, singer, src, owner, before, example }, ear) => {
    state.kept = arr;
    if (example || owner !== library.owner) return; // someone else has logged in since
    // The same recording again: the sheet from before gives way to a better ear, but never to a worse one. By the same
    // ear it is written anew, as the site has learned since, unless it was put right by hand.
    const better = EARS.indexOf(ear) - EARS.indexOf(before);
    const stays = before && library.get(song) && (better < 0 || (!better && !state.byHand && (await byHandBefore(song))));
    if (state.kept !== arr) return;
    if (stays) {
      ui.songKept.textContent = 'Your earlier sheet of this song stays in My sheets.';
      ui.songKept.hidden = false;
      return;
    }
    const about = { name: title, seconds, bpm: Math.round(arr.bpm), ear };
    library.keep(song, about, { v: SHEET, ...barFix.made, notes, close, second: second && [], cleaned, given, pedal, bass, singer, tune: src.tune, split: state.split, bpm: state.bpm, by: state.by || undefined }).then(
      () => {
        if (state.kept !== arr) return;
        ui.songKept.textContent = 'Kept in My sheets.';
        ui.songKept.hidden = !library.get(song);
      },
      () => {},
    );
  };

  /** The same sheet with something new in it. */
  const keepAgain = () => keep(state.arr, state.cache, $('tx-score-area').dataset.ear);

  /** Show a sheet from "My sheets": as it was, without the recording. */
  const openKept = async (card) => {
    stopListening({ discard: true });
    resetResults();
    const run = state.runId;
    setSong(card.name || 'Your recording', card.seconds);
    setStage('busy');
    setStatus('Opening the sheet', { progress: 50 });
    let sheet;
    try {
      sheet = await library.open(card.id);
    } catch {
      if (run !== state.runId) return;
      setStage('start');
      if (typeof DecompressionStream === 'function') setStatus("This sheet is in your account, and it can't be reached. Check your connection.", { error: true, retry: () => openKept(card) });
      else setStatus('This browser is too old to open the sheet. Update it, or use another device.', { error: true });
      return;
    }
    if (run !== state.runId) return;
    const { arr, moves = [], notes, close, second, cleaned, given, pedal, bass, singer, tune, split, bpm, by = 0 } = sheet;
    state.cache = { notes, close, second, cleaned, given, pedal, bass, singer, src: { pcm: new Float32Array(0), sr: BP_SR, tune }, title: card.name, song: card.id, seconds: card.seconds, owner: library.owner };
    state.by = by;
    state.split = split;
    ui.split.value = String(split);
    state.bpm = bpm;
    ui.tempo.value = bpm ? String(Math.round(bpm)) : '';
    if (sheet.v === SHEET) {
      present(arr, moves);
      state.kept = state.arr;
      await write(++state.arrangeId);
    } else await rearrange();
    if (run !== state.runId) return;
    setStage('done');
    ui.songEar.textContent = { close: 'Exact version.', pocket: 'Good version.' }[card.ear] ?? '';
    ui.songKept.textContent = 'Kept in My sheets.';
    ui.songKept.hidden = false;
    root.scrollIntoView();
  };

  /** A piece on a real piano, and what this site has heard in it: for who has not logged in yet. It counts nothing. */
  const openExample = async () => {
    stopListening({ discard: true });
    resetResults();
    const run = state.runId;
    const title = 'Canon in D';
    setSong(title);
    setStage('busy');
    setStatus('Opening the example', { progress: 20 });
    try {
      const at = (name) => download(new URL(`../../vendor/example/${name}`, import.meta.url));
      const [heard, sound] = await Promise.all([at('canon.json'), at('canon.mp3')]);
      const file = new File([sound], 'canon.mp3', { type: 'audio/mpeg' });
      const { notes, pedal } = JSON.parse(new TextDecoder().decode(heard));
      const { pcm, sr } = await decodeFile(file);
      const src = { pcm: await toBasicPitchRate(pcm, sr), sr: BP_SR, tune: 1 };
      if (run !== state.runId) return;
      state.file = file;
      state.cache = { notes, close: true, pedal, src, title, song: '', seconds: pcm.length / sr, owner: library.owner, example: true };
      setSong(title, pcm.length / sr);
    } catch {
      if (run !== state.runId) return;
      setStage('start');
      setStatus("Can't open the example. Check your connection.", { error: true, retry: openExample });
      return;
    }
    await rearrange();
    if (run !== state.runId) return;
    setStage('done');
    ui.songEar.textContent = 'Exact version.';
    root.scrollIntoView();
  };
  $('tx-example').addEventListener('click', openExample);

  /** The same music with other barlines. An arrangement that is on its way will have them too. */
  const redraw = async (arr, t) => {
    if (state.arranging) return;
    const run = ++state.arrangeId;
    state.own = arr;
    state.arr = transpose(arr, state.by);
    state.byHand = true;
    if ((await write(run)) && t !== null) compare.seek(t);
  };

  /** No more free songs, or nobody is logged in: the window of the account says so. */
  const refuse = () => {
    state.working = false;
    stayAwake();
    resetResults();
    setStage('start');
    setStatus('');
  };

  /** @param {string} [mark] of a song that was listened to live */
  const runPipeline = async (pcm, sr, title, mark) => {
    setSong(title || 'Your recording', pcm.length / sr);
    setStage('busy');
    state.working = true;
    stayAwake();
    const run = await work(pcm, sr, title, mark);
    if (run !== state.runId) return; // a newer song, or cancelled
    state.working = false;
    stayAwake();
    setStage('done');
    offerParts();
  };

  const work = async (pcm, sr, title, mark) => {
    const run = ++state.runId;
    const stale = () => run !== state.runId; // a newer file or session takes over
    state.arrangeId++;
    setStatus(state.ready ? 'Getting ready' : 'Loading what the site needs to listen. This can take a while on a weak connection.', { progress: 0 });
    try {
      const pcm22 = await toBasicPitchRate(pcm, sr);
      const song = mark || (await songMark(pcm22));
      const before = library.get(song); // the same recording again: under the name that it has by now
      if (before?.name && before.name !== title) setSong((title = before.name), pcm.length / sr);
      const goOn = () => runPipeline(pcm, sr, title, song); // after a login: a recording cannot be made again
      const may = await account.may(song, goOn);
      if (stale()) return run;
      if (!may) {
        refuse();
        return run;
      }
      const tune = estimateTuning(pcm22, BP_SR);
      const src = { pcm: pcm22, sr: BP_SR, tune };
      /** Only as long as there is no sheet: the sound that is listened to, and so far no note of it. */
      const seeSound = (pcm) => !stale() && !state.cache?.notes.length && listening.begin(pcm, BP_SR);
      seeSound(pcm22);
      let shown = false;
      /** piano: not a note of it is the singer's */
      const show = async (heard, close, { second, pedal, piano = false, singer = singerNotes(tuneLine, tune) } = {}) => {
        const notes = piano ? heard : withoutTune(heard, tuneLine, tune);
        // The first sheet of a song counts as one of the free songs.
        while (notes.length >= COUNTS_FROM) {
          const answer = await account.take(song, goOn);
          if (stale()) return;
          if (answer === 'yes') break;
          if (answer === 'no') return refuse();
          await new Promise((retry) => setStatus("Can't reach the login service. Check your connection.", { error: true, retry }));
          if (stale()) return;
          setStatus('One moment', { progress: 0 });
        }
        shown = true;
        state.cache = { ...asKept({ notes, close, second, pedal, singer: singer.length < FEW_NOTES ? undefined : singer }), src, given: state.cache?.given, title: state.cache?.title ?? title, song, seconds: pcm22.length / BP_SR, owner: library.owner, before: before?.ear };
        await rearrange();
      };
      let light = null; // what the quick ear heard
      let sound = pcm22; // what the small ears listen to: without the voice, when somebody sings
      /** What the quick ear gets to hear: a noisy recording without its noise. The pocket ear was taught with noise and hears more with it. */
      let quiet;
      let noisy = false;
      const calmer = () => (quiet ??= withoutRoomNoise(pcm, sr, {
        shouldStop: stale,
        onProgress: (f) => stale() || setStatus(`Taking the noise away ${Math.round(f * 100)}%`, { progress: f * 60 }),
      }).then((clean) => {
        noisy = Boolean(clean);
        ui.songNoise.hidden = !clean || stale();
        return clean ? toBasicPitchRate(clean, sr) : pcm22;
      }).catch(() => pcm22));
      let tuneLine = null; // what the singer sings: not a note of it comes on the sheet of the small ears
      const quickEar = (pcm, singer) => exclusive(() =>
        detectNotes(
          pcm,
          (f) => {
            if (stale()) return;
            setStatus(`Finding notes ${Math.round(f * 100)}%`, { progress: f * 80 });
            listening.to(f);
          },
          { onNotes: (found) => !stale() && listening.add(found), shouldStop: () => stale() || Boolean(singer?.surely), tune, onLines: singer?.take },
        ),
      );
      /** @returns {Promise<boolean>} whether it had to find out what is left without a singer: until then `sound` is null */
      const listenQuickly = async () => {
        const singer = createSingerCheck();
        const calm = await calmer();
        if (stale()) return false;
        const heard = await quickEar(calm, singer).catch((err) => {
          if (stale() || !singer.surely) throw err;
          return null; // it would only write the singing down as well
        });
        const sung = !stale() && singer.sings;
        if (sung) {
          sound = null;
          seeSound(pcm22); // what was found is the singer's as well
          const left = await onlyInstruments(pcm22, {
            shouldStop: stale,
            onProgress: (f) => {
              if (stale()) return;
              setStatus(`Taking the singing out ${Math.round(f * 100)}%`, { progress: f * 60 });
              listening.to(f);
            },
          }).catch(() => null); // then with it
          sound = left?.pcm ?? pcm22;
          tuneLine = left?.line ?? null;
          seeSound(sound);
        }
        light = stale() || (heard && sound === pcm22) ? heard : await quickEar(sound);
        return sung;
      };
      const quickly = async () => {
        if (!light) await listenQuickly();
        if (!stale()) await show(light, false);
      };
      /** On its way to a better version: said once there is a first one, or nothing else to say. */
      const onItsWay = (f, left) => {
        if (stale() || state.retry) return; // an error with its Try again button stays
        const percent = `${Math.round(f * 100)}%`;
        if (!state.cache?.notes.length) {
          listening.to(f);
          return setStatus(`Listening closely ${percent}`, { progress: 10 + f * 70 });
        }
        setStatus(`This is a first version. A more exact one is on its way: ${percent}, about ${Math.max(1, Math.round(left))} min left`, { progress: f * 100 });
      };
      /**
       * The sheet of the two small ears, for devices that cannot run the full piano model: the quick one,
       * corrected by the pocket ear, which listens at the same time.
       */
      let corrected = false; // by the pocket ear
      let best = null; // what it heard
      const together = async () => {
        let done = null; // 0..1
        let began = 0;
        let starts;
        let begun;
        const say = () => {
          if (!light) return;
          if (done === null) loading();
          else onItsWay(done, done ? ((performance.now() - began) * (1 - done)) / done / 60_000 : 1);
        };
        const pocketEar = (pcm) => {
          [done, began] = [null, 0];
          begun = new Promise((resolve) => (starts = resolve));
          const wanted = () => pcm === sound && !stale();
          return hearInPocket(pcm, tune, {
            left: pcm !== pcm22,
            shouldStop: () => !wanted(),
            onLoading: (f) => {
              if (!wanted()) return;
              loaded = f;
              say();
            },
            onProgress: (f) => {
              if (!wanted()) return;
              began ||= performance.now();
              starts();
              done = f;
              say();
            },
          }).catch(() => null);
        };
        let pocket = pocketEar(sound);
        if (!light) {
          const sung = await listenQuickly();
          if (stale()) return;
          if (sung) pocket = pocketEar(sound); // it was stopped: once more, without the voice
          say();
          await within(Promise.race([pocket, begun]), STARTS);
          if ((done === null || (await within(pocket, ALMOST)) === undefined) && !stale()) {
            first = true;
            await show(light, false);
            say();
          }
        }
        const heard = await pocket;
        if (stale()) return;
        const round = await heard?.correct(light, undefined, noisy).catch(() => null);
        if (stale()) return;
        const played = round && sound !== pcm22 ? await heardByBoth(round, null, tuneLine, tune) : null; // somebody sings
        if (stale()) return;
        if (round) await show(played ?? round.notes, true, { second: light, piano: Boolean(played) });
        else if (!shown) await show(light, false);
        corrected = Boolean(round);
        best = round;
      };
      /** Somebody sings: the small ears once more, on the piano without the singer and the band. Both rounds decide together. */
      const cleanUp = async () => {
        if (!corrected || sound === pcm22) return;
        const began = performance.now();
        const say = (f) => onItsWay(f, f ? ((performance.now() - began) * (1 - f)) / f / 60_000 : 1);
        say(0);
        const alone = await onlyInstruments(pcm22, { way: 'piano', shouldStop: stale, onProgress: (f) => say(f * 0.4) });
        if (!alone || stale()) return;
        const quick = await exclusive(() => detectNotes(alone.pcm, (f) => say(0.4 + f * 0.2), { shouldStop: stale, tune }));
        if (stale()) return;
        const pocket = await hearInPocket(alone.pcm, tune, { left: true, shouldStop: stale, onProgress: (f) => say(0.6 + f * 0.4) });
        const again = stale() ? null : await pocket?.correct(quick, 0);
        if (!again || stale()) return;
        const notes = await heardByBoth(best, again, tuneLine, tune);
        if (!stale()) await show(notes, true, { second: light, piano: true });
      };

      let first = false; // the first version is on the page
      let loaded = 0;
      const loading = (f = loaded) => {
        loaded = f;
        if (stale() || state.retry) return; // an error with its Try again button stays
        const percent = `${Math.round(f * 100)}%`;
        if (f === 1 && (first || !late)) setStatus('Getting the piano ear ready…', { progress: first ? 100 : 10 }); // it is tried out, which takes a while
        else if (first && state.cache?.notes.length) setStatus(`This is a first version. The piano ear for a more exact one is loading: ${percent}`, { progress: f * 100 });
        else if (first || !late) setStatus(`Loading the piano ear ${percent} (only the first time)`, { progress: f * 10 });
      };
      let late = false;
      // A phone that has not run the full model yet gets its sheet from the small ones first. Loading and trying the full
      // one can take minutes and may fail: it comes after that, and can only make the sheet better.
      const careful = unsure();
      const warm = prepare().then(() => (careful ? null : warmUp(loading))).catch(() => null);
      let speed = await Promise.race([warm, new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
      if (stale()) return run;
      if (speed === undefined) {
        // Still loading: a first version now.
        late = true;
        await quickly();
        if (stale()) return run;
        first = true;
        loading();
        speed = await warm;
        if (stale()) return run;
      }
      let wait = speed ? timeFor(pcm22.length / BP_SR, speed) : Infinity;
      let slow = first || wait > SOON;
      // On a slow device: a first version now, and a better one when it is ready.
      if (wait > SOON) await together();
      if (stale()) return run;
      if (careful) {
        first = true;
        loading(0);
        speed = await warmUp(loading).catch(() => null);
        if (stale()) return run;
        if (speed) wait = timeFor(pcm22.length / BP_SR, speed);
      }
      const finish = () => state.retry || setStatus(''); // an error of the first version stays
      const heardBy = (text) => (ui.songEar.textContent = state.cache?.notes.length ? text : '');
      const needsMore = () => {
        if (sound === pcm22) heardBy(corrected ? 'Good version. A computer can make an even more exact one.' : 'First version. A computer can make a more exact one.');
        else heardBy(corrected ? 'Good version without the singing. A computer can make an even more exact one.' : 'First version without the singing. A computer can make a more exact one.');
      };
      if (wait > (isPhone() ? TOO_LONG_PHONE : TOO_LONG)) {
        await cleanUp().catch(() => {}); // or the sheet stays as it is
        if (stale()) return run;
        finish();
        needsMore();
        return run;
      }
      const started = performance.now();
      let moved = false;
      const progress = (f) => {
        if (f) moved = true;
        onItsWay(f, f ? ((performance.now() - started) * (1 - f)) / f / 60_000 : wait / 60);
      };
      progress(0);
      // Not as fast as it was the last time: a first version after all.
      let rescue = null;
      const watch = setTimeout(() => {
        if (moved || slow || stale()) return;
        slow = true;
        rescue = quickly().then(() => progress(0), () => {});
      }, STUCK);
      let failed = false;
      let round = '';
      /** Somebody sings: the notes of the first round are the singer's as well. */
      const newRound = (name) => {
        if (round !== name) seeSound(pcm22);
        round = name;
      };
      const close = await hearClosely(pcm22, tune, {
        exclusive,
        shouldStop: stale,
        onProgress: progress,
        onNotes: (found) => !stale() && listening.add(found),
        onVoice: (f) => {
          if (stale() || state.retry) return;
          setStatus(`Taking the singing out ${Math.round(f * 100)}%`, { progress: f * 100 });
          newRound('voice');
          listening.to(f);
        },
        onAgain: (f) => {
          if (stale() || state.retry) return;
          setStatus(`Listening once more without the singing ${Math.round(f * 100)}%`, { progress: f * 100 });
          newRound('again');
          listening.to(f);
        },
      }).catch((err) => {
        if (stale()) throw err;
        failed = true;
        return null; // the quick ear is still there
      });
      clearTimeout(watch);
      await rescue;
      if (stale()) return run;
      if (close) {
        tuneLine = null; // the full model has left it out already
        await show(close.notes, true, { pedal: close.pedal, singer: close.singer });
      } else {
        if (!corrected && !careful) await together();
        if (!stale()) await cleanUp().catch(() => {});
        if (stale()) return run;
        finish(); // the pocket ear may have had nothing to add
      }
      if (stale()) return run;
      if (failed) needsMore();
      else heardBy(close?.sung ? 'Exact version of the piano. The singing is not on the sheet.' : close ? 'Exact version.' : sound !== pcm22 ? (corrected ? 'Good version without the singing.' : 'Heard as any instrument, without the singing.') : corrected ? 'Good version.' : "Heard as any instrument, because it doesn't sound like a piano alone.");
    } catch (err) {
      if (!stale()) setStatus(`Couldn't analyse the recording: ${err.message}`, { error: true, retry: () => runPipeline(pcm, sr, title, mark) });
    }
    return run;
  };

  // --- File mode ---------------------------------------------------------------
  const spanAt = (t) => state.entries.find((s) => s.start <= t && t < s.end) ?? null;

  /** Show the chord and the notes of this place in the song: the written ones, or what was heard. */
  function follow(t, written = null) {
    const span = spanAt(t);
    if (span !== state.heroSpan) setHero(span, { showNotes: false });
    markSounding(span);
    const now = written ?? heard().filter((x) => x.start <= t && t < x.end);
    keyboard.highlight(now);
    songBelow(compare.playing ? now : []);
  }

  // Only with a mouse: iPhones grey out MP3 files when asked for audio and video.
  if (!matchMedia('(any-pointer: coarse)').matches) ui.file.accept = 'audio/*,video/*';
  const takeFile = async (file) => {
    if (!account.mayStart(() => takeFile(file))) return;
    stopListening({ discard: true });
    resetResults();
    const run = state.runId;
    const title = file.name.replace(/\.[^.]+$/, '');
    setSong(title);
    setStage('busy');
    setStatus('Reading the file', { progress: 0 });
    let decoded;
    try {
      decoded = await decodeFile(file);
    } catch {
      if (run !== state.runId) return;
      setStage('start');
      setStatus("Couldn't read that file. Try an MP3, M4A, WAV or MP4 file.", { error: true });
      return;
    }
    if (run !== state.runId) return;
    state.file = file;
    await runPipeline(decoded.pcm, decoded.sr, title);
  };
  ui.file.addEventListener('change', () => {
    const file = ui.file.files?.[0];
    ui.file.value = '';
    if (file) takeFile(file);
  });
  root.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    root.classList.add('dropping');
  });
  root.addEventListener('dragleave', (e) => root.contains(/** @type {Node} */ (e.relatedTarget)) || root.classList.remove('dropping'));
  root.addEventListener('drop', (e) => {
    root.classList.remove('dropping');
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    e.preventDefault();
    takeFile(file);
  });
  // Stop working on it. A first version that is already there stays.
  ui.cancel.addEventListener('click', () => {
    state.runId++;
    state.arrangeId++;
    state.working = false;
    stayAwake();
    setStatus('');
    if (state.arr) {
      offerParts();
      ui.songEar.textContent = state.cache?.second ? 'Good version.' : 'First version.';
      return setStage('done');
    }
    resetResults();
    setStage('start');
  });
  ui.fresh.addEventListener('click', () => {
    compare.pause();
    // A sheet that is in "My sheets" can be opened again, and so can the example: the page starts clean.
    if (state.cache?.example || library.get(state.cache?.song)) resetResults();
    setStage('start');
    root.scrollIntoView();
  });

  // --- Live mode -----------------------------------------------------------------
  const liveStats = () => {
    if (!state.capture) return;
    if (state.mic && state.captured - state.loudAt > QUIET_SECONDS) {
      setStatus(
        state.loudAt
          ? "I can't hear the music any more. Press Stop if the song has ended."
          : "I can't hear any music. Press play, turn the sound up and take out headphones.",
      );
      return;
    }
    if (!state.following) {
      setStatus(state.ready ? 'Listening · getting ready…' : 'Listening · still loading, the connection is weak. Keep the music playing: everything is recorded.');
      return;
    }
    const behind = Math.max(0, state.captured - state.liveDone);
    setStatus(`Listening \u00B7 analysing\u2026 ${behind.toFixed(1)} s behind`);
  };

  /** The session of the ear that follows the music; when the ears change, a new one starts after what was heard. */
  const follower = (ear) => {
    if (state.follower.ear !== ear) {
      state.follower = { ear, session: state.follower.session + 1, chart: [] };
      state.earlyChart = state.liveChart;
    }
    return `${state.runId}-${state.follower.session}`;
  };
  /** Show the chords so far. The newest ones may correct what was shown before. */
  const showHeard = ({ keep, chart, current }, end) => {
    state.follower.chart = [...state.follower.chart.slice(0, keep), ...chart];
    const from = state.follower.chart[0]?.start ?? Infinity;
    state.liveChart = [...state.earlyChart.filter((s) => s.start < from - 0.1).map((s) => ({ ...s, end: Math.min(s.end, from) })), ...state.follower.chart];
    const span = current && current.end > end - LIVE_NOW ? current : null;
    showEmpty(!span && !state.liveChart.length);
    setHero(span);
    if (!span) ui.nowNotes.textContent = '';
    renderChart(state.liveChart);
  };

  /** The chords so far, from the quick ear. */
  const followQuickly = async (cap, end) => {
    const start = Math.max(0, end - LIVE_WINDOW);
    const win = state.pcm.tail(Math.round((end - start) * BP_SR)).slice(); // a copy: the buffer keeps growing
    const tune = estimateTuning(state.pcm.tail(LIVE_TUNE * BP_SR), BP_SR);
    const found = await exclusive(() => detectNotes(win, undefined, { shouldStop: () => cap !== state.capture, tune }));
    if (cap !== state.capture) return;
    const notes = found.map((x) => ({ ...x, start: x.start + start, end: x.end + start }));
    const before = state.liveNotes.slice(-LIVE_KEEP);
    state.liveNotes.push(...notes.filter((x) => x.start >= state.liveDone - 0.05 || state.liveDone === 0));
    const heard = await within(readLive({ session: follower('quick'), notes, from: start, now: end }).catch(() => null), LIVE_PATIENCE);
    if (cap !== state.capture) return;
    if (heard) {
      showHeard(heard, end);
      return;
    }
    state.follower.ear = ''; // when the network is there, it goes on after these
    // No chord network: the newest chord of the window by rules, unless it stopped sounding a while ago.
    const cur = currentChord(withMemory(before, notes, start, start - LIVE_MEMORY), key(), state.split);
    const span = cur?.chord.symbol && cur.end > end - LIVE_NOW ? cur : null;
    showEmpty(!span && !state.liveChart.length);
    setHero(span);
    if (!span) ui.nowNotes.textContent = '';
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
  };

  /** The chords so far, from the close ear. */
  const followClosely = async (cap, end) => {
    const pcm = state.pcm.tail(Math.round(LIVE_SECONDS * BP_SR));
    const tune = estimateTuning(state.pcm.tail(LIVE_TUNE * BP_SR), BP_SR);
    const answer = await within(followPiano({ session: follower('close'), pcm, now: end, tune }), LIVE_PATIENCE);
    if (!answer) throw new Error('The piano ear does not answer');
    const { seconds, ...heard } = answer;
    if (cap !== state.capture) return;
    state.liveHop = Math.min(LIVE_HOP, Math.max(1, 1.5 * seconds));
    if (seconds > LIVE_WINDOW) state.closeEar = false; // too slow here after all
    showHeard(heard, end);
  };

  /** Following the music live counts as a song too, once there is something to see. */
  const countLive = async (cap) => {
    if (state.counted || state.captured < LIVE_COUNTS || state.liveChart.length < 2) return;
    state.counted = true;
    const answer = await account.take(state.song);
    if (cap !== state.capture) return;
    if (answer === 'offline') state.counted = false; // at the end, then
    if (answer === 'no') stopListening(); // the finished song asks again: its window goes on after a login
  };

  const runLive = async () => {
    const cap = state.capture;
    state.liveBusy = true;
    const end = state.captured;
    try {
      if (state.closeEar && canFollow()) {
        await followClosely(cap, end).catch((err) => {
          state.closeEar = false; // the quick ear goes on
          throw err;
        });
      } else await followQuickly(cap, end);
    } catch { /* skip this window; the next one may work */ } finally {
      if (cap === state.capture) {
        state.liveDone = end;
        state.following = true;
      }
      state.liveBusy = false;
    }
    if (cap === state.capture) {
      liveStats();
      countLive(cap);
      // Behind? Jump to the newest window instead of queueing old ones.
      if (state.captured - state.liveDone >= state.liveHop) runLive();
    }
  };

  const onPcm = (chunk, sr) => {
    if (!state.capture) return;
    state.resampler ??= createResampler(sr, BP_SR);
    state.pcm.append(state.resampler.push(chunk));
    state.captured = state.pcm.length / BP_SR;
    if (chunk.some((v) => Math.abs(v) > QUIET)) state.loudAt = state.captured;
    liveStats();
    if (!state.liveBusy && state.captured - state.liveDone >= state.liveHop) runLive();
  };

  const setListening = (on) => {
    ui.listen.hidden = on;
    ui.stop.hidden = !on;
    ui.link.disabled = on;
    ui.paste.disabled = on;
    root.classList.toggle('listening', on);
  };

  // --- Phones: the video plays in the page and the microphone listens ---------
  const showPlayer = (url) => {
    const src = url ? youtubePlayer(url) : null;
    if (src) {
      const frame = document.createElement('iframe');
      frame.src = src;
      frame.title = 'Video player';
      frame.allow = 'autoplay; encrypted-media; picture-in-picture';
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      ui.player.replaceChildren(frame);
    }
    ui.player.hidden = !src;
    ui.playerHelp.hidden = false;
    ui.playerHelp.textContent = src
      ? "If the video won't play here, play it on another device next to this one."
      : url
        ? 'Only YouTube videos can play inside this page. Play this one on another device next to this one.'
        : 'Play the music on another device, or play your piano, next to this one.';
  };
  const hidePlayer = () => {
    ui.player.replaceChildren(); // also stops the video
    ui.player.hidden = true;
    ui.playerHelp.hidden = true;
  };
  // Keeps the screen on: a sleeping phone stops listening, and stops working.
  let awake = null;
  const stayAwake = async () => {
    const wanted = () => state.working || Boolean(state.partRun) || Boolean(state.mic && state.capture);
    if (!wanted()) {
      awake?.release().catch(() => {});
      awake = null;
      return;
    }
    if (awake && !awake.released) return;
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (wanted() && (!awake || awake.released)) awake = lock;
      else lock?.release();
    } catch { /* not allowed now, e.g. low battery */ }
  };
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && stayAwake());

  function stopListening({ discard = false } = {}) {
    const cap = state.capture;
    if (!cap) return;
    state.capture = null;
    cap.stop();
    setListening(false);
    if (state.mic) hidePlayer();
    stayAwake();
    if (state.resampler) state.pcm.append(state.resampler.flush());
    state.resampler = null;
    const pcm = state.pcm.take();
    if (discard) return;
    state.arr = null;
    if (!pcm.length) {
      state.cache = { notes: [], src: { pcm, sr: BP_SR }, title: '', song: '', seconds: 0, owner: library.owner };
      rearrange();
      return;
    }
    runPipeline(pcm, BP_SR, '', state.song);
  }

  // Must run inside the click: the tab and the audio context open before awaiting.
  const startListening = (url) => {
    resetResults();
    setStage('start');
    state.song = newSongMark();
    state.counted = false;
    state.captured = 0;
    state.liveDone = 0;
    state.loudAt = 0;
    state.liveHop = LIVE_HOP;
    state.closeEar = true;
    state.following = false;
    state.earlyChart = [];
    state.follower = { ear: '', session: 0, chart: [] };
    // The piano ear is ready a little later; until then the quick ear listens. On a
    // weak line it waits: the video needs the line too.
    prepare().then(() => !state.slowLine && warmUp().catch(() => warmPocket())).catch(() => {});
    const run = state.runId;
    ui.listen.disabled = true; // one share box at a time
    const pending = state.mic ? openMicrophone(onPcm) : openAndCapture(url, onPcm);
    setStatus(state.mic ? 'Allow the microphone, so the site can hear the music.' : "Pick the video's tab in Chrome's box and switch on **Also share tab audio**.");
    pending.then(
      (cap) => {
        ui.listen.disabled = false;
        if (run !== state.runId) return cap.stop(); // a file was picked meanwhile
        state.capture = cap;
        setListening(true);
        showResults(true);
        setHero(null);
        ui.nowNotes.textContent = '';
        if (state.mic) {
          // Only now: a video that already plays can be paused by the microphone.
          showPlayer(url);
          stayAwake();
        }
        liveStats();
        cap.ended.then(() => {
          if (state.capture === cap) stopListening(); // the user pressed "Stop sharing"
        });
      },
      (err) => {
        ui.listen.disabled = false;
        if (run !== state.runId) return;
        if (state.mic) setStatus(describeMicFailure(err), { error: true, retry: () => startListening(url) });
        else setStatus(describeCaptureFailure(err), { error: true, retry: () => startListening(retryUrl(err, url)) });
      },
    );
  };

  if (library !== NO_LIBRARY) {
    initLibrary($, library, openKept);
    // Logged out, or someone else is here: the sheet on the page is not for them. Its owner finds it in "My sheets".
    library.watch(() => state.cache && state.cache.owner !== library.owner && refuse());
  }
  state.mic = !canCaptureTabAudio();
  ui.steps.hidden = state.mic;
  ui.micSteps.hidden = !state.mic;
  ui.record.hidden = !(state.mic && canUseMicrophone());
  ui.record.addEventListener('click', () => account.mayStart() && startListening(''));
  ui.toolsOpen.addEventListener('click', () => {
    ui.tools.hidden = !ui.tools.hidden;
    ui.toolsOpen.setAttribute('aria-expanded', String(!ui.tools.hidden));
  });
  ui.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = normalizeUrl(ui.link.value);
    if (url === null) {
      setStatus("That doesn't look like a link. Paste the video's address, e.g. https://www.youtube.com/watch?v=\u2026", { error: true });
      return;
    }
    if (state.mic && !canUseMicrophone()) {
      setStatus("This browser can't listen. Open this page in Chrome or Safari, or upload a file.", { error: true });
      return;
    }
    ui.link.blur(); // puts the phone's keyboard away
    if (account.mayStart()) startListening(url);
  });
  ui.stop.addEventListener('click', () => stopListening());

  // Pasting on a phone takes a long press and a menu: one button does it.
  ui.paste.hidden = !(navigator.clipboard?.readText && matchMedia('(pointer: coarse)').matches);
  ui.paste.addEventListener('click', async () => {
    try {
      ui.link.value = linkIn(await navigator.clipboard.readText());
    } catch { /* not allowed: the person can still paste by hand */ }
    if (!ui.link.value) ui.link.focus();
  });
  ui.link.addEventListener('focus', () => ui.link.select());
  const shared = sharedLink(location.search);
  if (shared) {
    ui.link.value = shared;
    history.replaceState(null, '', location.pathname + location.hash); // a reload starts empty
  }

  // --- Score controls -----------------------------------------------------------
  const adjust = () => {
    state.byHand = true;
    rearrange();
  };
  ui.split.addEventListener('change', () => {
    state.split = Number(ui.split.value);
    adjust();
  });
  ui.tempo.addEventListener('change', () => {
    const v = Number(ui.tempo.value);
    state.bpm = ui.tempo.value && v >= MIN_BPM && v <= MAX_BPM ? v : undefined;
    if (state.cache) state.cache.given = undefined;
    if (!state.bpm) ui.tempo.value = '';
    adjust();
  });
  // Many songs can be counted slow or fast, and one of the two is easier to read.
  for (const [button, by] of [[ui.half, 1 / 2], [ui.double, 2]]) {
    button.addEventListener('click', () => {
      if (state.cache) state.cache.given = undefined;
      state.bpm = Math.round((state.bpm ?? state.arr.bpm) * by); // also when the sheet of the last press is not there yet
      ui.tempo.value = String(state.bpm);
      offerTempos(state.bpm);
      adjust();
    });
  }
  ui.tap.addEventListener('click', () => {
    const now = performance.now();
    if (state.taps.length && now - state.taps.at(-1) > TAP_RESET_MS) state.taps = [];
    state.taps.push(now);
    const bpm = tapTempo(state.taps.map((t) => t / 1000));
    if (bpm >= MIN_BPM && bpm <= MAX_BPM) {
      if (state.cache) state.cache.given = undefined;
      state.bpm = Math.round(bpm);
      ui.tempo.value = String(state.bpm);
      clearTimeout(state.tapTimer);
      state.tapTimer = setTimeout(adjust, TAP_SETTLE_MS);
    }
  });
  ui.print.addEventListener('click', () => window.print());
  root.dataset.ready = 'true';
  if (!root.hidden) strings.strum();
  // Load ahead while the visitor looks for a song, but only for this tab.
  const loadAhead = () => root.hidden || prepare();
  setTimeout(loadAhead, LOAD_AFTER);
  window.addEventListener('hashchange', () => setTimeout(loadAhead, LOAD_AFTER));
  for (const a of [$('tx-dl-xml'), $('tx-dl-midi'), $('tx-dl-played')]) {
    a.addEventListener('click', (e) => a.hasAttribute('href') || e.preventDefault());
  }
}
