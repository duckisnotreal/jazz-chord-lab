// SePay watches the bank account and tells this address of every payment. Here
// the songs go to the person whose code is in the message of the payment.
//
// No secret is kept here. SePay sends a key with each message. The key is also the
// password of an account in Firebase, made on the admin's page, which may do one
// thing only: write down a payment and give the songs for it (firebase/firestore.rules).
import { FIREBASE } from '../src/account/config.js';
import { textMark } from '../src/account/marks.js';
import { cashierMail } from '../src/account/pay.js';

/** What looks like a code in the words of a bank: at every place where one may begin. */
const codesIn = (text) => [...text.matchAll(/(?=(NOC[2-9A-HJKMNP-Z]{5}))/g)].map((m) => m[1]);
const HOUR = 3600 * 1000; // ms, how long a login is good
const EARLY = 5 * 60 * 1000; // ms before that a new one is made
const KNOWN = 60 * 1000; // ms that the mark of the key is known without asking
const KEEPS = 24 * HOUR; // ms that an order keeps its price when the shop has a new one
const AGAIN = 5 * 1000; // ms; asked sooner when a key is not right: there may be a new one

/** The answers SePay understands: anything but success makes it send the message again later. */
const answer = (status, success, message) => Response.json({ success, message }, { status, headers: { 'cache-control': 'no-store' } });
/** A field as Firestore writes it, and back. */
const pack = (v) => (typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v });
const unpack = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([name, v]) => [name, 'integerValue' in v ? Number(v.integerValue) : 'stringValue' in v ? v.stringValue : 'booleanValue' in v ? v.booleanValue : 'timestampValue' in v ? Date.parse(v.timestampValue) : undefined]));

// Kept while this copy of the server runs
let login = { key: '', token: '', until: 0 };
let hook = { mark: '', asked: 0 };

/**
 * @param {Request} request
 * @param {{FIRESTORE?:string, IDENTITY?:string, PROJECT?:string}} [env] other addresses, for tests
 */
