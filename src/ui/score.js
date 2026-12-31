// Score area (browser): render MusicXML with OpenSheetMusicDisplay (loaded
// lazily, the first time a score renders) and keep the MusicXML / MIDI
// download links fresh (old Blob URLs are revoked). The PDF is made when it is
// asked for.
import { currentLanguage, vietnamese } from '../i18n.js';
import { loadScript } from '../audio/load-script.js';
import { chordNames, toMusicXML, fileName } from '../export/musicxml.js';
import { toMidi } from '../export/midi.js';
import { keyName, prettySymbol } from '../music/theory.js';
import { pdfOf } from './paper.js';
import { placed, style, teach } from './typeset.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const NARROW = 500; // px: on a phone the notes are smaller, so that two bars fit on a line
const MARK_ROOM = 2; // staff spaces around the bar that is played
const TAP_ROOM = 7; // staff spaces above or below a bar that still count as the bar
const SCROLL_ROOM = 90; // px
const PLAYER_ROOM = 130; // px at the bottom, behind the player
const CHORDS = 40; // px above a bar for the names of its chords
const SMALL = 0.7;
const PAPER = 1000; // px across a printed page, at these sizes of the notes:
const PAPER_PIANO = 0.92; // a staff is 7 mm high, as in most piano books
const PAPER_BAND = 0.85;
const RESIZE_MS = 250; // redraw once the width has settled this long

let osmdLib; // Promise<opensheetmusicdisplay namespace>

