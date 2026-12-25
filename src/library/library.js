// "My sheets": every sheet that someone has made, on this device and in the
// account, so that it is there on the phone and on the computer.
import { pack, unpack } from './pack.js';

/** @typedef {import('./store.js').Kept} Kept */
/** What the account keeps. @typedef {{name:string, seconds:number, bpm:number, ear:string, made:number, changed:number, paper:number, gone?:boolean}} Card */
/**
 * @typedef {object} Cloud the account
 * @property {(since:number)=>Promise<{cards:(Card & {id:string})[], until:number}>} cards those that changed there after `since`
 * @property {(id:string, card:Card, paper?:Uint8Array)=>Promise<void>} saveSheet
 * @property {(id:string)=>Promise<Uint8Array|null>} sheet
 */

const LARGEST = 1_000_000; // bytes of a sheet that the account takes
const SOON = 4000; // ms after the last change that it goes to the account
const LATER = 60_000; // ms until the next try when the line was gone

/** For pages without storage, and tests of other things. */
export const NO_LIBRARY = { get: () => undefined, keep: async () => {}, rename: async () => {}, open: async () => null };

/**
 * @param {{store:ReturnType<typeof import('./store.js').memoryStore>, cloud?:()=>Cloud|null, now?:()=>number, soon?:number}} from
 *   cloud: null while the account cannot be reached
 */
export function createLibrary({ store, cloud = () => null, now = Date.now, soon = SOON }) {
  let owner = '';
  /** @type {Map<string, Kept>} */ let cards = new Map();
  let since = 0; // up to when the account's changes are known
  let timer = 0;
  const listeners = new Set();
  const tell = () => {
    for (const listener of listeners) listener(list());
  };
  const list = () => [...cards.values()].filter((card) => !card.gone).sort((a, b) => b.made - a.made);

  const put = async (card, paper, old) => {
    cards.set(card.id, card);
    await store.save(card, paper, old);
  };
  const toAccount = ({ name, seconds, bpm, ear, made, changed, paper, gone }) => ({ name, seconds, bpm, ear, made, changed, paper, ...(gone && { gone }) });

  /** What changed in the account, on another device. The newer version of a card counts. */
  const fetchChanges = async (from, own) => {
    const { cards: news, until } = await from.cards(since);
    for (const { id, ...card } of news) {
      if (own !== owner) return;
      const mine = cards.get(id);
      if (mine && mine.changed >= card.changed) continue;
      if (card.gone) {
        cards.delete(id);
        await store.remove(owner, id);
      } else await put({ ...card, owner, id }, undefined, mine?.paper !== card.paper);
    }
    since = Math.max(since, until);
  };
  /** What changed here. */
  const sendChanges = async (to, own) => {
    for (const card of [...cards.values()].filter((c) => c.newCard || c.newPaper)) {
      const paper = card.newPaper && !card.gone ? await store.paper(owner, card.id) : undefined;
      if (own !== owner) return;
      const large = paper?.length > LARGEST;
      try {
        // Too large for the account, or too short to have been counted as a song: it stays on this device.
        if (!large) await to.saveSheet(card.id, toAccount(card), paper);
      } catch (err) {
        if (err.code !== 'permission-denied') throw err;
      }
      if (own !== owner) return;
      const newest = cards.get(card.id);
      if (card.gone) {
        cards.delete(card.id);
        await store.remove(owner, card.id);
      } else if (newest === card) await put({ ...card, newCard: false, newPaper: false });
    }
  };
  let running = null;
  const sync = () => {
    clearTimeout(timer);
    running ??= (async () => {
      const own = owner;
      const account = cloud();
      if (!own || !account) return;
      await fetchChanges(account, own);
      tell();
      await sendChanges(account, own);
    })().catch(() => later(LATER)).finally(() => {
      running = null;
      if ([...cards.values()].some((c) => c.newCard || c.newPaper)) later(LATER);
    });
    return running;
  };
  const later = (ms = soon) => {
    clearTimeout(timer);
    timer = setTimeout(sync, ms);
    timer.unref?.(); // in tests
  };

  /** Change a card, here and later in the account. */
  const change = async (id, next, paper) => {
    const card = { ...cards.get(id), ...next, owner, id, changed: Math.max(now(), (cards.get(id)?.changed ?? 0) + 1), newCard: true };
    if (paper) Object.assign(card, { paper: card.changed, newPaper: true });
    await put(card, paper);
    tell();
    later();
  };

  return {
    /** Whose sheets these are; '' when nobody is here. @param {string} person */
    async of(person) {
      if (person === owner) return person && cloud() ? sync() : undefined;
      owner = person;
      cards = new Map();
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
      await change(id, { ...about, name: there?.name ?? about.name, made: there?.made ?? now(), gone: undefined }, paper);
    },
    /** @param {string} id @param {string} name */
    async rename(id, name) {
      const card = cards.get(id);
      if (card && !card.gone && card.name !== name) await change(id, { name });
    },
    /** The sheet as it was given to keep(). Rejects when it is only in the account and that cannot be reached. */
    async open(id) {
      const own = owner;
      let paper = await store.paper(own, id);
      if (!paper) {
        paper = await cloud()?.sheet(id);
        if (!paper) throw new Error('This sheet is not here');
        const card = cards.get(id);
        if (card && own === owner) await store.save(card, paper).catch(() => {});
      }
      return unpack(paper);
    },
    /** @param {string} id */
    async remove(id) {
      if (!cards.has(id)) return;
      await change(id, { gone: true, newPaper: false });
      await store.save(cards.get(id), undefined, true);
    },
    /** What changed on other devices meanwhile. */
    refresh: () => (owner ? sync() : undefined),
    /** Now, not in a moment: the page may be closed. */
    flush: () => ([...cards.values()].some((c) => c.newCard || c.newPaper) ? sync() : undefined),
  };
}
