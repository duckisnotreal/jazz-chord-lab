import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIREBASE } from '../src/account/config.js';
import { textMark } from '../src/account/marks.js';
import { cashierMail } from '../src/account/pay.js';

const KEY = 'THEKEYTHATNOBODYKNOWS23456789ABC';
const PAYMENT = { id: 92704, gateway: 'MBBank', transactionDate: '2026-12-25 14:02:37', accountNumber: '0123456789', code: null, content: 'MBVCB.123.NOC7K2P4.CT tu 0987 NGUYEN VAN A', transferType: 'in', transferAmount: 10000, accumulated: 19077000, subAccount: null, referenceCode: 'FT26360.123', description: '' };

let hear; // the server, as if it had just started
let servers = 0;
/** Firebase, as far as the server needs it. */
async function firebase({ docs = {}, logins = [] } = {}) {
  ({ hear } = await import(`../server/sepay.js?${++servers}`));
  const store = {
    'shop/hook': { uid: 'cashier', mark: await textMark(KEY) },
    'shop/open': { on: true, songs: 2, price: 10000 },
    'codes/NOC7K2P4': { uid: 'anna' },
    'orders/anna': { code: 'NOC7K2P4', songs: 2, price: 10000, state: 'open', at: new Date() },
    ...docs,
  };
  const wrap = (v) => (typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v } : v instanceof Date ? { timestampValue: v.toISOString() } : { stringValue: v });
  const asked = [];
  globalThis.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const { host, pathname } = new URL(url);
    asked.push(`${method} ${pathname}`);
    if (host.startsWith('identity')) {
      const { email, password } = JSON.parse(body);
      logins.push(password);
      return password === KEY && email === (await cashierMail(KEY, FIREBASE.projectId)) ? Response.json({ idToken: 'token' }) : Response.json({}, { status: 400 });
    }
    if (host !== 'firestore.googleapis.com') throw new Error(`asks ${host}`);
    const path = pathname.split('/documents')[1].replace(/^\//, '');
    if (path !== 'shop/hook' && headers.authorization !== 'Bearer token') return Response.json({}, { status: 403 });
    if (method === 'GET') return store[path] ? Response.json({ fields: Object.fromEntries(Object.entries(store[path]).map(([k, v]) => [k, wrap(v)])) }) : Response.json({}, { status: 404 });
    const { writes } = JSON.parse(body);
    const named = writes.map((w) => [w.update.name.split('/documents/')[1], w]);
    if (named.some(([name, w]) => w.currentDocument && w.currentDocument.exists !== Boolean(store[name]))) return Response.json({}, { status: 409 });
    for (const [name, w] of named) {
      const next = { ...store[name] };
      for (const [k, v] of Object.entries(w.update.fields)) next[k] = v.integerValue ? Number(v.integerValue) : v.stringValue;
      for (const t of w.updateTransforms ?? []) next[t.fieldPath] = t.increment ? (next[t.fieldPath] ?? 0) + Number(t.increment.integerValue) : 'now';
      store[name] = next;
    }
    return Response.json({});
  };
  return { store, asked, logins };
}
const send = async (body, { key = KEY, method = 'POST' } = {}) => {
  const res = await hear(new Request('https://noctave.example/sepay', { method, headers: { 'content-type': 'application/json', ...(key && { authorization: `Apikey ${key}` }) }, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }));
  return [res.status, (await res.json()).success];
};
const slips = (store) => Object.entries(store).filter(([name]) => name.startsWith('payments/'));

test('a payment gives the songs to whoever has the code, once', async () => {
  const { store } = await firebase();
  assert.deepEqual(await send(PAYMENT), [200, true]);
  assert.equal(store['bought/anna'].songs, 2);
  const { state, paid, came, got } = store['orders/anna'];
  assert.deepEqual([state, paid, came, got], ['paid', 'now', 10000, 2]);
  assert.deepEqual(slips(store), [['payments/sepay-92704-FT26360123', { uid: 'anna', code: 'NOC7K2P4', songs: 2, price: 10000, at: 'now' }]]);
  // SePay tells it again when it has not heard our answer.
  assert.deepEqual(await send(PAYMENT), [200, true]);
  assert.equal(store['bought/anna'].songs, 2);
  // The same QR code used on another day
  assert.deepEqual(await send({ ...PAYMENT, id: 92801, referenceCode: 'FT26361.9' }), [200, true]);
  assert.equal(store['bought/anna'].songs, 4);
});

