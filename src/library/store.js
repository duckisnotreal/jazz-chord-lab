// Sheets that are kept in this browser: a small card for the list, and the
// sheet itself as bytes. Every person who logs in here has their own.

/**
 * @typedef {{owner:string, id:string, name:string, seconds:number, bpm:number, ear:string, made:number, changed:number,
 *   paper:number, named?:number, newCard?:boolean, newPaper?:boolean, gone?:boolean}} Kept
 *   made, changed, paper, named: when the sheet was first made, when anything of it changed, which version of the sheet
 *   itself it is, and when the name was given by hand, in ms; newCard, newPaper, gone: what the account does not know yet
 */

const DATABASE = 'noctave-sheets';
const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const open = () => {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('cards', { keyPath: ['owner', 'id'] });
    request.result.createObjectStore('papers');
  };
  return done(request).then((base) => {
    base.onversionchange = () => base.close(); // a newer page in another tab must not wait for this one
    return base;
  });
};

/** Without storage (some private windows): kept until the page is closed. */
export function memoryStore() {
  const cards = new Map();
  const papers = new Map();
  const at = (owner, id) => `${owner} ${id}`;
  return {
    /** @param {string} owner @returns {Promise<Kept[]>} */
    cards: async (owner) => [...cards.values()].filter((card) => card.owner === owner),
    /** The bytes of a sheet; undefined when they are not here. @returns {Promise<Uint8Array|undefined>} */
    paper: async (owner, id) => papers.get(at(owner, id)),
    /** @param {Kept} card @param {Uint8Array} [paper] left as it was when there is none @param {boolean} [old] the one that is here is an older version: forget it */
    async save(card, paper, old = false) {
      cards.set(at(card.owner, card.id), card);
      if (paper) papers.set(at(card.owner, card.id), paper);
      else if (old) papers.delete(at(card.owner, card.id));
    },
    async remove(owner, id) {
      cards.delete(at(owner, id));
      papers.delete(at(owner, id));
    },
  };
}

/** @returns {ReturnType<typeof memoryStore>} */
export function deviceStore() {
  let base = null; // Promise of the database
  let spare = null; // when there is no storage
  /** One piece of work, all of it or nothing. iPhones lose the connection while the page sleeps: then once more. */
  const run = async (mode, work, again = true) => {
    if (spare) return work(null);
    try {
      base ??= open();
      const transaction = (await base).transaction(['cards', 'papers'], mode);
      const finished = new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = transaction.onerror = (e) => reject(transaction.error ?? e.target.error); // an error comes before the transaction knows of it
      });
      const answer = await work(transaction.objectStore('cards'), transaction.objectStore('papers'));
      await finished;
      return answer;
    } catch (err) {
      (await base?.catch(() => null))?.close();
      base = null;
      if (again && err?.name !== 'QuotaExceededError') return run(mode, work, false);
      throw err;
    }
  };
  /** The first call finds out whether there is storage at all. */
  const either = (name, mode, work) => async (...args) => {
    if (!spare) {
      try {
        return await run(mode, (cards, papers) => work(cards, papers, ...args));
      } catch (err) {
        if (err?.name === 'QuotaExceededError') throw err;
        spare ??= memoryStore();
      }
    }
    return spare[name](...args);
  };
  return {
    cards: either('cards', 'readonly', (cards, papers, owner) => done(cards.getAll(IDBKeyRange.bound([owner], [owner, []])))),
    paper: either('paper', 'readonly', (cards, papers, owner, id) => done(papers.get([owner, id]))),
    save: either('save', 'readwrite', async (cards, papers, card, paper, old = false) => {
      cards.put(card);
      if (paper) papers.put(paper, [card.owner, card.id]);
      else if (old) papers.delete([card.owner, card.id]);
    }),
    remove: either('remove', 'readwrite', async (cards, papers, owner, id) => {
      cards.delete([owner, id]);
      papers.delete([owner, id]);
    }),
  };
}
