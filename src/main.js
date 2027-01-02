// Tab routing: show #transcribe, #clear, #chords, #jazzier, #band or #ear based on location.hash (default: transcribe).
// In the browser it also starts the six tabs, and the login on a site that has one.
import { initTranscribe } from './ui/transcribe.js';
import { initClear } from './ui/clear.js';
import { initChords } from './ui/chords.js';
import { initJazzier } from './ui/jazzier.js';
import { initBand } from './ui/band.js';
import { initEar } from './ui/ear.js';
import { initLanguage } from './i18n.js';
import { initAccount } from './ui/account.js';
import { createAccount, OPEN } from './account/account.js';
import { FIREBASE } from './account/config.js';
import { createLibrary } from './library/library.js';
import { deviceStore } from './library/store.js';
import { initMotion } from './ui/motion.js';
import { initPress, slide } from './ui/press.js';
import { initTheme } from './ui/theme.js';
import { initLid } from './ui/lid.js';
import { initKeysBelow } from './ui/keys-below.js';
import { within } from './hear/download.js';

const TABS = ['transcribe', 'clear', 'chords', 'jazzier', 'band', 'ear'];
const LAST_WORDS = 5000; // ms that a logout waits for what still has to go to the account

/** Tab name for a hash like '#ear'; unknown or empty falls back to 'transcribe'. */
export function tabFromHash(hash) {
  const name = String(hash || '').replace(/^#/, '');
  return TABS.includes(name) ? name : 'transcribe';
}

const ARRIVE = 400; // ms, longer than the movement in styles.css
let arrived = 0;
function showTab(name) {
  const marked = () => ['.tabs', '.pair'].map((row) => document.querySelector(`${row} [aria-current]`));
  const [before, beside] = marked();
  const way = before ? TABS.indexOf(name) - TABS.indexOf(before.dataset.tab) : 0;
  if (way) {
    const main = document.querySelector('main');
    main.dataset.from = way > 0 ? 'right' : 'left';
    clearTimeout(arrived);
    arrived = setTimeout(() => delete main.dataset.from, ARRIVE); // what comes later on this page does not come from the side
  }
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
  const [now, here] = marked();
  slide(before, now, '::after');
  slide(beside, here, '::after');
}

function route() {
  showTab(tabFromHash(location.hash));
}

/** Whether another page shows this one inside itself, perhaps to have its buttons pressed: then there is nothing to see. */
const framed = () => window.top !== window.self;

if (typeof window !== 'undefined') {
  document.documentElement.hidden = framed();
  initMotion(document.getElementById('motion'), /** @type {any} */ (document.getElementById('motion-switch')));
  initTheme(/** @type {any} */ (document.getElementById('theme')));
  initPress(document);
  initLid(/** @type {any} */ (document.getElementById('menu')), /** @type {any} */ (document.getElementById('lid')));
  window.addEventListener('hashchange', route);
  route();
  let account = OPEN;
  let login = null;
  const library = createLibrary({ store: deviceStore(), cloud: () => (login?.state.phase === 'in' ? login.service : null) });
  if (FIREBASE) {
    login = createAccount({
      connect: async () => {
        const service = await (await import('./account/service.js')).createService(FIREBASE);
        // What was made, changed or deleted a moment ago is told to the account first: later nobody may.
        const leave = () => within(library.flush(), LAST_WORDS).then(service.leave);
        return { ...service, leave };
      },
    });
    account = initAccount((id) => document.getElementById(id), login);
    let phase = '';
    login.watch((state) => {
      if (state.phase === phase) return;
      phase = state.phase;
      if (phase !== 'loading') library.of(phase === 'unconfirmed' ? '' : state.uid); // the sheets on this device also when the line is gone
    });
    login.start();
  } else library.of('me'); // the button and the line for a login stay empty
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? library.flush() : library.refresh()));
  const chords = document.getElementById('chords');
  if (chords) initChords(chords, library); // these three before the song that they hear about
  const jazzier = document.getElementById('jazzier');
  if (jazzier) initJazzier(jazzier, library);
  const band = document.getElementById('band');
  if (band) initBand(band, library);
  const transcribe = document.getElementById('transcribe');
  if (transcribe) initTranscribe(transcribe, account, library);
  const clear = document.getElementById('clear');
  if (clear) initClear(clear);
  const ear = document.getElementById('ear');
  if (ear) initEar(ear);
  // Ear training asks which chord it was: the keys must not tell.
  initKeysBelow(/** @type {any} */ (document.getElementById('keys-below')), () => ear?.hidden === false);
  const language = document.getElementById('language');
  if (language) initLanguage(/** @type {HTMLButtonElement} */ (language));
}
