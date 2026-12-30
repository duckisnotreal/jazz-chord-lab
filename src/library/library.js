// "My sheets": every sheet that someone has made, on this device and in the
// account, so that it is there on the phone and on the computer.
import { pack, unpack } from './pack.js';

/** @typedef {import('./store.js').Kept} Kept */
/** What the account keeps. @typedef {{name:string, seconds:number, bpm:number, ear:string, made:number, changed:number, paper:number, named?:number, gone?:boolean}} Card */
/**
 * @typedef {object} Cloud the account
 * @property {(since:number)=>Promise<{cards:(Card & {id:string})[], until:number}>} cards those that changed there after `since`
 * @property {(id:string, card:Card, paper?:Uint8Array)=>Promise<void>} saveSheet
 * @property {(id:string)=>Promise<Uint8Array|null>} sheet
 */

const LARGEST = 1_000_000; // bytes of a sheet that the account takes
const LONGEST = 200; // letters of a name: the same number in firebase/firestore.rules
const SOON = 4000; // ms after the last change that it goes to the account
const LATER = 60_000; // ms until the next try when the line was gone

/** For pages without storage, and tests of other things. */
export const NO_LIBRARY = { owner: '', get: () => undefined, keep: async () => {}, rename: async () => {}, open: async () => null };

/** What this device and the account know of one sheet, together: the newer name, and the newer sheet. */
const together = (mine, theirs) => {
  const { name, named = 0 } = (mine.named ?? 0) > (theirs.named ?? 0) ? mine : theirs;
  const { seconds, bpm, ear, paper } = mine.paper > theirs.paper ? mine : theirs;
  return { name, named, seconds, bpm, ear, paper, made: theirs.made, changed: Math.max(mine.changed, theirs.changed) };
};
const same = (a, b) => a.name === b.name && a.paper === b.paper && a.made === b.made;

/**
 * @param {{store:ReturnType<typeof import('./store.js').memoryStore>, cloud?:()=>Cloud|null, now?:()=>number, soon?:number}} from
 *   cloud: null while the account cannot be reached
 */
