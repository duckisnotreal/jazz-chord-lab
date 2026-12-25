import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from '../src/library/library.js';
import { pack, unpack } from '../src/library/pack.js';
import { memoryStore } from '../src/library/store.js';

const ABOUT = { name: 'Autumn', seconds: 61, bpm: 90, ear: 'close' };
const sheet = (n) => ({ v: 1, arr: { bpm: 90, notes: Array.from({ length: n }, (_, i) => ({ midi: 60 + (i % 12), start: i / 4, end: i / 4 + 0.25 })) } });
let clock = 1000;
const now = () => ++clock;

/** The account of one person, as Firestore keeps it. */
function fakeCloud() {
  const cards = new Map();
  const papers = new Map();
  let at = 0;
  const cloud = {
    cards_: cards, papers_: papers, line: true, refuse: false, reads: 0, writes: 0,
    check() {
      if (!cloud.line) throw Object.assign(new Error('no line'), { code: 'unavailable' });
    },
    async cards(since) {
      cloud.check();
      const news = [...cards].filter(([, c]) => c.at > since);
      cloud.reads += news.length;
      return { cards: news.map(([id, { at: _, ...card }]) => ({ id, ...card })), until: at };
    },
    async saveSheet(id, card, paper) {
      cloud.check();
      if (cloud.refuse) throw Object.assign(new Error('no'), { code: 'permission-denied' });
      assert.ok(Object.values(card).every((v) => v !== undefined), 'Firestore takes no undefined');
      cloud.writes++;
      cards.set(id, { ...card, at: ++at });
      if (card.gone) papers.delete(id);
      else if (paper) papers.set(id, paper);
    },
    async sheet(id) {
      cloud.check();
      return papers.get(id) ?? null;
    },
  };
  return cloud;
}
const device = async (cloud, store = memoryStore(), who = 'anna') => {
  const library = createLibrary({ store, cloud: () => cloud, now, soon: 1e6 });
  let shown = [];
  library.watch((cards) => (shown = cards));
  await library.of(who);
  return { library, store, names: () => shown.map((c) => c.name) };
};

test('a sheet comes back as it was, and parts that were one stay one', async () => {
  const note = { midi: 60, start: 0.123456789, end: Infinity, tag: undefined };
  const arr = { notes: [note], bars: [{ notes: [note] }, { notes: [note] }], none: null, text: 'F♯m7♭5', empty: [], on: true, pcm: new Float32Array([1, 2]) };
  arr.again = arr.bars;
  const back = await unpack(await pack(arr));
  assert.equal(back.notes[0], back.bars[0].notes[0]);
  assert.equal(back.notes[0], back.bars[1].notes[0]);
  assert.equal(back.again, back.bars);
  assert.deepEqual(back.notes[0], { midi: 60, start: 0.12346, end: Infinity });
  assert.deepEqual([back.none, back.text, back.empty, back.on, back.pcm], [null, 'F♯m7♭5', [], true, [1, 2]]);
  const large = sheet(3000);
  assert.ok((await pack(large)).length < JSON.stringify(large).length / 3, 'squeezed');
});

test('without the browser\'s help it is only not squeezed', async (t) => {
  const real = globalThis.CompressionStream;
  t.after(() => (globalThis.CompressionStream = real));
  delete globalThis.CompressionStream;
  assert.deepEqual(await unpack(await pack(sheet(5))), sheet(5));
});

test('sheets are kept, renamed, opened and removed on the device', async () => {
  const { library, store, names } = await device(null);
  await library.keep('a', ABOUT, sheet(3));
  await library.keep('b', { ...ABOUT, name: 'Blue' }, sheet(4));
  assert.deepEqual(names(), ['Blue', 'Autumn'], 'the newest first');
  await library.rename('a', 'Autumn Leaves');
  await library.keep('a', { ...ABOUT, name: 'song (1)', bpm: 95 }, sheet(7));
  assert.deepEqual(names(), ['Blue', 'Autumn Leaves'], 'a better version of a song keeps its place and its name');
  assert.equal(library.get('a').bpm, 95);
  assert.deepEqual(await library.open('a'), sheet(7));
  await library.remove('b');
  assert.deepEqual(names(), ['Autumn Leaves']);
  assert.equal(library.get('b'), undefined);
  assert.equal(await store.paper('anna', 'b'), undefined, 'its bytes are gone at once');
  // The next visit
  const later = await device(null, store);
  assert.deepEqual(later.names(), ['Autumn Leaves']);
  // Made again after it was removed: a new sheet
  await later.library.keep('b', { ...ABOUT, name: 'Blue again' }, sheet(2));
  assert.deepEqual(later.names(), ['Blue again', 'Autumn Leaves']);
});

