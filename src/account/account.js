// Who is here and what they may still do. No page in here: src/ui/account.js draws it.
import { within } from '../hear/download.js';
import { paidLeft, songsLeft } from './limits.js';
import { deviceMark, networkMark } from './marks.js';

/**
 * loading: nobody knows yet. out: nobody is logged in. unconfirmed: the mail address
 * is not confirmed. in: logged in. lost: the service cannot be reached.
 * @typedef {'loading'|'out'|'unconfirmed'|'in'|'lost'} Phase
 */
/** uid = the person, also when the line is gone; left = free songs, bought = songs that were paid for. @typedef {{phase:Phase, uid:string, email:string, admin:boolean, left:number, limit:''|'person'|'device'|'network', bought:number}} State */

const TRIES = 3;
const PAUSE = 1500; // ms between them
const ANSWER = 12_000; // ms; no answer after this is a lost line
const CLASHES = 6; // times that a refused song is counted again
const OTHER_CLOCK = 3; // every third of them as if this device's clock were wrong
const NOBODY = { uid: '', email: '', admin: false, left: 0, limit: '', bought: 0 };

/**
 * What the tab that makes the sheets asks, on a site without a login: everything is open. The same with a login:
 * src/ui/account.js.
 */
export const OPEN = {
  on: false,
  /** Whether a song may start now. If someone has to log in first, a window opens; `then` goes on after that. @type {(then?:()=>void)=>boolean} */
  mayStart: () => true,
  /** Whether a sheet of this song could be counted. If not, a window opens; `then` goes on after a login. @type {(song:string, then?:()=>void)=>Promise<boolean>} */
  may: async () => true,
  /** Count the song, once. `then` as above. @type {(song:string, then?:()=>void)=>Promise<'yes'|'no'|'offline'>} */
  take: async () => 'yes',
};

/**
 * @param {{connect:()=>Promise<any>, marks?:()=>Promise<{device:string, network:string}>, pause?:number}} from
 *   connect: the login service (service.js); marks: of this device and network
 */
