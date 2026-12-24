// The login service, Google's Firebase: who is here, and how many free songs
// were used. Its library is loaded with the first call.
import { download, within } from '../hear/download.js';
import { newMonth } from './limits.js';
import { UNKNOWN } from './marks.js';

/** @typedef {{uid:string, email:string, verified:boolean}} Person */
/** @typedef {{song:string, device:string, network:string}} Use one song on one device */
/** @typedef {{person:number, device:number, network:{used:number, since:number, start?:any}|null}} Used */

const PARTS = ['app', 'auth', 'firestore-lite'].map((part) => new URL(`../../vendor/firebase/firebase-${part}.js`, import.meta.url).href);
const HELPER = 8000; // ms to wait for Google's helper
/** Fetched first: a browser does not try an import again that failed once, and a fetch can be tried again. */
const library = async () => {
  await Promise.all(PARTS.map((url) => download(url)));
  return Promise.all(PARTS.map((url) => import(url)));
};

/** @param {any} config see config.js; `emulators` is for tests */
export async function createService(config) {
  const [app, A, S] = await library();
  const site = app.initializeApp(config);
  const auth = A.initializeAuth(site, { persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence] });
  // Google's window needs a helper from Google. On a phone the library would load it for every visitor, and say
  // nothing about who is here until it has come. So it is a part of its own, fetched when the login window opens.
  let helper = null;
  const Helper = function () {
    return (helper ??= new A.browserPopupRedirectResolver());
  };
  let helped = false; // the helper is here
  /** Fetch the helper of Google's window before it is needed: Safari only opens a window right after a tap. */
  const prepare = () => new Helper()._initialize(auth).then(() => (helped = true), () => false);
  const db = S.getFirestore(site);
  if (config.emulators) {
    A.connectAuthEmulator(auth, config.emulators.auth, { disableWarnings: true });
    S.connectFirestoreEmulator(db, ...config.emulators.firestore);
  }
  const read = (...path) => S.getDoc(S.doc(db, ...path));
  /** @returns {Person|null} */
  const who = (user) => user && { uid: user.uid, email: user.email ?? '', verified: user.emailVerified };

  /** @param {Omit<Use, 'song'>} here @returns {Promise<Used>} */
  const used = async ({ device, network }) => {
    const [person, own, net] = await Promise.all([
      read('people', auth.currentUser.uid),
      read('devices', device),
      network === UNKNOWN ? null : read('networks', network),
    ]);
    const data = net?.data();
    return { person: person.data()?.used ?? 0, device: own.data()?.used ?? 0, network: data ? { used: data.used, since: data.since.toMillis(), start: data.since } : null };
  };

  return {
    /** Tells who is logged in: now, and whenever that changes. @param {(person:Person|null)=>void} tell */
    watch: (tell) => A.onAuthStateChanged(auth, async (user) => {
      try {
        // Confirmed since the last visit: the rules read it in the token.
        if (user?.emailVerified && !(await user.getIdTokenResult()).claims.email_verified) await user.getIdToken(true);
      } catch { /* no line: whoever asks next will notice */ }
      if (auth.currentUser === user) tell(who(user));
    }),
    speak: (language) => { auth.languageCode = language; }, // for its mails and windows
    prepare,
    /** Inside a tap: it opens a window. */
    async google() {
      const provider = new A.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      // Some blockers swallow the helper and say nothing. The library would wait for ever, and the login window with it.
      if (!helped && !(await within(prepare(), HELPER))) throw Object.assign(new Error('No helper'), { code: 'auth/popup-blocked' });
      await A.signInWithPopup(auth, provider, Helper);
    },
    enter: (email, password) => A.signInWithEmailAndPassword(auth, email, password),
    async create(email, password) {
      const { user } = await A.createUserWithEmailAndPassword(auth, email, password);
      await A.sendEmailVerification(user, { url: location.href.split('#')[0] });
    },
    sendLink: () => A.sendEmailVerification(auth.currentUser, { url: location.href.split('#')[0] }),
    forgot: (email) => A.sendPasswordResetEmail(auth, email, { url: location.href.split('#')[0] }),
    leave: () => A.signOut(auth),
    /** Has the address been confirmed since? @returns {Promise<Person|null>} */
    async again() {
      await auth.currentUser?.reload();
      if (auth.currentUser?.emailVerified) await auth.currentUser.getIdToken(true); // the rules read it there
      return who(auth.currentUser);
    },
    /** Only the admin may read this. */
    isAdmin: () => read('admin', 'me').then(() => true, (err) => {
      if (err.code === 'permission-denied') return false;
      throw err;
    }),
    used,
    /** Whether this person already has a sheet of this song. */
    knows: async (song) => (await read('people', auth.currentUser.uid, 'songs', song)).exists(),
    /**
     * Count one song. The rules refuse it (permission-denied) when a limit is reached.
     * @param {Use} use
     * @param {boolean} [otherwise] this device's clock may be wrong: take the other side of the month's end
     */
    async count({ song, device, network }, otherwise = false) {
      const { uid } = auth.currentUser;
      const before = await used({ device, network });
      const at = S.serverTimestamp();
      const batch = S.writeBatch(db);
      batch.set(S.doc(db, 'people', uid), { used: before.person + 1, song, device, network, at });
      batch.set(S.doc(db, 'people', uid, 'songs', song), { at });
      batch.set(S.doc(db, 'devices', device), { used: before.device + 1, at });
      if (network !== UNKNOWN) {
        const first = !before.network || newMonth(before.network, Date.now()) !== otherwise;
        batch.set(S.doc(db, 'networks', network), first ? { used: 1, since: at, at } : { used: before.network.used + 1, since: before.network.start, at });
      }
      await batch.commit();
    },
  };
}
