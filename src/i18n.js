// The page in English or Vietnamese. The page is written in English; when
// Vietnamese is chosen, every text that appears is looked up in the site's own
// dictionary (i18n-vi.js) and shown in Vietnamese, also texts that come later.
import { ENTRIES } from './i18n-vi.js';

const STORE = 'language';
const ATTRIBUTES = ['aria-label', 'placeholder', 'title', 'data-empty'];
const SKIP = 'script, style, svg, input, textarea, [translate="no"]';

const tidy = (s) => s.replace(/\s+/g, ' ').trim();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const plain = new Map();
const patterns = []; // {test, names, vi}
for (const [en, vi] of ENTRIES) {
  if (!/\{\w+\}/.test(en)) {
    plain.set(en, vi);
    continue;
  }
  const names = [];
  const source = escape(en).replace(/\\\{(\w+)\\\}/g, (_, name) => {
    names.push(name);
    return '(.+?)';
  });
  patterns.push({ test: new RegExp(`^${source}$`), names, vi, fixed: en.replace(/\{\w+\}/g, '').length });
}
patterns.sort((a, b) => b.fixed - a.fixed); // the entry that says the most about a text wins

/**
 * A text in Vietnamese; null when the dictionary does not have it (a chord
 * name, a number, a link). What fills a gap such as {list} is translated too.
 * @param {string} text
 * @returns {string|null}
 */
export function vietnamese(text) {
  const key = tidy(text);
  if (!key) return null;
  const same = plain.get(key);
  if (same !== undefined) return same;
  for (const { test, names, vi } of patterns) {
    const found = test.exec(key);
    if (!found) continue;
    const gaps = Object.fromEntries(names.map((name, i) => [name, found[i + 1]]));
    return vi.replace(/\{(\w+)\}/g, (_, name) => (name.startsWith('list') ? listOf(gaps[name]) : vietnamese(gaps[name]) ?? gaps[name]));
  }
  return null;
}

/** "a, b and c" with each part translated. */
const listOf = (text) => {
  const parts = text.split(/, | and /).map((p) => vietnamese(p) ?? p);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} và ${parts.at(-1)}` : parts[0];
};

let language = 'en';
/** What is shown for each text of the page, and the English it stands for. */
const shown = new WeakMap(); // text node or element -> {place: {en, vi}}

/** Show one text (a text node, or an attribute of an element) in the language chosen. */
function show(owner, place, read, write) {
  const now = read();
  if (!now) return;
  const all = shown.get(owner) ?? {};
  const known = all[place];
  // Changed since: the page wrote a new English text.
  const en = known && now === known.vi ? known.en : now;
  if (language === 'en') {
    if (en !== now) write(en);
    return;
  }
  const found = vietnamese(en);
  if (found === null) return;
  const vi = `${/^\s*/.exec(en)[0]}${found}${/\s*$/.exec(en)[0]}`;
  if (known?.en !== en || known.vi !== vi) shown.set(owner, { ...all, [place]: { en, vi } });
  if (vi !== now) write(vi);
}

const showNode = (node) => {
  if (node.parentElement && !node.parentElement.closest(SKIP)) show(node, 'text', () => node.data, (v) => (node.data = v));
};
const showAttributes = (el) => {
  if (el.closest('[translate="no"]')) return;
  for (const name of ATTRIBUTES) if (el.hasAttribute(name)) show(el, name, () => el.getAttribute(name), (v) => el.setAttribute(name, v));
};
function showAll(root) {
  if (root.nodeType === Node.TEXT_NODE) return showNode(root);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walk.currentNode; n; n = walk.nextNode()) n.nodeType === Node.TEXT_NODE ? showNode(n) : showAttributes(n);
}

const watcher = typeof MutationObserver === 'undefined' ? null : new MutationObserver((changes) => {
  for (const c of changes) {
    if (c.type === 'childList') c.addedNodes.forEach(showAll);
    else if (c.type === 'characterData') showNode(c.target);
    else showAttributes(c.target);
  }
});

export const currentLanguage = () => language;

/** @param {'en'|'vi'} next */
export function setLanguage(next) {
  language = next === 'vi' ? 'vi' : 'en';
  document.documentElement.lang = language;
  watcher.disconnect();
  showAll(document.documentElement);
  // English texts are shown as they are written: nothing to watch.
  if (language === 'vi') watcher.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  try {
    localStorage.setItem(STORE, language);
  } catch { /* private window: the choice lasts for this visit */ }
}

/** The switch in the header. @param {HTMLButtonElement} button */
export function initLanguage(button) {
  const draw = () => {
    // Always written in the language it leads to.
    button.textContent = language === 'vi' ? 'English' : 'Tiếng Việt';
    button.lang = language === 'vi' ? 'en' : 'vi';
    button.dataset.short = button.lang.toUpperCase(); // on a phone
    button.setAttribute('aria-label', button.textContent);
  };
  let saved = null;
  try {
    saved = localStorage.getItem(STORE);
  } catch { /* private window */ }
  if (saved === 'vi') setLanguage('vi');
  draw();
  button.addEventListener('click', () => {
    setLanguage(language === 'vi' ? 'en' : 'vi');
    draw();
  });
}
