// Whether things may move. A device can ask for less ("Animation effects" in Windows, "Reduce motion" on an iPhone); on many
// computers at schools and offices that is switched off for everyone. So whoever sits there can switch it on for this site.
const KEY = 'noctave-motion';
const asks = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const chosen = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // no storage: as the device wants it
  }
};
let on = null; // the choice, while storage does not work

/** Nothing moves that need not. */
export const calm = () => asks() && (on ?? chosen()) !== 'on';

/** Tells styles.css, and shows the switch where the device asks for less. @param {HTMLElement} line @param {HTMLButtonElement} button */
export function initMotion(line, button) {
  const draw = () => {
    document.documentElement.toggleAttribute('data-calm', calm());
    line.hidden = !asks();
    button.textContent = calm() ? 'Turn animations on' : 'Turn animations off';
  };
  button.addEventListener('click', () => {
    on = calm() ? 'on' : 'off';
    try {
      localStorage.setItem(KEY, on);
    } catch { /* until the page is closed */ }
    draw();
  });
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener?.('change', draw);
  draw();
}
