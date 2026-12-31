// The login service, Google's Firebase: who is here, and how many free songs
// were used. Its library is loaded with the first call.
import { download, within } from '../hear/download.js';
import { FREE_SONGS, newMonth, paidLeft } from './limits.js';
import { UNKNOWN, textMark } from './marks.js';
import { cashierMail, newCode, newKey } from './pay.js';

/** @typedef {{uid:string, email:string, verified:boolean}} Person */
/** @typedef {{song:string, device:string, network:string}} Use one song on one device */
/** @typedef {{person:number, device:number, network:{used:number, since:number, start?:any}|null, bought?:{songs?:number, used?:number}}} Used */
/** What is for sale: so many songs for so many dong, to this bank account. auto: SePay tells when money came. @typedef {{on:boolean, bank:string, account:string, songs:number, price:number, contact?:string, auto?:boolean}} Shop */
/** open: asked for. sent: the buyer says that it is paid. paid: the admin has seen the money. @typedef {{code:string, songs:number, price:number, state:'open'|'sent'|'paid'}} Order */

const PARTS = ['app', 'auth', 'firestore-lite'].map((part) => new URL(`../../vendor/firebase/firebase-${part}.js`, import.meta.url).href);
const HELPER = 8000; // ms to wait for Google's helper
const NEWEST = 100; // orders that the admin sees
const PEOPLE = 25; // accounts on one page of the admin's list
const PAYMENTS = 500; // read for what came in
const ACTIVE = 1000; // people read to count who was here
const SAME_MAIL = 10; // accounts with one address: more than one when somebody closed an account and made another
const LISTED = 'noctave-listed'; // in this browser: the account that was written down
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
  /** The same for what the rules may keep closed, or do not know yet: undefined then. */
  const look = (...path) => read(...path).then((doc) => doc.data(), (err) => {
    if (err.code !== 'permission-denied') throw err;
  });
  /** @returns {Person|null} */
  const who = (user) => user && { uid: user.uid, email: user.email ?? '', verified: user.emailVerified };

  /** @param {Omit<Use, 'song'>} here @returns {Promise<Used>} */
  const used = async ({ device, network }) => {
    const [person, own, net, bought] = await Promise.all([
      read('people', auth.currentUser.uid),
      read('devices', device),
      network === UNKNOWN ? null : read('networks', network),
      look('bought', auth.currentUser.uid),
    ]);
    const data = net?.data();
    return { person: person.data()?.used ?? 0, device: own.data()?.used ?? 0, network: data ? { used: data.used, since: data.since.toMillis(), start: data.since } : null, bought };
  };
  /** @returns {Promise<Order|null>} */
  const order = async () => {
    const its = await look('orders', auth.currentUser.uid);
    return its ? { ...its, at: its.at.toMillis() } : null;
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
    /** Write down the address of this account, once in each browser: then the admin finds it to give songs. */
    async enlist() {
      const { uid, email, metadata } = auth.currentUser;
      const mine = `${uid} ${email}`;
      if (localStorage.getItem(LISTED) === mine) return;
      const write = (more) => S.setDoc(S.doc(db, 'accounts', uid), { email: email.toLowerCase(), at: S.serverTimestamp(), ...more }, { merge: true });
      await write({ joined: S.Timestamp.fromMillis(Date.parse(metadata.creationTime)) }).catch((err) => {
        if (err.code !== 'permission-denied') throw err;
        return write({}); // rules from before the admin panel do not know the day yet
      });
      localStorage.setItem(LISTED, mine);
    },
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

    // ---- The sheets of this person: see src/library/library.js ----
    /** The cards that changed after `since`, in ms. */
    async cards(since) {
      const { docs } = await S.getDocs(S.query(S.collection(db, 'people', auth.currentUser.uid, 'cards'), S.where('at', '>', S.Timestamp.fromMillis(since)), S.orderBy('at')));
      const cards = docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      return { cards: cards.map(({ at, ...card }) => card), until: cards.length ? cards.at(-1).at.toMillis() + 1 : since };
    },
    /** @param {string} id @param {import('../library/library.js').Card} card @param {Uint8Array} [paper] */
    async saveSheet(id, card, paper) {
      const own = ['people', auth.currentUser.uid];
      const at = S.serverTimestamp();
      const batch = S.writeBatch(db);
      batch.set(S.doc(db, ...own, 'cards', id), { ...card, at });
      if (card.gone) batch.delete(S.doc(db, ...own, 'sheets', id));
      else if (paper) batch.set(S.doc(db, ...own, 'sheets', id), { data: S.Bytes.fromUint8Array(paper), at });
      await batch.commit();
    },
    /** @param {string} id @returns {Promise<Uint8Array|null>} */
    sheet: async (id) => (await read('people', auth.currentUser.uid, 'sheets', id)).data()?.data.toUint8Array() ?? null,

    // ---- Songs that are paid for ----
    /** Use one of them for this song. @param {string} song */
    async spend(song) {
      const { uid } = auth.currentUser;
      const { used = 0 } = (await read('bought', uid)).data();
      const at = S.serverTimestamp();
      const batch = S.writeBatch(db);
      batch.update(S.doc(db, 'bought', uid), { used: used + 1, song, at });
      batch.set(S.doc(db, 'people', uid, 'songs', song), { at });
      await batch.commit();
    },
    /** What is for sale; null when nothing is. The admin sees it before it is. @returns {Promise<Shop|null>} */
    shop: async () => (await look('shop', 'open')) ?? null,
    order,
    /** How many songs were ever paid for: one small question, to ask again and again. */
    paid: async () => (await look('bought', auth.currentUser.uid))?.songs ?? 0,
    /** Ask for songs, or say that they are paid. The code of a person stays the same. @returns {Promise<Order>} */
    async ask({ songs, price }, state = 'open') {
      const { uid, email } = auth.currentUser;
      const code = (await order())?.code;
      const mine = code ?? newCode();
      const batch = S.writeBatch(db);
      if (!code) batch.set(S.doc(db, 'codes', mine), { uid });
      batch.set(S.doc(db, 'orders', uid), { code: mine, email, songs, price, state, at: S.serverTimestamp() });
      await batch.commit();
      return { code: mine, songs, price, state, at: Date.now() };
    },

    // ---- For the admin ----
    /**
     * The numbers of the admin panel. The database counts most of them itself, without sending what it counts.
     * null: its rules are older than this page (isOld) and keep that closed.
     * @param {number[]} starts when each day began, and the coming one, ms @param {number} week since when somebody counts as active, ms
     */
    async numbers(starts, week) {
      let isOld = false;
      /** An answer, or null when the rules keep it closed. */
      const ask = (work) => work.catch((err) => {
        if (err.code !== 'permission-denied') throw err;
        isOld = true;
        return null;
      });
      const all = (place, ...only) => S.query(S.collection(db, place), ...only);
      const many = (...what) => ask(S.getCount(all(...what)).then((x) => x.data().count));
      const total = (place) => ask(S.getAggregate(all(place), { n: S.sum('used') }).then((x) => x.data().n));
      const time = S.Timestamp.fromMillis;
      const since = (place) => ask(S.getDocs(all(place, S.where('at', '>=', time(week)), S.limit(ACTIVE))).then((x) => x.docs.map((doc) => doc.id)));
      const [people, dated, makers, usedUp, free, paid, slips, one, two, ...days] = await Promise.all([
        many('accounts'), many('accounts', S.where('joined', '>', time(0))), many('people'), many('people', S.where('used', '>=', FREE_SONGS)),
        total('people'), total('bought'), ask(S.getDocs(all('payments', S.orderBy('at', 'desc'), S.limit(PAYMENTS)))), since('people'), since('bought'),
        ...starts.slice(0, -1).map((from, i) => many('accounts', S.where('joined', '>=', time(from)), S.where('joined', '<', time(starts[i + 1])))),
      ]);
      const payments = slips && slips.docs.map((doc) => ({ ...doc.data(), at: doc.data().at.toMillis() }));
      const isDated = dated || !people; // people, but nobody with a day: the setup has not run since
      return {
        isOld: isOld || !isDated, people, makers, usedUp, free, paid, payments, manyPayments: payments?.length === PAYMENTS,
        active: one && two && new Set([...one, ...two]).size, days: isDated ? days : null,
      };
    },
    /**
     * Who came last, a page at a time. Never what they made: the rules keep the sheets of a person closed, for the admin too.
     * @param {{by:string, doc:any}|null} [from] `last` of the page before
     */
    async newest(from = null) {
      const page = async (by) => {
        const { docs } = await S.getDocs(S.query(S.collection(db, 'accounts'), S.orderBy(by, 'desc'), ...(from ? [S.startAfter(from.doc)] : []), S.limit(PEOPLE)));
        return { by, docs };
      };
      let { by, docs } = await page(from?.by ?? 'joined');
      if (!from && !docs.length) ({ by, docs } = await page('at')); // no days yet
      const people = await Promise.all(docs.map(async (doc) => {
        const { email, joined } = doc.data();
        const [person, bought] = await Promise.all([look('people', doc.id).then((x) => x ?? { used: 0 }, () => null), look('bought', doc.id)]);
        return { uid: doc.id, email, joined: joined?.toMillis() ?? 0, used: person?.used ?? null, left: paidLeft(bought), at: Math.max(person?.at?.toMillis() ?? 0, bought?.at?.toMillis() ?? 0) };
      }));
      return { people, last: docs.length === PEOPLE ? { by, doc: docs.at(-1) } : null };
    },
    /** @param {Shop} shop */
    setShop: (shop) => S.setDoc(S.doc(db, 'shop', 'open'), { ...shop, at: S.serverTimestamp() }),
    /** The newest orders. */
    async orders() {
      const { docs } = await S.getDocs(S.query(S.collection(db, 'orders'), S.orderBy('at', 'desc'), S.limit(NEWEST)));
      return docs.map((doc) => {
        const { at, paid, ...rest } = doc.data();
        return { uid: doc.id, ...rest, at: at.toMillis(), paid: paid?.toMillis() ?? 0 };
      });
    },
    /**
     * The money is there: give the songs, close the order and write it in the books. Nothing happens (code: changed)
     * when the order is not what the admin has seen, or was paid by another tap.
     * @param {any} seen one of orders()
     * @param {{songs:number, price:number}} what came, and what it is worth
     */
    give: (seen, { songs, price }) => S.runTransaction(db, async (write) => {
      const place = S.doc(db, 'orders', seen.uid);
      const now = (await write.get(place)).data();
      if (now?.songs !== seen.songs || now.price !== seen.price || (now.paid?.toMillis() ?? 0) !== seen.paid) throw Object.assign(new Error('Another order'), { code: 'changed' });
      const at = S.serverTimestamp();
      write.update(place, { state: 'paid', paid: at, hand: at, came: price, got: songs });
      write.set(S.doc(db, 'bought', seen.uid), { songs: S.increment(songs) }, { merge: true });
      write.set(S.doc(S.collection(db, 'payments')), { uid: seen.uid, code: now.code, email: now.email, songs, price, at });
    }),
    /**
     * Whose account this is, and how many songs it has beside the free ones.
     * @param {string} text an address, or the uid of an account
     * @returns {Promise<{uid:string, email:string, left:number, isOld?:boolean}>} uid is empty when there is none; isOld: the rules
     *   of the database do not know the list of the accounts yet
     */
    async find(text) {
      let [uid, email, isOld] = [text, '', false];
      if (text.includes('@')) {
        email = text.toLowerCase();
        const by = async (place) => (await S.getDocs(S.query(S.collection(db, place), S.where('email', '==', email), S.limit(SAME_MAIL)))).docs;
        const listed = by('accounts').catch((err) => {
          if (err.code !== 'permission-denied') throw err;
          isOld = true;
          return [];
        });
        const all = (await Promise.all([listed, by('orders')])).flat().map((doc) => ({ uid: doc.id, at: doc.data().at.toMillis() }));
        uid = all.sort((a, b) => b.at - a.at)[0]?.uid ?? '';
      }
      return { uid, email, left: uid ? paidLeft((await read('bought', uid)).data()) : 0, isOld };
    },
    /**
     * Songs as a present. Written in the books, too, and only once for each `id`: after a lost answer the admin may press again.
     * @param {{uid:string, email:string}} to @param {number} songs @param {string} id
     */
    present: ({ uid, email }, songs, id) => S.runTransaction(db, async (write) => {
      const slip = S.doc(db, 'payments', `gift-${id}`);
      if ((await write.get(slip)).exists()) return;
      write.set(slip, { uid, email, songs, price: 0, at: S.serverTimestamp() });
      write.set(S.doc(db, 'bought', uid), { songs: S.increment(songs) }, { merge: true });
    }),
    /** This person says that the money is on its way, but it never came. @param {string} uid */
    refuse: (uid) => S.updateDoc(S.doc(db, 'orders', uid), { state: 'open' }),
    /** Payments that came, but nobody got songs for: an unknown code, too little money, or perhaps paid by hand already. */
    async lost() {
      const { docs } = await S.getDocs(S.query(S.collection(db, 'payments'), S.where('songs', '==', 0), S.limit(NEWEST)));
      return docs.map((doc) => ({ id: doc.id, ...doc.data(), at: doc.data().at.toMillis() })).filter((slip) => !slip.done).sort((a, b) => b.at - a.at);
    },
    /**
     * The admin has looked after a lost payment. Nothing happens when that was done before, and only the answer got lost.
     * @param {{id:string, uid:string}} slip @param {number} [songs] given for it
     */
    settle: ({ id, uid }, songs = 0) => S.runTransaction(db, async (write) => {
      const slip = S.doc(db, 'payments', id);
      if ((await write.get(slip)).data()?.done) return;
      write.update(slip, { done: true, songs: songs || S.deleteField() }); // with 0, lost() would find nothing but old ones one day
      if (songs) write.set(S.doc(db, 'bought', uid), { songs: S.increment(songs) }, { merge: true });
    }),
    /** Since when SePay is connected; 0 when it is not. */
    connected: async () => (await look('shop', 'hook'))?.at.toMillis() ?? 0,
    /**
     * Connect SePay, or give it another key. The key is the password of a new account, the cashier, for the small
     * server (server/sepay.js). It is told once; only its mark is kept, for everyone to see.
     * @returns {Promise<string>}
     */
    async connect() {
      const key = newKey();
      const beside = app.initializeApp(config, `cashier ${Date.now()}`); // the admin stays logged in here
      try {
        const its = A.initializeAuth(beside, { persistence: A.inMemoryPersistence });
        if (config.emulators) A.connectAuthEmulator(its, config.emulators.auth, { disableWarnings: true });
        const { user } = await A.createUserWithEmailAndPassword(its, await cashierMail(key, config.projectId), key);
        await S.setDoc(S.doc(db, 'shop', 'hook'), { uid: user.uid, mark: await textMark(key), at: S.serverTimestamp() });
      } finally {
        await app.deleteApp(beside);
      }
      return key;
    },
  };
}
