// Score area (browser): render MusicXML with OpenSheetMusicDisplay (loaded
// lazily, the first time a score renders) and keep the MusicXML / MIDI
// download links fresh (old Blob URLs are revoked).
import { loadScript } from '../audio/load-script.js';
import { toMusicXML, fileName } from '../export/musicxml.js';
import { toMidi } from '../export/midi.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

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

  const setLink = (a, blob, name) => {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    a.href = url;
    a.download = name;
    a.removeAttribute('aria-disabled');
  };

  /** Drop the score and disable the downloads. */
  const clear = () => {
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    for (const a of [links.xml, links.midi]) {
      a.removeAttribute('href');
      a.setAttribute('aria-disabled', 'true');
    }
    osmd?.clear();
    el.replaceChildren();
    osmd = null;
  };

  /**
   * Write the downloads and render the score.
   * @param {Arrangement} arr
   * @param {string} [title]
   */
  const render = async (arr, title) => {
    const xml = toMusicXML(arr, { title });
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
    const base = fileName(title);
    setLink(links.xml, new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${base}.musicxml`);
    setLink(links.midi, new Blob([toMidi(arr)], { type: 'audio/midi' }), `${base}.mid`);
    const lib = await loadOsmd();
    if (!osmd) {
      el.replaceChildren();
      osmd = new lib.OpenSheetMusicDisplay(el, {
        backend: 'svg',
        autoResize: true,
        drawTitle: false,
        drawPartNames: false,
        drawingParameters: 'compacttight',
      });
    }
    await osmd.load(xml);
    osmd.render();
    links.xml.dataset.split = String(arr.split);
  };

  return { render, clear };
}
