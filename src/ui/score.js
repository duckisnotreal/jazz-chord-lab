// Score area (browser): render MusicXML with OpenSheetMusicDisplay (loaded
// lazily, the first time a score renders) and keep the MusicXML / MIDI
// download links fresh (old Blob URLs are revoked).
import { loadScript } from '../audio/load-script.js';
import { chordNames, toMusicXML, fileName } from '../export/musicxml.js';
import { toMidi } from '../export/midi.js';
import { prettySymbol } from '../music/theory.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const NARROW = 500; // px: on a phone the notes are smaller, so that two bars fit on a line
const MARK_ROOM = 2; // staff spaces around the bar that is played
const TAP_ROOM = 7; // staff spaces above or below a bar that still count as the bar
const SCROLL_ROOM = 90; // px
const PLAYER_ROOM = 130; // px at the bottom, behind the player
const SMALL = 0.7;
const PAPER = 1000; // px across a printed page, at these sizes of the notes:
const PAPER_PIANO = 1.08;
const PAPER_BAND = 0.85;
const RESIZE_MS = 250; // redraw once the width has settled this long

let osmdLib; // Promise<opensheetmusicdisplay namespace>

function loadOsmd() {
  if (!osmdLib) {
    osmdLib = loadScript(new URL('../../vendor/opensheetmusicdisplay.min.js', import.meta.url)).then(
      () => globalThis.opensheetmusicdisplay,
    );
    osmdLib.catch(() => (osmdLib = undefined));
  }
  return osmdLib;
}

/** Chord symbols on the drawn score as on the chart: C6, G7alt, B\u266d7\u266d9. */
function nameChords(lib, rules) {
  const { ChordSymbolEnum } = lib;
  const signs = (list) => list.map((x) => x.replace('#', '\u266f').replace('b', '\u266d')); // the library compares them as text
  rules.resetChordAccidentalTexts(rules.ChordAccidentalTexts, true);
  rules.resetChordSymbolLabelTexts(rules.ChordSymbolLabelTexts);
  rules.setChordSymbolLabelText(ChordSymbolEnum.majorsixth, '6');
  rules.setChordSymbolLabelText(ChordSymbolEnum.majorminor, 'mMaj7');
  rules.setChordSymbolLabelText(ChordSymbolEnum.augmentedseventh, '7\u266f5');
  rules.RenderMeasureNumbersOnlyAtSystemStart = true;
  rules.CustomChords.length = 0;
  for (const { name, kind, add, alter, subtract } of chordNames()) rules.addChordName(prettySymbol(name), kind.replace(/-/g, ''), signs(add), signs(alter), signs(subtract));
}

/**
 * @template T
 * @param {HTMLElement} el where the score SVG goes
 * @param {{xml:HTMLAnchorElement, midi:HTMLAnchorElement}} links download anchors
 * @param {{toXml?:(music:T, meta:{title?:string})=>string, toMid?:(music:T)=>Uint8Array, names?:boolean, onBar?:(bar:number)=>void}} [opts]
 *   how the music is written (an Arrangement by default), whether players are named, and what a tap on a bar does
 */
