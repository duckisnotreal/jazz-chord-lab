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
console.log(`the rules hold: ${checks} checks`);
