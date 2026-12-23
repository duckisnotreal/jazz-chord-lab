// Score area (browser): render MusicXML with OpenSheetMusicDisplay (loaded
// lazily, the first time a score renders) and keep the MusicXML / MIDI
// download links fresh (old Blob URLs are revoked).
import { loadScript } from '../audio/load-script.js';
import { toMusicXML, fileName } from '../export/musicxml.js';
import { toMidi } from '../export/midi.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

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

/**
 * @param {HTMLElement} el where the score SVG goes
 * @param {{xml:HTMLAnchorElement, midi:HTMLAnchorElement}} links download anchors
 */
export function createScore(el, links) {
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
  /** Draw the loaded score at the current width. Width 0 means the tab is hidden: showing it draws. */
  const draw = () => {
    const width = el.clientWidth;
    if (!loaded || !width || width === drawnWidth) return;
    drawnWidth = width;
    osmd.render();
  };
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      draw();
    }, RESIZE_MS);
  }).observe(el);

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
  };

  /**
   * Write the downloads and render the score. A render that a later render or
   * clear() overtakes, or whose isCurrent() turns false, stops after its
   * current await and draws nothing.
   * @param {Arrangement} arr
   * @param {string} [title]
   * @param {()=>boolean} [isCurrent]
   * @returns {Promise<boolean>} true when this render was not overtaken
   */
  const render = async (arr, title, isCurrent = () => true) => {
    const my = ++token;
    const stale = () => my !== token || !isCurrent();
    const xml = toMusicXML(arr, { title });
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    const base = fileName(title);
    setLink(links.xml, new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${base}.musicxml`);
    setLink(links.midi, new Blob([toMidi(arr)], { type: 'audio/midi' }), `${base}.mid`);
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
          drawPartNames: false,
          drawingParameters: 'compacttight',
        });
      }
      loaded = false; // no resize redraw while the new score loads
      await osmd.load(xml);
      if (stale()) return false;
      loaded = true;
      drawnWidth = 0;
      draw();
      links.xml.dataset.split = String(arr.split);
      return true;
    } finally {
      done();
    }
  };

  return { render, clear };
}