export function createAccount({ connect, marks = async () => ({ device: await deviceMark(), network: await networkMark() }), pause = PAUSE }) {
  /** @type {State} */
  let state = { phase: 'loading', ...NOBODY };
  const listeners = new Set();
  const set = (next) => {
    state = { ...state, ...next };
    for (const tell of listeners) tell(state);
  };
  let service = null;
  let here = null; // Promise of the marks
  let turn = 0; // of who is logged in
  const mine = new Set(); // songs that are counted
  const running = new Map(); // song -> its count that is on the way

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const answered = async (work, ms = ANSWER) => {
    const answer = await within(work().then((value) => ({ value })), ms);
    if (!answer) throw Object.assign(new Error('No answer'), { code: 'unavailable' });
    return answer.value;
  };
  /** Again when the line drops for a moment. What the server refuses stays refused. */
  const patiently = async (work) => {
    for (let i = 1; ; i++) {
      try {
        return await answered(work);
      } catch (err) {
        if (err.code === 'permission-denied' || i === TRIES) throw err;
        await wait(pause);
      }
    }
  };
  const count = async () => {
    here ??= marks();
    const at = await here;
    const used = await patiently(() => service.used(at));
    return { ...songsLeft(used, Date.now()), bought: paidLeft(used.bought) };
  };
  /** Count again. */
  const recount = async () => {
    const own = turn;
    const now = await count().catch(() => null);
    if (now && own === turn && state.phase === 'in' && !state.admin) set(now);
  };

  /** The same on the network that this device is on by now. */
  const renew = () => {
    here = null;
    return recount();
  };

  /** Someone came or left. */
  const meet = async (person) => {
    const own = ++turn;
    if (!person) return set({ ...NOBODY, phase: 'out' });
    const { uid, email } = person;
    if (!person.verified) return set({ ...NOBODY, phase: 'unconfirmed', uid, email });
    if (state.phase !== 'in' || state.uid !== uid) set({ ...NOBODY, phase: 'loading', uid, email });
    here = null;
    try {
      const [admin, songs] = await Promise.all([patiently(() => service.isAdmin()), count()]);
      if (own !== turn) return;
      set({ phase: 'in', uid, email, admin, ...(admin ? { left: Infinity, limit: '', bought: 0 } : songs) });
      if (!admin) service.enlist().catch(() => {}); // tried again with the next visit; nobody has to wait for it
    } catch {
      if (own === turn) set({ phase: 'lost' });
    }
  };

  let started = null;
  /** Find out who is here. Again after it was lost. */
  const start = () => {
    started ??= (async () => {
      set({ phase: 'loading' });
      for (let i = 1; !service; i++) {
        service = await connect().catch(async (err) => {
          if (i === TRIES) throw err;
          await wait(pause);
          return null;
        });
      }
      await answered(() => new Promise((resolve) => service.watch((person) => resolve(meet(person)))), 4 * ANSWER);
    })().catch(() => set({ phase: 'lost' }));
    return started;
  };

  /** When it is clear whether someone is logged in. */
  const settled = () => new Promise((resolve) => {
    const look = () => {
      if (state.phase === 'loading') return;
      listeners.delete(look);
      resolve(state.phase);
    };
    listeners.add(look);
    look();
  });

  /** Look again: the address was confirmed, or the line is back. */
  const again = async () => {
    if (!service) {
      started = null;
      return start();
    }
    try {
      await meet(await service.again());
    } catch {
      if (state.phase === 'loading') set({ phase: 'lost' });
    }
  };
  /** Who is here, after a second look when the line was gone. */
  const known = async () => {
    await settled();
    if (state.phase === 'lost') await again();
    return state.phase;
  };

  /** @param {string} song @returns {Promise<'yes'|'no'|'offline'>} */
  const countOne = async (song) => {
    const phase = await known();
    if (phase === 'lost') return 'offline';
    if (phase !== 'in') return 'no';
    if (state.admin) return 'yes';
    const own = turn;
    try {
      const use = { song, ...(await here) };
      // Someone else in this network, or another tab, may count at the same moment: then the server refuses, and it
      // is counted again. After a while that is not the same for everyone, or they would meet again.
      for (let i = 1; !(await patiently(() => service.knows(song))); i++) {
        const now = await count();
        if (own !== turn) return countOne(song); // someone else logged in meanwhile
        set(now);
        if (!now.left && !now.bought) return 'no';
        // The free songs first. When the server refuses those again and again, one that was paid for.
        const free = now.left && !(now.bought && i > CLASHES / 2);
        try {
          await patiently(() => (free ? service.count(use, i % OTHER_CLOCK === 0) : service.spend(song)));
          break;
        } catch (err) {
          if (err.code !== 'permission-denied' || i === CLASHES) throw err;
          await wait(Math.random() * pause);
        }
      }
      mine.add(song);
      const now = await count().catch(() => null);
      if (now && own === turn) set(now);
      return 'yes';
    } catch (err) {
      return err.code === 'permission-denied' ? 'no' : 'offline';
    }
  };
  /**
   * This song gets a sheet. It counts once: also when it is made again, when a better version of it comes after
   * its person logged out, and when the live chords and the finished sheet ask at the same moment.
   * @param {string} song its mark
   * @returns {Promise<'yes'|'no'|'offline'>} no: see state for the reason
   */
  const take = async (song) => {
    if (mine.has(song)) return 'yes';
    if (!running.has(song)) running.set(song, countOne(song).finally(() => running.delete(song)));
    return running.get(song);
  };

  return {
    get state() {
      return state;
    },
    /** @param {(state:State)=>void} tell called now and after every change */
    watch(tell) {
      listeners.add(tell);
      tell(state);
    },
    /** The login service, for the login window; null until it is loaded. */
    get service() {
      return service;
    },
    start,
    again,
    recount,
    take,
    /** Whether a sheet of this song could be counted; true when nobody can tell yet. @param {string} song */
    async may(song) {
      if (mine.has(song)) return true;
      const phase = await known();
      if (phase !== 'in') return phase === 'lost';
      if (state.admin) return true;
      const now = renew();
      const some = () => state.left > 0 || state.bought > 0;
      if (some()) return true;
      await now;
      return some() || patiently(() => service.knows(song)).catch(() => true);
    },
  };
}
