import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FREE_SONGS, NETWORK_DAYS, NETWORK_SONGS, paidLeft, songsLeft } from '../src/account/limits.js';
import { UNKNOWN, deviceMark, networkMark, networkOf, newSongMark, songMark } from '../src/account/marks.js';
import { OPEN, createAccount } from '../src/account/account.js';
import { FIREBASE } from '../src/account/config.js';
import { readGift } from '../src/ui/gift.js';

const DAY = 24 * 3600 * 1000;
const hex = (c) => c.repeat(64);
const code = (name) => Object.assign(new Error(name), { code: name });

test('songs left: the tightest limit counts, and is named when nothing is left', () => {
  const now = 100 * DAY;
  const net = (used, days) => ({ used, since: now - days * DAY });
  assert.deepEqual(songsLeft({ person: 0, device: 0, network: null }, now), { left: FREE_SONGS, limit: '' });
  assert.deepEqual(songsLeft({ person: 1, device: 3, network: null }, now), { left: 1, limit: '' });
  assert.deepEqual(songsLeft({ person: 4, device: 1, network: null }, now), { left: 0, limit: 'person' });
  assert.deepEqual(songsLeft({ person: 0, device: 4, network: null }, now), { left: 0, limit: 'device' });
  assert.deepEqual(songsLeft({ person: 0, device: 0, network: net(NETWORK_SONGS, 3) }, now), { left: 0, limit: 'network' });
  assert.deepEqual(songsLeft({ person: 0, device: 0, network: net(NETWORK_SONGS - 1, 3) }, now), { left: 1, limit: '' });
  assert.deepEqual(songsLeft({ person: 0, device: 0, network: net(NETWORK_SONGS, NETWORK_DAYS + 1) }, now), { left: FREE_SONGS, limit: '' });
  // Never below nothing, whatever the server holds.
  assert.equal(songsLeft({ person: 9, device: 0, network: null }, now).left, 0);
});

test('the page and the server have the same limits', () => {
  const rules = readFileSync(new URL('../firebase/firestore.rules', import.meta.url), 'utf8');
  const value = (name) => Number(new RegExp(`function ${name}\\(\\)\\s*\\{\\s*return (\\d+);`).exec(rules)?.[1]);
  assert.equal(value('freeSongs'), FREE_SONGS);
  assert.equal(value('networkSongs'), NETWORK_SONGS);
  assert.equal(Number(/duration\.value\((\d+), 'd'\)/.exec(rules)?.[1]), NETWORK_DAYS);
});

test('the settings of the login are whole, or there is no login', () => {
  if (!FIREBASE) return;
  for (const part of ['apiKey', 'authDomain', 'projectId', 'appId']) assert.equal(typeof FIREBASE[part], 'string', part);
  assert.ok(!('emulators' in FIREBASE), 'not the simulators');
});

test('nobody\'s address is in the public files', () => {
  const rules = readFileSync(new URL('../firebase/firestore.rules', import.meta.url), 'utf8');
  assert.deepEqual(rules.match(/[\w.+-]+@[\w-]+\.\w+/g), ['admin@example.com']);
});

test('a song has one mark, another song another one', async () => {
  const a = Float32Array.from({ length: 5000 }, (_, i) => Math.sin(i / 9));
  const b = a.slice();
  assert.match(await songMark(a), /^[0-9a-f]{64}$/);
  assert.equal(await songMark(a), await songMark(b));
  b[4000] += 1e-3;
  assert.notEqual(await songMark(a), await songMark(b));
  // Only the part of the memory that is the song.
  assert.equal(await songMark(a.subarray(100, 900)), await songMark(a.slice(100, 900)));
  assert.match(newSongMark(), /^[0-9a-f]{64}$/);
  assert.notEqual(newSongMark(), newSongMark());
});