export function createScore(el, links, { toXml = toMusicXML, toMid = toMidi, names = false, onBar = null } = {}) {
  let osmd = null;
  let urls = [];
  let token = 0; // bumped by every render and clear: older renders stop drawing
  let inflight = Promise.resolve(); // one OSMD load/render at a time

  // A long score takes about a second to draw, so it is redrawn once after a
  // resize, and only when the width really changed (OSMD's autoResize redraws
  // on every pause, height changes included).
  let loaded = false; // a score is loaded and may be drawn
  let drawnWidth = 0; // 0 while the loaded score is not drawn yet
  let resizeTimer = 0;
  let printing = false;
  /** Draw the loaded score at the current width. Width 0 means the tab is hidden: showing it draws. */
  const draw = () => {
    const width = el.clientWidth;
    if (!loaded || printing || !width || width === drawnWidth) return;
    drawnWidth = width;
    osmd.Zoom = width < NARROW ? SMALL : 1;
    osmd.render();
    if (marked !== null) mark(marked);
  };
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      draw();
    }, RESIZE_MS);
  }).observe(el);

  // The bar that is played, and which bar was tapped.
  const marker = document.createElement('span');
  marker.className = 'score-mark';
  let marked = null;
  /** Where a bar is drawn, in pixels inside `el`. */
  const boxOf = (bar) => {
    const staves = osmd?.GraphicSheet?.MeasureList?.[bar];
    const svg = el.querySelector('svg');
    if (!staves?.length || !svg) return null;
    const unit = 10 * osmd.Zoom;
    const a = staves[0].PositionAndShape;
    const b = staves.at(-1).PositionAndShape;
    const paper = svg.getBoundingClientRect();
    const frame = el.getBoundingClientRect();
    return {
      left: paper.left - frame.left + el.scrollLeft + a.AbsolutePosition.x * unit,
      top: paper.top - frame.top + (a.AbsolutePosition.y - MARK_ROOM) * unit,
      width: a.Size.width * unit,
      height: (b.AbsolutePosition.y - a.AbsolutePosition.y + 4 + 2 * MARK_ROOM) * unit,
    };
  };
  const inView = () => {
    const r = marker.getBoundingClientRect();
    return marker.isConnected && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
  };
  /**
   * Show which bar is played (null: none).
   * @param {number|null} bar
   * @param {boolean} [follow] scroll along, but only if the reader was looking at the bar before
   */
  function mark(bar, follow = false) {
    if (follow && bar === marked && marker.isConnected) return;
    const box = bar === null || !loaded || !drawnWidth ? null : boxOf(bar);
    const watched = follow && inView();
    marked = bar;
    if (!box) return marker.remove();
    if (!marker.isConnected) el.append(marker);
    for (const [k, v] of Object.entries(box)) marker.style[k] = `${v}px`;
    if (!watched) return;
    const r = marker.getBoundingClientRect();
    if (r.top < SCROLL_ROOM || r.bottom > window.innerHeight - PLAYER_ROOM) window.scrollBy({ top: r.top - window.innerHeight / 3, behavior: 'smooth' });
  }
  if (onBar) {
    el.addEventListener('click', (e) => {
      const frame = el.getBoundingClientRect();
      const x = e.clientX - frame.left + el.scrollLeft;
      const y = e.clientY - frame.top;
      const bars = osmd?.GraphicSheet?.MeasureList?.length ?? 0;
      let found = null;
      let nearest = TAP_ROOM * 10 * (osmd?.Zoom ?? 1); // the chord names above a bar belong to it
      for (let bar = 0; bar < bars; bar++) {
        const b = boxOf(bar);
        if (!b || x < b.left || x >= b.left + b.width) continue;
        const off = Math.max(b.top - y, y - b.top - b.height, 0);
        if (off < nearest) [found, nearest] = [bar, off];
      }
      if (found !== null) onBar(found);
    });
  }

  // Paper gets a drawing of its own, in pages, with every system on one page.
  const redraw = (paper) => {
    printing = paper;
    el.style.width = paper ? `${PAPER}px` : '';
    osmd.setPageFormat(paper ? 'A4_P' : 'Endless');
    osmd.EngravingRules.RenderTitle = paper;
    if (paper) {
      osmd.Zoom = names ? PAPER_BAND : PAPER_PIANO;
      osmd.render();
      // The question marks over unsure chords are for the screen, where the other names are one tap away.
      for (const text of el.querySelectorAll('svg text')) if (text.textContent === '?') text.remove();
    } else {
      drawnWidth = 0;
      draw();
    }
  };
  window.addEventListener('beforeprint', () => {
    if (loaded && drawnWidth && el.clientWidth && !printing) redraw(true);
  });
  window.addEventListener('afterprint', () => printing && redraw(false));

  const setLink = (a, blob, name) => {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    a.href = url;
    a.download = name;
    a.removeAttribute('aria-disabled');
  };

  /** Drop the score and disable the downloads. */
  const clear = () => {
    token++;
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    for (const a of [links.xml, links.midi]) {
      a.removeAttribute('href');
      a.setAttribute('aria-disabled', 'true');
    }
    osmd?.clear();
    el.replaceChildren();
    osmd = null;
    loaded = false;
    drawnWidth = 0;
    marked = null;
  };

  /** Write the downloads only; returns the MusicXML. */
  const write = (arr, title) => {
    token++;
    const xml = toXml(arr, { title });
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    const base = fileName(title);
    setLink(links.xml, new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${base}.musicxml`);
    setLink(links.midi, new Blob([toMid(arr)], { type: 'audio/midi' }), `${base}.mid`);
    return xml;
  };

  /**
   * Write the downloads and render the score. A render that a later render or
   * clear() overtakes, or whose isCurrent() turns false, stops after its
   * current await and draws nothing.
   * @param {T} arr
   * @param {string} [title]
   * @param {()=>boolean} [isCurrent]
   * @returns {Promise<boolean>} true when this render was not overtaken
   */
  const render = async (arr, title, isCurrent = () => true) => {
    const xml = write(arr, title);
    const my = token;
    const stale = () => my !== token || !isCurrent();
    const prev = inflight;
    let done;
    inflight = new Promise((r) => (done = r));
    try {
      await prev;
      if (stale()) return false;
      const lib = await loadOsmd();
      if (stale()) return false;
      if (!osmd) {
        el.replaceChildren();
        osmd = new lib.OpenSheetMusicDisplay(el, {
          backend: 'svg',
          autoResize: false,
          drawTitle: false,
          drawPartNames: names,
          drawPartAbbreviations: false,
          drawingParameters: names ? 'compact' : 'compacttight',
        });
        nameChords(lib, osmd.EngravingRules);
      }
      loaded = false; // no resize redraw while the new score loads
      await osmd.load(xml);
      if (stale()) return false;
      loaded = true;
      drawnWidth = 0;
      draw();
      if (arr.split !== undefined) links.xml.dataset.split = String(arr.split);
      return true;
    } finally {
      done();
    }
  };

  return { render, write, clear, mark };
}