test('everybody sees only their own sheets, and without a login nobody any', async () => {
  const store = memoryStore();
  const { library, names } = await device(null, store);
  await library.keep('a', ABOUT, sheet(3));
  await library.of('binh');
  assert.deepEqual(names(), []);
  await library.of('');
  assert.deepEqual(names(), []);
  await library.keep('x', ABOUT, sheet(3));
  assert.deepEqual(names(), []);
  await library.of('anna');
  assert.deepEqual(names(), ['Autumn']);
});

test('the phone and the computer have the same sheets', async () => {
  const cloud = fakeCloud();
  const phone = await device(cloud);
  await phone.library.keep('a', ABOUT, sheet(3));
  await phone.library.flush();
  const computer = await device(cloud);
  assert.deepEqual(computer.names(), ['Autumn']);
  assert.equal(await computer.store.paper('anna', 'a'), undefined, 'the sheet itself comes when it is opened');
  assert.deepEqual(await computer.library.open('a'), sheet(3));
  cloud.line = false;
  assert.deepEqual(await computer.library.open('a'), sheet(3), 'and is here from then on');
  cloud.line = true;
  // Changed on both: the newer name counts, a newer sheet is fetched again.
  await phone.library.rename('a', 'From the phone');
  await computer.library.rename('a', 'From the computer');
  await computer.library.keep('a', ABOUT, sheet(9));
  await computer.library.flush();
  await phone.library.flush();
  assert.deepEqual([phone.names(), computer.names()], [['From the computer'], ['From the computer']]);
  assert.deepEqual(await phone.library.open('a'), sheet(9));
  // Removed on one
  await phone.library.remove('a');
  await phone.library.flush();
  assert.equal(cloud.papers_.size, 0);
  await computer.library.of('anna');
  assert.deepEqual(computer.names(), []);
  assert.equal(await computer.store.paper('anna', 'a'), undefined);
  const third = await device(cloud);
  assert.deepEqual(third.names(), []);
});

test('only what changed goes over the line', async () => {
  const cloud = fakeCloud();
  const { library } = await device(cloud);
  for (const id of ['a', 'b', 'c']) await library.keep(id, { ...ABOUT, name: id }, sheet(3));
  await library.flush();
  assert.equal(cloud.writes, 3);
  await library.flush();
  await library.of('anna');
  const { reads } = cloud;
  await library.rename('b', 'B');
  await library.flush();
  assert.equal(cloud.writes, 4);
  assert.ok(cloud.reads - reads <= 1);
  assert.deepEqual(await unpack(cloud.papers_.get('b')), sheet(3), 'a new name leaves the sheet alone');
});

test('without a line everything waits on the device', async () => {
  const cloud = fakeCloud();
  const { library, store, names } = await device(cloud);
  cloud.line = false;
  await library.keep('a', ABOUT, sheet(3));
  await library.flush();
  assert.equal(cloud.writes, 0);
  await assert.rejects(library.open('unknown'));
  // The page is closed and opened again with a line.
  cloud.line = true;
  const later = await device(cloud, store);
  assert.deepEqual([names(), later.names()], [['Autumn'], ['Autumn']]);
  assert.deepEqual(await unpack(cloud.papers_.get('a')), sheet(3));
});

test('what the account refuses or cannot hold stays on the device', async () => {
  const cloud = fakeCloud();
  const { library, names } = await device(cloud);
  cloud.refuse = true; // a piece of a few notes was never counted as a song
  await library.keep('short', { ...ABOUT, name: 'Short' }, sheet(3));
  await library.flush();
  cloud.refuse = false;
  await library.keep('huge', { ...ABOUT, name: 'Huge' }, { text: Array.from({ length: 600_000 }, () => Math.random()) });
  await library.flush();
  await library.flush();
  assert.equal(cloud.writes, 0);
  assert.deepEqual(names(), ['Huge', 'Short']);
});

test('another person logs in while a sheet is on its way', async () => {
  const cloud = fakeCloud();
  const { library, names, store } = await device(cloud);
  const keeping = library.keep('a', ABOUT, sheet(3000));
  await library.of('binh');
  await keeping;
  assert.deepEqual(names(), [], 'it does not land with someone else');
  assert.equal((await store.cards('binh')).length, 0);
});
