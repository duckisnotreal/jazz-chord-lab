// Tab routing: show #transcribe or #ear based on location.hash (default: transcribe).

const TABS = ['transcribe', 'ear'];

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
}
