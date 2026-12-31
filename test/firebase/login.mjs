// The login in a real browser, against Google's own simulators:
//   cd firebase; npx firebase-tools@14 emulators:exec --config firebase.json --project demo-noctave "node ../test/firebase/login.mjs"
// Makes accounts, opens the links in the simulated mails and makes sheets until the free songs are used up.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hear } from '../../server/sepay.js';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PROJECT = 'demo-noctave';
const CONFIG = { apiKey: 'demo', projectId: PROJECT, authDomain: `${PROJECT}.firebaseapp.com`, emulators: { auth: 'http://127.0.0.1:9099', firestore: ['127.0.0.1', 8080] } };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const PICTURES = process.env.PICTURES; // a folder

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (path === '/sepay') {
    // The small server, as Cloudflare would run it.
    const parts = [];
    for await (const part of req) parts.push(part);
    const answer = await hear(new Request(`http://x${req.url}`, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : Buffer.concat(parts) }),
      { FIRESTORE: 'http://127.0.0.1:8080', IDENTITY: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com', PROJECT });
    return res.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
  }
  if (path === '/src/account/config.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(`export const FIREBASE = ${JSON.stringify(CONFIG)};`);
  try {
    const file = join(ROOT, path.endsWith('/') ? `${path}index.html` : path);
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const BASE = `http://127.0.0.1:${server.address().port}/`;

let checks = 0;
const check = (ok, what) => {
  if (!ok) throw new Error(`FAIL: ${what}`);
  checks++;
  console.log(`ok - ${what}`);
};
const errors = [];

/** The mail of the simulator: the newest link for an address. */
async function link(email, type) {
  const { oobCodes } = await (await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/oobCodes`)).json();
  return oobCodes.filter((c) => c.email === email && c.requestType === type).at(-1)?.oobLink;
}

/** A short song as a file: notes of a plain chord, so that something is heard. */
function song(root) {
  const rate = 22050;
  const pcm = new Int16Array(rate * 6);
  for (let beat = 0; beat < 10; beat++) {
    for (const midi of [root, root + 4, root + 7, root + 12 + (beat % 3) * 2]) {
      const f = 440 * 2 ** ((midi - 69) / 12);
      const from = Math.round((0.25 + beat * 0.55) * rate);
      for (let i = 0; i < rate * 0.5; i++) {
        const t = i / rate;
        pcm[from + i] += 5000 * Math.exp(-5 * t) * Math.min(1, t * 200) * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.2 * Math.sin(6 * Math.PI * f * t));
      }
    }
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.byteLength, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.byteLength, 40);
  return { name: `song-${root}.wav`, mimeType: 'audio/wav', buffer: Buffer.concat([head, Buffer.from(pcm.buffer)]) };
}

/**
 * Stands in for the script of Google that carries messages between a page and a frame inside it: both sides of the
 * login use it, and this machine has no line to Google.
 */
function carrier() {
  const listeners = new Map(); // name -> Promise of what listens: a message waits until someone does
  const listener = (name) => {
    if (!listeners.has(name)) {
      let found;
      listeners.set(name, Object.assign(new Promise((resolve) => (found = resolve)), { found: (listen) => found(listen) }));
    }
    return listeners.get(name);
  };
  const waiting = new Map();
  let count = 0;
  const side = (other) => ({
    restyle: async () => {},
    ping: async (done) => done?.(),
    register: (name, listen) => listener(name).found(listen),
    send(name, data, done) {
      waiting.set(++count, done);
      other().postMessage({ carrier: 'ask', id: count, name, data }, '*');
    },
  });
  addEventListener('message', async ({ data, source }) => {
    if (data?.carrier === 'ask') source.postMessage({ carrier: 'answer', id: data.id, answer: await (await listener(data.name))(data.data) }, '*');
    if (data?.carrier !== 'answer') return;
    try {
      waiting.get(data.id)?.([data.answer]);
    } catch { /* like the real one; the library throws in here even when all is well */ }
  });
  const context = {
    getParentIframe: () => side(() => parent),
    open({ where, url, attributes }, done) {
      const frame = document.createElement('iframe');
      Object.assign(frame.style, attributes.style);
      frame.src = url;
      return new Promise((ready) => {
        frame.onload = () => ready(done(side(() => frame.contentWindow)));
        where.append(frame);
      });
    },
  };
  window.gapi = { load: (_, { callback }) => callback(), iframes: { getContext: () => context, CROSS_ORIGIN_IFRAMES_FILTER: 0, Iframe: true } };
  const onload = new URL(document.currentScript.src).searchParams.get('onload');
  (window[onload] ?? window.gapi_onload)?.();
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
/** A new device: its own storage. `network` = what the tellers of the address say; slow = ms until the login library comes. */
async function device({ phone = false, network = '203.0.113.7', google = true, slow = 0, home = BASE } = {}) {
  const context = await browser.newContext({ ...(phone ? devices['iPhone 14'] : { viewport: { width: 1280, height: 900 } }), locale: 'en' });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => {
    const { host } = new URL(route.request().url());
    if (host === 'apis.google.com') return google ? route.fulfill({ status: 200, contentType: 'text/javascript', body: `(${carrier})()` }) : route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    if (host === 'api64.ipify.org') return network ? route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ip: network }) }) : route.abort();
    return network === null && host === 'www.cloudflare.com' ? route.abort() : route.fulfill({ status: 200, contentType: 'text/html', body: '' });
  });
  await context.route(/\/vendor\/(piano-model|pocket-model)\//, (route) => route.fulfill({ status: 404, body: '' }));
  if (slow) await context.route(/\/vendor\/firebase\//, async (route) => { await new Promise((r) => setTimeout(r, slow)); await route.continue(); });
  // The same site at another address. A browser does not let it ask the simulators on this computer: the test does that.
  if (home !== BASE) await context.route((url) => url.href.startsWith(home) || /^127\.0\.0\.1:(8080|9099)$/.test(url.host), async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace(home, BASE) }) }));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(home);
  return page;
}
const text = (page, id) => page.locator(id).textContent();
const picture = (page, name) => PICTURES && page.screenshot({ path: `${PICTURES}/${name}.png` });
const left = (page, words) => page.waitForFunction((w) => document.querySelector('#ac-left').textContent === w, words, { timeout: 20_000 });

/** Create an account and open the link in the mail. */
async function join1(page, email, password = 'a-long-password') {
  await page.click('#ac-open');
  if ((await text(page, '#ac-submit')) !== 'Create account') await page.click('#ac-switch');
  await page.fill('#ac-email', email);
  await page.fill('#ac-password', password);
  await page.click('#ac-submit');
  await page.waitForSelector('#ac-confirm:not([hidden])', { timeout: 20_000 });
}
const confirmMail = async (email) => {
  const url = await link(email, 'VERIFY_EMAIL');
  if (!url) throw new Error(`no mail for ${email}`);
  await fetch(url);
};
/** Give the page a file; what comes of it: a sheet, or the window of the account. */
async function make(page, root) {
  await page.evaluate(() => document.querySelectorAll('#tx-score svg').forEach((svg) => { svg.dataset.old = ''; }));
  await page.setInputFiles('#tx-file', song(root));
  await page.waitForFunction(() => document.querySelector('#ac-dialog').open || document.querySelector(`#transcribe[data-stage="done"] #tx-score svg:not([data-old])`), null, { timeout: 90_000 });
  return (await page.evaluate(() => document.querySelector('#ac-dialog').open)) ? 'refused' : 'sheet';
}

const PARTS = {
  /** Mail and password, four songs, no fifth; then a second address on the same device. */
  async mail() {
    const page = await device();
    await left(page, 'Log in first. 4 songs are free.');
    check(await page.locator('#ac-open').isVisible(), 'nobody is logged in: the header says Log in');
    await picture(page, 'out');
    // Press "upload" first: the window comes, and the song goes on by itself after the login.
    await page.setInputFiles('#tx-file', song(60));
    await page.waitForSelector('#ac-dialog[open]');
    check((await text(page, '#ac-title')) === 'Log in to make your sheet', 'a file without a login opens the window');
    await page.click('#ac-submit');
    await page.waitForSelector('#ac-note.problem:not([hidden])');
    check(/email address/.test(await text(page, '#ac-note')), `an empty form: ${await text(page, '#ac-note')}`);
    await page.click('#ac-switch');
    await page.fill('#ac-email', 'anna@example.com');
    await page.fill('#ac-password', 'short');
    await page.click('#ac-submit');
    await page.waitForFunction(() => /6 characters/.test(document.querySelector('#ac-note').textContent));
    check(true, 'a password that is too short is explained');
    await picture(page, 'create');
    await page.fill('#ac-password', 'a-long-password');
    await page.click('#ac-submit');
    await page.waitForSelector('#ac-confirm:not([hidden])', { timeout: 20_000 });
    check(/anna@example\.com/.test(await text(page, '#ac-lead')), 'the window asks to look at the mail');
    await picture(page, 'confirm');
    await page.click('#ac-confirmed');
    await page.waitForFunction(() => /not opened yet/.test(document.querySelector('#ac-note').textContent), null, { timeout: 20_000 });
    check(true, 'without opening the link nothing happens');
    await confirmMail('anna@example.com');
    await page.waitForFunction(() => !document.querySelector('#ac-dialog').open, null, { timeout: 30_000 });
    check(true, 'the page notices the opened link by itself');
    await page.waitForSelector('#tx-score svg', { timeout: 90_000 });
    await left(page, '3 free songs left');
    check(true, 'the file from before the login became a sheet, and counted');
    await picture(page, 'sheet');
    check((await make(page, 60)) === 'sheet' && (await page.locator('#ac-left').textContent()) === '3 free songs left', 'the same file again is free');
    for (const [root, words] of [[62, '2 free songs left'], [64, '1 free song left'], [65, 'No free songs left']]) {
      check((await make(page, root)) === 'sheet', `song ${root}: a sheet`);
      await left(page, words);
      check(true, words);
    }
    check((await make(page, 67)) === 'refused', 'a fifth song gets no sheet');
    check(/You made 4 sheets with this account/.test(await text(page, '#ac-lead')), 'and the window says why');
    check(await page.evaluate(() => document.querySelector('#transcribe').dataset.stage === 'start' && !document.querySelector('#tx-score svg')), 'nothing of it is shown');
    await picture(page, 'used-up');
    await page.click('#ac-close');
    check((await make(page, 62)) === 'sheet', 'an old song still works');
    // Another address on the same device.
    await page.click('#ac-open');
    await page.click('#ac-leave');
    await page.waitForFunction(() => !document.querySelector('#ac-dialog').open, null, { timeout: 10_000 });
    check(true, 'logging out closes the window');
    await left(page, 'Log in first. 4 songs are free.');
    await join1(page, 'anna2@example.com');
    await confirmMail('anna2@example.com');
    await left(page, 'No free songs left');
    check(true, 'a second address on the same device has no free songs');
    if (!(await page.locator('#ac-dialog').isVisible())) await page.click('#ac-open');
    check(/This device has used/.test(await text(page, '#ac-lead')), 'and the window says that it is the device');
    // The same after the ordinary storage is cleared: the other places still know the device.
    await page.evaluate(() => { localStorage.removeItem('noctave-device'); });
    await page.reload();
    await left(page, 'No free songs left');
    check(true, 'also when one of the marks is removed');
  },

  /** Google's window, on a phone, in Vietnamese; the password that was forgotten. */
  async google() {
    const page = await device({ phone: true, network: '198.51.100.4' });
    await left(page, 'Log in first. 4 songs are free.');
    await page.tap('#ac-open');
    await page.waitForSelector('#ac-dialog[open]');
    await picture(page, 'phone');
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.tap('#ac-google')]);
    await popup.waitForLoadState();
    await popup.locator('.js-new-account').click();
    await popup.locator('#email-input').fill('binh@example.com');
    await popup.locator('#display-name-input').fill('Binh');
    await popup.locator('#sign-in').click();
    await left(page, '4 free songs left');
    check(true, 'the window of Google logs in');
    check((await make(page, 57)) === 'sheet', 'a sheet after the login with Google');
    await left(page, '3 free songs left');
    await page.reload();
    await left(page, '3 free songs left');
    check(true, 'still logged in after loading the page again');
    await page.tap('#ac-open');
    await page.tap('#ac-leave');
    await left(page, 'Log in first. 4 songs are free.');
    await page.tap('#ac-open');
    await page.tap('#ac-forgot');
    await page.waitForFunction(() => /Type your email first/.test(document.querySelector('#ac-note').textContent));
    check(true, 'a forgotten password needs an address');
    await page.fill('#ac-email', 'binh@example.com');
    await page.tap('#ac-forgot');
    await page.waitForFunction(() => /on its way/.test(document.querySelector('#ac-note').textContent), null, { timeout: 20_000 });
    check(true, 'and then a link is sent');
    await page.tap('#ac-close');
    await page.tap('#language');
    await page.tap('#ac-open');
    check((await text(page, '#ac-title')) === 'Đăng nhập để tạo bản nhạc', 'the window in Vietnamese');
    const size = page.viewportSize();
    const wide = async () => page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.querySelector('#ac-dialog').scrollWidth - document.querySelector('#ac-dialog').clientWidth]);
    await page.setViewportSize({ width: 320, height: 568 });
    check((await wide()).every((over) => over <= 0), 'it fits the smallest phone');
    await picture(page, 'small-vi');
    await page.setViewportSize(size);
    await picture(page, 'phone-vi');
    await page.fill('#ac-email', 'binh@example.com');
    await page.fill('#ac-password', 'not-the-password');
    await page.tap('#ac-submit');
    await page.waitForSelector('#ac-note.problem:not([hidden])', { timeout: 20_000 });
    check(/^Sai email hoặc mật khẩu/.test(await text(page, '#ac-note')), 'a wrong password, in Vietnamese');
  },

  /** Many people in one network: 12 songs in 30 days, however many devices. */
  async network() {
    for (let i = 0; i < 4; i++) {
      const email = `school${i}@example.com`;
      const page = await device({ network: '192.0.2.9' });
      await left(page, 'Log in first. 4 songs are free.');
      await join1(page, email);
      await confirmMail(email);
      await left(page, i < 3 ? '4 free songs left' : 'No free songs left');
      if (i === 3) {
        check(/from your network this month/.test(await text(page, '#ac-lead')), 'the 13th song of one network is refused, and the window says why');
        break;
      }
      // Making sheets is tested above; here the songs are only counted.
      await page.evaluate(async () => {
        const load = (file) => import(new URL(`src/account/${file}.js`, location.href).href);
        const [{ createService }, { FIREBASE }, marks] = await Promise.all(['service', 'config', 'marks'].map(load));
        const service = await createService(FIREBASE);
        const here = { device: await marks.deviceMark(), network: await marks.networkMark() };
        for (let n = 0; n < 4; n++) await service.count({ song: marks.newSongMark(), ...here });
      });
      await page.reload();
      await left(page, 'No free songs left');
    }
    check(true, 'three people made 12 songs');
    // A network that cannot be named (the tellers are blocked): the other two limits still hold.
    const page = await device({ network: null });
    await left(page, 'Log in first. 4 songs are free.');
    await join1(page, 'quiet@example.com');
    await confirmMail('quiet@example.com');
    await left(page, '4 free songs left');
    check((await make(page, 60)) === 'sheet', 'without the mark of the network a song still works');
    await left(page, '3 free songs left');
  },

  /** The admin: no limit. The rules of this test name admin@example.com. */
  async admin() {
    const page = await device({ network: '198.51.100.77' });
    await left(page, 'Log in first. 4 songs are free.');
    await join1(page, 'admin@example.com');
    await confirmMail('admin@example.com');
    await page.waitForFunction(() => !document.querySelector('#ac-dialog').open, null, { timeout: 30_000 });
    check(true, 'the window closes by itself after the login');
    await page.click('#ac-open');
    check(/as many sheets as you like/.test(await text(page, '#ac-lead')), 'the admin reads that there is no limit');
    check((await text(page, '#ac-left')).trim() === '', 'and no count under the button');
    await picture(page, 'admin');
    await page.click('#ac-close');
    check((await make(page, 60)) === 'sheet', 'a sheet for the admin');
    check(!(await page.locator('#ac-left').isVisible()), 'which is not counted');
  },

  /** The admin panel: the numbers, who came last, a present from there; and nothing for anybody else. Runs alone: it counts everybody. */
  async panel() {
    const DAY = 864e5;
    const root = `projects/${PROJECT}/databases/(default)/documents`;
    const field = (v) => (typeof v === 'number' ? { integerValue: String(v) } : v instanceof Date ? { timestampValue: v.toISOString() } : { stringValue: v });
    const docs = {}; // 30 people: 3 today, 2 yesterday, the others long ago
    const noon = new Date().setHours(0, 0, 1, 0);
    for (let i = 0; i < 30; i++) docs[`accounts/person${i}`] = { email: `person${i}@example.com`, at: new Date(), joined: new Date(noon - (i < 3 ? 0 : i < 5 ? 1 : 30 + i) * DAY - i) };
    docs['people/person0'] = { used: 4, at: new Date() };
    docs['people/person1'] = { used: 1, at: new Date(Date.now() - 2 * DAY) };
    docs['people/person9'] = { used: 4, at: new Date(Date.now() - 20 * DAY) };
    docs['bought/person0'] = { songs: 4, used: 3, at: new Date() };
    docs['bought/person9'] = { songs: 2 }; // nothing used yet
    docs['payments/sepay-1-x'] = { uid: 'person0', code: 'NOC22222', songs: 4, price: 20000, at: new Date() };
    docs['payments/gift-1'] = { uid: 'person9', email: 'person9@example.com', songs: 2, price: 0, at: new Date() };
    const seed = await fetch(`http://127.0.0.1:8080/v1/${root}:commit`, { method: 'POST', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ writes: Object.entries(docs).map(([path, fields]) => ({ update: { name: `${root}/${path}`, fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, field(v)])) } })) }) });
    check(seed.ok, '30 people');

    const other = await device({ network: '198.51.100.31' });
    await left(other, 'Log in first. 4 songs are free.');
    await join1(other, 'nosy@example.com');
    await confirmMail('nosy@example.com');
    await left(other, '4 free songs left');
    await other.click('#ac-open');
    check(await other.isHidden('#ac-admin'), 'another person has no button for the panel');
    const answer = await other.evaluate(async () => {
      const load = (file) => import(new URL(`src/account/${file}.js`, location.href).href);
      const [{ createService }, { FIREBASE }] = await Promise.all(['service', 'config'].map(load));
      const service = await createService(FIREBASE);
      const list = await service.newest().then(() => 'open', (err) => err.code);
      document.querySelector('#ac-admin').hidden = false; // somebody who can program
      document.querySelector('#ac-admin').click();
      return { list, numbers: await service.numbers([Date.now() - 1000, Date.now()], 0) };
    });
    check(answer.list === 'permission-denied' && answer.numbers.isOld && ['people', 'makers', 'usedUp', 'free', 'paid', 'payments', 'active'].every((x) => answer.numbers[x] === null), 'and the database tells that person nothing');
    await other.waitForSelector('#ac-note.problem:not([hidden])', { timeout: 20_000 });
    check(await other.isHidden('#admin'), 'also when the button is made to appear');

    // A quick press, before the page knows who this is: the window stays open, and shows the account.
    const later = async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); };
    await other.context().route(/\/vendor\/firebase\//, later);
    await other.reload({ waitUntil: 'domcontentloaded' });
    await other.click('#ac-open');
    check((await text(other, '#ac-title')) !== 'Your account', 'pressed before the page knows who this is');
    await left(other, '4 free songs left');
    check((await other.isVisible('#ac-leave')) && (await text(other, '#ac-title')) === 'Your account', 'the window stays open, with the account');
    await other.context().unroute(/\/vendor\/firebase\//, later);

    const page = await device({ phone: true, network: '198.51.100.32' });
    await left(page, 'Log in first. 4 songs are free.');
    await join1(page, 'admin@example.com');
    await confirmMail('admin@example.com');
    await page.waitForFunction(() => !document.querySelector('#ac-dialog').open, null, { timeout: 30_000 });
    await page.tap('#ac-open');
    await page.tap('#ac-admin');
    await page.waitForSelector('#admin:not([hidden])', { timeout: 20_000 });
    const facts = await page.locator('#admin-facts > div').allInnerTexts();
    console.log(facts.map((x) => x.replace(/\n+/g, ' | ')).join('\n'));
    const says = (name, ...what) => what.every((w) => facts.find((x) => x.startsWith(name))?.split(/\n+/).includes(w));
    // The other person of this test came today, too.
    check(says('People', '31', '3 made a free sheet') && says('New this week', '6', '4 today'), 'how many people, and how many are new');
    check(says('Active this week', '2') && says('Sheets made', '12', '9 free, 3 paid') && says('Used all free songs', '2', '1 bought songs'), 'what they did');
    check(says('Money this month', '20,000 ₫', '20,000 ₫ in all'), 'what came in, without the present');
    check(await page.isHidden('#admin-old'), 'nothing is missing');
    check((await page.locator('#admin-days li').count()) === 14 && /: 4$/.test(await text(page, '#admin-days li:last-child .visually-hidden')) && /: 2$/.test(await text(page, '#admin-days li:nth-last-child(2) .visually-hidden')), 'the days');
    check((await page.locator('#admin-people li').count()) === 25 && /nosy@example\.com/.test(await text(page, '#admin-people li:first-child')), 'the newest first');
    check(/4 of 4 free songs used1 paid song left/.test(await text(page, '#admin-people li:has-text("person0@")')), 'with what each one has left');
    await picture(page, 'panel');
    await page.tap('#admin-more');
    await page.waitForFunction(() => document.querySelectorAll('#admin-people li').length === 31, null, { timeout: 20_000 });
    check(await page.isHidden('#admin-more'), 'and the others after that');
    await page.tap('#admin-people li:has-text("person9@") button');
    check((await page.inputValue('#gift-who')) === 'person9@example.com' && (await text(page, '#ac-title')) === 'Give songs', 'a present, from the list');
  },

  /** A blocker that swallows the script of Google: the page must not wait for it. Mail still works. */
  async blocked() {
    const page = await device({ phone: true, network: '198.51.100.45', google: false });
    await left(page, 'Log in first. 4 songs are free.');
    check(true, 'without the script of Google the page still knows who is here');
    await join1(page, 'em@example.com');
    await confirmMail('em@example.com');
    await left(page, '4 free songs left');
    check(true, 'and mail works');
    for (const lang of ['en', 'vi']) {
      if (lang === 'vi') await page.tap('#language');
      await page.setViewportSize({ width: 320, height: 568 });
      const { over, tops } = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, tops: ['.site-header h1', '#ac-open', '#language'].map((s) => document.querySelector(s).getBoundingClientRect()).map((r) => r.top + r.height / 2) }));
      check(over <= 0 && Math.max(...tops) - Math.min(...tops) < 8, `the header with an account fits one line of the smallest phone (${lang})`);
      await picture(page, `header-${lang}`);
    }
  },

  /** Small things that go wrong in the window: none of them may lose the song or lock the window. */
  async window() {
    const page = await device({ network: '198.51.100.120', google: false, slow: 2500 });
    // Before the page knows who is here a song starts; nothing of it is lost when someone has to log in.
    await page.waitForSelector('#transcribe[data-ready]');
    await page.setInputFiles('#tx-file', song(60));
    await page.waitForSelector('#ac-dialog[open]', { timeout: 60_000 });
    check((await text(page, '#ac-title')) === 'Log in to make your sheet', 'a song from the first second: the window comes when it is clear that nobody is logged in');
    // Google's helper never answers.
    await page.click('#ac-google');
    await page.waitForFunction(() => /did not open/.test(document.querySelector('#ac-note').textContent), null, { timeout: 15_000 });
    check(!(await page.evaluate(() => document.querySelector('#ac-dialog').classList.contains('busy'))), 'a Google window that never opens does not lock this one');
    // Presses inside the window, on its empty places, and a selection that ends beside it.
    const box = await page.locator('#ac-dialog').boundingBox();
    await page.mouse.click(box.x + 8, box.y + box.height / 2);
    await page.fill('#ac-email', 'giang@example.com');
    const field = await page.locator('#ac-email').boundingBox();
    await page.mouse.move(field.x + 60, field.y + field.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 40, field.y + field.height / 2, { steps: 4 });
    await page.mouse.up();
    check(await page.evaluate(() => document.querySelector('#ac-dialog').open), 'presses inside the window do not close it');
    // Enter twice.
    await page.click('#ac-switch');
    await page.fill('#ac-password', 'a-long-password');
    await page.evaluate(() => { for (let i = 0; i < 2; i++) document.querySelector('#ac-form').requestSubmit(); });
    await page.waitForSelector('#ac-confirm:not([hidden])', { timeout: 20_000 });
    await page.waitForFunction(() => !document.querySelector('#ac-dialog').classList.contains('busy'));
    check(!(await page.locator('#ac-note.problem').isVisible()), 'Enter pressed twice makes one account, and no error');
    check((await page.evaluate(() => document.activeElement.id)) === 'ac-title', 'a screen reader goes on at the new title');
    // The mail cannot be sent again.
    const full = (route) => route.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { code: 400, message: 'TOO_MANY_ATTEMPTS_TRY_LATER' } }) });
    await page.context().route(/accounts:sendOobCode/, full);
    await page.click('#ac-resend');
    await page.waitForSelector('#ac-note.problem:not([hidden])', { timeout: 20_000 });
    check(/could not be sent/.test(await text(page, '#ac-lead')), 'a mail that did not go out: the window does not say that it did');
    await page.context().unroute(/accounts:sendOobCode/, full);
    await page.click('#ac-resend');
    await page.waitForFunction(() => /We sent a link/.test(document.querySelector('#ac-lead').textContent) && /on its way/.test(document.querySelector('#ac-note').textContent), null, { timeout: 20_000 });
    check(true, 'and after another try it does');
    await confirmMail('giang@example.com');
    await page.waitForFunction(() => !document.querySelector('#ac-dialog').open, null, { timeout: 30_000 });
    await page.waitForSelector('#tx-score svg', { timeout: 90_000 });
    await left(page, '3 free songs left');
    check(true, 'the song from the first second became a sheet, and counted');
    // Beside the window.
    await page.click('#ac-open');
    await page.waitForSelector('#ac-dialog[open]');
    await page.mouse.click(5, 300);
    check(!(await page.evaluate(() => document.querySelector('#ac-dialog').open)), 'a press beside the window closes it');
  },

  /** The admin sells songs; a buyer pays, SePay tells the server, and the songs come by themselves. Both on a phone. */
  async pay() {
    const note = (page, words) => page.waitForFunction((w) => document.querySelector('#ac-note').textContent.includes(w), words, { timeout: 20_000 });
    const admin = await device({ phone: true, network: '198.51.100.201' });
    await left(admin, 'Log in first. 4 songs are free.');
    await join1(admin, 'admin@example.com');
    await confirmMail('admin@example.com');
    await admin.waitForFunction(() => !document.querySelector('#ac-dialog').open, null, { timeout: 30_000 });
    await admin.tap('#ac-open');
    await admin.tap('#ac-shop');
    await admin.waitForSelector('#shop:not([hidden])');
    check((await text(admin, '#ac-title')) === 'Payments' && (await admin.isVisible('#shop-form')), 'the admin sets up the shop first');
    check((await admin.inputValue('#shop-songs')) === '2' && (await admin.inputValue('#shop-price')) === '10,000', 'two songs for 10,000 dong');
    check(!(await admin.isVisible('#shop-connect')), 'SePay comes after that');
    await admin.tap('#shop-form button[type=submit]');
    await note(admin, "doesn't look like an account number");
    check(true, 'an empty account number is refused');
    await admin.selectOption('#shop-bank', '970422');
    await admin.fill('#shop-account', '0123 456 789');
    await admin.fill('#shop-contact', 'noctave on Facebook');
    await admin.tap('#shop-form button[type=submit]');
    await note(admin, 'People can buy songs now');
    check(await admin.isVisible('#shop-qr'), 'the shop is open, with a QR code to test the account');
    await picture(admin, 'shop');
    await admin.tap('#shop-auto-box summary');
    await admin.tap('#shop-connect');
    await admin.waitForSelector('#shop-key:not([hidden])', { timeout: 20_000 });
    const [url, key] = [await text(admin, '#shop-url'), await text(admin, '#shop-secret')];
    check(url === `${BASE}sepay` && /^[2-9A-Z]{32}$/.test(key), 'SePay gets an address and a key');
    check(/connected since/.test(await text(admin, '#shop-auto')), 'and is connected');
    await picture(admin, 'sepay');
    let id = 1000;
    /** What SePay sends when money came. */
    const sepay = async (content, transferAmount, more = {}) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Apikey ${more.key ?? key}` }, body: JSON.stringify({ id: ++id, gateway: 'MBBank', accountNumber: '0123456789', code: null, content, transferType: 'in', transferAmount, referenceCode: `FT${id}`, description: '', ...more }) });
      return [res.status, (await res.json()).success].join();
    };

    // A buyer without free songs.
    const buyer = await device({ phone: true, network: '198.51.100.202' });
    await left(buyer, 'Log in first. 4 songs are free.');
    await join1(buyer, 'hoa@example.com');
    await confirmMail('hoa@example.com');
    await left(buyer, '4 free songs left');
    await buyer.evaluate(async () => {
      const load = (file) => import(new URL(`src/account/${file}.js`, location.href).href);
      const [{ createService }, { FIREBASE }, marks] = await Promise.all(['service', 'config', 'marks'].map(load));
      const service = await createService(FIREBASE);
      const here = { device: await marks.deviceMark(), network: await marks.networkMark() };
      for (let n = 0; n < 4; n++) await service.count({ song: marks.newSongMark(), ...here });
    });
    await buyer.reload();
    await left(buyer, 'No free songs left');
    check((await make(buyer, 60)) === 'refused', 'a fifth song opens the window');
    await buyer.waitForSelector('#ac-buy:not([hidden])', { timeout: 20_000 });
    check(!(await buyer.isVisible('#ac-more')), 'where songs can be bought');
    await picture(buyer, 'refused');
    await buyer.tap('#ac-buy');
    check((await buyer.locator('#pay-packs label').allTextContents()).join() === '2 songs10,000 ₫,4 songs20,000 ₫,10 songs50,000 ₫,20 songs100,000 ₫', 'four sizes');
    await picture(buyer, 'choose');
    await buyer.tap('#pay-choose button[type=submit]');
    await buyer.waitForSelector('#pay-now:not([hidden])', { timeout: 20_000 });
    check((await text(buyer, '#ac-title')) === 'Pay 10,000 ₫' && (await buyer.isVisible('#pay-qr')) && (await buyer.isVisible('#pay-auto')), 'the QR code, and the page waits');
    await picture(buyer, 'pay');
    await buyer.tap('#pay-now summary');
    const code = await text(buyer, '#pay-code');
    check(/^NOC[2-9A-Z]{5}$/.test(code) && (await text(buyer, '#pay-account')) === '0123456789' && (await text(buyer, '#pay-bank')) === 'MB Bank', `account and message to type in (${code})`);
    await picture(buyer, 'by-hand');
    check((await sepay(`MBVCB.1.${code}.CT tu 0987`, 10000, { key: 'WRONG' })) === '401,false', 'a wrong key gives nothing');
    check((await sepay('tien nha', 10000)) === '200,true', 'other money of the admin is left alone');
    check((await sepay(`MBVCB.1.${code}.CT tu 0987`, 10000)) === '200,true', 'SePay tells of the payment');
    await note(buyer, '2 songs arrived');
    await left(buyer, '2 paid songs left');
    check(true, 'the songs come by themselves');
    await picture(buyer, 'arrived');
    id--;
    check((await sepay(`MBVCB.1.${code}.CT tu 0987`, 10000)) === '200,true', 'SePay tells of the same payment again');
    await buyer.tap('#ac-close');
    check((await make(buyer, 60)) === 'sheet', 'a sheet for a paid song');
    await left(buyer, '1 paid song left');
    check(true, 'one is left: the payment counted once');
    check((await make(buyer, 60)) === 'sheet' && (await text(buyer, '#ac-left')) === '1 paid song left', 'the same song again is free');

    // The message was lost on the way: the buyer says so, and the admin looks.
    await buyer.tap('#ac-open');
    await buyer.waitForSelector('#ac-buy:not([hidden])', { timeout: 20_000 });
    await buyer.tap('#ac-buy');
    await buyer.locator('#pay-packs label').nth(1).tap();
    await buyer.tap('#pay-choose button[type=submit]');
    await buyer.waitForFunction(() => document.querySelector('#ac-title').textContent === 'Pay 20,000 ₫', null, { timeout: 20_000 });
    check((await buyer.locator('#pay-code').textContent()) === code, 'the code of a person stays the same');
    await buyer.tap('#pay-sent');
    await buyer.waitForFunction(() => document.querySelector('#ac-title').textContent === 'Thank you', null, { timeout: 20_000 });
    check(!(await buyer.isVisible('#pay-qr')) && (await buyer.isVisible('#pay-contact')), 'paid, but nothing came: the window says what happens now');
    await picture(buyer, 'sent');
    await buyer.tap('#pay-back');
    await buyer.waitForSelector('#pay-qr:visible', { timeout: 20_000 });
    check(!(await buyer.isVisible('#pay-sent')) && (await text(buyer, '#pay-back')) === 'Back', 'the QR code can be seen again');
    await buyer.tap('#pay-back');
    check((await text(buyer, '#ac-title')) === 'Thank you' && (await buyer.isVisible('#pay-unpaid')), 'and the way back');
    check((await sepay('NOC22222', 10000)) === '200,true', 'money with a code that nobody has');
    await admin.tap('#shop-again');
    await admin.waitForFunction(() => document.querySelectorAll('#shop-orders li').length === 1 && document.querySelectorAll('#shop-lost li').length === 1, null, { timeout: 20_000 });
    check(/20,000 ₫4 songshoa@example\.com.*says it is paid/.test(await text(admin, '#shop-orders')) && /Nobody has this code/.test(await text(admin, '#shop-lost')), 'the admin sees both');
    await picture(admin, 'waiting');
    await admin.tap('#shop-lost button');
    await admin.waitForFunction(() => !document.querySelector('#shop-lost li'), null, { timeout: 20_000 });
    await admin.tap('#shop-orders button');
    check((await admin.inputValue('.shop-ask input')) === '20,000' && /Give 4 songs/.test(await text(admin, '.shop-ask')), 'how much came is asked');
    await admin.fill('.shop-ask input', '10000');
    check(/Give 2 songs/.test(await text(admin, '.shop-ask')), 'less money, fewer songs');
    await admin.fill('.shop-ask input', '20000');
    await picture(admin, 'give');
    // The buyer's phone has forgotten the page while the bank app was open.
    await buyer.reload();
    await left(buyer, '1 paid song left');
    await buyer.tap('#ac-open');
    await buyer.waitForSelector('#ac-waiting:not([hidden])', { timeout: 20_000 });
    check((await text(buyer, '#ac-waiting')) === 'We are looking for your payment of 20,000 ₫.', 'after a reload the window still knows that someone waits');
    await admin.tap('.shop-ask button[type=submit]');
    await note(admin, '4 songs given to hoa@example.com');
    await left(buyer, '5 paid songs left');
    check(true, 'the buyer has them at once');
    check((await text(admin, '#ac-shop')) === 'Payments', 'nobody is waiting any more');

    // The lost message comes after all.
    check((await sepay(`MBVCB.1.${code}.CT tu 0987`, 20000)) === '200,true', 'SePay tells of the same payment late');
    await admin.tap('#shop-again');
    await admin.waitForSelector('#shop-lost li', { timeout: 20_000 });
    check(/You gave songs by hand for this code/.test(await text(admin, '#shop-lost')) && /hoa@example\.com/.test(await text(admin, '#shop-lost')), 'the admin is asked');
    await picture(admin, 'twice');
    await admin.tap('#shop-lost button:has-text("The same payment")');
    await admin.waitForFunction(() => !document.querySelector('#shop-lost li'), null, { timeout: 20_000 });
    await buyer.reload();
    await left(buyer, '5 paid songs left');
    check(true, 'and nothing was given twice');

    // The price changes while someone is in the bank app.
    const again = async (page = buyer) => {
      await page.tap('#ac-open');
      await page.waitForSelector('#ac-buy:not([hidden])', { timeout: 20_000 });
    };
    const shopPrice = async (price, on = true) => {
      if (!(await admin.isVisible('#shop-on'))) await admin.tap('#shop-set summary');
      await admin.fill('#shop-price', String(price));
      await admin.setChecked('#shop-on', on);
      await admin.tap('#shop-form button[type=submit]');
      await note(admin, on ? 'People can buy songs now' : 'Nobody can buy songs now');
    };
    const claims = async (n) => {
      await admin.tap('#shop-again');
      await admin.waitForFunction((n) => document.querySelectorAll('#shop-orders li').length === n, n, { timeout: 20_000 });
    };
    await again();
    await buyer.tap('#ac-buy');
    await buyer.tap('#pay-choose button[type=submit]');
    await buyer.waitForFunction(() => document.querySelector('#ac-title').textContent === 'Pay 10,000 ₫', null, { timeout: 20_000 });
    await shopPrice(20000);
    await buyer.tap('#pay-sent');
    await buyer.waitForFunction(() => document.querySelector('#ac-title').textContent === 'Thank you', null, { timeout: 20_000 });
    check(true, 'the buyer can say that it is paid at the old price');
    await claims(1);
    await admin.tap('#shop-orders button:has-text("The money is here")');
    check(/Give 2 songs/.test(await text(admin, '.shop-ask')), 'and the admin gives what was ordered');
    check((await sepay('NOC33333', 10000)) === '200,true', 'meanwhile other money comes');
    await admin.tap('#shop-again');
    await admin.waitForSelector('#shop-lost li', { timeout: 20_000 });
    check((await text(admin, '#ac-shop')) === 'Payments (2)', 'a form that was left open hides nothing');
    await admin.tap('#shop-lost button');
    await admin.tap('#shop-orders button:has-text("No money came")');
    await claims(0);
    check(true, 'no money came: the admin says so');
    await buyer.reload();
    await again();
    check((await text(buyer, '#ac-waiting')) === 'You ordered 2 songs for 10,000 ₫. Not paid yet.' && (await text(buyer, '#ac-buy')) === 'Show the QR code', 'the buyer finds the order again');
    await picture(buyer, 'order');
    await shopPrice(10000, false);
    await buyer.reload();
    await buyer.tap('#ac-open');
    await buyer.waitForSelector('#ac-paid:not([hidden])', { timeout: 20_000 });
    check(!(await buyer.isVisible('#ac-buy')), 'the shop has closed: nothing more to buy');
    await buyer.tap('#ac-paid');
    await buyer.waitForFunction(() => document.querySelector('#ac-title').textContent === 'Thank you', null, { timeout: 20_000 });
    check(!(await buyer.isVisible('#pay-back')), 'but what was paid can still be said');
    await claims(1);
    await admin.tap('#shop-orders button:has-text("No money came")');
    await claims(0);
    await buyer.tap('#ac-close');
    await shopPrice(10000);

    // GitHub does not allow selling: the old address leads to the new one.
    const old = await device({ phone: true, network: '198.51.100.202', home: 'https://someone.github.io/noctave/' });
    await left(old, 'Log in first. 4 songs are free.');
    await old.tap('#ac-open');
    if ((await text(old, '#ac-submit')) !== 'Log in') await old.tap('#ac-switch');
    await old.fill('#ac-email', 'hoa@example.com');
    await old.fill('#ac-password', 'a-long-password');
    await old.tap('#ac-submit');
    await left(old, '5 paid songs left');
    await again(old);
    check((await text(old, '#ac-buy')) === 'Buy songs at the new address', 'at the old address nothing is sold');
    await old.tap('#ac-buy');
    await old.waitForURL(BASE, { timeout: 20_000 });
    check(true, 'the button leads to the new one');
    await old.context().close();

    // Songs as a present.
    const friend = await device({ phone: true, network: '198.51.100.203' });
    await left(friend, 'Log in first. 4 songs are free.');
    await join1(friend, 'mai@example.com');
    await confirmMail('mai@example.com');
    await left(friend, '4 free songs left');
    const gift = async (who, many) => {
      await admin.fill('#gift-who', who);
      await admin.fill('#gift-many', String(many));
      await admin.tap('#gift-form button');
    };
    const asked = async (who, had, songs) => {
      await admin.waitForSelector('#gift-sure:not([hidden])', { timeout: 20_000 });
      check((await text(admin, '#gift-to')) === who && (await text(admin, '#gift-has')) === `Paid songs left until now: ${had}` && (await text(admin, '#gift-give')) === `Give ${songs}`, `first the admin sees who that is: ${who}, ${had} songs until now`);
    };
    await admin.evaluate(() => document.querySelector('#ac-dialog').close());
    await admin.tap('#ac-open');
    await picture(admin, 'gift-button');
    await admin.tap('#ac-gift');
    check((await text(admin, '#ac-title')) === 'Give songs', 'the admin can give songs');
    await gift('mai', 12);
    await note(admin, 'Type the email of the account');
    await gift('nobody@example.com', 12);
    await note(admin, 'This email is not on your list yet');
    await gift('Mai@example.com', '67,000');
    await asked('mai@example.com', 0, '67000 songs');
    await picture(admin, 'gift');
    await admin.tap('#gift-back');
    check((await admin.inputValue('#gift-who')) === 'Mai@example.com', 'what was typed is still there');
    await gift('mai@example.com', 12);
    await asked('mai@example.com', 0, '12 songs');
    // The songs are given, but the answer gets lost: the admin presses again.
    const swallow = async (route) => { await route.fetch(); await route.abort(); };
    await admin.context().route(/documents:commit/, swallow);
    await admin.tap('#gift-give');
    await admin.waitForSelector('#ac-note.problem:not([hidden])', { timeout: 60_000 });
    await admin.context().unroute(/documents:commit/, swallow);
    await admin.waitForFunction(() => !document.querySelector('#ac-dialog').classList.contains('busy'));
    await admin.tap('#gift-give');
    await note(admin, '12 songs given to mai@example.com.');
    errors.splice(0, errors.length, ...errors.filter((e) => !/ERR_FAILED|Failed to fetch/.test(e)));
    await friend.reload();
    await left(friend, '4 free and 12 paid songs left');
    check(true, 'the songs are there, and only once');
    await gift('hoa@example.com', 1); // who ordered before, and is found all the same
    await asked('hoa@example.com', 5, '1 song');
    // A database that was set up before there was the list of accounts.
    const rules = await readFile(join(ROOT, 'firebase/firestore.rules'), 'utf8');
    const setRules = async (content) => {
      const res = await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) });
      if (!res.ok) throw new Error(`rules: ${await res.text()}`);
    };
    const older = rules.replace(/ {4}match \/accounts[\s\S]*?\n {4}\}\n/, '');
    check(older.length < rules.length - 200, 'the older rules');
    await setRules(older);
    await admin.tap('#gift-back');
    await gift('mai@example.com', 1);
    await note(admin, 'the database needs its new rules');
    const { userInfo } = await (await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:query`, { method: 'POST', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: '{}' })).json();
    const { localId } = userInfo.find((x) => x.email === 'mai@example.com');
    await gift(localId, 1);
    await asked(localId, 12, '1 song');
    await admin.tap('#gift-give');
    await note(admin, `1 song given to ${localId}.`);
    await friend.reload();
    await left(friend, '4 free and 13 paid songs left');
    check(true, 'with older rules the User UID does it');
    await setRules(rules);
    await friend.context().close();
    await admin.evaluate(() => document.querySelector('#ac-dialog').close());
    await admin.tap('#ac-open');
    await admin.tap('#ac-shop');
    await admin.waitForSelector('#shop:not([hidden])');

    // The shop closes; what was bought stays.
    if (!(await admin.isVisible('#shop-on'))) await admin.tap('#shop-set summary');
    await admin.uncheck('#shop-on');
    await admin.tap('#shop-form button[type=submit]');
    await note(admin, 'Nobody can buy songs now');
    await buyer.reload();
    await left(buyer, '5 paid songs left');
    await buyer.tap('#ac-open');
    await buyer.waitForTimeout(1500);
    check(!(await buyer.isVisible('#ac-buy')), 'a closed shop sells nothing, and nobody loses songs');
    // In Vietnamese, on the smallest phone.
    await admin.tap('#shop-form button[type=submit]');
    await note(admin, 'Nobody can buy songs now');
    for (const page of [admin, buyer]) {
      await page.evaluate(() => document.querySelector('#ac-dialog').close());
      await page.tap('#language');
      await page.setViewportSize({ width: 320, height: 568 });
      await page.tap('#ac-open');
    }
    await admin.tap('#ac-shop');
    await admin.waitForSelector('#shop:not([hidden])');
    check((await text(admin, '#ac-title')) === 'Thanh toán' && (await text(buyer, '#ac-lead')) === 'Còn 5 bài đã mua', 'the same in Vietnamese');
    check(await admin.evaluate(() => { const box = document.querySelector('#ac-dialog'); return box.scrollWidth <= box.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), 'the payments fit the smallest phone');
    await picture(admin, 'shop-vi');
    await admin.evaluate(() => document.querySelector('#ac-dialog').close());
    await admin.tap('#ac-open');
    await admin.tap('#ac-gift');
    check((await text(admin, '#ac-title')) === 'Tặng bài' && (await admin.evaluate(() => { const box = document.querySelector('#ac-dialog'); return box.scrollWidth <= box.clientWidth; })), 'and so does giving songs');
    await picture(admin, 'gift-vi');
  },

  /** "My sheets" on two devices of one person, and what another person sees. */
  async sheets() {
    const names = (page) => page.locator('#tx-library .lib-name').allTextContents();
    const list = (page, wanted) => page.waitForFunction((w) => [...document.querySelectorAll('#tx-library:not([hidden]) .lib-name')].map((x) => x.textContent).join() === w, wanted, { timeout: 30_000 });
    const done = (page) => page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: 90_000 });
    const sheet = (page) => page.evaluate(async () => (await fetch(document.querySelector('#tx-dl-xml').href)).text());
    /** Until this device has told the account everything. */
    const sent = async (page) => {
      for (let i = 0; i < 40; i++) {
        const all = await page.evaluate(() => new Promise((resolve) => {
          const open = indexedDB.open('noctave-sheets');
          open.onsuccess = () => {
            const cards = open.result.transaction('cards').objectStore('cards').getAll();
            cards.onsuccess = () => { open.result.close(); resolve(cards.result); };
          };
        }));
        if (all.length && all.every((c) => !c.newCard && !c.newPaper)) return;
        await page.waitForTimeout(500);
      }
      throw new Error('the sheets do not get to the account');
    };
    const phone = await device({ phone: true, network: '198.51.100.211' });
    await left(phone, 'Log in first. 4 songs are free.');
    await join1(phone, 'lan@example.com');
    await confirmMail('lan@example.com');
    await left(phone, '4 free songs left');
    check((await make(phone, 60)) === 'sheet', 'a sheet on the phone');
    await done(phone);
    await sent(phone);
    const written = await sheet(phone);

    const computer = await device({ network: '198.51.100.212' });
    await left(computer, 'Log in first. 4 songs are free.');
    check(await computer.isHidden('#tx-library'), 'nobody is logged in: no list');
    await computer.click('#ac-open');
    await computer.fill('#ac-email', 'lan@example.com');
    await computer.fill('#ac-password', 'a-long-password');
    await computer.click('#ac-submit');
    await computer.waitForSelector('#tx-library:not([hidden]) .lib-open', { timeout: 30_000 });
    check((await names(computer)).length === 1, 'the computer has it, too');
    await computer.click('.lib-open');
    await done(computer);
    check((await sheet(computer)) === written, 'and it is the same sheet');
    await left(computer, '3 free songs left');
    check(true, 'opening it costs no song');
    await computer.click('#tx-tools-open');
    await computer.fill('#tx-name', 'Một bản nhạc');
    await computer.waitForFunction(() => document.querySelector('#tx-song-name').textContent === 'Một bản nhạc');
    await sent(computer);
    await phone.tap('#tx-new');
    await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // back from another app
    await list(phone, 'Một bản nhạc');
    check(true, 'the new name comes to the phone that was open all the time');
    await picture(phone, 'my-sheets');

    // Without a line: what is on the device can still be opened.
    const cut = (route) => route.abort();
    await phone.context().route('http://127.0.0.1:8080/**', cut);
    await phone.reload();
    await list(phone, 'Một bản nhạc');
    await phone.tap('.lib-open');
    await done(phone);
    check((await phone.inputValue('#tx-name')) === 'Một bản nhạc', 'without a line the phone shows its sheets');
    await phone.context().unroute('http://127.0.0.1:8080/**', cut);
    errors.splice(0, errors.length, ...errors.filter((e) => !/ERR_FAILED|Failed to fetch/.test(e)));

    // Someone else on the same computer.
    await computer.click('#ac-open');
    await computer.click('#ac-leave');
    await left(computer, 'Log in first. 4 songs are free.');
    check(await computer.evaluate(() => document.querySelector('#tx-library').hidden), 'logged out: the list is gone');
    await join1(computer, 'someone@example.com');
    await confirmMail('someone@example.com');
    await computer.waitForFunction(() => /free song/.test(document.querySelector('#ac-left').textContent) && !/Log in/.test(document.querySelector('#ac-left').textContent), null, { timeout: 30_000 });
    check(await computer.evaluate(() => document.querySelector('#tx-library').hidden), 'another person does not see it');

    await phone.reload();
    await list(phone, 'Một bản nhạc');
    await phone.tap('#tx-library-edit');
    await phone.tap('#tx-library li .btn');
    await phone.locator('.lib-sure .btn').first().tap();
    await phone.waitForSelector('#tx-library', { state: 'hidden' });
    await phone.waitForTimeout(6000);
    const third = await device({ network: '198.51.100.213' });
    await left(third, 'Log in first. 4 songs are free.');
    await third.click('#ac-open');
    await third.fill('#ac-email', 'lan@example.com');
    await third.fill('#ac-password', 'a-long-password');
    await third.click('#ac-submit');
    await left(third, '3 free songs left');
    await third.waitForTimeout(1500);
    check(await third.isHidden('#tx-library'), 'deleted on the phone: gone everywhere');
  },

  /** No line to the login service: the song waits, and goes on when the line is back. */
  async line() {
    const page = await device({ network: '198.51.100.99' });
    await left(page, 'Log in first. 4 songs are free.');
    await join1(page, 'dung@example.com');
    await confirmMail('dung@example.com');
    await left(page, '4 free songs left');
    const cut = (route) => route.abort();
    await page.context().route('http://127.0.0.1:8080/**', cut);
    await page.setInputFiles('#tx-file', song(60));
    await page.waitForFunction(() => /Can't reach the login service/.test(document.querySelector('#tx-status').innerText), null, { timeout: 90_000 });
    check(!(await page.locator('#tx-score svg').first().isVisible().catch(() => false)), 'without a line: a message, and no sheet yet');
    await picture(page, 'offline');
    await page.context().unroute('http://127.0.0.1:8080/**', cut);
    errors.splice(0, errors.length, ...errors.filter((e) => !/ERR_FAILED|Failed to fetch/.test(e)));
    await page.click('#tx-status button');
    await page.waitForSelector('#tx-score svg', { timeout: 60_000 });
    await left(page, '3 free songs left');
    check(true, 'Retry goes on with the same song, without hearing it again');
  },
};

const wanted = process.argv.slice(2);
let failed = false;
await Promise.all(Object.entries(PARTS).filter(([name]) => !wanted.length || wanted.includes(name)).map(async ([name, run]) => {
  try {
    await run();
    console.log(`passed: ${name}`);
  } catch (err) {
    failed = true;
    console.log(`FAILED: ${name}: ${err.message}`);
    for (const c of browser.contexts()) for (const p of c.pages()) console.log('   ', await p.evaluate(() => `${document.querySelector('#ac-title')?.textContent} | ${document.querySelector('#ac-lead')?.textContent} | ${document.querySelector('#ac-note')?.textContent} | ${document.querySelector('#ac-left')?.textContent} | ${document.querySelector('#tx-status')?.innerText}`).catch(() => ''));
  }
}));
await browser.close();
server.close();
if (errors.length) console.log(`errors in the page: ${[...new Set(errors)].join(' | ')}`);
console.log(failed || errors.length ? 'login: not right' : `login: ${checks} checks`);
process.exit(failed || errors.length ? 1 : 0);