test('the mark of a device survives when one of its places is cleared', async () => {
  const place = (value = null) => ({ value, read() { return this.value; }, write(m) { this.value = m; } });
  const bound = (p) => ({ read: () => p.read(), write: (m) => p.write(m) });
  const places = [place(), place(), place()];
  const mark = await deviceMark(places.map(bound));
  assert.match(mark, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.deepEqual(places.map((p) => p.value), [mark, mark, mark]);
  places[0].value = null;
  places[1].value = 'broken';
  assert.equal(await deviceMark(places.map(bound)), mark);
  assert.deepEqual(places.map((p) => p.value), [mark, mark, mark]);
  // Places that throw (private windows) do no harm.
  const shut = { read: () => { throw new Error('no storage'); }, write: async () => { throw new Error('no storage'); } };
  assert.equal(await deviceMark([shut, bound(places[2])]), mark);
  assert.match(await deviceMark([shut]), /^[0-9a-f-]{36}$/);
});

test('the network of an address: all devices of one home share it', () => {
  assert.equal(networkOf('203.0.113.7'), '203.0.113.7');
  assert.equal(networkOf('::ffff:203.0.113.7'), '203.0.113.7');
  const home = networkOf('2001:db8:12:34:1111:2222:3333:4444');
  assert.equal(home, '2001:db8:12:34');
  assert.equal(networkOf('2001:0DB8:0012:0034::9'), home);
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0');
  assert.equal(networkOf('::1'), '0:0:0:0');
  for (const no of ['', null, undefined, 'hello', '1.2.3', '2001:db8', '1::2::3', 'xyz::1', '1:2:3:4:5:6:7:8:9']) assert.equal(networkOf(no), null, String(no));
});

test('the mark of a network: scrambled, asked twice, unknown when nobody answers', async () => {
  const asked = [];
  const teller = (answers) => async (url) => {
    asked.push(new URL(url).host);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  };
  const first = await networkMark(teller(['{"ip":"203.0.113.7"}']));
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(await networkMark(teller([new Error('down'), 'fl=1\nip=203.0.113.7\nts=2'])), first);
  assert.equal(await networkMark(teller(['<html>', 'nothing'])), UNKNOWN);
  assert.notEqual(await networkMark(teller(['{"ip":"203.0.113.8"}'])), first);
  assert.equal(new Set(asked).size, 2);
});

/** A login service like the real one, with its rules. */
function fakeService({ used = {}, admin = false } = {}) {
  let tell = () => {};
  const store = { person: 0, device: 0, network: 0, songs: new Set(), ...used };
  const service = {
    store, admin, broken: 0, counted: 0, person: null,
    watch: (t) => { tell = t; t(service.person); },
    log: async (person) => { service.person = person; await tell(person); },
    isAdmin: async () => { service.line(); return service.admin; },
    line() { if (service.broken > 0) { service.broken--; throw code('unavailable'); } },
    used: async () => {
      service.line();
      return { person: store.person, device: store.device, network: store.network ? { used: store.network, since: Date.now() } : null, bought: store.bought };
    },
    knows: async (song) => { service.line(); return store.songs.has(song); },
    spend: async (song) => {
      service.line();
      if (store.songs.has(song) || !store.bought || store.bought.used >= store.bought.songs) throw code('permission-denied');
      store.songs.add(song);
      store.bought.used++;
    },
    count: async ({ song, device, network }) => {
      service.line();
      assert.deepEqual([device, network], ['dev', 'net']);
      if (store.songs.has(song) || store.person >= FREE_SONGS || store.device >= FREE_SONGS || store.network >= NETWORK_SONGS) throw code('permission-denied');
      store.songs.add(song);
      store.person++; store.device++; store.network++;
      service.counted++;
    },
    again: async () => { service.line(); return service.person; },
    listed: [],
    enlist: async () => {
      if (service.closed) throw code('permission-denied');
      service.listed.push(service.person.uid);
    },
  };
  return service;
}
const ANNA = { uid: 'a', email: 'anna@example.com', verified: true };
const open = (service) => createAccount({ connect: async () => service, marks: async () => ({ device: 'dev', network: 'net' }), pause: 0 });

test('without a login everything is open', async () => {
  assert.equal(OPEN.mayStart(), true);
  assert.equal(await OPEN.may(hex('1')), true);
  assert.equal(await OPEN.take(hex('1')), 'yes');
});

test('four songs, not five; a song that was made before stays free', async () => {
  const service = fakeService();
  service.person = ANNA;
  const account = open(service);
  await account.start();
  assert.deepEqual({ ...account.state }, { phase: 'in', uid: ANNA.uid, email: ANNA.email, admin: false, left: 4, limit: '', bought: 0 });
  for (const c of '1234') {
    assert.equal(await account.may(hex(c)), true);
    assert.equal(await account.take(hex(c)), 'yes');
  }
  assert.equal(service.counted, 4);
  assert.deepEqual([account.state.left, account.state.limit], [0, 'person']);
  assert.equal(await account.may(hex('5')), false);
  assert.equal(await account.take(hex('5')), 'no');
  assert.equal(await account.take(hex('2')), 'yes');
  // Also on another day, when only the server remembers.
  const later = open(service);
  await later.start();
  assert.equal(await later.may(hex('3')), true);
  assert.equal(await later.take(hex('3')), 'yes');
  assert.equal(await later.take(hex('6')), 'no');
  assert.equal(service.counted, 4);
});

test('a new address on the same device brings no new songs', async () => {
  const service = fakeService({ used: { device: 4 } });
  service.person = { ...ANNA, email: 'other@example.com' };
  const account = open(service);
  await account.start();
  assert.deepEqual([account.state.left, account.state.limit], [0, 'device']);
  assert.equal(await account.take(hex('7')), 'no');
  assert.equal(service.counted, 0);
});

test('songs that were paid for: after the free ones, on every device', async () => {
  assert.deepEqual([undefined, {}, { songs: 2 }, { songs: 5, used: 2 }, { songs: 2, used: 9 }].map(paidLeft), [0, 0, 2, 3, 0]);
  const service = fakeService({ used: { person: 3, device: 3, bought: { songs: 2, used: 0 } } });
  service.person = ANNA;
  const account = open(service);
  await account.start();
  assert.deepEqual([account.state.left, account.state.bought], [1, 2]);
  assert.equal(await account.take(hex('1')), 'yes');
  assert.deepEqual([account.state.left, account.state.bought, service.counted], [0, 2, 1], 'the free song first');
  assert.equal(await account.may(hex('2')), true);
  assert.equal(await account.take(hex('2')), 'yes');
  assert.equal(await account.take(hex('2')), 'yes', 'the same song costs nothing');
  assert.equal(await account.take(hex('3')), 'yes');
  assert.deepEqual([account.state.left, account.state.bought, service.counted, service.store.bought.used], [0, 0, 1, 2]);
  assert.equal(await account.may(hex('4')), false);
  assert.equal(await account.take(hex('4')), 'no');
  // Bought meanwhile: the page looks again.
  service.store.bought.songs = 4;
  await account.recount();
  assert.equal(account.state.bought, 2);
  assert.equal(await account.take(hex('4')), 'yes');
  // The server refuses the free songs again and again (another device's clock, say): a paid one is used.
  const strange = fakeService({ used: { person: 1, bought: { songs: 1, used: 0 } } });
  strange.count = async () => { throw code('permission-denied'); };
  strange.person = ANNA;
  const other = open(strange);
  await other.start();
  assert.equal(await other.take(hex('5')), 'yes');
  assert.equal(strange.store.bought.used, 1);
});

test('the admin has no limit and is not counted', async () => {
  const service = fakeService({ admin: true, used: { device: 4, person: 4 } });
  service.person = ANNA;
  const account = open(service);
  await account.start();
  assert.deepEqual([account.state.admin, account.state.left], [true, Infinity]);
  for (const c of '123456') assert.equal(await account.take(hex(c)), 'yes');
  assert.equal(service.counted, 0);
});

test('nobody, or an address that is not confirmed, gets no sheet', async () => {
  const service = fakeService();
  const account = open(service);
  await account.start();
  assert.equal(account.state.phase, 'out');
  assert.equal(await account.may(hex('1')), false);
  assert.equal(await account.take(hex('1')), 'no');
  await service.log({ ...ANNA, verified: false });
  assert.deepEqual([account.state.phase, account.state.email], ['unconfirmed', ANNA.email]);
  assert.equal(await account.take(hex('1')), 'no');
  service.person = ANNA; // the link was opened
  await account.again();
  assert.equal(account.state.phase, 'in');
  assert.equal(await account.take(hex('1')), 'yes');
  await service.log(null);
  assert.deepEqual({ ...account.state }, { phase: 'out', uid: '', email: '', admin: false, left: 0, limit: '', bought: 0 });
});

test('a line that drops for a moment goes unnoticed; a longer one says so, and it goes on afterwards', async () => {
  const service = fakeService();
  service.person = ANNA;
  service.broken = 2;
  const account = open(service);
  await account.start();
  assert.equal(account.state.phase, 'in');
  service.broken = 1000;
  assert.equal(await account.take(hex('1')), 'offline');
  assert.equal(service.counted, 0);
  service.broken = 0;
  assert.equal(await account.take(hex('1')), 'yes');
  assert.equal(service.counted, 1);
  // From the start: lost, then found by the next song.
  const other = fakeService();
  other.person = ANNA;
  other.broken = 1000;
  const lost = open(other);
  await lost.start();
  assert.equal(lost.state.phase, 'lost');
  assert.equal(await lost.may(hex('1')), true); // nobody can tell: the count at the end will
  assert.equal(await lost.take(hex('1')), 'offline');
  other.broken = 0;
  assert.equal(await lost.take(hex('1')), 'yes');
});

test('the library that does not load can be tried again', async () => {
  let tries = 0;
  const service = fakeService();
  service.person = ANNA;
  const account = createAccount({ connect: async () => { if (++tries <= 3) throw new Error('offline'); return service; }, marks: async () => ({ device: 'dev', network: 'net' }), pause: 0 });
  await account.start();
  assert.equal(account.state.phase, 'lost');
  assert.equal(account.service, null);
  await account.again();
  assert.equal(account.state.phase, 'in');
});

test('two tabs that count at the same moment: the refused one counts again', async () => {
  const service = fakeService();
  service.person = ANNA;
  const account = open(service);
  await account.start();
  const { count } = service;
  let clashes = 1;
  service.count = async (use) => {
    if (clashes-- > 0) {
      service.store.person++; // the other tab was faster
      service.store.device++;
      throw code('permission-denied');
    }
    return count(use);
  };
  assert.equal(await account.take(hex('1')), 'yes');
  assert.deepEqual([service.store.person, account.state.left], [2, 2]);
  // Several people of one network at once: refused more often, and counted in the end.
  service.count = count;
  let more = 4;
  service.count = async (use, otherwise) => {
    if (more-- > 0 || otherwise) throw code('permission-denied');
    return count(use);
  };
  assert.equal(await account.take(hex('3')), 'yes');
  // Refused again and again, for whatever reason: no endless loop. Some tries take this device's clock for wrong.
  const tries = [];
  service.count = async (_, otherwise) => { tries.push(otherwise); throw code('permission-denied'); };
  assert.equal(await account.take(hex('2')), 'no');
  assert.deepEqual(tries, [false, false, true, false, false, true]);
});

test('on another network the free songs of that one count', async () => {
  const service = fakeService();
  service.person = ANNA;
  let network = 'school';
  service.used = async (at) => ({ person: 1, device: 1, network: { used: at.network === 'school' ? NETWORK_SONGS : 3, since: Date.now() } });
  const account = createAccount({ connect: async () => service, marks: async () => ({ device: 'dev', network }), pause: 0 });
  await account.start();
  assert.deepEqual([account.state.left, account.state.limit], [0, 'network']);
  assert.equal(await account.may(hex('1')), false);
  network = 'home';
  assert.equal(await account.may(hex('1')), true);
  assert.deepEqual([account.state.left, account.state.limit], [3, '']);
});

test('the same song twice at once is counted once, also when it is the last free one', async () => {
  const service = fakeService({ used: { person: FREE_SONGS - 1 } });
  service.person = ANNA;
  // On a slow line the second one asks while the first is on its way.
  for (const name of ['used', 'knows', 'count']) {
    const quick = service[name];
    service[name] = async (...what) => {
      await new Promise((r) => setTimeout(r, 5));
      const answer = await quick(...what);
      await new Promise((r) => setTimeout(r, 5));
      return answer;
    };
  }
  const account = open(service);
  await account.start();
  const live = account.take(hex('1'));
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(await Promise.all([live, account.take(hex('1'))]), ['yes', 'yes']);
  assert.equal(service.counted, 1);
  assert.equal(await account.take(hex('2')), 'no');
});

test('a counted song keeps its sheet after logging out, and no other song gets one', async () => {
  const service = fakeService();
  service.person = ANNA;
  const account = open(service);
  await account.start();
  assert.equal(await account.take(hex('1')), 'yes');
  await service.log(null);
  assert.equal(account.state.phase, 'out');
  assert.deepEqual([await account.may(hex('1')), await account.take(hex('1'))], [true, 'yes']); // its better version
  assert.deepEqual([await account.may(hex('2')), await account.take(hex('2'))], [false, 'no']);
  assert.equal(service.counted, 1);
});

test('an account writes itself down for the admin, and nobody notices when the database does not take it', async () => {
  const visit = async (person, from = {}, closed = false) => {
    const service = Object.assign(fakeService(from), { person, closed });
    const account = open(service);
    await account.start();
    return [account.state.phase, service.listed.join()];
  };
  assert.deepEqual(await visit(ANNA), ['in', 'a']);
  assert.deepEqual(await visit({ ...ANNA, verified: false }), ['unconfirmed', ''], 'not before the address is confirmed');
  assert.deepEqual(await visit(ANNA, {}, true), ['in', ''], 'the rules are older than this page');
  assert.deepEqual(await visit(ANNA, { admin: true }), ['in', ''], 'the admin has no limit');
});

test('songs as a present: what may be typed', () => {
  assert.deepEqual(readGift(' Mai@Example.com ', '12'), { to: 'Mai@Example.com', songs: 12 });
  assert.deepEqual(readGift('mai@example.com', '67,000'), { to: 'mai@example.com', songs: 67000 });
  assert.deepEqual(readGift('mai@example.com', '67.000'), { to: 'mai@example.com', songs: 67000 }, 'as it is written in Vietnam');
  assert.equal(readGift('q2vXyT7bRkS9mN4pLw8ZaC1dEf53', '1').songs, 1, 'a User UID');
  for (const who of ['', 'mai', 'mai@example', 'mai @example.com']) assert.match(readGift(who, '1').problem, /email/, who);
  for (const many of ['', '0', '-3', 'x', '1000001', '2 or 3']) assert.match(readGift('mai@example.com', many).problem, /how many/, many);
});