test('as many songs as the money is worth', async () => {
  const songs = async (transferAmount, docs) => {
    const { store } = await firebase({ docs });
    assert.deepEqual(await send({ ...PAYMENT, transferAmount }), [200, true]);
    return [store['bought/anna']?.songs ?? 0, slips(store)[0][1].songs];
  };
  assert.deepEqual(await songs(50000), [10, 10]);
  assert.deepEqual(await songs(15000), [2, 2]);
  assert.deepEqual(await songs(9000), [0, 0], 'too little: written down, for the admin');
  assert.deepEqual(await songs(10000, { 'shop/open': { on: true, songs: 1, price: 20000 } }), [2, 2], 'the price of the order counts, not a new one');
});

test('an old order does not keep its price for ever', async () => {
  // Ordered while 2 songs cost 1,000 for a moment, and paid much later.
  const cheap = (hours) => ({ 'orders/anna': { code: 'NOC7K2P4', songs: 200, price: 100000, state: 'open', at: new Date(Date.now() - hours * 3600 * 1000) } });
  for (const [hours, songs] of [[1, 200], [23, 200], [25, 20]]) {
    const { store } = await firebase({ docs: cheap(hours) });
    assert.deepEqual(await send({ ...PAYMENT, transferAmount: 100000 }), [200, true]);
    assert.equal(store['bought/anna'].songs, songs, `${hours} hours later`);
  }
});

test('a payment that the admin counted by hand is not counted again when SePay tells of it late', async () => {
  const given = (hours) => ({ 'orders/anna': { code: 'NOC7K2P4', songs: 2, price: 10000, state: 'paid', at: new Date(), hand: new Date(Date.now() - hours * 3600 * 1000) }, 'bought/anna': { songs: 2 } });
  const { store } = await firebase({ docs: given(2) });
  assert.deepEqual(await send(PAYMENT), [200, true]);
  assert.equal(store['bought/anna'].songs, 2);
  assert.deepEqual(slips(store)[0][1], { uid: 'anna', code: 'NOC7K2P4', songs: 0, price: 10000, at: 'now' }, 'the admin is asked');
  assert.deepEqual(await send({ ...PAYMENT, id: 5, transferAmount: 20000 }), [200, true]);
  assert.equal(store['bought/anna'].songs, 6, 'another amount is another payment');
  const later = await firebase({ docs: given(30) });
  assert.deepEqual(await send(PAYMENT), [200, true]);
  assert.equal(later.store['bought/anna'].songs, 4, 'a day later, too');
});

test('a code that nobody has is written down for the admin', async () => {
  const { store } = await firebase();
  assert.deepEqual(await send({ ...PAYMENT, content: 'NOC22222' }), [200, true]);
  assert.deepEqual(slips(store)[0][1], { uid: '', code: 'NOC22222', songs: 0, price: 10000, at: 'now' });
});

test('the code is found however the bank writes it', async () => {
  for (const [field, text] of [['content', 'NOC 7K2P4'], ['content', 'NGUYEN VAN A N0C-7k2-p4 cam on'], ['content', 'Nocturne99 NOC7K2P4'], ['content', 'NOCTAVE99 mua bai NOC7K2P4'], ['content', 'NOC22222 NOC7K2P4'], ['content', 'noc7k2p4'], ['content', 'CUSTOMER NGUYEN VAN A noc7k2p4- Ma GD 123'], ['code', 'NOC7K2P4'], ['description', 'BankAPINotify NOC7K2P4']]) {
    const { store } = await firebase();
    assert.deepEqual(await send({ ...PAYMENT, content: '', [field]: text }), [200, true]);
    assert.equal(store['bought/anna']?.songs, 2, text);
  }
});

test('nothing is kept of payments that are not about songs', async () => {
  for (const other of [{ content: 'tien an trua' }, { transferType: 'out' }, { transferAmount: 0 }]) {
    const { store, asked, logins } = await firebase();
    assert.deepEqual(await send({ ...PAYMENT, ...other }), [200, true]);
    assert.deepEqual([slips(store).length, logins.length, asked.length], [0, 0, 1]);
  }
  // Letters that only look like a code without the gaps between the words
  const { store } = await firebase();
  assert.deepEqual(await send({ ...PAYMENT, content: 'VO NGOC AN O CAN THO chuyen no cham hai ngay' }), [200, true]);
  assert.equal(slips(store).length, 0);
});

