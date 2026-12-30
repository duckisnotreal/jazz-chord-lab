// Which bars of which piece somebody can play already. It stays in the browser.
const KEY = 'noctave-learned';
const MOST = 200; // pieces; the ones that were practised last

const read = (store) => {
  try {
    const all = JSON.parse(store.getItem(KEY));
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
};

/**
 * @param {string} piece one version of one song
 * @param {number} bars how many it has: when the sheet was written anew with others, the old ones say nothing
 * @param {Storage} [store]
 */
export function learnedOf(piece, bars, store = globalThis.localStorage) {
  const mine = read(store).find((x) => x.piece === piece && x.bars === bars);
  const known = new Set(mine?.known);
  return {
    /** Whether all bars of a part are learned. @param {{from:number, to:number}} part */
    has({ from, to }) {
      for (let b = from; b < to; b++) if (!known.has(b)) return false;
      return true;
    },
    /** The bars, in order. */
    get bars() {
      return [...known].filter((b) => b < bars).sort((a, b) => a - b);
    },
    /** How much of the piece, 0 to 1. */
    get share() {
      return bars ? known.size / bars : 0;
    },
    /** @param {{from:number, to:number}} part @param {boolean} on */
    set({ from, to }, on) {
      for (let b = from; b < to; b++) known[on ? 'add' : 'delete'](b);
      const others = read(store).filter((x) => x.piece !== piece);
      try {
        store.setItem(KEY, JSON.stringify([{ piece, bars, known: [...known].sort((a, b) => a - b) }, ...others].slice(0, MOST)));
      } catch { /* a full or closed store: it counts until the page is left */ }
    },
  };
}
