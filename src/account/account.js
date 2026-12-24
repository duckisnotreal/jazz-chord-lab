// Who is here and what they may still do. No page in here: src/ui/account.js draws it.
import { songsLeft } from './limits.js';
import { deviceMark, networkMark } from './marks.js';

/**
 * loading: nobody knows yet. out: nobody is logged in. unconfirmed: the mail address
 * is not confirmed. in: logged in. lost: the service cannot be reached.
 * @typedef {'loading'|'out'|'unconfirmed'|'in'|'lost'} Phase
 */
/** @typedef {{phase:Phase, email:string, admin:boolean, left:number, limit:''|'person'|'device'|'network'}} State */

const TRIES = 3;
const PAUSE = 1500; // ms between them

/**
 * What the tab that makes the sheets asks, on a site without a login: everything is open. The same with a login:
 * src/ui/account.js.
 */
export const OPEN = {
  on: false,
  /** Whether a song may start now. If someone has to log in first, a window opens; `then` goes on after that. @type {(then?:()=>void)=>boolean} */
  mayStart: () => true,
  /** Whether a sheet of this song could be counted. @type {(song:string)=>Promise<boolean>} */
  may: async () => true,
  /** Count the song, once. @type {(song:string)=>Promise<'yes'|'no'|'offline'>} */
  take: async () => 'yes',
};

/**
 * @param {{connect:()=>Promise<any>, marks?:()=>Promise<{device:string, network:string}>, pause?:number}} from
 *   connect: the login service (service.js); marks: of this device and network
 */
export function createAccount({ connect, marks = async () => ({ device: await deviceMark(), network: await networkMark() }), pause = PAUSE }) {
  /** @type {State} */
  let state = { phase: 'loading', email: '', admin: false, left: 0, limit: '' };
  const listeners = new Set();
  const set = (next) => {
    state = { ...state, ...next };
    for (const tell of listeners) tell(state);
  };
  let service = null;
  let here = null; // Promise of the marks
  let turn = 0; // of who is logged in
  const mine = new Set(); // songs that are counted

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Again when the line drops for a moment. What the server refuses stays refused. */
  const patiently = async (work) => {
    for (let i = 1; ; i++) {
      try {
        return await work();
      } catch (err) {
        if (err.code === 'permission-denied' || i === TRIES) throw err;
        await wait(pause);
      }
    }
  };
  const count = async () => {
    here ??= marks();
    const now = await patiently(async () => service.used(await here));
    return songsLeft(now, Date.now());
  };

  /** Someone came or left. */
  const meet = async (person) => {
    const own = ++turn;
    const nobody = { email: '', admin: false, left: 0, limit: '' };
    if (!person) return set({ ...nobody, phase: 'out' });
    if (!person.verified) return set({ ...nobody, phase: 'unconfirmed', email: person.email });
    if (state.phase !== 'in' || state.email !== person.email) set({ ...nobody, phase: 'loading', email: person.email });
    try {
      const [admin, songs] = await Promise.all([patiently(() => service.isAdmin()), count()]);
      if (own === turn) set({ phase: 'in', email: person.email, admin, ...(admin ? { left: Infinity, limit: '' } : songs) });
    } catch {
      if (own === turn) set({ phase: 'lost' });
    }
  };

  let started = null;
  /** Find out who is here. Again after it was lost. */
  const start = () => {
    started ??= (async () => {
      set({ phase: 'loading' });
      service ??= await patiently(connect);
      await new Promise((resolve) => {
        let first = true;
        service.watch(async (person) => {
          await meet(person);
          if (first) resolve(undefined);
          first = false;
        });
      });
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

  /**
   * This song gets a sheet. It counts once, also when it is made again.
   * @param {string} song its mark
   * @returns {Promise<'yes'|'no'|'offline'>} no: see state for the reason
   */
  const take = async (song) => {
    const phase = await known();
    if (phase === 'lost') return 'offline';
    if (phase !== 'in') return 'no';
    if (state.admin || mine.has(song)) return 'yes';
    const own = turn;
    try {
      const use = { song, ...(await here) };
      // Another tab may count at the same moment: then the server refuses, and it is counted again.
      for (let i = 0; !(await patiently(() => service.knows(song))); i++) {
        const now = await count();
        if (own !== turn) return take(song); // someone else logged in meanwhile
        set(now);
        if (!now.left) return 'no';
        try {
          await patiently(() => service.count(use));
          break;
        } catch (err) {
          if (err.code !== 'permission-denied' || i === 1) throw err;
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
    take,
    /** Whether a sheet of this song could be counted; true when nobody can tell yet. @param {string} song */
    async may(song) {
      const phase = await known();
      if (phase !== 'in') return phase === 'lost';
      return state.admin || state.left > 0 || mine.has(song) || patiently(() => service.knows(song)).catch(() => true);
    },
  };
}