test('a message that comes as a form is understood, too', async () => {
  const form = new FormData();
  for (const [name, value] of Object.entries(PAYMENT)) form.append(name, value ?? '');
  for (const body of [form, new URLSearchParams([...form])]) {
    const { store } = await firebase();
    const res = await hear(new Request('https://noctave.example/sepay', { method: 'POST', headers: { authorization: `Apikey ${KEY}` }, body }));
    assert.deepEqual([res.status, await res.json()], [200, { success: true, message: '2 songs given.' }]);
    assert.equal(store['bought/anna'].songs, 2);
  }
});

test('a login that the database refuses is not used again', async () => {
  const { store, logins } = await firebase();
  const right = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).includes('payments/') ? Response.json({}, { status: 403 }) : right(url, init));
  assert.deepEqual(await send(PAYMENT), [503, false]);
  globalThis.fetch = right;
  assert.deepEqual(await send(PAYMENT), [200, true]);
  assert.deepEqual([logins.length, store['bought/anna'].songs], [2, 2]);
});

test('many wrong keys at once ask the database once', async (t) => {
  const { asked } = await firebase();
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  await send(PAYMENT, { key: 'first' });
  t.mock.timers.tick(6000);
  await Promise.all(Array.from({ length: 50 }, (_, i) => send(PAYMENT, { key: `guess${i}` })));
  assert.equal(asked.length, 2);
});

test('without the right key nothing happens, and nobody is asked to log in', async () => {
  const { store, logins } = await firebase();
  for (const key of ['', 'wrong', KEY.toLowerCase(), 'x'.repeat(5000)]) assert.deepEqual(await send(PAYMENT, { key }), [401, false]);
  assert.deepEqual([slips(store).length, logins.length], [0, 0]);
  const none = await firebase({ docs: { 'shop/hook': undefined } });
  assert.deepEqual(await send(PAYMENT), [401, false], 'not connected');
  assert.deepEqual(await send(PAYMENT, { key: '' }), [401, false]);
  assert.equal(slips(none.store).length, 0);
});

test('strangers with wrong keys do not use up the free questions to the database', async (t) => {
  const { asked, store } = await firebase();
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  for (let i = 0; i < 50; i++) assert.deepEqual(await send(PAYMENT, { key: `guess${i}` }), [401, false]);
  assert.equal(asked.length, 1);
  assert.deepEqual(await send(PAYMENT), [200, true], 'the right key works meanwhile');
  // The admin has made a new key: the old one is known for a minute, the new one counts after some seconds.
  store['shop/hook'].mark = await textMark('ANOTHER');
  assert.deepEqual(await send({ ...PAYMENT, content: '' }, { key: 'ANOTHER' }), [401, false]);
  t.mock.timers.tick(6000);
  assert.deepEqual(await send({ ...PAYMENT, content: '' }, { key: 'ANOTHER' }), [200, true]);
  assert.deepEqual(await send(PAYMENT), [401, false], 'and the old one is worth nothing');
});

test('nobody can see the address of the account that writes the payments', async () => {
  const mail = await cashierMail(KEY, 'noctave');
  assert.match(mail, /^cashier-[0-9a-f]{20}@noctave\.firebaseapp\.com$/);
  assert.notEqual(mail, await cashierMail('ANOTHER', 'noctave'));
  assert.ok(!(await textMark(KEY)).includes(mail.slice(8, 28)));
});

test('what is not a message of SePay', async () => {
  await firebase();
  assert.deepEqual(await send('{"id":'), [400, false]);
  assert.deepEqual(await send('null'), [200, true]);
  assert.deepEqual(await send({ ...PAYMENT, id: '../../shop/open' }), [400, false]);
  assert.deepEqual(await send(undefined, { method: 'GET' }), [200, true], 'the admin\'s page asks whether someone listens');
  assert.deepEqual(await send(undefined, { method: 'PUT' }), [405, false]);
});

test('when Firebase does not answer, SePay is asked to try again', async () => {
  await firebase();
  const works = globalThis.fetch;
  globalThis.fetch = async (url, opts) => (String(url).includes(':commit') ? Response.json({}, { status: 500 }) : works(url, opts));
  assert.deepEqual(await send(PAYMENT), [503, false]);
  globalThis.fetch = async () => { throw new Error('no line'); };
  assert.deepEqual(await send(PAYMENT), [503, false]);
});