export function createLibrary({ store, cloud = () => null, now = Date.now, soon = SOON }) {
  let owner = '';
  /** @type {Map<string, Kept>} */ let cards = new Map();
  /** @type {Map<string, Uint8Array>} sheets that this device has no room for */ let loose = new Map();
  let since = 0; // up to when the account's changes are known
  let timer = 0;
  const refused = new WeakSet(); // cards that the account does not take: once more on the next visit, or after a change
  const waiting = () => [...cards.values()].filter((card) => (card.newCard || card.newPaper) && !refused.has(card));
  const listeners = new Set();
  const tell = () => {
    for (const listener of listeners) listener(list());
  };
  const list = () => [...cards.values()].filter((card) => !card.gone).sort((a, b) => b.made - a.made);

  const put = async (card, paper, old) => {
    const own = loose;
    cards.set(card.id, card);
    if (paper) own.set(card.id, paper);
    else if (old) own.delete(card.id);
    const bytes = own.get(card.id);
    try {
      await store.save(card, bytes, old);
      if (own.get(card.id) === bytes) own.delete(card.id);
    } catch { /* a full device: the page holds the sheet until the account has it */ }
  };
  const paperOf = async (id) => loose.get(id) ?? store.paper(owner, id);
  const toAccount = ({ name, named = 0, seconds, bpm, ear, made, changed, paper, gone }) => ({ name: [...name].slice(0, LONGEST).join(''), named, seconds, bpm, ear, made, changed, paper, ...(gone && { gone }) });

  const forget = async (id) => {
    cards.delete(id);
    loose.delete(id);
    await store.remove(owner, id).catch(() => {});
  };
  /** What changed in the account, on another device. here: whether the same person is still logged in. */
  const fetchChanges = async (from, here) => {
    const { cards: news, until } = await from.cards(since);
    for (const { id, ...theirs } of news) {
      if (!here()) return;
      const mine = cards.get(id);
      // Deleted here or there: only a sheet that was written after that comes back, a new name alone does not.
      if (theirs.gone) {
        if (mine?.paper > theirs.changed) await put({ ...mine, newCard: true, newPaper: true });
        else await forget(id);
      } else if (mine?.gone) {
        if (theirs.paper > mine.changed) await put({ ...theirs, owner, id }, undefined, true);
      } else if (!mine || !same(mine, theirs)) {
        const card = mine ? together(mine, theirs) : theirs;
        await put({ ...card, owner, id, newCard: !same(card, theirs), newPaper: card.paper !== theirs.paper }, undefined, card.paper !== mine?.paper);
      }
    }
    since = Math.max(since, until);
  };
  /** What changed here. */
  const sendChanges = async (to, here) => {
    for (const { id } of waiting()) {
      const card = cards.get(id); // it may have changed while the ones before were sent
      if (!card) continue;
      const paper = card.newPaper && !card.gone ? await paperOf(id) : undefined;
      if (!here()) return;
      // Too large for the account, or too short to have been counted as a song: it stays on this device. Its card, too:
      // on another device it could not be opened.
      let taken = card.gone || !card.newPaper || paper?.length <= LARGEST;
      try {
        if (taken) await to.saveSheet(id, toAccount(card), paper);
      } catch (err) {
        if (err.code !== 'permission-denied') throw err;
        taken = false;
      }
      if (!here()) return;
      if (cards.get(id) !== card) continue;
      if (card.gone) await forget(id);
      else if (taken) await put({ ...card, newCard: false, newPaper: false });
      else refused.add(card);
    }
  };
  let running = null;
  const sync = () => {
    clearTimeout(timer);
    running ??= (async () => {
      const own = owner;
      const account = cloud();
      if (!own || !account) return;
      const here = () => own === owner && cloud() === account;
      await fetchChanges(account, here);
      tell();
      await sendChanges(account, here);
    })().catch(() => later(LATER)).finally(() => {
      running = null;
      if (waiting().length) later(LATER);
    });
    return running;
  };
  const later = (ms = soon) => {
    clearTimeout(timer);
    timer = setTimeout(sync, ms);
    timer.unref?.(); // in tests
  };

  const flush = async () => {
    if (waiting().length) await running; // it may have begun before the last change
    if (waiting().length) await sync();
  };

  /** Change a card, here and later in the account. */
  const change = async (id, next, paper) => {
    const card = { ...cards.get(id), ...next, owner, id, changed: Math.max(now(), (cards.get(id)?.changed ?? 0) + 1), newCard: true };
    if (paper) Object.assign(card, { paper: card.changed, newPaper: true });
    else if ('name' in next) card.named = card.changed;
    await put(card, paper, card.gone);
    tell();
    later();
  };

  return {
    /** Whose sheets these are. */
    get owner() {
      return owner;
    },
    /** Someone is here now; '' = nobody. @param {string} person */
    async of(person) {
      if (person === owner) return person && cloud() ? sync() : undefined;
      owner = person;
      cards = new Map();
      loose = new Map();
      since = 0;
      clearTimeout(timer);
      tell();
      if (!person) return;
      const mine = await store.cards(person).catch(() => []);
      if (person !== owner) return;
      cards = new Map([...mine.map((card) => [card.id, card]), ...cards]);
      tell();
      await running;
      if (person === owner) await sync();
    },
    /** @param {(cards:Kept[])=>void} listener called now and after every change, the newest sheet first */
    watch(listener) {
      listeners.add(listener);
      listener(list());
    },
    /** @param {string} id the mark of the song */
    get: (id) => (cards.get(id)?.gone ? undefined : cards.get(id)),
    /**
     * Keep a sheet, in the place of an earlier one of the same song. Its name stays.
     * @param {string} id @param {{name:string, seconds:number, bpm:number, ear:string}} about @param {any} sheet
     */
    async keep(id, about, sheet) {
      if (!owner) return;
      const own = owner;
      const paper = await pack(sheet);
      if (own !== owner) return;
      const before = cards.get(id);
      const there = before && !before.gone ? before : null;
      await change(id, { ...about, name: there?.name ?? about.name, named: there?.named ?? 0, made: there?.made ?? now(), gone: undefined }, paper);
      if (!loose.has(id)) return;
      await flush(); // no room here: to the account at once
      if (cards.get(id)?.newPaper) throw new Error('No room for this sheet');
    },
    /** @param {string} id @param {string} name */
    async rename(id, name) {
      const card = cards.get(id);
      if (card && !card.gone && card.name !== name) await change(id, { name });
    },
    /** The sheet as it was given to keep(). Rejects when it is only in the account and that cannot be reached. */
    async open(id) {
      const own = owner;
      let paper = await paperOf(id);
      if (!paper) {
        paper = await cloud()?.sheet(id);
        if (!paper) throw new Error('This sheet is not here');
        const card = cards.get(id);
        if (card && own === owner) await store.save(card, paper).catch(() => {});
      }
      return unpack(paper);
    },
    /** The same for a look at it: null when it is not on this device. Nothing is fetched. @param {string} id */
    async peek(id) {
      const paper = await paperOf(id);
      return paper ? unpack(paper) : null;
    },
    /** @param {string} id */
    async remove(id) {
      if (cards.has(id)) await change(id, { gone: true, newPaper: false });
    },
    /** What changed on other devices meanwhile. */
    refresh: () => (owner ? sync() : undefined),
    /** Now, not in a moment: the page may be closed, or this person logs out. */
    flush,
  };
}