function loadOsmd() {
  if (!osmdLib) {
    osmdLib = loadScript(new URL('../../vendor/opensheetmusicdisplay.min.js', import.meta.url)).then(
      () => {
        teach(globalThis.opensheetmusicdisplay);
        return globalThis.opensheetmusicdisplay;
      },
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

/** The title that a sheet is written with. */
const titleIn = (xml) => new DOMParser().parseFromString(/<work-title>.*?<\/work-title>/s.exec(xml)?.[0] ?? '<x/>', 'text/xml').documentElement.textContent;

/** Until the page has been painted: what comes next keeps it busy. */
const painted = () => new Promise((resolve) => setTimeout(resolve, 50));
const TYPED_MS = 400; // a new name counts this long after the last key
const tidy = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * @template T
 * @param {HTMLElement} el where the score SVG goes
 * @param {{xml:HTMLAnchorElement, midi:HTMLAnchorElement, played?:HTMLAnchorElement, pdf:HTMLButtonElement, name:HTMLInputElement}} links the
 *   downloads, and the name that the visitor gives the sheet
 * @param {{toXml?:(music:T, meta:{title?:string})=>string, toMid?:(music:T)=>Uint8Array, toPlayed?:()=>Uint8Array, names?:boolean, onBar?:(bar:number)=>void, onName?:(name:string)=>void, covered?:()=>number, above?:()=>number}} [opts]
 *   how the music is written (an Arrangement by default), the performance as MIDI for links.played, whether players are named, what a tap on a bar does, and
 *   who wants to know a new name; covered: from where on, in px from the top of the window, something else covers the sheet; above: how much is covered there at the top
 */
export function createScore(el, links, { toXml = toMusicXML, toMid = toMidi, toPlayed, names = false, onBar = null, onName = null, covered = () => window.innerHeight - PLAYER_ROOM, above = () => 0 } = {}) {
  let osmd = null;
  const files = [links.xml, links.midi, links.played].filter(Boolean);
  let urls = [];
  let written = null; // {music, title, full, xml, pdf}: what the downloads hold; full: the title with the version; pdf: the URL of it once it is made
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
    light(lit);
    if (marked !== null) mark(marked, followed && 'bring'); // a phone was turned: the bar is somewhere else now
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
  let followed = false; // the page has gone along with it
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
   * @param {boolean|'bring'} [follow] scroll along, but only if the reader was looking at the bar before; 'bring': in any case
   */
  function mark(bar, follow = false) {
    if (follow === true && bar === marked && marker.isConnected) return;
    const box = bar === null || !loaded || !drawnWidth ? null : boxOf(bar);
    const watched = follow === 'bring' || (follow && inView());
    marked = bar;
    followed = Boolean(watched && box);
    if (!box) return marker.remove();
    if (!marker.isConnected) el.append(marker);
    for (const [k, v] of Object.entries(box)) marker.style[k] = `${v}px`;
    if (!watched) return;
    const r = marker.getBoundingClientRect();
    const free = covered();
    const top = above();
    // A little below the middle of what can be seen: the chord names are above the bar.
    if (r.top < top + SCROLL_ROOM || r.bottom > free) window.scrollBy({ top: r.top - top - Math.max(CHORDS, Math.min(window.innerHeight / 3, (free - top - r.height) / 2)), behavior: 'smooth' });
  }
  let lit = [];
  /** Which bars somebody can play: a gold line under each. @param {number[]} bars @param {number[]} [fresh] of them: since this moment, a light runs over them */
  function light(bars, fresh = []) {
    lit = bars;
    for (const old of el.querySelectorAll('.score-known')) old.remove();
    if (!loaded || !drawnWidth) return;
    for (const bar of bars) {
      const box = boxOf(bar);
      if (!box) continue;
      const line = document.createElement('span');
      line.className = 'score-known';
      for (const [k, v] of Object.entries(box)) line.style[k] = `${v}px`;
      if (fresh.includes(bar)) {
        line.classList.add('fresh');
        line.style.setProperty('--after', String(fresh.indexOf(bar)));
      }
      el.append(line);
    }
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

  const open = (lib, place) => {
    const sheet = new lib.OpenSheetMusicDisplay(place, {
      backend: 'svg',
      autoResize: false,
      drawTitle: false,
      drawPartNames: names,
      drawPartAbbreviations: false,
      drawingParameters: names ? 'compact' : 'compacttight',
    });
    nameChords(lib, sheet.EngravingRules);
    style(sheet.EngravingRules);
    return sheet;
  };

  // Paper gets a drawing of its own, in pages, with every system on one page.
  const drawPages = (sheet, place) => {
    place.style.width = `${PAPER}px`;
    sheet.setPageFormat('A4_P');
    sheet.EngravingRules.RenderTitle = true;
    sheet.Zoom = names ? PAPER_BAND : PAPER_PIANO;
    sheet.render();
    // The question marks over unsure chords are for the screen, where the other names are one tap away.
    for (const text of place.querySelectorAll('svg text')) if (text.textContent === '?') text.remove();
  };
  const redraw = (paper) => {
    printing = paper;
    if (paper) {
      osmd.Sheet.TitleString = titleIn(written.xml); // the name may be newer than this drawing
      return drawPages(osmd, el);
    }
    el.style.width = '';
    osmd.setPageFormat('Endless');
    osmd.EngravingRules.RenderTitle = false;
    drawnWidth = 0;
    draw();
  };
  const pageTitle = document.title;
  window.addEventListener('beforeprint', () => {
    if (!loaded || !drawnWidth || !el.clientWidth || printing) return;
    rename();
    redraw(true);
    if (written.full) document.title = fileName(written.full); // a printer that saves a PDF calls it so
  });
  window.addEventListener('afterprint', () => {
    if (!printing) return;
    redraw(false);
    document.title = pageTitle;
  });

  /** The pages once more, out of sight: the sheet on the screen stays as it is. */
  const pagesOf = async (xml) => {
    const lib = await loadOsmd();
    const place = document.createElement('div');
    place.className = 'score-pages';
    document.body.append(place);
    try {
      const sheet = open(lib, place);
      await sheet.load(placed(xml));
      drawPages(sheet, place);
      return [...place.querySelectorAll('svg')];
    } finally {
      place.remove();
    }
  };
  let making = false; // a PDF was asked for and is on its way
  const askForPdf = (label = making ? 'Making the PDF…' : 'Download PDF') => {
    links.pdf.textContent = label;
    links.pdf.disabled = !written;
    if (making) links.pdf.setAttribute('aria-busy', 'true');
    else links.pdf.removeAttribute('aria-busy');
  };
  const savePdf = async () => {
    if (!written || making) return;
    making = true;
    let problem;
    try {
      while (written && !written.pdf) { // once more when the sheet has changed meanwhile
        const mine = written;
        askForPdf();
        await painted();
        const file = await pdfOf(await pagesOf(mine.xml), mine.full);
        if (mine !== written) continue;
        mine.pdf = URL.createObjectURL(new Blob([file], { type: 'application/pdf' }));
        urls.push(mine.pdf);
      }
    } catch (err) {
      console.warn('No PDF:', err);
      problem = 'No PDF this time. Try again';
    }
    making = false;
    askForPdf(problem);
    if (!written?.pdf) return;
    const a = document.createElement('a');
    a.href = written.pdf;
    a.download = `${fileName(written.full)}.pdf`;
    a.click();
  };

  /** The name in the box, on the sheet and on the files. */
  let typing = 0; // a timer while there are letters that do not count yet
  const settle = () => {
    clearTimeout(typing);
    typing = 0;
  };
  const rename = () => {
    settle();
    const name = tidy(links.name.value);
    if (!written || !name || name === written.title) return;
    fill(written.music, name);
    onName?.(name);
  };
  links.name.addEventListener('input', () => {
    settle();
    typing = setTimeout(rename, TYPED_MS);
  });
  links.name.addEventListener('change', () => {
    rename();
    links.name.value = written?.title ?? ''; // it cannot be empty
  });
  // On a phone the box may still be open when a download is pressed: first the name, then the file.
  for (const a of [...files, links.pdf]) a.addEventListener('click', rename);
  links.pdf.addEventListener('click', savePdf);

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
    for (const a of files) {
      a.removeAttribute('href');
      a.setAttribute('aria-disabled', 'true');
    }
    written = null;
    askForPdf();
    settle();
    links.name.value = '';
    links.name.disabled = true;
    osmd?.clear();
    el.replaceChildren();
    osmd = null;
    loaded = false;
    drawnWidth = 0;
    marked = null;
  };

  /** Fill the downloads. */
  const fill = (arr, title = '') => {
    const say = (text) => (currentLanguage() === 'vi' ? vietnamese(text) : null) ?? text;
    const key = arr.by ? [say(`in ${keyName(arr.key)}`)] : [];
    const part = arr.part ? [arr.part === 'bass' ? say('bass') : say('singer')] : [];
    const called = (name, ...how) => (how.length ? `${name} (${how.join(', ')})` : name);
    const full = called(title, ...(arr.easy ? [say('easy')] : []), ...part, ...key); // on the sheet and on its files
    const xml = toXml(arr, { title: full });
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    const base = fileName(full);
    setLink(links.xml, new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${base}.musicxml`);
    setLink(links.midi, new Blob([toMid(arr)], { type: 'audio/midi' }), `${base}.mid`);
    if (links.played) setLink(links.played, new Blob([toPlayed()], { type: 'audio/midi' }), called(fileName(title), ...part, 'as played', ...key) + '.mid');
    written = { music: arr, title, full, xml, pdf: '' };
    askForPdf();
    return xml;
  };
  /** Write the downloads only; returns the MusicXML. A name typed a moment ago counts more than the title given. */
  const write = (arr, title = '') => {
    token++;
    const typed = typing ? tidy(links.name.value) : '';
    settle();
    links.name.disabled = false;
    if (typed && typed !== title) onName?.(typed);
    else if (document.activeElement !== links.name) links.name.value = title;
    return fill(arr, typed || title);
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
        osmd = open(lib, el);
      }
      loaded = false; // no resize redraw while the new score loads
      await osmd.load(placed(xml));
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

  return { render, write, clear, mark, light };
}
