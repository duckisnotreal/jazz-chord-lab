// Tab routing: show #transcribe, #jazzier, #band or #ear based on location.hash (default: transcribe).
// In the browser it also starts the four tabs.
import { initTranscribe } from './ui/transcribe.js';
import { initJazzier } from './ui/jazzier.js';
import { initBand } from './ui/band.js';
import { initEar } from './ui/ear.js';
import { initLanguage } from './i18n.js';

const TABS = ['transcribe', 'jazzier', 'band', 'ear'];

/** Tab name for a hash like '#ear'; unknown or empty falls back to 'transcribe'. */
export function tabFromHash(hash) {
  const name = String(hash || '').replace(/^#/, '');
  return TABS.includes(name) ? name : 'transcribe';
}

function showTab(name) {
  for (const t of TABS) {
    const section = document.getElementById(t);
    if (section) section.hidden = t !== name;
  }
  const hint = document.querySelector('.hint'); // about recordings
  if (hint) hint.hidden = name !== 'transcribe';
  document.querySelectorAll('[data-tab]').forEach((a) => {
    if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function route() {
  showTab(tabFromHash(location.hash));
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', route);
  route();
  const transcribe = document.getElementById('transcribe');
  if (transcribe) initTranscribe(transcribe);
  const jazzier = document.getElementById('jazzier');
  if (jazzier) initJazzier(jazzier);
  const band = document.getElementById('band');
  if (band) initBand(band);
  const ear = document.getElementById('ear');
  if (ear) initEar(ear);
  const language = document.getElementById('language');
  if (language) initLanguage(/** @type {HTMLButtonElement} */ (language));
}