export async function hear(request, { FIRESTORE = 'https://firestore.googleapis.com', IDENTITY = 'https://identitytoolkit.googleapis.com', PROJECT = FIREBASE.projectId } = {}) {
  if (request.method === 'GET') return answer(200, true, 'Noctave listens here for SePay.'); // the admin's page asks
  if (request.method !== 'POST') return answer(405, false, 'Send it with POST.');
  const root = `projects/${PROJECT}/databases/(default)/documents`;
  /** Ask Firestore. @returns {Promise<{status:number, body:any}>} */
  const ask = async (path, { token = '', body = undefined } = {}) => {
    const res = await fetch(`${FIRESTORE}/v1/${root}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  /** One document; null when there is none. */
  const read = async (path, token) => {
    const { status, body } = await ask(`/${path}`, { token });
    if (status === 404) return null;
    if (status !== 200) throw new Error(`${path.split('/')[0]}: ${status}`);
    return unpack(body.fields);
  };

  try {
    // Who is asking? The mark of the right key is public, the key is not. Strangers with wrong keys must not use up
    // the questions that the database answers for free.
    const key = /^apikey\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
    const its = key && (await textMark(key));
    if (Date.now() - hook.asked > (its === hook.mark ? KNOWN : AGAIN)) {
      if (hook.asked) hook.asked = Date.now(); // when many come at once, one of them asks
      hook = { mark: (await read('shop/hook', ''))?.mark ?? '', asked: Date.now() };
    }
    if (!its || its !== hook.mark) return answer(401, false, 'The key is not right.');

    let message;
    try {
      const form = request.clone();
      message = await request.json().catch(async () => Object.fromEntries(await form.formData()));
    } catch {
      return answer(400, false, 'This is not a message of SePay.');
    }
    const { id, transferType, transferAmount, content, description, code, referenceCode } = message ?? {};
    const price = Math.floor(Number(transferAmount));
    if (transferType !== 'in' || !(price > 0)) return answer(200, true, 'No money came in.');
    // Most messages of a bank account are not about songs. Nothing of them is kept.
    const text = [code, content, description].filter(Boolean).join(' ').toUpperCase();
    const written = codesIn(text);
    const typed = codesIn(text.replace(/[^0-9A-Z]/g, '').replaceAll('N0C', 'NOC')); // by hand: "NOC 7K2P4", "N0C-7K2P4"
    const codes = [...new Set([...written, ...typed])].slice(0, 5);
    if (!codes.length) return answer(200, true, 'Not for Noctave.');
    if (!/^\d+$/.test(String(id))) return answer(400, false, 'A payment needs a number.');
    // The same payment may be told several times. Its name is made of the numbers that stay the same.
    const slip = `sepay-${id}-${String(referenceCode ?? '').replace(/[^0-9A-Za-z]/g, '').slice(0, 40)}`;

    if (login.key !== key || Date.now() > login.until) {
      const res = await fetch(`${IDENTITY}/v1/accounts:signInWithPassword?key=${FIREBASE.apiKey}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: await cashierMail(key, PROJECT), password: key, returnSecureToken: true }),
      });
      if (!res.ok) throw new Error(`login: ${res.status}`);
      login = { key, token: (await res.json()).idToken, until: Date.now() + HOUR - EARLY };
    }
    const { token } = login;

    const [known, shop, ...owners] = await Promise.all([read(`payments/${slip}`, token), read('shop/open', token), ...codes.map((c) => read(`codes/${c}`, token))]);
    if (known) return answer(200, true, 'This payment was counted before.');
    // Other words look like a code, too ("Nocturne"): the first that belongs to someone.
    const at = owners.findIndex(Boolean);
    if (at < 0 && !written.length) return answer(200, true, 'Not for Noctave.');
    const [found, uid] = [codes[Math.max(at, 0)], owners[at]?.uid ?? ''];
    const order = uid ? await read(`orders/${uid}`, token) : null;
    const isNew = (time) => Date.now() - time < KEEPS;
    const ordered = order?.price === price;
    // The admin gave songs for this order by hand today: this may be the same payment, told late. The admin decides.
    const twice = ordered && order.hand && isNew(order.hand);
    // What was ordered at that price, if that is not long ago; or as many as the money is worth now.
    const songs = !order || twice ? 0 : ordered && isNew(order.at) ? order.songs : shop ? Math.floor(price / shop.price) * shop.songs : 0;

    const name = (path) => `${root}/${path}`;
    const stamp = (fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' });
    const writes = [{
      update: { name: name(`payments/${slip}`), fields: { uid: pack(uid), code: pack(found), songs: pack(songs), price: pack(price) } },
      updateTransforms: [stamp('at')],
      currentDocument: { exists: false },
    }];
    if (songs) {
      writes.push(
        { update: { name: name(`bought/${uid}`), fields: { last: pack(slip) } }, updateMask: { fieldPaths: ['last'] }, updateTransforms: [{ fieldPath: 'songs', increment: pack(songs) }] },
        { update: { name: name(`orders/${uid}`), fields: { state: pack('paid'), came: pack(price), got: pack(songs) } }, updateMask: { fieldPaths: ['state', 'came', 'got'] }, updateTransforms: [stamp('paid')], currentDocument: { exists: true } },
      );
    }
    const { status } = await ask(':commit', { token, body: { writes } });
    if (status !== 200) {
      // Told twice at the same moment: the other one has counted it.
      if (await read(`payments/${slip}`, token)) return answer(200, true, 'This payment was counted before.');
      throw new Error(`commit: ${status}`);
    }
    return answer(200, true, songs ? `${songs} songs given.` : 'Written down for the admin.');
  } catch (err) {
    login = { key: '', token: '', until: 0 }; // it may have been the login: the next message gets a new one
    console.error('SePay:', err.message); // no names and no numbers
    return answer(503, false, 'Try again later.');
  }
}
