// The rules of the free songs, against Google's own simulator:
//   cd firebase; npx firebase-tools@14 emulators:exec --config firebase.json --project demo-noctave --only firestore "node ../test/firebase/rules.mjs"
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';

const PROJECT = 'demo-noctave';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const API = `http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080'}/v1`;
const part = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
/** What a logged-in person sends; the simulator does not check the signature. */
const token = (uid, email, verified = true) => `${part({ alg: 'none', typ: 'JWT' })}.${part({
  sub: uid, user_id: uid, email, email_verified: verified, aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`,
  iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, firebase: { sign_in_provider: 'password', identities: {} },
})}.`;
const hash = (text) => createHash('sha256').update(text).digest('hex');
const call = async (path, who, body) => {
  const res = await fetch(`${API}/${path}`, { method: body ? 'POST' : 'GET', headers: { ...(who && { authorization: `Bearer ${who}` }), 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { ok: res.ok, status: res.status, body: await res.json() };
};
const field = (v) => (typeof v === 'number' ? { integerValue: String(v) } : v instanceof Date ? { timestampValue: v.toISOString() } : { stringValue: v });
/** One document of a request: `now` = fields that get the time of the request. */
const put = (path, fields, now = ['at']) => ({
  update: { name: `${ROOT}/${path}`, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, field(v)])) },
  updateTransforms: now.map((fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })),
});
/** Whether the rules allow it. Any other answer is a mistake of this test. */
const commit = async (who, writes) => {
  const { ok, status, body } = await call(`${ROOT}:commit`, who, { writes });
  if (!ok && status !== 403) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return ok;
};
const read = async (who, path) => call(`${ROOT}/${path}`, who);
/** All that one new song writes. `n` = the counts after it. */
const song = ({ uid, device, network = 'unknown', id = hash(randomUUID()), n = {} }) => [
  put(`people/${uid}`, { used: n.person ?? 1, song: id, device, network }),
  put(`people/${uid}/songs/${id}`, {}),
  put(`devices/${device}`, { used: n.device ?? 1 }),
  ...(network === 'unknown' ? [] : [put(`networks/${network}`, { used: n.network ?? 1, ...(n.since && { since: n.since }) }, n.since ? ['at'] : ['at', 'since'])]),
];
const since = async (who, network) => new Date((await read(who, `networks/${network}`)).body.fields.since.timestampValue);

let checks = 0;
const check = (ok, what) => {
  checks++;
  assert.ok(ok, what);
};
const newcomer = (email = `${randomUUID()}@example.com`, verified = true) => {
  const uid = randomUUID();
  return { uid, who: token(uid, email, verified) };
};

// Four songs, and no fifth.
{
  const a = newcomer();
  const device = randomUUID();
  for (let n = 1; n <= 4; n++) check(await commit(a.who, song({ uid: a.uid, device, n: { person: n, device: n } })), `song ${n}`);
  check(!(await commit(a.who, song({ uid: a.uid, device, n: { person: 5, device: 5 } }))), 'no fifth song');
  check(!(await commit(a.who, song({ uid: a.uid, device: randomUUID(), n: { person: 5 } }))), 'not on another device either');
  check(!(await commit(a.who, song({ uid: a.uid, device: randomUUID(), n: { person: 1 } }))), 'the count cannot start again');
  check((await read(a.who, `people/${a.uid}`)).body.fields.used.integerValue === '4', 'the count is right');
  // Another account on the same device
  const b = newcomer();
  check(!(await commit(b.who, song({ uid: b.uid, device, n: { person: 1, device: 5 } }))), 'another account on this device gets none');
  check(!(await commit(b.who, song({ uid: b.uid, device, n: { person: 1, device: 1 } }))), 'and cannot reset the device');
  check((await read(b.who, `devices/${device}`)).body.fields.used.integerValue === '4', 'the page can see why');
}
// The parts of a request
{
  const a = newcomer();
  const device = randomUUID();
  const network = hash(randomUUID());
  const all = song({ uid: a.uid, device, network });
  for (let i = 0; i < all.length; i++) check(!(await commit(a.who, all.filter((_, k) => k !== i))), `part ${i} cannot be left out`);
  check(!(await commit(a.who, song({ uid: a.uid, device, network, n: { person: 2 } }))), 'no skipping a number');
  check(!(await commit(a.who, song({ uid: a.uid, device, network, n: { person: -5 } }))), 'no count below zero');
  check(!(await commit(a.who, song({ uid: a.uid, device: 'x', network }))), 'a device mark has its own form');
  check(!(await commit(a.who, song({ uid: a.uid, device, network: 'x' }))), 'a network mark too');
  check(!(await commit(a.who, [put(`people/${a.uid}`, { used: 1, song: hash('x'), device, network, plan: 'free' }), ...all.slice(1)])), 'nothing else can be written');
  check(await commit(a.who, all), 'complete, it counts');
  check(!(await commit(a.who, all)), 'the same song does not count twice');
  check((await read(a.who, all[1].update.name.slice(ROOT.length + 1))).ok, 'the page can see that a song was counted');
  for (const path of [`people/${a.uid}`, `devices/${device}`, `networks/${network}`]) {
    check(!(await commit(a.who, [{ delete: `${ROOT}/${path}` }])), `${path.split('/')[0]}: cannot be deleted`);
    check(!(await commit(a.who, [put(path, { used: 0 })])), `${path.split('/')[0]}: cannot be set back`);
  }
}
// Who
{
  const a = newcomer();
  const b = newcomer();
  const device = randomUUID();
  check(!(await commit(null, song({ uid: a.uid, device }))), 'not without an account');
  const fresh = newcomer(undefined, false);
  check(!(await commit(fresh.who, song({ uid: fresh.uid, device }))), 'not before the address is confirmed');
  check(!(await commit(b.who, song({ uid: a.uid, device }))), 'not in the name of someone else');
  check(await commit(a.who, song({ uid: a.uid, device })), 'in the own name');
  check(!(await read(b.who, `people/${a.uid}`)).ok, 'others cannot see the count');
  check(!(await read(null, `devices/${device}`)).ok, 'strangers cannot see a device');
  for (const list of ['people', 'devices', 'networks']) check(!(await read(a.who, list)).ok, `nobody can list the ${list}`);
}
// Networks: twelve songs from three devices, then none for a month.
{
  const network = hash(randomUUID());
  let n = 0;
  let last;
  for (let p = 0; p < 3; p++) {
    last = newcomer();
    const device = randomUUID();
    for (let k = 1; k <= 4; k++) {
      n++;
      const n0 = { person: k, device: k, network: n, since: n > 1 && (await since(last.who, network)) };
      check(await commit(last.who, song({ uid: last.uid, device, network, n: n0 })), `song ${n} of the network`);
    }
  }
  const d = newcomer();
  check(!(await commit(d.who, song({ uid: d.uid, device: randomUUID(), network, n: { network: 13, since: await since(d.who, network) } }))), 'no thirteenth song');
  check(!(await commit(d.who, song({ uid: d.uid, device: randomUUID(), network, n: { network: 1 } }))), 'the month cannot start again early');
  // As the simulator's owner: the first song was 31 days ago.
  const month = put(`networks/${network}`, { used: 12, since: new Date(Date.now() - 31 * 864e5) });
  check(await commit('owner', [month]), 'time goes by');
  check(await commit(d.who, song({ uid: d.uid, device: randomUUID(), network, n: { network: 1 } })), 'a month later it starts again');
}
// The admin
{
  const admin = newcomer('Admin@Example.com');
  check((await read(admin.who, 'admin/me')).status !== 403, 'the admin may look');
  for (const [who, why] of [[newcomer('admin@example.com', false).who, 'an address that is not confirmed'], [newcomer('admin@example.com.evil.org').who, 'an address that only looks like it'], [newcomer().who, 'anyone else'], [null, 'a stranger']]) {
    check((await read(who, 'admin/me')).status === 403, `not ${why}`);
  }
  check(!(await commit(admin.who, [put('admin/me', { x: 1 })])), 'and nobody writes there');
}
// Who has which address: the admin gives songs by it
{
  const admin = newcomer('admin@example.com');
  const email = `Mai-${randomUUID()}@Example.com`;
  const a = newcomer(email);
  const b = newcomer();
  const own = { email: email.toLowerCase() };
  const list = (who, address) => call(`${ROOT}:runQuery`, who, { structuredQuery: { from: [{ collectionId: 'accounts' }], where: { fieldFilter: { field: { fieldPath: 'email' }, op: 'EQUAL', value: field(address) } } } });
  check(await commit(a.who, [put(`accounts/${a.uid}`, own)]) && await commit(a.who, [put(`accounts/${a.uid}`, own)]), 'a person writes down the own address, also twice');
  check(!(await commit(a.who, [put(`accounts/${a.uid}`, { email: 'somebody.else@example.com' })])), 'not another address');
  check(!(await commit(b.who, [put(`accounts/${a.uid}`, own)])) && !(await commit(b.who, [put(`accounts/${b.uid}`, own)])), 'nor for somebody else, nor the address of somebody else');
  check(!(await commit(a.who, [put(`accounts/${a.uid}`, { ...own, songs: 99 })])) && !(await commit(a.who, [put(`accounts/${a.uid}`, own, [])])), 'and nothing more or less');
  const secret = newcomer('later@example.com', false);
  check(!(await commit(secret.who, [put(`accounts/${secret.uid}`, { email: 'later@example.com' })])), 'not before the address is confirmed');
  check((await list(admin.who, own.email)).body.filter((x) => x.document).length === 1, 'the admin finds the account by it');
  check(!(await list(b.who, own.email)).ok && !(await list(a.who, own.email)).ok && !(await read(b.who, `accounts/${a.uid}`)).ok && !(await read(null, `accounts/${a.uid}`)).ok, 'and nobody else');
  check(!(await commit(a.who, [{ delete: `${ROOT}/accounts/${a.uid}` }])), 'it stays');
  // With the day the account was made
  check(await commit(a.who, [put(`accounts/${a.uid}`, { ...own, joined: new Date(Date.now() - 864e5) })]), 'with the day it was made');
  check(!(await commit(a.who, [put(`accounts/${a.uid}`, { ...own, joined: new Date(Date.now() + 864e5) })])) && !(await commit(a.who, [put(`accounts/${a.uid}`, { ...own, joined: 'long ago' })])), 'not a day to come, nor anything but a day');
  // A present, as the page writes it
  const present = (who, id) => commit(who, [put(`payments/gift-${id}`, { uid: a.uid, email: own.email, songs: 12, price: 0 }), { update: { name: `${ROOT}/bought/${a.uid}`, fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: [{ fieldPath: 'songs', increment: { integerValue: '12' } }] }]);
  check(!(await present(a.who, 'x')) && !(await present(b.who, 'x')), 'nobody makes a present to oneself or to others');
  check(await present(admin.who, 'x') && (await read(a.who, `bought/${a.uid}`)).body.fields.songs.integerValue === '12', 'only the admin does');
}
// The admin panel: the counts of everybody, for the admin only. Songs and sheets stay closed for the admin, too.
{
  const admin = newcomer('admin@example.com');
  const a = newcomer();
  const id = hash(randomUUID());
  check(await commit(a.who, song({ uid: a.uid, device: randomUUID(), id })), 'somebody makes a sheet');
  check(await commit(a.who, [put(`people/${a.uid}/cards/${id}`, { name: 'My song' })]), 'and keeps it');
  const from = (name) => ({ from: [{ collectionId: name }] });
  const count = (who, name) => call(`${ROOT}:runAggregationQuery`, who, { structuredAggregationQuery: { structuredQuery: from(name), aggregations: [{ alias: 'n', count: {} }] } });
  const sum = (who, name) => call(`${ROOT}:runAggregationQuery`, who, { structuredAggregationQuery: { structuredQuery: from(name), aggregations: [{ alias: 'n', sum: { field: { fieldPath: 'used' } } }] } });
  const strangers = [['another person', a.who], ['nobody', null], ['an admin whose address is not confirmed', newcomer('admin@example.com', false).who], ['an address that only looks like it', newcomer('admin@example.com.evil.org').who]];
  for (const name of ['accounts', 'people', 'bought', 'payments', 'orders']) {
    check((await count(admin.who, name)).ok && (await call(`${ROOT}:runQuery`, admin.who, { structuredQuery: from(name) })).ok, `the admin counts and lists ${name}`);
    for (const [who, token] of strangers) check((await count(token, name)).status === 403 && (await call(`${ROOT}:runQuery`, token, { structuredQuery: from(name) })).status === 403, `${who} does not: ${name}`);
  }
  for (const name of ['people', 'bought']) {
    check((await sum(admin.who, name)).ok, `the admin adds up ${name}`);
    for (const [who, token] of strangers) check((await sum(token, name)).status === 403, `${who} does not: ${name}`);
  }
  check((await read(admin.who, `people/${a.uid}`)).ok, 'the admin sees how many songs somebody has used');
  for (const path of [`people/${a.uid}/cards/${id}`, `people/${a.uid}/cards`, `people/${a.uid}/sheets/${id}`, `people/${a.uid}/sheets`, `people/${a.uid}/songs/${id}`, `people/${a.uid}/songs`]) check((await read(admin.who, path)).status === 403, `but not ${path.split('/').slice(2).join(' ').replace(id, 'one')}`);
  check(!(await commit(admin.who, [put(`people/${a.uid}`, { used: 0 })])), 'and cannot change the count');
}
// Songs that are paid for
const PACK = { songs: 2, price: 10000 };
const code = () => `NOC${Array.from({ length: 5 }, () => '23456789ABCDEFGHJKMNPQRSTUVWXYZ'[Math.floor(Math.random() * 31)]).join('')}`;
/** What a person's first order writes. */
const order = (p, own, more = {}) => [put(`codes/${own}`, { uid: p.uid }, []), put(`orders/${p.uid}`, { code: own, email: p.email, ...PACK, state: 'open', ...more })];
const buyer = (email = `${randomUUID()}@example.com`) => ({ ...newcomer(email), email });
/** What the admin's page writes when the money is there. */
const give = (p, n = 2) => ({
  update: { name: `${ROOT}/bought/${p.uid}`, fields: {} }, updateMask: { fieldPaths: [] },
  updateTransforms: [{ fieldPath: 'songs', increment: { integerValue: String(n) } }],
});
const spend = (p, used, id = hash(randomUUID()), more = {}) => [
  { ...put(`bought/${p.uid}`, { used, song: id, ...more }), updateMask: { fieldPaths: ['used', 'song', ...Object.keys(more)] } },
  put(`people/${p.uid}/songs/${id}`, {}),
];
{
  const admin = newcomer('admin@example.com');
  const a = buyer();
  const own = code();
  const shop = (on, who = admin.who, more = {}) => commit(who, [put('shop/open', { bank: '970422', account: '0123456789', ...PACK, ...more }), { update: { name: `${ROOT}/shop/open`, fields: { on: { booleanValue: on } } }, updateMask: { fieldPaths: ['on'] } }]);
  check(!(await commit(a.who, order(a, own))), 'nothing can be ordered before the shop is open');
  check(!(await shop(true, a.who)), 'only the admin opens the shop');
  check(await shop(false), 'the admin prepares it');
  check(!(await read(a.who, 'shop/open')).ok, 'a closed shop shows no bank account');
  check((await read(admin.who, 'shop/open')).ok, 'but the admin sees it');
  check(!(await commit(a.who, order(a, own))), 'and sells nothing');
  check(await shop(true), 'the admin opens it');
  check((await read(a.who, 'shop/open')).ok, 'then everyone with an account sees it');
  check(!(await read(newcomer(undefined, false).who, 'shop/open')).ok, 'but not before the address is confirmed');
  check(!(await read(null, 'shop/open')).ok, 'and no stranger');
  // The order
  for (const [more, what] of [[{ price: 1 }, 'a price of one\u2019s own'], [{ songs: 200 }, 'more songs for the same money'], [{ songs: 3, price: 15000 }, 'half a pack'], [{ songs: 0, price: 0 }, 'nothing'], [{ songs: -2, price: -10000 }, 'less than nothing'],
    [{ songs: 202, price: 1010000 }, 'more than a hundred packs'], [{ state: 'paid' }, 'an order that is paid already'], [{ email: 'someone@example.com' }, 'the address of someone else'], [{ code: 'NOC00000' }, 'a code with signs that look alike'], [{ x: 1 }, 'something else in it']]) {
    check(!(await commit(a.who, more.code ? order(a, more.code) : order(a, own, more))), `no order with ${what}`);
  }
  check(!(await commit(a.who, order(a, own).slice(1))), 'no order without its code');
  check(!(await commit(a.who, order(a, own).slice(0, 1))), 'no code without its order');
  check(await commit(a.who, order(a, own)), 'a fair order');
  check(await commit(a.who, [put(`orders/${a.uid}`, { code: own, email: a.email, songs: 20, price: 100000, state: 'sent' })]), 'more songs in the same order');
  check(await commit(a.who, order(a, own).slice(1)), 'and fewer again');
  check(!(await commit(a.who, [put(`orders/${a.uid}`, { code: code(), email: a.email, ...PACK, state: 'open' })])), 'the code stays the same');
  check(!(await commit(a.who, order(a, code()))), 'nobody takes a second code');
  check((await read(a.who, `orders/${a.uid}`)).ok, 'the buyer sees the order');
  const b = buyer();
  check(!(await commit(b.who, order(b, own))), 'nobody takes the code of someone else');
  check(!(await commit(b.who, [put(`orders/${b.uid}`, { code: own, email: b.email, ...PACK, state: 'open' })])), 'also not without asking for it');
  check(!(await read(b.who, `orders/${a.uid}`)).ok && !(await read(b.who, `codes/${own}`)).ok, 'others see nothing of it');
  check(!(await read(a.who, 'orders')).ok && (await read(admin.who, 'orders')).ok, 'only the admin sees all orders');
  // The songs
  check(!(await commit(a.who, [give(a)])), 'nobody gives songs to oneself');
  check(!(await commit(a.who, [put(`bought/${a.uid}`, { songs: 2, used: 0 }, [])])), 'also not in another way');
  check(!(await commit(a.who, spend(a, 1))), 'nothing to use yet');
  check(await commit(admin.who, [give(a)]), 'the admin gives two songs');
  check(!(await commit(a.who, [give(a)])), 'the buyer cannot add to them');
  check(!(await commit(a.who, spend(a, 1, undefined, { songs: 99 }))), 'nor while using one');
  check(!(await commit(a.who, spend(a, 1).slice(0, 1))), 'a song is used together with its mark');
  check(!(await commit(a.who, spend(a, 1).slice(1))), 'and marked together with its use');
  check(!(await commit(a.who, spend(a, 2))) && !(await commit(a.who, spend(a, 0))), 'one at a time');
  check(!(await commit(b.who, spend(a, 1))), 'not by someone else');
  const first = hash(randomUUID());
  check(await commit(a.who, spend(a, 1, first)), 'the first paid song, without a device or a network');
  check(!(await commit(a.who, spend(a, 2, first))), 'the same song is not paid twice');
  check(await commit(a.who, spend(a, 2)), 'the second');
  check(!(await commit(a.who, spend(a, 3))), 'and no third');
  check(await commit(admin.who, [give(a, 4)]) && (await commit(a.who, spend(a, 3))), 'more songs are added to the old ones');
  check((await read(a.who, `bought/${a.uid}`)).ok && !(await read(b.who, `bought/${a.uid}`)).ok, 'only the buyer sees them');
  // Free songs beside them, for someone who has bought first
  check(await commit(a.who, song({ uid: a.uid, device: randomUUID() })), 'the free songs are still there');
  check(!(await commit(a.who, [put('payments/x', { price: 1 })])) && !(await read(a.who, 'payments')).ok, 'the books are the admin\u2019s');
  check(await commit(admin.who, [put('payments/x', { price: 1 }), { ...put(`orders/${a.uid}`, { state: 'paid' }, []), updateMask: { fieldPaths: ['state'] } }]), 'the admin writes down a payment and closes the order');
  check(await commit(a.who, order(a, own).slice(1)), 'the buyer can order again');
  check(await shop(false) && !(await commit(a.who, order(a, own).slice(1))), 'a shop that is closed again sells nothing');
}
// The cashier: the small server that hears from SePay. Even with its key nobody gets further than this.
{
  const admin = newcomer('admin@example.com');
  const a = buyer();
  const own = code();
  const cashier = { uid: randomUUID() };
  cashier.who = token(cashier.uid, 'cashier-1@demo-noctave.firebaseapp.com', false);
  const connect = (who, uid = cashier.uid) => commit(who, [put('shop/hook', { uid, mark: hash('key') })]);
  check(await commit(admin.who, [{ update: { name: `${ROOT}/shop/open`, fields: { on: { booleanValue: true } } }, updateMask: { fieldPaths: ['on'] } }]), 'the shop is open again');
  check(await commit(a.who, order(a, own)), 'an order');
  /** What the server writes for one payment. */
  const pay = (id, songs, { uid = a.uid, slipSongs = songs, slipUid = uid, price = 10000, orders = true, slip = true } = {}) => [
    ...(slip ? [put(`payments/${id}`, { uid: slipUid, code: own, songs: slipSongs, price })] : []),
    { update: { name: `${ROOT}/bought/${uid}`, fields: { last: { stringValue: id } } }, updateMask: { fieldPaths: ['last'] }, updateTransforms: [{ fieldPath: 'songs', increment: { integerValue: String(songs) } }] },
    ...(orders ? [{ ...put(`orders/${uid}`, { state: 'paid', came: price, got: songs }, ['paid']), updateMask: { fieldPaths: ['state', 'came', 'got'] } }] : []),
  ];
  check(!(await commit(cashier.who, pay('sepay-1-A', 2))), 'before SePay is connected its account can do nothing');
  check(!(await connect(a.who, a.uid)), 'nobody makes oneself the cashier');
  check(await connect(admin.who), 'the admin connects SePay');
  check((await read(null, 'shop/hook')).ok, 'the server can see who the cashier is');
  check((await read(cashier.who, `codes/${own}`)).ok && (await read(cashier.who, `orders/${a.uid}`)).ok && (await read(cashier.who, 'shop/open')).ok, 'and the cashier who has a code, what was ordered, and the price');
  check(await commit(cashier.who, pay('sepay-1-A', 2)), 'a payment gives two songs');
  const have = async () => Number((await read(a.who, `bought/${a.uid}`)).body.fields.songs.integerValue);
  check((await have()) === 2, 'two');
  check((await read(a.who, `orders/${a.uid}`)).body.fields.state.stringValue === 'paid', 'the order is closed');
  check(!(await commit(cashier.who, pay('sepay-1-A', 2))), 'the same payment does not count twice');
  check(!(await commit(cashier.who, pay('sepay-1-A', 2, { slip: false }))), 'also not without writing it down');
  check(!(await commit(cashier.who, pay('sepay-2-A', 2, { slip: false }))), 'no songs without a payment');
  check(!(await commit(cashier.who, pay('sepay-2-A', 9, { slipSongs: 2 }))), 'not more than the payment says');
  check(!(await commit(cashier.who, pay('sepay-2-A', 2, { slipUid: 'someone' }))), 'not to someone else than it says');
  check(!(await commit(cashier.who, pay('other-2-A', 2))) && !(await commit(cashier.who, pay('sepay-2-A', 2, { price: 0 }))), 'a payment has its own form');
  check(await commit(a.who, spend(a, 1)), 'the buyer uses one song');
  check(await commit(cashier.who, pay('sepay-2-A', 4)) && (await have()) === 6, 'the next payment adds to them, without touching what was used');
  check((await read(a.who, `bought/${a.uid}`)).body.fields.used.integerValue === '1', 'one is used');
  check(!(await commit(cashier.who, [put(`bought/${a.uid}`, { songs: 99, last: 'sepay-3-A' }, [])])), 'no other way to change them');
  check(!(await commit(cashier.who, [{ ...put(`orders/${a.uid}`, { state: 'paid', songs: 50 }, ['paid']), updateMask: { fieldPaths: ['state', 'songs'] } }])), 'an order is not rewritten');
  check(await commit(cashier.who, [put('payments/sepay-4-A', { uid: '', code: 'NOC22222', songs: 0, price: 10000 })]), 'a payment for nobody is written down');
  // "I have paid"
  const say = (state, more = {}) => commit(a.who, [put(`orders/${a.uid}`, { code: own, email: a.email, ...PACK, state, ...more })]);
  const sell = (on, price) => commit(admin.who, [{ update: { name: `${ROOT}/shop/open`, fields: { on: { booleanValue: on }, price: field(price) } }, updateMask: { fieldPaths: ['on', 'price'] } }]);
  const refuse = () => commit(admin.who, [{ ...put(`orders/${a.uid}`, { state: 'open' }, []), updateMask: { fieldPaths: ['state'] } }]);
  check(!(await say('sent')), 'what was counted is not looked for again');
  check(await say('open') && await say('sent'), 'a new order, and it is paid');
  check(await refuse(), 'the admin finds no money');
  check(await sell(true, 20000) && await say('sent'), 'it can be said when the shop has another price by now');
  check(!(await say('open')), 'but nothing is ordered at the old price');
  check(await refuse() && !(await say('sent', { songs: 200 })) && !(await say('sent', { price: 1000 })), 'and the order stays as it was');
  check(await sell(false, 10000) && await say('sent'), 'also when the shop has closed');
  check(await sell(true, 10000), 'the shop opens again');
  // The first songs of a person
  const c = buyer();
  const its = code();
  check(await commit(c.who, order(c, its)), 'another order');
  const first = (more) => commit(cashier.who, [put('payments/sepay-9-A', { uid: c.uid, code: its, songs: 2, price: 10000 }), put(`bought/${c.uid}`, { songs: 2, last: 'sepay-9-A', ...more }, [])]);
  check(!(await first({ used: -1000 })) && !(await first({ x: 1 })) && await first({}), 'come alone, without a word about how many were used');
  for (const path of ['orders', 'payments', 'people', 'bought', 'codes', `people/${a.uid}`, `bought/${a.uid}`, 'admin/me']) check(!(await read(cashier.who, path)).ok, `the cashier does not see ${path.replace(a.uid, '<someone>')}`);
  check(!(await commit(cashier.who, [put('shop/open', { price: 1 })])) && !(await commit(cashier.who, [put('shop/hook', { uid: 'x' })])), 'nor changes the price or the key');
  check(!(await commit(a.who, pay('sepay-5-A', 2))), 'and nobody else can do what the cashier does');
  check(await connect(admin.who, randomUUID()) && !(await commit(cashier.who, pay('sepay-6-A', 2))), 'with a new key the old one is worth nothing');
}
// Saved sheets
{
  const a = newcomer();
  const b = newcomer();
  const id = hash(randomUUID());
  const card = (p, song = id, name = 'Đêm Đông', more = {}) => put(`people/${p.uid}/cards/${song}`, { name, ...more });
  const sheet = (p, size = 50) => ({ update: { name: `${ROOT}/people/${p.uid}/sheets/${id}`, fields: { data: { bytesValue: Buffer.alloc(size, 7).toString('base64') } } } });
  check(!(await commit(a.who, [card(a)])), 'no card for a song that was not counted');
  check(await commit(a.who, song({ uid: a.uid, device: randomUUID(), id })), 'a song');
  check(await commit(a.who, [card(a), sheet(a, 900_000)]), 'its card and its sheet are kept');
  check((await read(a.who, `people/${a.uid}/cards`)).ok && (await read(a.who, `people/${a.uid}/sheets/${id}`)).ok, 'and can be read again');
  check(!(await read(b.who, `people/${a.uid}/cards`)).ok && !(await read(b.who, `people/${a.uid}/sheets/${id}`)).ok, 'not by others');
  check(!(await commit(b.who, [card(a)])) && !(await commit(b.who, [{ delete: `${ROOT}/people/${a.uid}/cards/${id}` }])), 'who cannot change or delete it either');
  check(!(await commit(a.who, [card(a, id, 'x'.repeat(201))])) && !(await commit(a.who, [card(a, id, 5)])), 'a name is a short text');
  check(await commit(a.who, [card(a, id, 'Nắng ấm', { named: 5, seconds: 240, bpm: 96, ear: 'close', made: 1, changed: 5, paper: 1 })]), 'a whole card');
  for (const [more, what] of [[{ diary: 'x' }, 'nothing else'], [{ ear: 'x'.repeat(900) }, 'no long text'], [{ bpm: 'x'.repeat(900) }, 'no text for a number'], [{ gone: 'x'.repeat(900) }, 'or for a yes']]) {
    check(!(await commit(a.who, [card(a, id, 'Nắng ấm', more)])), `a card holds ${what}`);
  }
  check(!(await commit(a.who, [put(`people/${a.uid}/sheets/${id}`, { data: 'text' })])), 'a sheet is packed');
  check(await commit(a.who, [{ delete: `${ROOT}/people/${a.uid}/cards/${id}` }, { delete: `${ROOT}/people/${a.uid}/sheets/${id}` }]), 'its owner can delete it');
  const admin = newcomer('admin@example.com');
  check(await commit(admin.who, [card(admin), sheet(admin)]), 'the admin keeps sheets without counting');
}
console.log(`the rules hold: ${checks} checks`);
