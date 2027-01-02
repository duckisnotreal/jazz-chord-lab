// Playwright test of the whole site, in parts that do not depend on each other:
// npm run e2e runs them all (and writes the fixtures first), three at a time;
// node test/e2e/smoke.mjs band ear runs only those. Serves the repo itself.
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIXTURES = join(ROOT, 'test/fixtures');
const SCREENSHOT = process.env.SMOKE_SCREENSHOT || '/tmp/claude-0/s/217770991028/scratchpad/transcribe.png';
const SLOW = Number(process.env.SLOW ?? 1); // SLOW=3 for a slow computer: everything is waited for longer
const TIMEOUT = 180_000 * SLOW; // detection runs at about 0.9x realtime headless, plus model load
const MINUTE = 60_000 * SLOW;
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.bin': 'application/octet-stream',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
};

/** The tools of the sheet are folded away until somebody wants them. */
const openTools = (page) => page.evaluate(() => document.querySelector('#tx-tools').hidden && document.querySelector('#tx-tools-open').click());

/** Press a download and look at the file. For a PDF: how many pages, and whether it is whole. */
async function saved(page, press) {
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: MINUTE }), press()]);
  const text = (await readFile(await file.path())).toString('latin1');
  return { name: file.suggestedFilename(), text, pages: text.startsWith('%PDF-') && text.endsWith('%%EOF\n') ? text.match(/\/Type\/Page\//g).length : 0 };
}

function serve() {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    // Without the login, so that nothing here is counted. It has a test of its own: test/firebase/login.mjs.
    if (path === '/src/account/config.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end('export const FIREBASE = null;');
    const file = join(ROOT, path.endsWith('/') ? `${path}index.html` : path);
    if (!file.startsWith(ROOT)) return res.writeHead(403).end();
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** One part of the test: its own browser, its own list of errors. */
async function part(name, base, run) {
  const lines = [];
  const check = (ok, msg) => {
    if (!ok) throw new Error(`FAIL: ${msg}`);
    lines.push(`ok - ${name}: ${msg}`);
  };
  const say = (text) => lines.push(`     ${text}`);
  const errors = [];
  const browsers = [];
  /** A page that sees no outside network. By default without the piano model: the quick ear is enough for most tests. */
  const open = async ({ args = [], context = {}, model = false } = {}) => {
    const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8' }, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...args] });
    browsers.push(browser);
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, ...context })).newPage();
    page.setDefaultTimeout(30_000 * SLOW); // a click waits as long as everything else on a slow computer
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && !(m.text().includes('404') && !model) && errors.push(m.text()));
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '' }));
    if (!model) await page.route(/\/vendor\/piano-model\//, (route) => route.fulfill({ status: 404, body: '' }));
    return page;
  };
  try {
    await run({ base, open, check, say });
    check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
    return { lines, ok: true };
  } catch (err) {
    lines.push(`${name}: ${err.message}`, ...errors.map((e) => `     console: ${e}`));
    return { lines, ok: false };
  } finally {
    await Promise.all(browsers.map((b) => b.close()));
  }
}

/** Looks again and again at the picture of the song that is listened to. window.seen: what is said meanwhile, and how many points are brass (the sound), blue and violet (notes). */
const lookAtListening = (page) => page.evaluate(() => {
  window.seen = [];
  const canvas = document.querySelector('#tx-listening');
  const look = () => {
    if (!canvas.hidden && canvas.width) {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      const n = { brass: 0, blue: 0, violet: 0 };
      for (let i = 0; i < data.length; i += 12) { // every third point
        if (data[i + 3] < 60) continue;
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        if (r > b + 30) n.brass++;
        else if (b > r + 60 && g > r + 40) n.blue++;
        else if (b > g + 50) n.violet++;
      }
      window.seen.push({ ...n, text: document.querySelector('#tx-status-text').textContent, bar: document.querySelector('#tx-progress').checkVisibility() });
    }
    setTimeout(look, 120);
  };
  look();
});

/** Dm9 G13 Cmaj9 with a tune, played on the recorded piano of the site: what the full model takes for a piano. */
async function uploadPiano(page) {
  await page.evaluate(async () => {
    const { createMix, loadSounds, strike } = await import('/src/band/player.js');
    const sr = 44100;
    const ctx = new OfflineAudioContext(1, 9 * sr, sr);
    const mix = createMix(ctx);
    const piano = await loadSounds(ctx, 'piano');
    const chords = [[50, 53, 57, 60, 64], [55, 59, 64, 65, 69], [48, 55, 59, 62, 64], [48, 55, 59, 62, 64]];
    const tune = [[77, 76], [74, 71], [72, 74], [76]];
    chords.forEach((notes, bar) => {
      for (const midi of notes) strike(ctx, mix, piano, { id: 'piano', midi, amp: 0.4 }, 0.3 + 2 * bar, 1.9);
      tune[bar].forEach((midi, i) => strike(ctx, mix, piano, { id: 'piano', midi, amp: 0.6 }, 0.3 + 2 * bar + i, 0.95));
    });
    const x = (await ctx.startRendering()).getChannelData(0);
    const view = new DataView(new ArrayBuffer(44 + 2 * x.length));
    const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + 2 * x.length, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sr, true); view.setUint32(28, 2 * sr, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, 2 * x.length, true);
    x.forEach((v, i) => view.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, v)) * 32767, true));
    const files = new DataTransfer();
    files.items.add(new File([view], 'piano.wav', { type: 'audio/wav' }));
    const input = document.querySelector('#tx-file');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const PARTS = {
  /** Upload, chart, score, downloads, silence, one file after another. */
  async transcribe({ base, open, check, say }) {
    const page = await open();
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');

    // 1. The ii-V-I fixture.
    await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await page.waitForSelector('#tx-chart .chart-chord', { timeout: TIMEOUT });
    await page.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    const chart = await page.$$eval('#tx-chart .chart-chord', (els) =>
      els.map((e) => ({ symbol: e.dataset.symbol, unsure: e.dataset.unsure === 'true' })),
    );
    say(`chart: ${chart.map((c) => c.symbol + (c.unsure ? ' (unsure)' : '')).join(' | ')}`);
    check(chart.length === 3, `three chords in the chart (got ${chart.length})`);
    check(chart[0].symbol === 'Dm9', 'first chord Dm9');
    check(
      chart[1].symbol === 'G13' || (chart[1].unsure && ['G7', 'G9'].includes(chart[1].symbol)),
      'middle chord G13 (or G7 / G9 marked unsure)',
    );
    check(chart[2].symbol === 'Cmaj9', 'last chord Cmaj9');
    const xmlHref = await page.getAttribute('#tx-dl-xml', 'href');
    check(Boolean(xmlHref) && xmlHref.startsWith('blob:'), 'MusicXML download has a blob href');
    const midiHref = await page.getAttribute('#tx-dl-midi', 'href');
    check(Boolean(midiHref) && midiHref.startsWith('blob:'), 'MIDI download has a blob href');
    const played = await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('#tx-dl-played').href)).arrayBuffer())]);
    check(String.fromCharCode(...played.slice(0, 4)) === 'MThd' && played.length > 150, `the performance is there as MIDI (${played.length} bytes)`);
    const xml = await page.evaluate(async (u) => (await fetch(u)).text(), xmlHref);
    check(xml.includes('<score-partwise') && xml.includes('<harmony'), 'MusicXML has a score and chord symbols');

    // Clicking a chord opens the voicing panel with suggested voicings.
    await page.click('#tx-chart .chart-chord >> nth=1');
    const shapes = await page.$$eval('#tx-voicings [data-shape]', (els) => els.map((e) => e.dataset.shape));
    check(shapes.length >= 5 && shapes[0] === 'As played', `the voicing panel has what was played and other shapes (${shapes.join(', ')})`);
    const heard = await page.textContent('#tx-voicings .voicing-notes');
    await page.click('#tx-voicings [data-shape] >> nth=2');
    check((await page.textContent('#tx-voicings .voicing-notes')) !== heard, 'and a tap on one shows its keys');

    // Play the sheet, switch to the recording at the same place, start at a bar.
    const place = () => page.$eval('#tx-cmp-seek', (el) => Number(el.value));
    const playing = () => page.$eval('#tx-cmp-play', (el) => el.dataset.on === 'true');
    const from = await place();
    await page.click('#tx-cmp-play');
    await page.waitForFunction((t) => Number(document.querySelector('#tx-cmp-seek').value) > t + 0.5, from, { timeout: 15_000 });
    check(await playing(), 'compare: the sheet plays');
    check(await page.isVisible('#tx-score .score-mark'), 'compare: the bar that plays is marked');
    const before = await place();
    await page.evaluate(() => {
      const make = AudioContext.prototype.createMediaElementSource;
      AudioContext.prototype.createMediaElementSource = function (element) {
        window.uploaded = element;
        return make.call(this, element);
      };
    });
    await page.check('input[name="tx-cmp"][value="recording"]', { force: true });
    await page.waitForTimeout(400);
    check(await page.evaluate(() => window.uploaded?.src.startsWith('blob:') && !window.uploaded.paused), 'compare: the uploaded file itself plays as the recording');
    const after = await place();
    check((await playing()) && after > before && after < before + 2.5, `compare: the recording goes on at the same place (${before.toFixed(1)} s, ${after.toFixed(1)} s)`);
    // "As played": the notes that were heard, at their own times, from the same place on.
    await page.check('input[name="tx-cmp"][value="played"]', { force: true });
    await page.waitForTimeout(700);
    const later = await place();
    check((await playing()) && later > after && later < after + 3, `compare: as played goes on at the same place (${after.toFixed(1)} s, ${later.toFixed(1)} s)`);
    check(await page.evaluate(() => window.uploaded.paused), 'compare: then the file is not played any more');
    await page.click('#tx-cmp-play');
    const stopped = await place();
    await page.waitForTimeout(400);
    check(!(await playing()) && (await place()) === stopped, 'compare: Pause keeps the place');
    const staff = await page.$eval('#tx-score svg', (el) => ({ width: el.getBoundingClientRect().width }));
    const mark = await page.$eval('#tx-score .score-mark', (el) => {
      el.scrollIntoView({ block: 'center', behavior: 'instant' }); // not under the player at the bottom
      return el.getBoundingClientRect().toJSON();
    });
    await page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2);
    await page.waitForFunction(() => document.querySelector('#tx-cmp-play').dataset.on === 'true', null, { timeout: 5_000 });
    check(staff.width > 0 && (await place()) <= stopped + 0.5, 'compare: a tap on a bar plays from there');
    await page.click('#tx-cmp-play');

    // Play while the sounds of the piano are still coming, then go somewhere else: it plays from there.
    const late = await open();
    await late.route(/piano\/.*\.mp3/, async (route) => {
      await new Promise((r) => setTimeout(r, 3000));
      await route.continue().catch(() => {});
    });
    await late.goto(`${base}/#transcribe`);
    await late.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await late.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await late.waitForSelector('#tx-compare:not([hidden])', { timeout: TIMEOUT });
    await late.evaluate(() => {
      document.querySelector('#tx-cmp-play').click();
      const seek = document.querySelector('#tx-cmp-seek');
      seek.value = '3';
      seek.dispatchEvent(new Event('input', { bubbles: true }));
      seek.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await late.waitForFunction(() => Number(document.querySelector('#tx-cmp-seek').value) > 3.4, null, { timeout: 8_000 });
    check(await late.$eval('#tx-cmp-play', (el) => el.dataset.on === 'true'), 'compare: moving the slider while the sounds load does not stop it');

    // Changing the split re-runs the arrangement without re-detecting.
    await openTools(page);
    await page.selectOption('#tx-split', '55');
    await page.waitForFunction(() => document.querySelector('#tx-dl-xml')?.dataset.split === '55', null, {
      timeout: 30_000,
    });
    check(true, 'split change re-renders the score');

    // The same song counted half as fast, and back.
    const tempo = await page.$eval('#tx-tempo', (el) => parseInt(el.placeholder, 10));
    for (const [button, want] of [['#tx-half', tempo / 2], ['#tx-double', tempo]]) {
      const sheet = await page.$eval('#tx-dl-xml', (el) => el.href);
      await page.click(button);
      await page.waitForFunction((old) => document.querySelector('#tx-dl-xml').href !== old, sheet, { timeout: 30_000 });
      const now = Number(await page.$eval('#tx-tempo', (el) => el.value));
      check(Math.abs(now - want) <= 1, `tempo buttons: ${button} gives ${now}`);
    }

    // The sheet as a PDF, and with a name of its own.
    check((await page.inputValue('#tx-name')) === 'ii-v-i', 'the sheet is called like the file');
    const pdf = await saved(page, () => page.click('#tx-dl-pdf'));
    check(pdf.name === 'ii-v-i.pdf' && pdf.pages === 1, `a PDF of one page (${pdf.text.length} bytes)`);
    check((await page.locator('.score-pages').count()) === 0 && (await page.textContent('#tx-dl-pdf')) === 'Download PDF', 'nothing of it stays on the page');
    await page.fill('#tx-name', '  Đêm   Đông: solo ');
    await page.waitForFunction(() => document.querySelector('#tx-song-name').textContent === 'Đêm Đông: solo');
    const named = await saved(page, () => page.click('#tx-dl-xml'));
    check(named.name === 'Đêm Đông solo.musicxml' && Buffer.from(named.text, 'latin1').toString().includes('<work-title>Đêm Đông: solo</work-title>'), 'the new name is on the file and in it');
    await page.fill('#tx-name', '');
    await page.press('#tx-name', 'Tab');
    check((await page.inputValue('#tx-name')) === 'Đêm Đông: solo', 'a name cannot be empty');
    const pageTitle = await page.title();
    const printed = await page.evaluate(() => {
      window.dispatchEvent(new Event('beforeprint'));
      const found = [document.title, document.querySelector('#tx-score svg text').ownerSVGElement.textContent.includes('Đêm Đông: solo')];
      window.dispatchEvent(new Event('afterprint'));
      return [...found, document.title];
    });
    check(printed.join() === `Đêm Đông solo,true,${pageTitle}`, `the printed sheet has the new name (${printed})`);
    await page.click('#tx-half');
    await page.waitForFunction((was) => document.querySelector('#tx-tempo').value !== was, String(tempo));
    await page.click('#tx-double');
    await page.waitForFunction((was) => Math.abs(document.querySelector('#tx-tempo').value - was) <= 1 && document.querySelector('#tx-status').hidden, tempo, { timeout: 30_000 });
    check((await page.inputValue('#tx-name')) === 'Đêm Đông: solo' && (await saved(page, () => page.click('#tx-dl-midi'))).name === 'Đêm Đông solo.mid', 'the name stays when the sheet is written again');

    // A narrower window redraws the score to fit, once.
    const svgWidth = () => document.querySelector('#tx-score svg')?.getBoundingClientRect().width ?? 0;
    const wide = await page.evaluate(svgWidth);
    await page.evaluate(() => {
      window.__draws = 0;
      new MutationObserver((list) => {
        if (list.some((m) => [...m.addedNodes].some((x) => x.nodeName.toLowerCase() === 'svg'))) window.__draws++;
      }).observe(document.querySelector('#tx-score'), { childList: true, subtree: true });
    });
    for (const width of [1100, 1000, 900]) await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction((w) => {
      const now = document.querySelector('#tx-score svg')?.getBoundingClientRect().width ?? 0;
      return now > 0 && now < w - 100;
    }, wide, { timeout: 10_000 });
    await page.waitForTimeout(600);
    check((await page.evaluate(() => window.__draws)) === 1, 'resizing redraws the score once, at the new width');
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.screenshot({ path: SCREENSHOT, fullPage: true });
    say(`screenshot: ${SCREENSHOT}`);

    // The chart goes to the Jazzier tab.
    await openTools(page);
    await page.click('#tx-jazzier');
    await page.waitForSelector('#jazzier:not([hidden]) .jz-chord');
    check((await page.inputValue('#jz-input')).startsWith('Dm9 G') && (await page.inputValue('#jz-song')) === 'open', 'the song is sent to the Jazzier tab');
    await page.evaluate(() => (location.hash = '#transcribe'));

    // The song goes to the Band tab, melody included.
    await page.click('#tx-band');
    await page.waitForSelector('#band:not([hidden]) .bd-bar');
    check(/^Dm9 \| G(7|9|13) \| Cmaj9/.test(await page.inputValue('#bd-input')), `the song is sent to the Band tab in bars (${await page.inputValue('#bd-input')})`);
    check(await page.isVisible('#bd-lead'), 'with its melody');
    check((await page.inputValue('#bd-song')) === 'open', 'the list of songs says which one it is');
    await page.selectOption('#bd-song', '');
    check((await page.inputValue('#bd-input')).startsWith('Dm9 | G13') && await page.isHidden('#bd-lead'), 'and brings back the chords that were there before');
    await page.selectOption('#bd-song', 'open');
    check(await page.isVisible('#bd-lead'), 'and the song again');
    await page.evaluate(() => (location.hash = '#transcribe'));

    // A score that finishes while the Ear tab is open is there on return.
    await page.setInputFiles('#tx-file', join(FIXTURES, 'silence.wav'));
    await page.waitForSelector('#tx-empty:not([hidden])', { timeout: TIMEOUT });
    await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await page.evaluate(() => (location.hash = '#ear'));
    await page.waitForFunction(() => document.querySelector('#tx-dl-xml')?.hasAttribute('href'), null, { timeout: TIMEOUT });
    await page.waitForTimeout(1500);
    check((await page.evaluate(() => document.querySelector('#tx-score').clientWidth)) === 0, 'score area is hidden on the Ear tab');
    await page.evaluate(() => (location.hash = '#transcribe'));
    const back = await page.waitForSelector('#tx-score svg', { timeout: 10_000 }).then(() => true, () => false);
    check(back, 'a score finished on the Ear tab shows on return');

    // 2. Silence.
    await page.setInputFiles('#tx-file', join(FIXTURES, 'silence.wav'));
    await page.waitForSelector('#tx-empty:not([hidden])', { timeout: TIMEOUT });
    const empty = await page.textContent('#tx-empty');
    check(empty.includes('No notes heard yet'), '"No notes heard yet" on a silent file');
    check((await page.$$('#tx-chart .chart-chord')).length === 0, 'chart is empty after silence');

    // 3. A new file picked while the previous one is still being analysed wins.
    await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await page.waitForFunction(() => /Finding notes/.test(document.querySelector('#tx-status-text')?.textContent ?? ''));
    await page.setInputFiles('#tx-file', join(FIXTURES, 'silence.wav'));
    await page.waitForSelector('#tx-empty:not([hidden])', { timeout: TIMEOUT });
    await page.waitForTimeout(3000); // give a stale run time to (wrongly) draw
    check((await page.$$('#tx-score svg')).length === 0, 'no stale score after switching files mid-analysis');
    check((await page.$$('#tx-chart .chart-chord')).length === 0, 'no stale chart after switching files mid-analysis');
    check(await page.isHidden('#tx-status'), 'status line is clear (not stuck at "Finding notes")');
  },

  /** On a phone: the link box is there, the video plays in the page and the microphone listens. */
  async phone({ base, open, check, say }) {
    // This microphone plays as soon as it is opened. Somebody taps Listen first and then starts the song, so it is quiet for 3 s:
    // on a busy computer the page begins to listen up to 2 s late, and the first chord came out wrong.
    const wav = await readFile(join(FIXTURES, 'ii-v-i.wav'));
    const quiet = Buffer.alloc(3 * wav.readUInt32LE(28));
    const [head, sound] = [Buffer.from(wav.subarray(0, 44)), wav.subarray(44)];
    head.writeUInt32LE(36 + quiet.length + sound.length, 4);
    head.writeUInt32LE(quiet.length + sound.length, 40);
    const played = join(await mkdtemp(join(tmpdir(), 'noctave-')), 'later.wav');
    await writeFile(played, Buffer.concat([head, quiet, sound]));
    const phone = await open({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${played}%noloop`],
      context: { ...devices['Pixel 7'], permissions: ['microphone'] },
    });
    await phone.goto(`${base}/#transcribe`);
    await phone.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    check(await phone.isVisible('#tx-link') && await phone.isVisible('#tx-listen'), 'phone: the link box is there');
    check((await phone.getAttribute('#tx-file', 'accept')) === null, 'phone: every file can be picked (iPhones grey out MP3s otherwise)');
    check(await phone.isVisible('.tx-choose') && await phone.isVisible('#tx-record'), 'phone: a file can be uploaded, and the microphone can record');
    check(await phone.evaluate(() => document.querySelector('.tx-choose').getBoundingClientRect().top < document.querySelector('#tx-link').getBoundingClientRect().top), 'phone: uploading comes first');
    check(await phone.isHidden('#tx-mic-steps'), 'phone: no steps before they are needed');
    await phone.tap('#tx-link');
    check(await phone.isVisible('#tx-mic-steps') && await phone.isHidden('#tx-steps'), 'phone: the steps for a link are for the microphone');
    await phone.goto(`${base}/?text=A%20song%20https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ%3Fsi%3Dabc#transcribe`);
    await phone.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    check((await phone.inputValue('#tx-link')) === 'https://youtu.be/dQw4w9WgXcQ?si=abc', 'phone: a link from the Share menu is filled in');
    await phone.tap('#tx-listen');
    await phone.waitForSelector('#tx-player iframe', { timeout: 15_000 });
    check((await phone.getAttribute('#tx-player iframe', 'src')).includes('/embed/dQw4w9WgXcQ'), 'phone: the video plays inside the page');
    check(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'phone: no sideways scroll');
    await phone.screenshot({ path: SCREENSHOT.replace('.png', '-phone.png') });
    await phone.waitForTimeout(12_000); // the recording is 10 s long
    say(JSON.stringify(await phone.evaluate(() => ({ stop: document.querySelector('#tx-stop')?.checkVisibility(), stage: document.querySelector('#transcribe')?.dataset.stage, status: document.querySelector('#tx-status-text')?.textContent, at: location.href }))));
    await phone.tap('#tx-stop');
    check(await phone.isHidden('#tx-player'), 'phone: Stop puts the video away');
    await phone.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    const heard = await phone.$$eval('#tx-chart .chart-chord', (els) => els.map((e) => e.dataset.symbol).join(' '));
    if (!/^Dm9 G(7|9|13) Cmaj9$/.test(heard)) {
      const facts = await phone.evaluate(async () => {
        const xml = document.querySelector('#tx-dl-xml');
        const notes = xml?.href ? ((await (await fetch(xml.href)).text()).match(/<pitch>/g) ?? []).length : 0;
        return { ear: document.querySelector('#tx-song-ear').textContent, status: document.querySelector('#tx-status-text').textContent, notes };
      });
      console.log(`phone: what was there: ${JSON.stringify(facts)}`);
    }
    check(/^Dm9 G(7|9|13) Cmaj9$/.test(heard), `phone: the microphone hears the chords (${heard})`);
    await phone.waitForFunction(() => /version/.test(document.querySelector('#tx-song-ear').textContent), null, { timeout: TIMEOUT });
    check((await phone.textContent('#tx-song-ear')).startsWith('Good version.') && (await phone.getAttribute('#tx-score-area', 'data-ear')) === 'pocket', 'phone: the pocket ear corrected the sheet');
    // Next, a file with a long name, as songs have: every button stays in reach.
    const inside = (sel) => phone.$eval(sel, (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.right <= document.documentElement.clientWidth; });
    check(await inside('#tx-new'), 'phone: New song is in reach');
    check(await phone.evaluate(() => { const [a, b] = ['#tx-jazzier', '#tx-band'].map((x) => document.querySelector(x).getBoundingClientRect().top); return a === b; }), 'phone: the two next steps are side by side');
    await phone.tap('#tx-new');
    await phone.setInputFiles('#tx-file', { name: 'Rồi Em Sẽ Gặp Một Chàng Trai Khác - Piano Cover (Official Video) - Full HD.wav', mimeType: 'audio/wav', buffer: await readFile(join(FIXTURES, 'ii-v-i.wav')) });
    await phone.waitForFunction(() => document.querySelector('#transcribe').dataset.stage === 'busy' && document.querySelector('#tx-song-name').textContent.length > 60);
    check(await inside('#tx-cancel'), 'phone: Cancel is in reach with a long song name');
    await phone.tap('#tx-cancel');
    check((await phone.getAttribute('#transcribe', 'data-stage')) === 'start', 'phone: and it cancels');
  },

  /** Jazzier chords, at phone width. */
  /** What a visitor sees who has not logged in: a finished sheet with its recording. */
  async example({ base, open, check }) {
    const page = await open({ context: { viewport: { width: 390, height: 800 } } });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await page.click('#tx-example');
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    const symbols = await page.$$eval('#tx-chart .chart-chord', (els) => els.map((e) => e.dataset.symbol).join(' '));
    check(symbols.startsWith('D A Bm F#m G D G A D A Bm F#m G D G A'), `the chords of the Canon (${symbols})`);
    check((await page.inputValue('#tx-name')) === 'Canon in D', 'it has its name');
    check(await page.isVisible('#tx-cmp-hear label:has([value="recording"])'), 'its recording can be heard');
    check((await page.isHidden('#tx-library')) && (await page.isHidden('#tx-song-kept')), 'it is not kept in My sheets');
    // The easy version: fewer notes on the same sheet, with files of its own.
    const file = () => page.$eval('#tx-dl-xml', async (link) => ({ name: link.download, notes: ((await (await fetch(link.href)).text()).match(/<pitch>/g) ?? []).length }));
    const heads = () => page.$$eval('#tx-score .vf-notehead', (els) => els.length);
    const [full, drawn] = [await file(), await heads()];
    const choose = async (version, name) => {
      await page.click(`#tx-version label:has([value="${version}"])`);
      await page.waitForFunction((n) => document.querySelector('#tx-dl-xml').download === n, name, { timeout: TIMEOUT });
    };
    await choose('easy', 'Canon in D (easy).musicxml');
    await page.waitForFunction((n) => document.querySelectorAll('#tx-score .vf-notehead').length < n, drawn, { timeout: TIMEOUT });
    const easy = await file();
    check(full.name === 'Canon in D.musicxml' && easy.notes > 100 && easy.notes < full.notes, `the easy version has ${easy.notes} notes, the full one ${full.notes}`);
    check((await page.inputValue('#tx-name')) === 'Canon in D', 'and the name stays');
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'the switch fits on a phone');
    await choose('full', 'Canon in D.musicxml');
    await page.waitForFunction((n) => document.querySelectorAll('#tx-score .vf-notehead').length === n, drawn, { timeout: TIMEOUT });
    check((await file()).notes === full.notes, 'and back');
    // Another key: the sheet, the chart, the keyboard and the files follow, the recording stays.
    const lit = async (t) => {
      await page.$eval('#tx-cmp-seek', (el, at) => { el.value = String(at); for (const e of ['input', 'change']) el.dispatchEvent(new Event(e, { bubbles: true })); }, t);
      return page.$$eval('#tx-keyboard .key.on', (els) => els.map((e) => Number(e.dataset.midi)).sort((a, b) => a - b).join());
    };
    const fifths = () => page.$eval('#tx-dl-xml', async (link) => Number(/<fifths>(-?\d+)/.exec(await (await fetch(link.href)).text())[1]));
    const inKey = async (by, name) => {
      await page.selectOption('#tx-key', String(by));
      await page.waitForFunction((n) => document.querySelector('#tx-dl-xml').download === n, name, { timeout: TIMEOUT });
      return page.$$eval('#tx-chart .chart-chord', (els) => els.slice(0, 5).map((e) => e.dataset.symbol).join(' '));
    };
    await page.click('#tx-cmp-hear label:has([value="recording"])');
    const own = await lit(9);
    const up = await inKey(2, 'Canon in D (in E major).musicxml');
    check(up === 'E B C#m G#m A' && (await fifths()) === 4 && (await file()).notes === full.notes, `two semitones up: ${up}`);
    check((await lit(9)) === own.split(',').map((m) => Number(m) + 2).join() && own.length > 0, 'the keyboard shows what was heard in this key');
    check((await page.textContent('#tx-cmp-hint')) === 'The recording stays in its own key, D.', 'and the page says that the recording stays');
    const down = await inKey(-2, 'Canon in D (in C major).musicxml');
    check(down === 'C G Am Em F' && (await fifths()) === 0, `two down: ${down}`);
    await choose('easy', 'Canon in D (easy, in C major).musicxml');
    check((await fifths()) === 0 && (await file()).notes < full.notes, 'the easy version too');
    await choose('full', 'Canon in D (in C major).musicxml');
    check((await inKey(0, 'Canon in D.musicxml')) === 'D A Bm F#m G' && (await lit(9)) === own, 'and back in its own key');
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'the keys fit on a phone');
    await page.click('#tx-new');
    check((await page.isVisible('#tx-example')) && (await page.isVisible('#tx-pick')) && (await page.isHidden('#tx-compare')), 'New song goes back to the start, and the player goes with the song');
    // It cannot be fetched: said, and tried again.
    await page.route(/example\/canon\.json/, (route) => route.fulfill({ status: 404, body: '' }));
    await page.click('#tx-example');
    await page.waitForSelector('#tx-retry:not([hidden])');
    await page.unroute(/example\/canon\.json/);
    await page.click('#tx-retry');
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    check(true, 'after a failed download it opens with Retry');
  },

  /** Somebody taps along with the recording: twice as slowly as the site heard it, and a little late. */
  async tapping({ base, open, check, say }) {
    const page = await open({ context: { viewport: { width: 390, height: 800 } }, args: ['--autoplay-policy=no-user-gesture-required'] });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await page.click('#tx-example');
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    const tempo = () => page.$eval('#tx-tempo', (el) => parseInt(el.placeholder, 10));
    const auto = await tempo();
    await openTools(page);
    await page.click('#tx-beat-open');
    check((await page.isVisible('#tx-beat-pad')) && (await page.isHidden('#tx-cmp-play')), 'only the pad is there');
    await page.click('#tx-beat-pad');
    await page.click('#tx-beat-done');
    check((await page.textContent('#tx-beat-say')) === 'Tap at least 4 beats.', 'no taps are no beat');
    // On every second beat, that is on each chord: from 1.0 s, every 1.74 s, until 20 s.
    const taps = await page.evaluate(async () => {
      const pad = document.querySelector('#tx-beat-pad');
      const seek = document.querySelector('#tx-cmp-seek');
      let n = 0;
      for (let k = 0; ; k++) {
        const at = 1.04 + 1.74 * k + (k % 3 === 1 ? 0.03 : k % 3 === 2 ? -0.02 : 0);
        if (at > 20) return n;
        while (Number(seek.value) < at) await new Promise((r) => setTimeout(r, 5));
        if (k === 4) document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
        else pad.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        n++;
      }
    });
    check((await page.textContent('#tx-beat-count')) === String(taps) && taps > 9, `${taps} taps, one of them on the keyboard`);
    const old = await page.$eval('#tx-score', (el) => el.innerHTML.length);
    await page.click('#tx-beat-done');
    check((await page.isHidden('#tx-beat')) && (await page.isVisible('#tx-cmp-play')), 'the player is back');
    await page.waitForFunction((n) => document.querySelector('#tx-score').innerHTML.length !== n && document.querySelector('#tx-status').hidden, old, { timeout: TIMEOUT });
    const tapped = await tempo();
    say(`${auto} beats a minute, tapped ${tapped}`);
    check(Math.abs(tapped - auto / 2) < 2, `the sheet has the tapped beat (${auto}, now ${tapped})`);
    const chords = await page.$$eval('#tx-chart .chart-chord', (els) => els.slice(0, 8).map((e) => e.dataset.symbol).join(' '));
    check(chords === 'D A Bm F#m G D G A', `with the same chords, now one on each beat (${chords})`);
    await openTools(page);
    await page.click('#tx-beat-open');
    await page.click('#tx-beat-auto');
    await page.waitForFunction((bpm) => parseInt(document.querySelector('#tx-tempo').placeholder, 10) === bpm, auto, { timeout: TIMEOUT });
    check(true, 'and back to the automatic beat');
    check(await page.isHidden('#tx-beat-doubt'), 'the beat of the Canon is clear');
    // The same notes, each a little too early or too late: no beat can be heard, and the page says so.
    await page.route(/example\/canon\.json/, async (route) => {
      const song = await (await route.fetch()).json();
      let seed = 3;
      for (const x of song.notes) {
        seed = (seed * 16807) % 2147483647;
        const by = 0.4 * (seed / 2147483647 - 0.5);
        x.start = Math.max(0, x.start + by);
        x.end = Math.max(x.start + 0.05, x.end + by);
      }
      song.notes.sort((a, b) => a.start - b.start);
      await route.fulfill({ json: song });
    });
    await page.click('#tx-new');
    await page.click('#tx-example');
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    await page.waitForSelector('#tx-beat-doubt:not([hidden])', { timeout: TIMEOUT });
    check(await page.$eval('#tx-beat-open', (el) => el.classList.contains('primary')), 'where the beat is doubtful the page offers to tap it');
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'and that fits on a phone');
  },

  async jazzier({ base, open, check }) {
    const jz = await open({ context: { viewport: { width: 360, height: 800 } } });
    await jz.goto(`${base}/#jazzier`);
    await jz.waitForSelector('#jazzier[data-ready="true"]:not([hidden])');
    const jzChords = () => jz.$$eval('.jz-chord', (els) => els.map((e) => e.dataset.symbol).join(' '));
    check((await jzChords()) === 'Cmaj9 Am9 Fmaj9 G13', 'C Am F G becomes Cmaj9 Am9 Fmaj9 G13');
    const type = async (text) => {
      if (await jz.isHidden('#jz-form')) await jz.click('#jz-change');
      await jz.fill('#jz-input', text);
      await jz.press('#jz-input', 'Enter');
    };
    const inSight = (q) => jz.evaluate((sel) => {
      const { top, bottom } = document.querySelector(sel).getBoundingClientRect();
      return top >= 0 && bottom <= window.innerHeight - (document.querySelector('.keys-below')?.clientHeight ?? 0);
    }, q);
    const chosen = () => jz.$eval('.jz-chord[aria-pressed="true"]', (e) => [...document.querySelectorAll('.jz-chord')].indexOf(e));
    check((await inSight('#jz-play-new')) && (await inSight('#jz-kb')) && (await jz.isHidden('#jz-form')), 'Play and the keys are in sight at once, no typing first');
    await type('C');
    check((await jzChords()) === 'Cmaj9' && (await jz.isHidden('#jz-form')), 'C becomes Cmaj9');
    await jz.click('.jz-choices .btn[data-symbol="C69"]');
    check((await jzChords()) === 'C69' && (await jz.textContent('#jz-name')) === 'C69', 'another choice replaces the suggestion');
    check((await jz.locator('#jz-kb .key.on.new').count()) === 2 && (await jz.isVisible('#jz-legend')), 'the new notes are marked on the keys');
    // Buttons move like keys, and nothing gets lost by it.
    await jz.waitForFunction(() => !document.querySelector('.ring')); // that of the choice before
    const copy = jz.locator('#jz-copy');
    await jz.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); // not under the piano at the lower edge
    await jz.evaluate(() => {
      window.presses = 0;
      document.querySelector('#jz-copy').addEventListener('click', () => window.presses++);
    });
    const { x, y, width, height } = await copy.boundingBox();
    for (const at of [y + 0.5, y + height - 0.5]) {
      await jz.mouse.move(x + width / 2, at);
      await jz.waitForTimeout(60);
      await jz.mouse.down();
      await jz.waitForTimeout(90);
      await jz.mouse.up();
    }
    check((await jz.evaluate(() => window.presses)) === 2, 'a press at the very edge of a button counts');
    check((await jz.locator('.ring').count()) === 0, 'what makes no sound only sinks');
    await jz.click('#jz-play-new');
    check((await jz.locator('.ring').count()) > 0, 'a ring goes out from what makes a sound');
    await jz.click('#jz-play-new'); // and stop
    await jz.waitForTimeout(900);
    check((await jz.locator('.ring').count()) === 0, 'and is taken away again');
    const marks = await jz.evaluate(() => {
      const before = getComputedStyle(document.querySelector('#tx-cmp-play'), '::before');
      const me = document.querySelector('#ac-open');
      me.classList.add('ac-me');
      me.dataset.waiting = '1';
      const dot = getComputedStyle(me, '::after');
      const out = [before.opacity, before.position, dot.opacity, dot.width, getComputedStyle(me).overflow].join(' ');
      me.classList.remove('ac-me');
      delete me.dataset.waiting;
      return out;
    });
    check(/^1 static 1 1\d[\d.]*px visible$/.test(marks), `buttons keep their own marks: the play icon, the red dot (${marks})`);

    await jz.click('#jz-band');
    await jz.waitForSelector('#band:not([hidden]) .bd-bar');
    check((await jz.inputValue('#bd-input')) === 'C69', 'the chords are sent to the Band tab');
    await jz.evaluate(() => (location.hash = '#jazzier'));
    await jz.click('#jz-change');
    await jz.fill('#jz-input', 'Dm hello G C');
    await jz.check('#jz-passing');
    await jz.click('#jz-form button[type="submit"]');
    check((await jz.textContent('#jz-problem')).includes('hello') && (await jz.isVisible('#jz-problem')), 'an unknown chord is named');
    check((await jzChords()) === 'Dm9 G13 Cmaj9', 'and the others still work');
    check(await jz.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone (Jazzier)');
    await jz.click('#jz-play-new');
    await jz.waitForSelector('.jz-chord.sounding', { timeout: 15_000 });
    check(true, 'playing lights the chord that sounds');
    check((await jz.textContent('#jz-play-new')).includes('Stop'), 'the play button stops while it plays');
    await jz.click('#jz-play-new');
    check((await jz.$$('.jz-chord.sounding')).length === 0 && (await jz.textContent('#jz-play-new')).includes('Play'), 'Stop stops');
    await jz.click('#jz-play-new');
    await jz.click('.jz-chord >> nth=1');
    check((await jz.textContent('#jz-play-new')).includes('Play'), 'tapping a chord ends the row that plays');
    await jz.click('.jz-choices .btn[data-symbol="Db9"]');
    await jz.uncheck('#jz-passing');
    await jz.click('#jazzier .jz-seg label >> nth=2');
    check((await jzChords()) === 'Dm11 Db9 Cmaj13', 'your own pick stays when an option changes');
    // A passing chord that nobody wants.
    await jz.check('#jz-passing');
    await type('C F C G');
    const withPassing = (await jzChords()).split(' ').length;
    await jz.click('.jz-chord.added >> nth=0');
    await jz.click('.jz-choices .btn:text-is("Leave it out")');
    check(withPassing > 4 && (await jzChords()).split(' ').length === withPassing - 1, 'a passing chord can be left out');
    await jz.uncheck('#jz-passing');

    await type(Array(40).fill('Dm7 G7 Cmaj7 A7').join(' '));
    check((await jzChords()).split(' ').length === 160, 'a long song is not cut');
    await jz.click('.jz-chord >> nth=100');
    check((await inSight('#jz-name')) && (await inSight('.jz-chord[aria-pressed="true"]')) && (await inSight('#jz-play-new')), 'far down in a long song: the chord, its keys and Play are in sight together');
    await jz.click('#jz-play-new');
    await jz.waitForSelector('.jz-chord.sounding', { timeout: 15_000 });
    check((await chosen()) === 100, 'a long song plays from the chosen chord on');
    await jz.waitForFunction(() => document.querySelectorAll('.jz-chord')[101].classList.contains('sounding'), null, { timeout: 15_000 });
    await jz.click('#jz-play-new');
    check((await chosen()) === 101 && (await jz.textContent('#jz-name')) === (await jz.$eval('.jz-chord >> nth=101', (e) => e.querySelector('.jz-to').textContent)), 'after Stop one can change the chord that was heard last');
    await jz.setViewportSize({ width: 320, height: 700 });
    check(await jz.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll at 320 px (Jazzier)');
    await type('???');
    check((await jz.isHidden('#jz-result')) && (await jz.isVisible('#jz-form')), 'nothing to show without a chord, and the place to type is open');

    // A song: its tune holds a C over C, F and Am.
    await type('Dm G');
    await jz.click('#jazzier .jz-seg label >> nth=1');
    const song = (symbols) => jz.evaluate((list) => {
      const chords = list.map((symbol, i) => ({ start: 2 * i, end: 2 * i + 2, chord: { symbol } }));
      const melody = list.map((_, i) => ({ midi: 72, start: 2 * i, end: 2 * i + 1.9 }));
      const arr = { chords, melody, key: { tonic: 0, mode: 'major' } };
      window.dispatchEvent(new CustomEvent('song:chords', { detail: { title: 'My song', song: 'x', ...arr, arr } }));
    }, symbols);
    await song(['C', 'F', 'Am']);
    check((await jzChords()) === 'Dm9 G13', 'a song that is opened elsewhere does not take over');
    await jz.selectOption('#jz-song', { label: 'My song' });
    check((await jzChords()) === 'C69 Fmaj9 Am7', `the chords of a song go with its tune (${await jzChords()})`);
    check(/tune/.test(await jz.textContent('#jz-hint')), 'and the page says so');
    await jz.click('.jz-choices .btn[data-symbol="Cmaj9"]');
    check(/rubs against the tune/.test(await jz.textContent('#jz-why')), 'one that rubs against it can still be chosen, and is told');
    await song(['C', 'G']);
    check((await jzChords()) === 'C69 G13', 'a choice does not stay for another song');
    // A kept sheet can take a moment to come.
    const late = (typing) => jz.evaluate(async (types) => {
      const { songList } = await import(new URL('src/ui/songs.js', document.baseURI).href);
      const select = document.createElement('select');
      const shown = [];
      let tell, come;
      const library = { watch: (f) => (tell = f), open: () => new Promise((r) => (come = r)) };
      const songs = songList(select, library, { begin() {}, show: ({ title }) => shown.push(title), back() {}, say() {} });
      tell([{ id: 'a', name: 'Kept' }]);
      const done = songs.choose('a');
      if (types) songs.typed();
      come({ arr: { chords: [], melody: [], key: { tonic: 0, mode: 'major' } }, by: 0 });
      await done;
      return `${select.value} ${shown}`;
    }, typing);
    check((await late(false)) === 'a Kept', 'a kept sheet that comes late is shown');
    check((await late(true)) === ' ', 'but not over chords that were typed in the meantime');
    await jz.selectOption('#jz-song', { label: 'My own chords' });
    check((await jzChords()) === 'Dm9 G13' && !/tune/.test(await jz.textContent('#jz-hint')), 'back to my own chords');

    // With the tune: what is heard is where the song has it, and the ball shows it.
    const tuned = await open({ context: { viewport: { width: 360, height: 800 } } });
    await tuned.addInitScript(() => {
      window.struck = [];
      const { start, stop } = AudioBufferSourceNode.prototype;
      AudioBufferSourceNode.prototype.start = function (at = 0, ...more) {
        window.struck.push({ source: this, at, ends: Infinity });
        return start.call(this, at, ...more);
      };
      AudioBufferSourceNode.prototype.stop = function (at = 0) {
        for (const x of window.struck) if (x.source === this) x.ends = at;
        return stop.call(this, at);
      };
    });
    await tuned.goto(`${base}/#jazzier`);
    await tuned.waitForSelector('#jazzier[data-ready="true"]:not([hidden])');
    check(await tuned.isHidden('#jz-tune-line'), 'typed chords have no tune to play');
    await tuned.evaluate(() => {
      const chords = ['C', 'Am', 'F', 'G'].map((symbol, i) => ({ start: 2 * i, end: 2 * i + 2, chord: { symbol } }));
      const melody = [72, 76, 74, 77].flatMap((midi, i) => [{ midi, start: 2 * i, end: 2 * i + 1 }, { midi: midi - 1, start: 2 * i + 1, end: 2 * i + 2 }]);
      const arr = { chords, melody, key: { tonic: 0, mode: 'major' }, bpm: 120, split: 60, bar: { perBar: 4, first: 0 }, beats: Array.from({ length: 17 }, (_, i) => i / 2), voicing: [], bass: [] };
      window.dispatchEvent(new CustomEvent('song:chords', { detail: { title: 'My song', song: 'x', chords, melody, key: arr.key, arr } }));
    });
    await tuned.selectOption('#jz-song', { label: 'My song' });
    check((await tuned.isVisible('#jz-tune-line')) && (await tuned.isChecked('#jz-tune')), 'a song has its tune, and it is on');
    const onsets = () => tuned.evaluate(() => {
      const all = new Map();
      for (const { at } of window.struck) all.set(at.toFixed(2), (all.get(at.toFixed(2)) ?? 0) + 1);
      const first = Math.min(...[...all.keys()].map(Number));
      return [...all].map(([at, n]) => [Math.round((Number(at) - first) * 100) / 100, n]).sort((a, b) => a[0] - b[0]);
    });
    await tuned.click('#jz-play-new');
    await tuned.waitForSelector('.jz-chord.sounding', { timeout: 15_000 });
    await tuned.waitForSelector('.kb-tune[data-midi="71"]', { timeout: 5_000 });
    check(true, 'the ball goes along with the tune');
    await tuned.waitForSelector('.kb-tune[data-midi="76"]', { timeout: 5_000 });
    check((await tuned.$eval('.jz-chord.sounding', (e) => e.dataset.symbol)) === 'Am9', 'and the chord under it is lit at the same time');
    const heard = await onsets();
    check(JSON.stringify(heard.slice(0, 3).map(([at]) => at)) === '[0,1,2]' && heard[0][1] >= 4 && heard[1][1] === 1 && heard[2][1] >= 4, `chord and tune together, then the tune alone, then the next chord (${JSON.stringify(heard)})`);
    await tuned.click('#jz-play-new');
    const left = await tuned.evaluate(() => {
      const now = Math.max(...window.struck.filter((x) => x.ends !== Infinity).map((x) => x.ends));
      return { ball: document.querySelectorAll('.kb-tune').length, endless: window.struck.filter((x) => x.ends === Infinity).length, now, n: window.struck.length };
    });
    await tuned.waitForTimeout(700);
    check(!left.ball && !left.endless && (await tuned.evaluate(() => window.struck.length)) === left.n, `Stop ends the tune as well (${JSON.stringify(left)})`);
    const tap = async (q) => {
      await tuned.evaluate(() => (window.struck = []));
      await tuned.click(q);
      await tuned.waitForFunction(() => window.struck.length > 4, null, { timeout: 15_000 }).catch(() => {});
      await tuned.waitForTimeout(1300);
      return onsets();
    };
    const one = await tap('.jz-chord >> nth=2');
    check(one.length === 2 && one[1][0] === 1 && one[1][1] === 1, `a tapped chord plays under its piece of the tune (${JSON.stringify(one)})`);
    await tuned.uncheck('#jz-tune');
    const alone = await tap('.jz-chord >> nth=2');
    check(alone.length === 1, `and without the tune only the chord (${JSON.stringify(alone)})`);
    await tuned.check('#jz-tune');
    await tuned.click('.jz-choices .btn[data-symbol="F6"]');
    await tuned.click('#jz-band');
    await tuned.waitForSelector('#band:not([hidden]) .bd-bar');
    const sent = await tuned.$$eval('#band .bd-bar', (els) => els.map((e) => e.textContent).join(' '));
    check(/F6/.test(sent) && (await tuned.isVisible('#bd-lead')), `the band gets the new chords with the tune (${sent})`);
    await tuned.evaluate(() => (location.hash = '#jazzier'));
    await tuned.click('#jz-change');
    await tuned.fill('#jz-input', 'Dm7 G7');
    await tuned.press('#jz-input', 'Enter');
    check(await tuned.isHidden('#jz-tune-line'), 'edited chords are a new row without the tune');
  },

  /** The band: play, stop, switch players, styles, bars, score. */
  async band({ base, open, check }) {
    const page = await open({ context: { viewport: { width: 360, height: 800 } } });
    await page.goto(`${base}/#band`);
    await page.waitForSelector('#band[data-ready="true"]:not([hidden]) .bd-bar');
    check((await page.$$('.bd-bar')).length === 8, 'a bar for each bar typed');
    const seen = await page.evaluate(() => {
      const keys = document.querySelector('.keys-below').getBoundingClientRect().top;
      return [...document.querySelectorAll('#bd-song, #bd-styles, #bd-play, #bd-tempo, .bd-pad, .bd-bar')].every((e) => e.getBoundingClientRect().bottom <= keys);
    });
    check(seen, 'song, style, Play, tempo, players and bars are all there without scrolling');
    /** Type chords as a person does: open the form, write, Enter. */
    const type = async (text) => {
      if (await page.isHidden('#bd-form')) await page.click('#bd-change');
      await page.fill('#bd-input', text);
      await page.press('#bd-input', 'Enter');
    };
    await page.evaluate(() => {
      window.hit = new Set();
      const { animate } = Element.prototype;
      Element.prototype.animate = function (...how) {
        if (this.matches('.bd-lamp')) window.hit.add(this.parentElement.querySelector('input').value);
        return animate.apply(this, how);
      };
    });
    const players = () => page.evaluate(async () => {
      const xml = await (await fetch(document.querySelector('#bd-dl-xml').href)).text();
      return [...xml.matchAll(/<part-name>(.*?)</g)].map((m) => m[1]).join(' ');
    });
    await page.waitForSelector('#bd-dl-xml[href]');
    check((await players()) === 'Trumpet Saxophone Piano Bass Drums', 'the score has the players that are on');
    await page.click('#bd-play');
    await page.waitForFunction(() => document.querySelector('#bd-play').textContent.includes('Stop'), null, { timeout: 20_000 });
    await page.click('#bd-again');
    check((await page.$$('.bd-bar.sounding')).length === 0, 'another version while it counts in');
    const pressed = Date.now();
    await page.waitForSelector('.bd-bar.sounding', { timeout: 20_000 });
    check((await page.textContent('#bd-play')).includes('Stop'), 'playing lights the bar that sounds');
    check(Date.now() - pressed > 1700, 'after a bar of counting in');
    await page.uncheck('#bd-players input[value="piano"]');
    await page.check('#bd-players input[value="strings"]');
    await page.waitForFunction(() => document.querySelector('.bd-bar:nth-child(1)') && [...document.querySelectorAll('.bd-bar')][1].classList.contains('sounding'), null, { timeout: 10_000 });
    check((await players()) === 'Trumpet Saxophone Strings Bass Drums', 'players switch on and off while the band plays');
    check(await page.evaluate(() => ['bass', 'drums'].every((id) => window.hit.has(id))), "a player's key goes down with its notes");
    await page.click('#bd-styles label >> nth=3');
    await page.waitForSelector('.bd-bar.sounding', { timeout: 20_000 });
    check((await page.inputValue('#bd-tempo')) === '150', 'a new style brings its tempo and the band goes on');
    await page.click('#bd-slower');
    check((await page.inputValue('#bd-tempo')) === '145' && (await page.textContent('#bd-play')).includes('Stop'), 'one tap makes it slower while it plays');
    await page.click('#bd-faster');
    await page.fill('#bd-name', 'For the club');
    const pdf = await saved(page, () => page.click('#bd-dl-pdf'));
    check(pdf.name === 'For the club.pdf' && pdf.pages >= 1, `a name typed while the score is written counts, also for the PDF (${pdf.name}, ${pdf.pages} pages)`);
    await page.click('.bd-bar >> nth=6');
    await page.waitForFunction(() => [...document.querySelectorAll('.bd-bar')][6].classList.contains('sounding'), null, { timeout: 10_000 });
    check(true, 'tapping a bar plays from there');
    await page.setViewportSize({ width: 360, height: 500 });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(300);
    const [reading, first] = await page.evaluate(() => [window.scrollY, document.querySelector('.bd-bar').getBoundingClientRect().bottom]);
    await page.waitForFunction(() => document.querySelectorAll('.bd-bar')[0].classList.contains('sounding'), null, { timeout: 10_000 });
    await page.waitForTimeout(700);
    check(first < 0 && (await page.evaluate(() => window.scrollY)) === reading, 'the page stays where you read while the band plays');
    await page.setViewportSize({ width: 360, height: 800 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click('#bd-play');
    check((await page.$$('.bd-bar.sounding')).length === 0 && (await page.textContent('#bd-play')).includes('Play'), 'Stop stops');
    await page.uncheck('#bd-loop');
    await page.fill('#bd-tempo', '240');
    await page.press('#bd-tempo', 'Enter');
    await type('Dm7 G7 | C');
    check(await page.isHidden('#bd-form'), 'the chords are taken and the form goes away');
    check((await page.$$('.bd-bar')).length === 2 && await page.isHidden('#bd-each-field'), 'chords share a bar');
    await page.click('#bd-play');
    await page.waitForSelector('.bd-bar.sounding', { timeout: 20_000 });
    await page.waitForFunction(() => document.querySelector('#bd-play').textContent.includes('Play'), null, { timeout: 10_000 });
    check(true, 'without Repeat the band stops at the end');
    await type('C Am xyz F');
    check((await page.textContent('#bd-problem')).includes('xyz') && await page.isVisible('#bd-each'), 'without bars you choose how long a chord lasts, and an unknown chord is named');
    // A long song: Play and the players stay in sight, and the bar that sounds is between them and the keys below.
    await type(Array.from({ length: 40 }, (_, i) => ['Dm7 G7', 'Cmaj7'][i % 2]).join(' | '));
    await page.locator('.bd-bar').nth(17).click();
    await page.waitForFunction(() => document.querySelectorAll('.bd-bar')[20].classList.contains('sounding'), null, { timeout: 15_000 });
    await page.waitForTimeout(700);
    const places = await page.evaluate(() => ['#bd-play', '#bd-stage', '.bd-bar.sounding', '.keys-below'].map((x) => document.querySelector(x).getBoundingClientRect()).map((x) => [x.top, x.bottom]));
    const [play, stage, sounds, keys] = places;
    check(play[0] >= 0 && sounds[0] >= stage[1] && sounds[1] <= keys[0], `in a long song Play stays in sight, and the bar that sounds too (${places.flat().map(Math.round).join(' ')})`);
    await page.click('#bd-play');
    await page.click('#bd-more summary');
    await page.waitForSelector('#bd-score svg', { timeout: 20_000 });
    check(true, 'the score is drawn when it is opened');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll at 360 px');
    await page.setViewportSize({ width: 320, height: 700 });
    const room = () => document.documentElement.scrollWidth <= window.innerWidth && [...document.querySelectorAll('.bd-pad')].every((e) => e.scrollWidth <= e.clientWidth);
    check(await page.evaluate(room), 'every name has room at 320 px');
    await type('???');
    check(await page.isHidden('#bd-result') && await page.isVisible('#bd-problem'), 'nothing to show without a chord');
  },

  /** Vietnamese, and back. */
  async language({ base, open, check }) {
    const page = await open({ context: { viewport: { width: 360, height: 800 } } });
    await page.goto(`${base}/#band`);
    await page.waitForSelector('#band[data-ready="true"]:not([hidden])');
    await page.click('#language');
    check((await page.textContent('#bd-heading')) === 'Ban nhạc của bạn' && (await page.getAttribute('html', 'lang')) === 'vi', 'one tap shows the page in Vietnamese');
    await page.click('#bd-play');
    await page.waitForFunction(() => document.querySelector('#bd-play').textContent.includes('Dừng'), null, { timeout: 20_000 });
    check(true, 'texts that come later are Vietnamese too');
    await page.click('#bd-play');
    await page.reload();
    await page.waitForSelector('#band[data-ready="true"]:not([hidden])');
    check((await page.textContent('#language')).trim() === 'English' && (await page.textContent('#bd-heading')).startsWith('Ban nhạc'), 'the choice is remembered');
    for (const tab of ['transcribe', 'jazzier', 'band', 'ear']) {
      await page.evaluate((t) => (location.hash = `#${t}`), tab);
      await page.waitForTimeout(200);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll in Vietnamese (${tab})`);
    }
    await page.click('#language');
    check((await page.textContent('#ear-play')) === 'Play' && (await page.getAttribute('html', 'lang')) === 'en', 'and back to English');
  },

  /** What comes out of the page is measured: on every tab, after another app took the sound, and when the recordings do not arrive. */
  async sound({ base, open, check }) {
    const listen = () => {
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (to, ...rest) {
        if (to instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
          if (window.__ctx !== this.context) window.__ear = this.context.createAnalyser(); // one for all that plays
          window.__ctx = this.context;
          connect.call(this, window.__ear);
        }
        return connect.call(this, to, ...rest);
      };
      window.__peak = () => {
        if (!window.__ear) return 0;
        const x = new Float32Array(window.__ear.fftSize);
        window.__ear.getFloatTimeDomainData(x);
        return Math.max(...x.map(Math.abs));
      };
    };
    const hears = (page) => page.waitForFunction(() => window.__peak() > 0.01, null, { timeout: 4000, polling: 20 }).then(() => true, () => false);
    const hush = (page) => page.waitForFunction(() => window.__peak() < 0.001, null, { timeout: 8000 });
    const context = { ...devices['iPhone 13'], defaultBrowserType: undefined };
    const taps = async (page, how) => {
      await page.goto(`${base}/#jazzier`);
      await page.waitForSelector('#jazzier[data-ready="true"]:not([hidden])');
      await page.tap('#jz-play-new');
      check(await hears(page), `${how}: Jazzier plays`);
      await page.tap('#jz-play-new');
      await hush(page);
      await page.evaluate(() => { location.hash = '#ear'; });
      await page.tap('#ear-play');
      check(await hears(page), `${how}: Ear training plays`);
      await hush(page);
    };
    const page = await open({ context });
    await page.addInitScript(listen);
    await taps(page, 'normally');
    await page.evaluate(() => window.__ctx.suspend());
    await page.tap('#ear-replay');
    check(await hears(page), 'it plays again after another app took the sound');
    const slow = await open({ context });
    await slow.addInitScript(listen);
    await slow.route(/vendor\/piano/, () => {}); // no answer, ever
    await taps(slow, 'without the recordings');
  },

  /** A library never arrives: its error stays, and Try again gets it. */
  async nolibrary({ base, open, check }) {
    const ear = await open();
    await ear.route(/basic-pitch\/toMidi\.js/, () => {}); // no answer, ever
    await ear.goto(`${base}/#transcribe`);
    await ear.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await ear.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await ear.waitForSelector('#tx-retry:not([hidden])', { timeout: MINUTE });
    await ear.unroute(/basic-pitch\/toMidi\.js/);
    await ear.click('#tx-retry');
    await ear.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    check(true, 'Try again gets a part of the quick ear that did not arrive');
    const page = await open();
    const drawer = /opensheetmusicdisplay\.min\.js/;
    await page.route(drawer, () => {}); // no answer, ever
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await page.waitForSelector('#tx-retry:not([hidden])', { timeout: MINUTE });
    await page.waitForTimeout(3000);
    check(await page.isVisible('#tx-retry'), 'a sheet that cannot be drawn ends in an error that stays');
    await page.unroute(drawer);
    await page.click('#tx-retry');
    await page.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    check(true, 'and Try again draws it');
  },

  /** The Chords page: voicings, where a chord goes, passing chords; tapped together, typed, and from the song that is open. */
  async chords({ base, open, check }) {
    const page = await open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined }, args: ['--autoplay-policy=no-user-gesture-required'] });
    await page.goto(`${base}/#chords`);
    await page.waitForSelector('#chords[data-ready="true"]:not([hidden])');
    const text = (id) => page.textContent(id);
    const symbols = (at) => page.$$eval(at, (els) => els.map((e) => e.dataset.symbol));
    const row = async () => (await symbols('#ci-line .chart-chord')).join(' ');
    const ideas = () => page.$$eval('#ci-options [data-chords]', (els) => els.map((e) => e.dataset.chords));
    const view = (name) => page.locator('#ci-views label', { has: page.locator(`[value="${name}"]`) }).click();
    const add = (chords) => page.locator('#ci-options .ci-option', { has: page.locator(`[data-chords="${chords}"], [data-symbol="${chords}"]`) }).first().locator('.ci-add').click();
    const keys = () => text('#ci-notes');
    // Not innerWidth: a phone zooms out until everything fits, and then says that it does.
    const fits = () => page.evaluate((wide) => document.documentElement.scrollWidth <= wide && document.querySelector('#keys-below').getBoundingClientRect().right <= wide, page.viewportSize().width);
    const inSight = (at) => page.$eval(at, (el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= document.querySelector('#keys-below').getBoundingClientRect().top; });

    const shapes = await page.$$eval('#ci-options [data-shape]', (els) => els.map((e) => e.dataset.shape));
    check((await row()) === 'C' && shapes.length >= 5 && new Set(shapes).size === shapes.length, `a C chord gets its voicings (${shapes.join(', ')})`);
    check(await inSight('#ci-kb') && await inSight('#ci-options .ci-hear'), 'the keyboard and the first voicing are in sight without scrolling');
    const plain = await keys();
    await page.click('#ci-options [data-shape="Big"]');
    const big = await keys();
    check(big !== plain && (await page.getAttribute('[data-shape="Big"]', 'aria-pressed')) === 'true', `a tap plays another one and shows its keys (${plain}, then ${big})`);
    const usual = page.viewportSize();
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 660 });
      for (const name of ['voicings', 'next', 'passing']) {
        await view(name);
        await page.waitForTimeout(100);
        check(await fits(), `${name}: the page fits on a phone, ${width} px wide`);
      }
    }
    await page.setViewportSize(usual);
    await view('next');
    check((await symbols('#ci-options .ci-list:nth-of-type(1) .ci-hear')).slice(0, 3).sort().join() === 'Am,F,G', `where pop songs go from it (${await symbols('#ci-options .ci-list:nth-of-type(1) .ci-hear')})`);
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'chords-phone'), fullPage: true });
    await add('Am');
    check((await row()) === 'C Am' && /Am/.test(await text('#ci-said')), 'one tap puts the next chord in the row');
    await page.click('#ci-line .ci-plus');
    check((await text('#ci-options h4')) === 'Passing chords from C to Am' && (await ideas()).includes('G/B') && (await ideas()).includes('E7'), `the + between two chords: passing chords (${(await ideas()).join(', ')})`);
    await page.click('#ci-options [data-chords="E7"]');
    await page.waitForFunction(() => document.querySelector('#ci-name').textContent === 'E7', null, { timeout: 20_000 });
    check((await row()) === 'C Am', 'a tap lets you hear the way, and the keyboard shows each chord');
    await page.waitForFunction(() => document.querySelector('#ci-name').textContent === 'C', null, { timeout: 20_000 });

    // Any chord, from its root and its kind.
    await page.click('#ci-change');
    check(await page.isHidden('#ci-options'), 'changing a chord: one thing at a time');
    await page.click('#ci-roots [data-symbol="F#"]');
    await page.click('#ci-kinds [data-symbol="F#m7b5"]');
    check((await row()) === 'F#m7b5 Am' && (await text('#ci-name')) === 'F♯m7♭5', `any chord can be tapped together (${await row()})`);
    await page.click('#ci-change');
    check(await page.isVisible('#ci-options'), 'and then the page is as before');

    await page.click('.ci-type');
    await page.fill('#ci-input', 'Dm7 G7 Cmaj7 xyz');
    await page.click('#ci-form button');
    check((await row()) === 'Dm7 G7 Cmaj7' && /xyz/.test(await text('#ci-problem')) && await page.isVisible('#ci-form'), 'chords can be typed, and what is not one is named');
    await page.fill('#ci-input', 'Dm7 G7 Cmaj7');
    await page.click('#ci-form button');
    check(await page.isHidden('#ci-form') && await page.isHidden('#ci-problem'), 'when all is well the form is gone');

    // Into the row, back, and to the band.
    await view('passing');
    await add('Am7 D7');
    check((await row()) === 'Dm7 Am7 D7 G7 Cmaj7' && (await page.$$eval('#ci-line .added', (els) => els.length)) === 2, `passing chords go into the row (${await row()})`);
    await page.waitForFunction(() => document.querySelector('#ci-line').getBoundingClientRect().top >= 0, null, { timeout: 5000 }).catch(() => {}); // it glides there
    check(await inSight('#ci-line'), 'and the page goes back to the row, to show it');
    await page.click('#ci-line .chart-chord');
    await page.click('#ci-play');
    await page.waitForFunction(() => document.querySelectorAll('#ci-line .chart-chord')[1].classList.contains('sounding'), null, { timeout: 20_000 });
    check((await text('#ci-play')).includes('Stop'), 'the row is played, and the chord that sounds is lit');
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'chords-row'), fullPage: true });
    await page.click('#ci-play');
    await page.click('#ci-undo');
    check((await row()) === 'Dm7 G7 Cmaj7' && (await page.isDisabled('#ci-undo')), 'and can be taken back');
    await page.click('#ci-line .ci-end .btn');
    await page.click('.ci-other');
    await page.click('#ci-roots [data-symbol^="F"]:not([data-symbol^="F#"])');
    await page.click('#ci-kinds [data-symbol="Fmaj7"]');
    await page.click('#ci-change');
    check((await row()) === 'Dm7 G7 Cmaj7 Fmaj7' && (await text('#ci-name')) === 'Fmaj7', 'any next chord can be added, and it goes on from there');
    await page.locator('#ci-line .ci-plus').nth(1).click();
    await add('Dm7 G7').catch(() => {}); // a two-five into C, when it is among the ideas
    const made = await row();
    await page.click('#ci-band');
    await page.waitForSelector('#band:not([hidden])');
    check((await page.inputValue('#bd-input')).replace(/[| ]+/g, ' ') === made && (await page.inputValue('#bd-input')).includes(' | '), `the band gets it, passing chords in the same bar (${await page.inputValue('#bd-input')})`);

    // The song that is open.
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await page.click('#tx-example');
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    await page.click('#tx-chart li:nth-child(3) .chart-chord');
    await page.click('#tx-voicings .voicing-title a');
    await page.waitForSelector('#chords:not([hidden])');
    check((await text('#ci-name')) === 'Bm' && (await text('#ci-options h4')) === 'Passing chords from Bm to F♯m' && (await page.$eval('#ci-song', (s) => s.selectedOptions[0].text)) === 'Canon in D', 'from a chord of the song that is open to its passing chords');
    const tune = await page.$$eval('#ci-options .ci-tune', (els) => els.map((e) => e.classList.contains('fits')));
    check(tune.length > 0 && tune.join() === [...tune].sort((a, b) => b - a).join(), `those that go with its tune come first (${tune.filter(Boolean).length} of ${tune.length})`);
    await view('next');
    check((await text('#ci-options h4')) === 'In this song' && (await symbols('#ci-options .ci-hear'))[0] === 'F#m', 'where this song goes from there');
    await page.selectOption('#ci-song', '');
    check((await row()) === made, 'and back to my own chords');
    await page.click('#language');
    await page.setViewportSize({ width: 320, height: 660 });
    await view('passing');
    await page.waitForTimeout(150);
    check((await fits()) && /^Hợp âm lướt từ/.test(await text('#ci-options h4')), 'in Vietnamese, too, on the smallest phone');
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'chords-vi') });
    await page.click('#language');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'chords-wide'), fullPage: true });
  },

  /** Learning a piece: parts, one hand, slowly and faster, key by key with a digital piano, and what is learned stays learned. */
  async falling({ base, open, check }) {
    const page = await open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined } });
    // The example with its left hand an octave lower: nearly five octaves, more keys than a phone has room for.
    await page.route('**/canon.json*', async (route) => {
      const song = await (await route.fetch()).json();
      for (const x of song.notes) if (x.midi < 55) x.midi -= 12;
      await route.fulfill({ json: song });
    });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await page.click('#tx-example');
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    await page.click('#tx-learn-bar');
    await page.click('#tx-learn label:has([value="steps"])');
    // Each note falls onto its own key: the picture above the keys is exactly as wide as they are, and it lies on them.
    const landed = () => page.evaluate(() => {
      const [c, keys, box] = ['.fall', '#tx-learn-keys .kb', '#tx-learn-keys'].map((q) => document.querySelector(q));
      const [a, k] = [c, keys].map((e) => e.getBoundingClientRect());
      const { data } = c.getContext('2d').getImageData(0, c.height - Math.round((3 * c.width) / a.width), c.width, 1); // 3 px up: below the names of the notes
      const lies = (key) => {
        const r = key.getBoundingClientRect();
        return [0.22, 0.78].every((part) => {
          const i = 4 * Math.round(((r.left + r.width * part - a.left) / a.width) * c.width);
          return data[i + 3] > 200 && data[i + 2] > 150;
        });
      };
      return { apart: Math.max(Math.abs(a.left - k.left), Math.abs(a.right - k.right)), all: keys.querySelector('.key.on') !== null && [...keys.querySelectorAll('.key.on')].every(lies), whites: keys.querySelectorAll('.white').length, scrolls: box.scrollWidth > box.clientWidth };
    });
    const { height } = page.viewportSize();
    for (const width of [390, 430, 320, 1200]) {
      await page.setViewportSize({ width, height });
      for (const [i, hand] of ['right', 'left', 'both'].entries()) {
        await page.click(`#tx-learn-path li:nth-child(${i + 1}) button`);
        await page.click('#tx-learn-next');
        await page.waitForTimeout(450); // the notes glide to their place
        const at = await landed();
        check(at.apart < 0.5 && at.all, `each note falls onto its own key (${width} px, ${hand}, ${at.whites} white keys, ${at.scrolls ? 'to scroll' : 'all in sight'})`);
      }
    }
  },
  async learning({ base, open, check }) {
    const page = await open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined }, args: ['--autoplay-policy=no-user-gesture-required'] });
    await page.addInitScript(() => {
      const piano = { state: 'connected', name: 'Test piano', onmidimessage: null };
      window.pressKey = (midi) => piano.onmidimessage({ data: [0x90, midi, 80] });
      navigator.requestMIDIAccess = async () => ({ inputs: new Map([['1', piano]]), onstatechange: null });
    });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    const example = async () => {
      await page.click('#tx-example');
      await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
      await page.click('#tx-learn-bar:not([hidden])');
    };
    const pick = (name, value) => page.click(`#tx-learn label:has([name="${name}"][value="${value}"])`);
    const say = () => page.textContent('#tx-learn-say');
    const lit = () => page.$$eval('#tx-learn-keys .key.on', (els) => els.map((e) => ({ midi: Number(e.dataset.midi), left: e.classList.contains('lh'), wrong: e.classList.contains('extra') })));
    // Whoever has a sheet sees the button at once, without scrolling, and nothing lies over it.
    const inSight = (id) => page.evaluate((i) => {
      const r = document.getElementById(i).getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && [r.left + 9, r.right - 9].every((x) => document.elementFromPoint(x, r.top + r.height / 2)?.closest('button')?.id === i);
    }, id);
    await page.click('#tx-example');
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    await page.waitForSelector('#tx-learn-bar:not([hidden])');
    const usual = page.viewportSize();
    for (const [what, size] of [['a phone', usual], ['a small phone', { width: 320, height: 568 }], ['a laptop', { width: 1366, height: 650 }]]) {
      await page.setViewportSize(size);
      await page.evaluate(() => scrollTo(0, 0));
      await page.waitForTimeout(400);
      const phone = size.width < 600;
      check((phone ? await page.isHidden('#tx-learn-open') : await inSight('tx-learn-open')) && (await inSight('tx-learn-bar')) && (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), `"Learn" is in sight on ${what}${phone ? ', once' : ''}`);
      if (phone && size.height > 600) {
        const seen = await page.evaluate(() => document.querySelector('#tx-compare').getBoundingClientRect().top - document.querySelector('#tx-score svg').getBoundingClientRect().top);
        check(seen > 180, `a finished song shows its sheet at once on ${what} (${Math.round(seen)} px of it)`);
      }
      await page.screenshot({ path: SCREENSHOT.replace('transcribe', `sight-${size.width}`) });
    }
    await page.setViewportSize(usual);
    await page.evaluate(() => scrollTo(0, 1200));
    await page.waitForTimeout(400);
    check(await inSight('tx-learn-bar'), 'and in the bar at the bottom wherever the page is');
    await page.evaluate(() => scrollTo(0, 0));
    await page.click('#tx-cmp-play');
    const stands = await page.waitForFunction(() => {
      const [keys, player, bar] = ['#keys-below', '#tx-compare', '.score-mark'].map((q) => document.querySelector(q)?.getBoundingClientRect());
      return bar && Math.abs(keys.top - player.bottom) < 3 && bar.bottom <= player.top && document.querySelector('#keys-below.far .key.on');
    }, null, { timeout: TIMEOUT }).then(() => true, () => false);
    check(stands, 'while it plays, all keys under the player are in sight and light up, and the bar that sounds is above it');
    await page.click('#tx-cmp-play');
    await page.click('#tx-learn-bar');
    const count = await page.$$eval('#tx-learn-parts button', (els) => els.length);
    check(count > 3 && (await say()) === 'Bars 1 to 4. Press Start and play along.' && (await page.isHidden('#tx-cmp-play')), `the piece is cut into ${count} parts`);
    const seen = () => page.waitForFunction(() => {
      const [bar, box] = ['.score-mark', '#tx-compare'].map((x) => document.querySelector(x)?.getBoundingClientRect());
      return bar && bar.top >= 0 && bar.bottom <= box.top;
    }, null, { timeout: 10_000 });
    await seen();
    check(true, 'the bars that are learned are in sight, above the panel');
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'learn-phone') });
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'the panel fits on a phone');
    const room = await page.evaluate(() => 1 - document.querySelector('#tx-compare').getBoundingClientRect().height / innerHeight);
    check(room > 0.35, `the sheet has room above it (${Math.round(100 * room)}% of the screen)`);
    // The way through a part, and the notes that fall.
    const way = () => page.$$eval('#tx-learn-path button', (els) => els.map((e) => `${e.textContent}${e.classList.contains('known') ? '+' : ''}${e.hasAttribute('aria-current') ? '*' : ''}`).join(' '));
    /** How many points of the picture above the keys are blue (right hand) and violet (left hand), and what they look like. */
    const fallen = () => page.$eval('.fall', (c) => {
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      let [right, left, sum] = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 120) continue;
        if (data[i + 2] > 150 && data[i + 1] > 1.6 * data[i]) [right, sum] = [right + 1, sum + i];
        else if (data[i + 2] > 150 && data[i] > data[i + 1]) [left, sum] = [left + 1, sum + i];
      }
      return { right, left, sum };
    });
    check((await way()) === 'Right* Left Together Faster', `a way leads through the part (${await way()})`);
    check((await fallen()).right > 100 && (await fallen()).left === 0, 'the first notes of the right hand lie ready above the keys');
    await page.click('#tx-learn-play');
    await page.waitForFunction(() => /^Round 1, speed 60%$/.test(document.querySelector('#tx-learn-say').textContent), null, { timeout: MINUTE });
    const early = await fallen();
    await page.waitForSelector('#tx-learn-keys .key.on', { timeout: MINUTE });
    const later = await fallen();
    check(early.sum !== later.sum && later.right > 100, 'they fall while it plays');
    await page.click('#tx-learn-play');
    await page.click('#tx-learn-got');
    await page.waitForFunction(() => document.querySelector('#tx-learn-path [aria-current]').textContent === 'Left');
    check((await way()) === 'Right+ Left* Together Faster' && (await fallen()).left > 100 && (await fallen()).right === 0, `"Got it" goes on to the left hand (${await way()})`);
    await page.click('#tx-learn-got');
    await page.click('#tx-learn-got');
    check((await page.inputValue('#tx-learn-speed')) === '75', 'then both hands, slowly and faster');
    await page.click('#tx-learn-got');
    check((await way()) === 'Right* Left Together Faster Join' && (await page.$eval('#tx-learn-parts button', (e) => e.classList.contains('known'))), `and to the next part, which is joined with this one at the end (${await way()})`);
    const lines = () => page.$$eval('.score-known', (els) => `${els.length}, ${els.filter((e) => e.classList.contains('fresh')).length} new`);
    check((await lines()) === '4, 4 new', `the four bars are lit on the sheet (${await lines()})`);
    await seen(); // and then the page goes on
    await page.click('#tx-learn-path li:last-child button');
    check((await say()) === 'Bars 1 to 8. Press Start and play along.', 'joined: both parts');
    await page.click('#tx-learn-parts button');
    await page.click('.tx-learn-options summary');
    await page.click('label:has(#tx-learn-known)'); // as if nothing had been learned
    check((await page.locator('.score-known').count()) === 0, 'not learned after all: the gold line is gone');
    await page.click('.tx-learn-options summary');
    // Two bars of the left hand, round after round.
    await page.click('.tx-learn-options summary');
    await page.selectOption('#tx-learn-size', '2');
    await page.selectOption('#tx-learn-speed', '90');
    await pick('tx-learn-hand', 'left');
    await page.click('#tx-learn-play');
    await page.waitForFunction(() => document.querySelector('#tx-learn-say').textContent === 'Round 1, speed 90%', null, { timeout: MINUTE });
    await page.waitForSelector('#tx-learn-keys .key.on', { timeout: MINUTE });
    check((await lit()).every((k) => k.left), 'only the left hand plays');
    await seen();
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'learn-playing') });
    await page.waitForFunction(() => document.querySelector('#tx-learn-say').textContent === 'Round 2, speed 95%', null, { timeout: MINUTE });
    check(true, 'the next round follows, a little faster');
    await page.click('#tx-learn-play');
    check((await lit()).length === 0 && (await page.textContent('#tx-learn-play')) === 'Start', 'and it stops');
    check(!(await page.$eval('#tx-learn-more', (e) => e.open)), 'Start puts the settings away');
    await page.click('.tx-learn-options summary');
    // Key by key, with a digital piano.
    await pick('tx-learn-hand', 'both');
    await pick('tx-learn-how', 'steps');
    await page.click('#tx-learn-connect');
    await page.waitForFunction(() => document.querySelector('#tx-learn-connect').textContent === 'Piano connected');
    const first = (await lit()).map((k) => k.midi);
    check(first.length > 0 && /^Keys: [A-G]/.test(await say()), `it shows the keys and their names (${await say()})`);
    const before = await say();
    const wrong = [60, 61, 62].find((midi) => !first.includes(midi));
    await page.evaluate((m) => window.pressKey(m), wrong);
    check((await say()) === before && (await lit()).filter((k) => k.wrong).map((k) => k.midi).join() === String(wrong), 'a wrong key is shown, and it waits');
    for (const midi of first) await page.evaluate((m) => window.pressKey(m), midi);
    check((await say()) !== before, 'the right keys do');
    const after = await say();
    await page.click('#tx-learn-next');
    check((await say()) !== after || (await lit()).length > 0, 'without a digital piano a button goes on');
    await page.click('#language');
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0 && (await page.$$eval('#tx-learn .jz-seg, #tx-learn .jz-seg label', (els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1))) && /^Phím: /.test(await say()), `in Vietnamese, too (${await say()})`);
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'learn-vi') });
    await page.click('#tx-learn-parts button:nth-child(2)'); // with the longest way
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 640 });
      const cut = await page.$$eval('#tx-learn-path button, #tx-learn .btn, #tx-learn .jz-seg label, #tx-learn select', (els) => els.filter((e) => e.checkVisibility() && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth)).map((e) => e.textContent.trim().slice(0, 12)));
      check(cut.length === 0, `every button can be read at ${width} px${cut.length ? ` (${cut})` : ''}`);
      const long = await page.$eval('#tx-learn-ear-word', (el) => ['Nghe tôi đàn', 'Đang tải 100%', 'Chờ một chút', 'Listen to me', 'Loading 100%'].filter((word) => {
        el.textContent = word;
        return [...el.closest('.tx-learn-main').querySelectorAll('.btn')].some((e) => e.checkVisibility() && (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth || e.offsetHeight > 52));
      }));
      check(long.length === 0, `and whatever the microphone says${long.length ? ` (${long})` : ''}`);
    }
    await page.setViewportSize(usual);
    await page.click('#tx-learn-parts button');
    await page.click('#language');
    // What is learned.
    await page.click('label:has(#tx-learn-known)');
    check((await page.$$eval('#tx-learn-parts button', (els) => els.map((e) => e.classList.contains('known')).slice(0, 2).join())) === 'true,false' && (await page.getAttribute('#tx-learn-parts button:nth-child(2)', 'aria-current')) === 'true', 'a part that is learned is marked, and the next one begins');
    await page.click('#tx-learn-close');
    check((await page.isHidden('#tx-learn')) && (await page.isVisible('#tx-cmp-play')), 'the player is back');
    await page.reload();
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await example();
    check(/^[1-9]\d*% learned$/.test(await page.textContent('#tx-learn-share')) && (await page.getAttribute('#tx-learn-parts button:nth-child(1)', 'aria-current')) === 'true', `the next time it goes on where something is left to learn (${await page.textContent('#tx-learn-share')})`);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.click('#tx-learn-parts button:nth-child(3)');
    await page.waitForTimeout(1500); // the sheet is drawn anew for the wider window
    await seen();
    check(true, 'also after the window has changed');
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'learn-wide') });
  },

  /** The pocket ear, or a small file of it, never arrives: the first version stays and nothing says that more is coming. */
  async slowphone({ base, open, check }) {
    const song = async (page) => {
      await page.goto(`${base}/#transcribe`);
      await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
      await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
      await page.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    };
    const ended = async (page, text) => {
      await page.waitForFunction(() => document.querySelector('#transcribe').dataset.stage === 'done', null, { timeout: MINUTE });
      return (await page.textContent('#tx-song-ear')).startsWith(text) && await page.isHidden('#tx-status');
    };
    await Promise.all([/pocket-ear\/weights\.bin/, /pocket-ear\/judge\.json/].map(async (file) => {
      const phone = await open({ context: { ...devices['Pixel 7'] } });
      await phone.route(file, () => {}); // no answer, ever
      await song(phone);
      check(await ended(phone, 'First version.'), `a phone keeps the first version when ${file.source.split('/').at(-1).replaceAll('\\', '')} never comes`);
    }));
    // The full model says that it is no piano, and there is no pocket ear either.
    const page = await open({ model: true });
    await page.route(/pocket-ear\/weights\.bin/, (r) => r.fulfill({ status: 404, body: '' }));
    await page.route(/hear-worker\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: `onmessage = ({ data: { id, type } }) =>
      setTimeout(() => postMessage({ id, engine: 'webgl', done: type === 'ready' ? { seconds: 0.1 } : { notes: [{ midi: 100, start: 0, end: 1, amp: 0.5 }], seconds: 0.1 } }), 300);` }));
    await song(page);
    check(await ended(page, 'Heard as any instrument'), 'no piano and no pocket ear: the page says so and is done');
  },

  /** A phone whose graphics chip cannot run the full model: the good version first, and the exact one from its processor. */
  async phoneprocessor({ base, open, check, say }) {
    const phone = await open({ model: true, context: { ...devices['Pixel 7'] } });
    const workers = new Set();
    phone.on('worker', (w) => /hear-worker/.test(w.url()) && workers.add(w));
    await phone.goto(`${base}/#transcribe`);
    await phone.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await uploadPiano(phone);
    const ear = (name) => phone.waitForFunction((e) => document.querySelector('#tx-score-area').dataset.ear === e, name, { timeout: 2 * TIMEOUT });
    await ear('pocket');
    const began = Date.now();
    check(await phone.isVisible('#tx-score svg'), 'the good version is there first');
    await ear('close');
    say(`the exact one came ${Math.round((Date.now() - began) / 1000)} s later`);
    await phone.waitForFunction(() => document.querySelector('#tx-song-ear').textContent === 'Exact version.' && document.querySelector('#tx-status').hidden, null, { timeout: TIMEOUT });
    const heard = await phone.$$eval('#tx-chart .chart-chord', (els) => els.map((e) => e.dataset.symbol).join(' '));
    check(/^Dm9 G(7|9|13) Cmaj9$/.test(heard), `then the exact one, with the right chords (${heard})`);
    check(workers.size === 1, 'one worker: a phone has no room for helpers');
  },

  /** While the site listens one sees the song and the notes in it; what moves, moves once and for a reason, and not for those who want it calm. */
  async listening({ base, open, check, say }) {
    const watch = async (page) => {
      await page.goto(`${base}/#transcribe`);
      await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
      check(await page.isHidden('#tx-listening'), 'nothing to see before there is a song');
      await page.evaluate(() => {
        window.written = 0;
        document.querySelector('#tx-score').addEventListener('animationstart', (e) => e.animationName === 'write' && window.written++);
      });
      await lookAtListening(page);
      await uploadPiano(page);
      await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: MINUTE });
      return page.evaluate(() => window.seen);
    };
    const page = await open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined } });
    const seen = await watch(page);
    const most = (of) => Math.max(0, ...seen.map((x) => x[of]));
    say(`${seen.length} looks: ${most('brass')} points of sound, ${most('blue')} of the right hand, ${most('violet')} of the left`);
    check(most('brass') > 200, 'the sound of the song is seen');
    check(most('blue') > 30 && most('violet') > 30, 'and the notes of both hands in it');
    check(seen.every((x) => !x.bar), 'no second bar for the same thing');
    check(await page.isHidden('#tx-listening'), 'the sheet takes its place');
    await page.waitForFunction(() => window.written && !document.querySelector('#tx-score').dataset.fresh);
    const lines = await page.$$eval('#tx-score svg', (els) => els.length);
    await page.click('.jz-seg label:has([value="easy"])');
    await page.waitForTimeout(700);
    check((await page.evaluate(() => window.written)) === lines, 'the sheet is written once, not at every change');
    // Tabs: from the side where they lie, and nothing afterwards.
    await page.evaluate(() => {
      window.ways = [];
      const main = document.querySelector('main');
      new MutationObserver(() => main.dataset.from && window.ways.push(`${main.dataset.from} ${document.documentElement.scrollWidth - innerWidth}`)).observe(main, { attributeFilter: ['data-from'] });
    });
    const way = () => page.waitForFunction(() => window.ways.shift()).then((x) => x.jsonValue());
    await page.evaluate(() => { location.hash = '#band'; });
    check((await way()) === 'right 0', 'Band comes from the right, and makes the page no wider');
    await page.waitForFunction(() => !document.querySelector('main').dataset.from);
    await page.evaluate(() => { location.hash = '#chords'; });
    check((await way()) === 'left 0', 'Chords from the left');
    // Calm.
    const calm = await open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined, reducedMotion: 'reduce' } });
    await watch(calm);
    await calm.evaluate(() => { location.hash = '#band'; });
    await calm.waitForSelector('#band:not([hidden])');
    check((await calm.evaluate(() => document.getAnimations().filter((x) => x.playState === 'running').length + window.written)) === 0, 'nothing moves for those who want it calm');
  },

  /** Voices go from chord to chord, keys go down when they are heard, and the time runs through the bar; and nothing of it for those who want it calm. */
  async voices({ base, open, check }) {
    const count = (page) => page.evaluate(() => {
      window.glides = 0;
      new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) if (n.classList?.contains('kb-glide') || n.querySelector?.('.kb-glide')) window.glides += 1; }).observe(document.body, { childList: true, subtree: true });
    });
    const moving = (page, q) => page.evaluate((sel) => document.getAnimations().filter((x) => x.effect.target.matches?.(sel)).length, q);
    const page = await open();
    await page.goto(`${base}/#jazzier`);
    await page.waitForSelector('.jz-chord');
    await page.click('.jz-chord >> nth=2');
    await count(page);
    await page.click('.jz-choices .btn[aria-pressed="false"] >> nth=0');
    await page.waitForFunction(() => window.glides > 0);
    check(true, 'another choice: the voices go there');
    await page.waitForFunction(() => !document.querySelector('.kb-glide'));
    check((await page.locator('#jz-kb .key.on').count()) > 2, 'and the keys are lit when they have arrived');
    await page.click('.jz-choices .btn[aria-pressed="true"]');
    check((await moving(page, '.key')) > 0, 'the keys go down when they are heard');
    await page.goto(`${base}/#band`);
    await page.waitForSelector('.bd-bar');
    await page.uncheck('#bd-count');
    await page.click('#bd-play');
    await page.waitForSelector('.bd-bar.sounding', { timeout: TIMEOUT });
    const run = await page.$eval('.bd-bar.sounding', (el) => [getComputedStyle(el, '::after').animationName, parseFloat(getComputedStyle(el, '::after').animationDuration)]);
    check(run[0] === 'run' && Math.abs(run[1] - (4 * 60) / 140) < 0.02, `the time runs through the bar, as long as it lasts (${run[1].toFixed(2)} s)`);
    await page.click('#bd-play');
    const calm = await open({ context: { reducedMotion: 'reduce' } });
    await calm.goto(`${base}/#jazzier`);
    await calm.waitForSelector('.jz-chord');
    await count(calm);
    await calm.click('.jz-chord >> nth=2');
    await calm.click('.jz-choices .btn[aria-pressed="false"] >> nth=0');
    check((await calm.evaluate(() => window.glides)) === 0 && (await moving(calm, '.key')) === 0, 'calm: the keys light up and nothing moves');
    // Computers at schools often ask for less movement for everyone. The falling notes glide all the same: one plays along with them.
    const pc = await open({ context: { reducedMotion: 'reduce', viewport: { width: 1366, height: 768 } }, args: ['--autoplay-policy=no-user-gesture-required'] });
    await pc.goto(`${base}/#transcribe`);
    await pc.waitForSelector('#transcribe[data-ready="true"]');
    await pc.click('#tx-example');
    await pc.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    await pc.click('#tx-learn-open');
    await pc.click('#tx-learn-play');
    await pc.waitForFunction(() => /^Round/.test(document.querySelector('#tx-learn-say').textContent), null, { timeout: TIMEOUT });
    await pc.waitForSelector('#tx-learn-keys .key.on', { timeout: TIMEOUT }); // the sounds are there, and it plays
    const pictures = await pc.evaluate(async () => {
      const all = new Set();
      for (let i = 0; i < 12; i++) {
        all.add(document.querySelector('canvas.fall').toDataURL());
        await new Promise((r) => setTimeout(r, 90));
      }
      return all.size;
    });
    check(pictures >= 8, `where less movement is asked for, the notes still glide (${pictures} different pictures in a second)`);
    await pc.click('#tx-learn-play');
    check((await pc.isVisible('#motion-switch')) && (await page.isHidden('#motion')), 'there, and only there, is a switch for the rest');
    await pc.click('#motion-switch');
    await pc.reload();
    await pc.waitForSelector('#transcribe[data-ready="true"]');
    check(!(await pc.evaluate(() => document.documentElement.hasAttribute('data-calm'))) && (await pc.textContent('#motion-switch')) === 'Turn animations off', 'switched on: it stays on');
    // Light or dark
    const wears = (p) => p.evaluate(() => [document.documentElement.dataset.theme ?? 'dark', document.querySelector('meta[name="theme-color"]').content, getComputedStyle(document.body).color].join());
    const dark = await wears(pc);
    await pc.click('#theme');
    await pc.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    const light = await wears(pc);
    check(dark.startsWith('dark,#08070b') && light.startsWith('light,#e9e8ee') && (await pc.getAttribute('#theme', 'aria-checked')) === 'false', `the switch makes it light (${light})`);
    await pc.route('**/src/main.js', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await pc.reload();
    check((await wears(pc)) === light, 'it stays light, and is so before the program has even begun');
    await pc.unroute('**/src/main.js');
    await pc.emulateMedia({ media: 'print' });
    check((await pc.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(255, 255, 255)', 'on paper it is white');
    await pc.emulateMedia({ media: null });
    await pc.reload();
    await pc.waitForSelector('#transcribe[data-ready="true"]');
    await pc.click('#theme');
    await pc.waitForFunction(() => !document.documentElement.dataset.theme);
    check((await wears(pc)) === dark, 'and dark again');
    // Whoever turned animations on sees the eclipse, and it clears up after itself.
    await pc.waitForFunction(() => !document.querySelector('.eclipse'), null, { timeout: TIMEOUT });
    const box = await pc.locator('#theme').boundingBox();
    const push = async (by) => {
      await pc.mouse.move(box.x + box.width - 16, box.y + 22);
      await pc.mouse.down();
      await pc.mouse.move(box.x + box.width - 16 - by, box.y + 22, { steps: 6 });
      const sky = await pc.locator('.eclipse').count();
      await pc.mouse.up();
      await pc.waitForFunction(() => !document.querySelector('.eclipse'), null, { timeout: TIMEOUT });
      return sky;
    };
    check((await push(8)) === 1 && (await wears(pc)) === dark, 'the moon pushed a little: it goes back, and nothing has changed');
    await push(25);
    check((await wears(pc)) === light, 'pushed over: light');
    await pc.focus('#theme');
    await pc.keyboard.press('Space');
    await pc.waitForFunction(() => document.querySelector('#theme').getAttribute('aria-checked') === 'true');
    check((await wears(pc)) === dark, 'and with the keyboard dark');
  },

  /** Key by key with the microphone: a piano plays into it, right and wrong keys, and the page goes on by itself. */
  async byear({ base, open, check, say }) {
    const page = await open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined }, args: ['--autoplay-policy=no-user-gesture-required'] });
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        if (window.noMicrophone) throw new DOMException('no', 'NotAllowedError');
        const { createMix, loadSounds, strike } = await import('/src/band/player.js');
        const ctx = new AudioContext();
        const room = ctx.createMediaStreamDestination();
        const hiss = ctx.createBufferSource(); // no room is silent
        hiss.buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        hiss.buffer.getChannelData(0).forEach((_, i, all) => (all[i] = (Math.random() - 0.5) * 0.002));
        hiss.loop = true;
        hiss.connect(room);
        hiss.start();
        const piano = await loadSounds(ctx, 'piano');
        const mix = createMix(new Proxy(ctx, { get: (c, k) => (k === 'destination' ? room : typeof c[k] === 'function' ? c[k].bind(c) : c[k]) }));
        window.playKeys = (midis) => midis.forEach((midi) => strike(ctx, mix, piano, { id: 'piano', midi, amp: 0.6 }, ctx.currentTime + 0.02, 0.7));
        window.stillOpen = () => room.stream.getAudioTracks().some((t) => t.readyState === 'live');
        return room.stream;
      };
    });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await page.click('#tx-example');
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    await page.click('#tx-learn-bar');
    check(await page.isHidden('#tx-learn-ear'), 'while the page plays it does not listen');
    await page.click('#tx-learn label:has([value="steps"])');
    const said = () => page.textContent('#tx-learn-say');
    check((await said()) === 'Keys: F\u266F5', `the first key (${await said()})`);
    await page.click('#tx-learn-ear');
    await page.waitForSelector('#tx-learn-ear[data-state="on"]', { timeout: MINUTE });
    check((await page.innerText('#tx-learn-ear')).trim() === 'Listening', 'the microphone is on, and the page says so');
    const inks = () => page.evaluate(() => ['#tx-learn-ear', '#tx-learn-parts [aria-current]'].map((q) => getComputedStyle(document.querySelector(q)).color).join(' / '));
    await page.waitForFunction(() => document.querySelector('#tx-learn-ear').getAnimations().length === 0);
    check(new Set((await inks()).split(' / ')).size === 1, `and it can be read: dark on the ivory key, like the chosen part (${await inks()})`);
    const press = async (midis, wait = 1200) => {
      const began = Date.now();
      const before = await said();
      await page.evaluate((m) => window.playKeys(m), midis);
      await page.waitForFunction((b) => document.querySelector('#tx-learn-say').textContent !== b, before, { timeout: wait * SLOW }).catch(() => {});
      return Date.now() - began;
    };
    await page.waitForTimeout(400);
    const took = await press([78], 5000);
    check((await said()) === 'Keys: E5', `the right key was heard, and it goes on (${await said()})`);
    say(`after ${took} ms`);
    await press([75], 2500);
    check((await said()) === 'Keys: E5', 'a wrong key next to it does not');
    const names = [];
    for (const midi of [76, 74, 73, 71]) {
      await page.waitForTimeout(500);
      await press([midi], 5000);
      names.push((await said()).replace('Keys: ', ''));
    }
    check(names.join(' ') === 'D5 C\u266F5 B4 A4', `key after key, spelled as in D major (${names.join(' ')})`);
    // Both hands: a chord.
    await page.click('#tx-learn-path li:nth-child(3) button');
    const chord = await page.$$eval('#tx-learn-keys .key.on', (els) => els.map((e) => Number(e.dataset.midi)));
    await page.waitForTimeout(600);
    await press(chord.slice(0, 1), 2000);
    const half = await page.$$eval('#tx-learn-keys .key.on', (els) => els.map((e) => `${e.dataset.midi}:${e.style.getPropertyValue('--amp')}`).join(' '));
    check(chord.length === 2 && half === `${chord[0]}:0.35 ${chord[1]}:1.00`, `one key of two: it shows which one is missing (${chord}: ${half}, ${await said()})`);
    const first = await said();
    await page.waitForTimeout(400);
    await press(chord.slice(1), 5000);
    check((await said()) !== first, 'and goes on when that one comes');
    // Its own piano is not somebody playing.
    const own = await said();
    await page.click('#tx-learn-next');
    check((await said()) !== own, 'the button still goes on');
    await page.click('#tx-learn label:has([value="play"])');
    check(!(await page.evaluate(() => window.stillOpen())), 'the microphone is off as soon as the page plays');
    await page.click('#tx-learn label:has([value="steps"])');
    await page.evaluate(() => (window.noMicrophone = true));
    await page.click('#tx-learn-ear');
    await page.waitForFunction(() => /microphone is blocked/.test(document.querySelector('#tx-learn-say').textContent));
    check((await page.getAttribute('#tx-learn-ear', 'data-state')) === 'off', 'a blocked microphone is said, and nothing hangs');
  },

  /** The page itself: the sheet comes soon, the keys lie under the thumb, and nothing sticks out, in both languages. */
  // The menu: a lid that comes down from the name at the top left
  async lid({ base, open, check }) {
    const phone = await open({ context: { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } });
    await phone.goto(`${base}/#ear`);
    await phone.waitForSelector('#ear[data-ready="true"]', { timeout: MINUTE });
    const state = (page) => page.evaluate(() => {
      const lid = document.querySelector('#lid');
      const move = lid.querySelector('.lid-move').getBoundingClientRect();
      return { open: lid.open, way: lid.open ? Math.round(100 * (1 + move.top / innerHeight)) : 0, hash: location.hash, shown: [...document.querySelectorAll('main > section:not([hidden])')].map((s) => s.id).join(), here: [...lid.querySelectorAll('[aria-current]')].map((a) => a.hash).join() };
    });
    const down = (page) => page.waitForFunction(() => document.querySelector('#lid').open && document.querySelector('.lid-move').getBoundingClientRect().top > -1, null, { timeout: MINUTE });
    const gone = (page) => page.waitForFunction(() => !document.querySelector('#lid').open, null, { timeout: MINUTE });
    // It has to look like something to press, not like a title with a mark
    const key = await phone.evaluate(() => { const el = document.querySelector('#menu'); const r = el.getBoundingClientRect(); return { felt: getComputedStyle(el).backgroundImage.includes('felt.png'), strings: parseFloat(getComputedStyle(el, '::after').width), wide: Math.round(r.width), high: Math.round(r.height) }; });
    check(key.felt && key.strings >= 13 && key.wide >= 100 && key.high >= 42, `the menu is a key of felt with strings (${JSON.stringify(key)})`);
    await phone.tap('#menu');
    await down(phone);
    const first = await state(phone);
    check(first.here === '#ear', `the page one is on is marked in the menu (${first.here})`);
    const seen = await phone.evaluate(() => {
      const names = [...document.querySelectorAll('.name')].map((n) => n.getBoundingClientRect());
      const box = document.querySelector('.lid-in');
      return { moved: Math.hypot(names[0].left - names[1].left, names[0].top - names[1].top), rows: [...document.querySelectorAll('.lid-list a')].map((a) => { const r = a.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight ? Math.round(r.height) : 0; }), wide: box.scrollWidth - box.clientWidth };
    });
    check(seen.moved < 1.5, `the name stays where it was while the lid comes down (${seen.moved.toFixed(1)} px)`);
    check(seen.rows.length === 6 && seen.rows.every((h) => h >= 44), `all six pages are in sight and big enough for a finger (${seen.rows})`);
    check(seen.wide === 0, 'nothing sticks out at the side');
    await phone.screenshot({ path: SCREENSHOT.replace('.png', '-lid.png') });
    await phone.tap('.lid-list a[href="#chords"]');
    await gone(phone);
    const other = await state(phone);
    check(other.shown === 'chords' && other.hash === '#chords', `a line of the menu opens its page (${other.shown})`);
    check(await phone.evaluate(() => document.activeElement.id === 'ci-heading' && scrollY === 0), 'the new page starts at its heading');
    await phone.tap('#menu');
    await down(phone);
    await phone.tap('.lid-list a[href="#chords"]');
    await gone(phone);
    check((await state(phone)).shown === 'chords', 'the page one is on already is just uncovered again');
    await phone.context().close();

    const pc = await open({ context: { viewport: { width: 1280, height: 720 } } });
    await pc.goto(base);
    await pc.waitForSelector('#transcribe[data-ready="true"]', { timeout: MINUTE });
    await pc.focus('#menu');
    await pc.keyboard.press('Enter');
    await down(pc);
    await pc.keyboard.press('Escape');
    await gone(pc);
    check(await pc.evaluate(() => document.activeElement.id === 'menu'), 'Escape lifts the lid, and the keyboard is back at the name');
    // Held still half way, then pressed again: it turns round there and does not jump
    await pc.click('#menu');
    await pc.waitForFunction(() => document.querySelector('.lid-move').getAnimations().length > 0, null, { timeout: MINUTE });
    const turned = await pc.evaluate(() => {
      const move = document.querySelector('.lid-move');
      for (const el of document.querySelectorAll('.lid-move, .lid-in, .lid-dim, .lid-top')) for (const a of el.getAnimations()) { a.pause(); a.currentTime = 250; }
      const before = move.getBoundingClientRect().top;
      document.querySelector('.lid-top .btn').click();
      return { before, after: move.getBoundingClientRect().top };
    });
    check(turned.before < -50 && turned.before > -670 && Math.abs(turned.after - turned.before) < 3, `pressed half way it turns round where it is (${turned.before.toFixed(0)}, ${turned.after.toFixed(0)})`);
    await gone(pc);
    check((await state(pc)).shown === 'transcribe', 'and the page is as it was');
    await pc.click('#menu');
    await down(pc);
    await pc.evaluate(() => { location.hash = '#band'; }); // as with the browser's own Back
    await gone(pc);
    check((await state(pc)).shown === 'band', 'a page that comes from elsewhere is uncovered too');
    await pc.context().close();

    const calm = await open({ context: { viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' } });
    await calm.goto(base);
    await calm.waitForSelector('#transcribe[data-ready="true"]', { timeout: MINUTE });
    const still = await calm.evaluate(() => {
      document.querySelector('#menu').click();
      const lid = document.querySelector('#lid');
      return { top: lid.querySelector('.lid-move').getBoundingClientRect().top, seen: getComputedStyle(lid.querySelector('.lid-top')).opacity, moving: lid.getAnimations({ subtree: true }).length };
    });
    check(still.top === 0 && still.seen === '1' && still.moving === 0, `with less movement the menu is simply there (${JSON.stringify(still)})`);
    await calm.click('.lid-top .btn');
    await gone(calm);
    await calm.context().close();
  },

  async keys({ base, open, check }) {
    const phone = await open({ context: { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } });
    await phone.goto(`${base}/#transcribe`);
    await phone.waitForSelector('#transcribe[data-ready="true"]', { timeout: MINUTE });
    const touchscreen = await phone.context().newCDPSession(phone);
    const touch = (type, touchPoints = []) => touchscreen.send('Input.dispatchTouchEvent', { type, touchPoints });
    const at = (midi, id = 0) => phone.$eval(`#keys-below [data-midi="${midi}"]`, (k, i) => { const r = k.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.8, id: i }; }, id);
    const lit = () => phone.$$eval('#keys-below .key.on', (keys) => keys.map((k) => k.dataset.midi).join());
    const far = () => phone.$eval('#keys-below', (e) => e.classList.contains('far'));
    const name = () => phone.$eval('.keys-name', (e) => (e.classList.contains('on') ? e.textContent : ''));

    // Fingers.
    const wide = await phone.$eval('#keys-below [data-midi="60"]', (k) => k.getBoundingClientRect().width);
    check(wide >= 24, `a white key is as wide as a finger needs (${Math.round(wide)} px)`);
    const chord = await Promise.all([60, 64, 67, 71].map(at));
    for (let n = 1; n <= chord.length; n++) await touch('touchStart', chord.slice(0, n));
    await phone.waitForFunction(() => document.querySelectorAll('#keys-below .key.on').length === 4);
    check((await lit()) === '60,64,67,71' && (await name()) === 'Cmaj7', `four fingers on it, and it says what they play (${await lit()}: ${await name()})`);
    await phone.screenshot({ path: SCREENSHOT.replace('transcribe', 'keys') });
    await touch('touchEnd');
    await phone.waitForFunction(() => !document.querySelector('#keys-below .key.on'));
    const from = await at(48);
    await touch('touchStart', [from]);
    const heard = new Set();
    for (let x = from.x; x < from.x + 110; x += 9) {
      await touch('touchMove', [{ ...from, x }]);
      heard.add(await lit());
    }
    await touch('touchEnd');
    check([...heard].join(' ').startsWith('48 50 52') && !(await name()), `a finger that slides plays every key on its way, and that is no chord (${[...heard].join(' ')})`);
    check((await phone.evaluate(() => scrollY + scrollX)) === 0, 'and the page stays where it is');

    // What the site plays.
    await phone.evaluate(() => { location.hash = '#chords'; });
    await phone.tap('#ci-options .ci-hear');
    await phone.waitForFunction(() => document.querySelectorAll('#keys-below .key.on').length > 2);
    const [same, all] = await phone.evaluate(() => [[...document.querySelectorAll('#keys-below .key.on')].map((k) => k.dataset.midi).join() === [...document.querySelectorAll('#ci-kb .key.on')].map((k) => k.dataset.midi).join(), document.querySelector('#keys-below').clientWidth]);
    check(same && all <= 390, 'a voicing lights the same keys as the keyboard of its page');
    await phone.waitForFunction(() => { const ends = [...document.querySelectorAll('#keys-below .key.on')].map((k) => k.getBoundingClientRect()); return !ends.length || ends.every((r) => r.left >= 0 && r.right <= innerWidth); });
    check(await far(), 'and the row steps back until all of them are in sight');
    await phone.waitForFunction(() => !document.querySelector('#keys-below').classList.contains('far') && !document.querySelector('#keys-below .key.on'), null, { timeout: MINUTE });
    check(true, 'afterwards it comes near again');

    // Ear training asks: no key may answer.
    await phone.evaluate(() => { location.hash = '#ear'; });
    await phone.tap('#ear-play');
    const told = await phone.evaluate(async () => { let n = 0; for (let i = 0; i < 20; i++) { n += document.querySelectorAll('#keys-below .key.on').length; await new Promise((done) => setTimeout(done, 80)); } return n; });
    check(told === 0, 'a question of the ear training is not answered by the keys');

    // On its side, a phone with a song open keeps its little height for the sheet.
    await phone.evaluate(() => { location.hash = '#transcribe'; });
    await phone.tap('#tx-example');
    await phone.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: MINUTE });
    check(await phone.isVisible('#keys-below'), 'with a song open the keys are there');
    await phone.setViewportSize({ width: 780, height: 360 });
    await phone.waitForFunction(() => document.querySelector('#tx-compare').offsetHeight < 80 && !document.querySelector('#keys-below').offsetHeight);
    check(true, 'a phone on its side: the player is one row, and the sheet has the room of the keys');

    // With a mouse and room for the tabs there is no such row.
    const computer = await open({ context: { viewport: { width: 1280, height: 800 } } });
    await computer.goto(`${base}/#chords`);
    await computer.waitForSelector('#chords[data-ready="true"]', { timeout: MINUTE });
    check(await computer.isHidden('#keys-below') && await computer.isVisible('.tabs'), 'a computer keeps the five names at the top');
  },

  async layout({ base, open, check }) {
    // Another page shows this one inside itself: there is nothing in it to press.
    const other = await open();
    await other.route('**/other.html', (r) => r.fulfill({ contentType: 'text/html', body: `<iframe src="${base}/" width="900" height="700"></iframe>` }));
    await other.goto(`${base}/other.html`);
    const inside = other.frameLocator('iframe');
    await inside.locator('#transcribe[data-ready="true"]').waitFor({ state: 'attached' });
    check(!(await inside.locator('#tx-choose, .tx-choose-main').first().isVisible()), 'inside another page nothing can be seen or pressed');
    // Opening the page: nothing that comes later pushes away what is there, and the files are asked for all at once.
    const fresh = await open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined } });
    await fresh.addInitScript(() => {
      window.pushed = [];
      new PerformanceObserver((list) => list.getEntries().forEach((e) => e.hadRecentInput || window.pushed.push([e.value, ...e.sources.map((x) => x.node?.id || x.node?.nodeName)]))).observe({ type: 'layout-shift', buffered: true });
    });
    await fresh.goto(`${base}/`);
    await fresh.waitForSelector('#transcribe[data-ready="true"]');
    await fresh.evaluate(() => document.fonts.ready);
    await fresh.waitForTimeout(600);
    const pushed = await fresh.evaluate(() => window.pushed);
    const shift = pushed.reduce((sum, [value]) => sum + value, 0);
    check(shift < 0.02, `nothing is pushed away while the page opens (${shift.toFixed(3)} ${pushed.map((x) => x.slice(1))})`); // it was 0.112
    check((await fresh.locator('link[rel="modulepreload"]').count()) > 100, 'and the browser knows from the start which files it needs');
    const song = async (page) => {
      await page.goto(`${base}/#transcribe`);
      await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
      await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
      await page.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
      await page.waitForFunction(() => /version/.test(document.querySelector('#tx-song-ear').textContent), null, { timeout: TIMEOUT });
      await page.evaluate(() => scrollTo(0, 0));
    };
    const paper = (page) => page.$eval('#tx-score', (el) => Math.round(el.getBoundingClientRect().top + scrollY));
    /** What is wider than the screen, or hangs over the edge of the card it belongs to. */
    const outside = (page) => page.evaluate((wide) => [...document.querySelectorAll('main *, header *')].filter((el) => {
      if (!el.checkVisibility() || el.closest('.kb-wrap, .tx-chart-wrap, .tx-score-paper, .ci-line, .jz-choices .btn, .tx-learn-parts, .ledge, .visually-hidden, svg')) return false;
      const r = el.getBoundingClientRect();
      const card = el.parentElement.closest('.card, .tx-tools, .tx-compare')?.getBoundingClientRect();
      return r.width > 1 && (r.right > wide + 1 || r.left < -1 || (card && r.right > card.right + 1));
    }).map((el) => el.id || el.className || el.textContent.slice(0, 20)).slice(0, 5), page.viewportSize().width);
    const [phone, computer] = await Promise.all([open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined } }), open({ context: { viewport: { width: 1366, height: 768 } } })]);
    await Promise.all([song(phone), song(computer)]);
    check((await paper(computer)) < 680, `the sheet begins on the first screen of a computer (${await paper(computer)})`);
    check((await paper(phone)) < 660, `and soon on a phone (${await paper(phone)})`);
    for (const [name, page] of [['computer', computer], ['phone', phone]]) {
      const at = await page.evaluate(() => ['#tx-chart-wrap', '#tx-score'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().top)));
      check(at[0] < at[1] && at[0] < page.viewportSize().height / 2 + 60, `${name}: the chords stand above the sheet (${at})`);
      const usual = page.viewportSize();
      await page.setViewportSize({ width: usual.width, height: 420 }); // the song is short: a low window, so that there is something to scroll
      await page.waitForTimeout(200);
      const stays = await page.evaluate(async () => {
        scrollTo(0, document.querySelector('#tx-score').getBoundingClientRect().top + scrollY + 60);
        await new Promise((done) => setTimeout(done, 200));
        const r = document.querySelector('#tx-chart .chart-chord').getBoundingClientRect();
        return { sheet: Math.round(document.querySelector('#tx-score').getBoundingClientRect().top), chords: Math.round(r.top), onTop: Boolean(document.elementFromPoint(r.left + 20, r.top + 20)?.closest('#tx-chart')) };
      });
      check(stays.sheet < 0 && stays.chords >= 0 && stays.chords < 30 && stays.onTop, `${name}: and stay there while the sheet moves on (${JSON.stringify(stays)})`);
      await page.setViewportSize(usual);
      await page.evaluate(() => scrollTo(0, 0));
    }
    const thumb = await phone.evaluate(() => {
      const [keys, player] = ['#keys-below', '#tx-compare'].map((q) => document.querySelector(q).getBoundingClientRect());
      return { tabs: document.querySelector('.tabs').offsetWidth, bottom: Math.round(innerHeight - keys.bottom), gap: Math.round(keys.top - player.bottom), high: Math.round(innerHeight - player.top) };
    });
    check(thumb.tabs === 0 && thumb.bottom === 0 && Math.abs(thumb.gap) <= 1 && thumb.high < 170, `the keys lie under the thumb in place of the tabs, and the player stands on them (${JSON.stringify(thumb)})`);
    await Promise.all([openTools(phone), openTools(computer)]);
    check(await phone.isVisible('#tx-ideas') && await phone.isVisible('#tx-dl-midi') && await computer.isVisible('#tx-print'), 'all tools are one tap away');
    for (const language of ['English', 'Vietnamese']) {
      if (language === 'Vietnamese') await Promise.all([phone, computer].map((p) => p.click('#language')));
      check((await outside(computer)).length === 0, `${language}, computer: nothing sticks out (${await outside(computer)})`);
      const usual = computer.viewportSize();
      for (const width of [744, 768, 820, 1024]) {
        await computer.setViewportSize({ width, height: 900 });
        const high = await computer.evaluate(() => document.querySelector('.site-header').offsetHeight);
        check(high < 90 && (await outside(computer)).length === 0, `${language}, tablet of ${width} px: the upper edge is one line (${high} px high)`);
        const free = await computer.evaluate(() => {
          const [player, keys] = ['#tx-compare', '#keys-below'].map((q) => document.querySelector(q).getBoundingClientRect());
          return !keys.height || player.bottom <= keys.top;
        });
        check(free, `${language}, tablet of ${width} px: the player is not behind the keys`);
      }
      await computer.setViewportSize(usual);
      for (const width of [430, 390, 360, 320]) {
        await phone.setViewportSize({ width, height: 664 });
        for (const tab of ['transcribe', 'chords', 'jazzier', 'band', 'ear']) {
          await phone.evaluate((t) => { location.hash = `#${t}`; }, tab); // as the menu does, see the part lid
          await phone.waitForFunction((t) => !document.getElementById(t).hidden && !document.querySelector('main').dataset.from, tab); // it comes from the side
          await phone.waitForSelector(`#${tab}:not([hidden])`);
          const bad = await outside(phone);
          check(bad.length === 0, `${language}, ${width} px, ${tab}: nothing sticks out${bad.length ? ` (${bad})` : ''}`);
          const high = await phone.evaluate(() => document.querySelector('.site-header').offsetHeight);
          check(high < 80, `${language}, ${width} px: name, login and language on one line (${high} px high)`);
        }
      }
    }
    await phone.evaluate(() => { location.hash = '#transcribe'; });
    await phone.tap('#tx-learn-bar');
    check(await phone.isHidden('#keys-below') && await phone.isVisible('#tx-learn-play'), 'learning has the whole lower edge for itself');
    await phone.evaluate(() => (location.hash = '#ear'));
    await phone.waitForSelector('#keys-below', { state: 'visible' });
    check(true, 'and on another page the tabs are there again');
  },

  /** Somebody sings to the piano, and only the small ears can listen: they get the recording without the voice. */
  async singing({ base, open, check }) {
    const song = async (file, before = async () => {}, { model = false, ear = 'pocket' } = {}) => {
      const page = await open({ model, context: { ...devices['Pixel 7'] } });
      const parts = new Set();
      page.context().on('request', (r) => { const part = /vendor\/(voice-model|parts\/\w+)\/weights\.bin/.exec(r.url()); if (part) parts.add(part[1]); });
      await before(page);
      await page.goto(`${base}/#transcribe`);
      await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
      await page.evaluate(() => {
        window.said = new Set();
        const status = document.querySelector('#tx-status-text');
        new MutationObserver(() => window.said.add(status.textContent.replace(/ \d+%$/, ''))).observe(status, { childList: true, characterData: true, subtree: true });
      });
      await lookAtListening(page);
      await page.setInputFiles('#tx-file', join(FIXTURES, file));
      await page.waitForFunction((e) => document.querySelector('#transcribe').dataset.stage === 'done' && document.querySelector('#tx-score-area').dataset.ear === e && document.querySelector('#tx-status').hidden, ear, { timeout: TIMEOUT });
      const xml = await page.$eval('#tx-dl-xml', async (link) => (await fetch(link.href)).text());
      return {
        ear: await page.textContent('#tx-song-ear'),
        chords: await page.$$eval('#tx-chart .chart-chord', (els) => els.map((e) => e.dataset.symbol).join(' ')),
        strikes: (xml.match(/<note>(?:(?!<\/note>).)*<pitch>(?:(?!<\/note>).)*/gs) ?? []).filter((x) => !x.includes('<tie type="stop"')).length,
        out: await page.evaluate(() => window.said.has('Taking the singing out')),
        again: await page.evaluate(() => window.said.has('Listening once more without the singing')),
        // The most notes in the picture while something was said; not the first look, it may still show what was before.
        seen: Object.fromEntries(await page.evaluate(() => ['Finding notes', 'Taking the singing out', 'Listening once more'].map((said) => [said, window.seen.filter((x) => x.text.startsWith(said)).slice(1).map((x) => x.blue + x.violet)]))),
        parts: [...parts].sort().join(' '),
        page,
      };
    };
    // A stand-in for the full piano model: the first time it writes some of the singing down as well.
    // It cannot take the voice out on its graphics chip: the worker of the small ears does that.
    const twice = (page) => page.route(/hear-worker\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: `let round = 0;
      const chords = [[38, 53, 57, 60, 64, 76], [43, 53, 59, 64, 69, 74], [36, 52, 55, 59, 62, 76]];
      const piano = Array.from({ length: 6 }, (_, i) => chords[i % 3].map((midi) => ({ midi, start: 2 * i, end: 2 * i + 1.9, amp: 0.6 }))).flat();
      const sung = [69, 71, 72, 69, 67, 65].map((midi, i) => ({ midi, start: 0.55 + 0.7 * i, end: 0.6 + 0.7 * i, amp: 0.4 }));
      const both = [...piano, ...sung].sort((a, b) => a.start - b.start);
      onmessage = ({ data: { id, type } }) => setTimeout(() => type === 'listen' && postMessage({ id, progress: 0.5 }), 50) && setTimeout(() => postMessage(['part', 'separate'].includes(type) ? { id, error: 'not here' } : { id, engine: 'webgpu', done: type === 'listen' ? { notes: ++round === 1 ? both : piano, pedal: [], seconds: 0.1 } : { seconds: 0.1 } }), 100);` }));
    const [without, played, failed] = await Promise.all([
      song('sung.wav'),
      song('ii-v-i.wav'),
      song('sung.wav', (page) => page.route(/voice-model\/weights\.bin/, (r) => r.fulfill({ status: 404, body: '' }))),
    ]);
    const exact = await song('sung.wav', twice, { model: true, ear: 'close' }); // by itself: five networks run on the processor here
    check(without.out && without.ear.startsWith('Good version without the singing.'), `the voice is taken out (${without.ear})`);
    const looks = without.seen['Taking the singing out'];
    check(looks.length > 0 && looks.every((n) => n === 0), `while the voice is taken out no note is in the picture (${looks.length} looks, at most ${Math.max(0, ...looks)} points)`);
    check(Math.max(0, ...without.seen['Finding notes']) > 30, `and then the piano's (${Math.max(0, ...without.seen['Finding notes'])} points)`);
    check(without.chords.startsWith('Dm9 G13 Cmaj9'), `the chords are right (${without.chords})`);
    check(without.strikes >= 30 && without.strikes <= 48, `${without.strikes} notes on the sheet; the piano plays 36`);
    check(without.parts === 'parts/rest voice-model', `the small ears listen to it twice, without the voice and without the band (${without.parts})`);
    check(exact.parts.startsWith('parts/bass parts/drums parts/rest parts/voice') && !played.parts, `the full model gets the cleanest sound, and nothing is loaded for a piano alone (${exact.parts})`);
    check(exact.out && exact.again && exact.ear === 'Exact version of the piano. The singing is not on the sheet.', `the full model listens once more without the voice (${exact.ear})`);
    // 36 notes of the piano, less the A4 of the second G13 at 8 s: the singer sings that A4 at the same moment, see make-fixture.mjs.
    check(exact.strikes === 35, `and nothing that the singer sings is on the sheet (${exact.strikes} notes)`);
    check(!played.out && played.ear.startsWith('Good version. '), 'a piano alone is left as it is');
    check(failed.ear.startsWith('Good version. ') && failed.strikes > without.strikes, `when the voice cannot be taken out there is a sheet all the same (${failed.strikes} notes)`);

    // The singer has a sheet as well, and it is there at once: the site has followed the voice already.
    const tune = [69, 71, 72, 69, 67, 65, 64, 67, 69, 72, 71, 69, 67, 64, 65, 67]; // see make-fixture.mjs
    const midisOf = (xml) => [...xml.matchAll(/<step>(\w)<\/step>(?:<alter>(-?\d)<\/alter>)?<octave>(\d)<\/octave><\/pitch><duration>\d+<\/duration>(?!<tie type="stop")/g)].map(([, step, alter, octave]) => ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[step] + Number(alter ?? 0) + 12 * (Number(octave) + 1));
    /** How many notes of one tune come in the same order in the other. */
    const inOrder = (a, b) => {
      let row = new Array(b.length + 1).fill(0);
      for (const x of a) row = b.reduce((next, y, j) => [...next, x === y ? row[j] + 1 : Math.max(row[j + 1], next[j])], [0]);
      return row.at(-1);
    };
    const choose = (page, version) => page.click(`#tx-version label:has([value="${version}"])`);
    const named = (page, name) => page.waitForFunction((n) => document.querySelector('#tx-dl-xml').download === n && document.querySelector('#tx-status').hidden, name, { timeout: TIMEOUT });
    const xmlOf = (page) => page.$eval('#tx-dl-xml', async (link) => (await fetch(link.href)).text());
    for (const [how, { page }] of [['small ears', without], ['full model', exact]]) {
      await page.evaluate(() => window.said.clear());
      await choose(page, 'singer');
      await named(page, 'sung (singer).musicxml');
      const xml = await xmlOf(page);
      const midis = midisOf(xml);
      const right = inOrder(tune, midis);
      check(right >= 14 && midis.length <= 20, `${how}: the tune of the singer has its own sheet (${right} of ${tune.length} notes, ${midis.length} written)`);
      check(!xml.includes('<staves>') && (await page.textContent('#tx-score-heading')) === "Singer's melody" && !(await page.evaluate(() => [...window.said].some((x) => x.startsWith('Listening to the singer')))), 'on one staff, and nobody had to wait for it');
      check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'the four versions fit on a phone');
    }
    const sounds = [];
    without.page.on('request', (r) => /vendor\/band\//.test(r.url()) && sounds.push(r.url()));
    await without.page.click('#tx-cmp-play');
    await without.page.waitForFunction(() => Number(document.querySelector('#tx-cmp-seek').value) > 1.2, null, { timeout: 30_000 });
    const lit = await without.page.$$eval('#tx-keyboard .key.on', (els) => els.map((e) => Number(e.dataset.midi)));
    check(lit.length <= 1 && lit.every((m) => m > 60) && !sounds.length, `it is played on the piano, one note at a time (${lit})`);
    await without.page.click('#tx-cmp-play');
    await without.page.selectOption('#tx-key', '2');
    await without.page.waitForFunction(() => /^sung \(singer, in .+\)\.musicxml$/.test(document.querySelector('#tx-dl-xml').download), null, { timeout: TIMEOUT });
    check(true, 'in another key, too');
    await choose(played.page, 'singer');
    await played.page.waitForFunction(() => document.querySelector('#tx-status-text').textContent === 'Nobody sings in this recording.', null, { timeout: TIMEOUT });
    check((await played.page.textContent('#tx-score-heading')) === 'Piano score' && (await played.page.isChecked('#tx-version [value="full"]')), 'where nobody sings, the page says so, and the piano sheet stays');
  },

  /** The full model never answers on a phone: its sheet comes as fast as ever, and nothing waits for the model for long. */
  async noisy({ base, open, check }) {
    // The same three chords as always, with the hiss of a bad recording over them.
    const clean = await readFile(join(FIXTURES, 'ii-v-i.wav'));
    const hissing = Buffer.from(clean);
    let seed = 7;
    for (let at = 44; at + 1 < hissing.length; at += 2) {
      seed = (seed * 48271) % 2147483647;
      hissing.writeInt16LE(Math.max(-32768, Math.min(32767, hissing.readInt16LE(at) + Math.round((seed / 2147483647 - 0.5) * 3000))), at);
    }
    const song = async (buffer, prepare) => {
      const page = await open({ context: { ...devices['Pixel 7'] } });
      await prepare?.(page);
      await page.addInitScript(() => {
        window.said = new Set();
        addEventListener('DOMContentLoaded', () => new MutationObserver(() => window.said.add(document.querySelector('#tx-status-text')?.textContent.replace(/ \d+%.*/, ''))).observe(document.body, { subtree: true, childList: true, characterData: true }));
      });
      await page.goto(`${base}/#transcribe`);
      await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden])');
      await page.setInputFiles('#tx-file', { name: 'song.wav', mimeType: 'audio/wav', buffer });
      await page.waitForFunction(() => document.querySelector('#tx-song-ear').textContent.startsWith('Good version'), null, { timeout: TIMEOUT });
      return {
        chords: await page.$$eval('#tx-chart .chart-chord', (els) => els.map((e) => e.dataset.symbol).join(' ')),
        told: await page.isVisible('#tx-song-noise'),
        said: await page.evaluate(() => window.said.has('Taking the noise away')),
      };
    };
    const [noisy, asItWas, without] = await Promise.all([song(hissing), song(clean), song(hissing, (page) => page.route(/quiet-worker\.js/, (r) => r.abort()))]);
    check(noisy.said && noisy.told, 'the noise is taken away first, and the page says so');
    check(/^Dm9 G(7|9|13) Cmaj9$/.test(noisy.chords), `and the chords are right (${noisy.chords})`);
    check(!asItWas.said && !asItWas.told && /^Dm9 G(7|9|13) Cmaj9$/.test(asItWas.chords), `a clean recording is listened to as it is (${asItWas.chords})`);
    check(!without.told && without.chords.length > 0, `when the noise cannot be taken away there is a sheet all the same (${without.chords})`);
  },

  async silentphone({ base, open, check }) {
    const page = await open({ model: true, context: { ...devices['Pixel 7'] } });
    let asked = 0;
    await page.route(/hear-worker\.js/, (r) => (asked++, r.fulfill({ contentType: 'text/javascript', body: 'onmessage = () => {};' })));
    await page.clock.install();
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    const good = () => page.waitForFunction(() => document.querySelector('#tx-score-area').dataset.ear === 'pocket' && document.querySelector('#tx-score svg'), null, { timeout: TIMEOUT });
    await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await good();
    await page.waitForFunction(() => /piano ear/.test(document.querySelector('#tx-status').textContent), null, { timeout: 10_000 });
    check(asked === 1, 'the good version is there before the full model is tried');
    await page.clock.runFor(95_000);
    await page.waitForFunction(() => document.querySelector('#transcribe').dataset.stage === 'done' && document.querySelector('#tx-status').hidden, null, { timeout: 10_000 });
    check((await page.textContent('#tx-song-ear')).startsWith('Good version.'), 'after a minute and a half it is given up, and the page says what the sheet is');
    await page.setInputFiles('#tx-file', []);
    await page.evaluate(() => document.querySelector('#tx-score-area').removeAttribute('data-ear'));
    await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await good();
    await page.waitForFunction(() => document.querySelector('#tx-status').hidden, null, { timeout: 10_000 });
    check(asked === 1, 'the next song does not wait for it again');
  },

  /** The model never arrives: the quick ear must not wait for it. */
  async slowline({ base, open, check }) {
    const page = await open({ model: true });
    await page.route(/piano-model\/weights-1\.bin/, () => {}); // no answer, ever
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await page.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    check((await page.$$('#tx-chart .chart-chord')).length === 3, 'chords and sheet while the piano model still loads');
    await page.waitForFunction(() => /version/.test(document.querySelector('#tx-song-ear').textContent), null, { timeout: MINUTE });
    check(await page.isHidden('#tx-status'), 'a dead download is given up without an error');
    check((await page.textContent('#tx-song-ear')).startsWith('Good version.'), 'and the pocket ear corrects the sheet instead');
    // Without its engine nothing can be heard: an error with a button, not endless loading.
    const dead = await open();
    await dead.route(/tf\.min\.js/, () => {}); // no answer, ever
    await dead.goto(`${base}/#transcribe`);
    await dead.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await dead.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await dead.waitForSelector('#tx-retry:not([hidden])', { timeout: 45_000 });
    check(true, 'a dead engine download ends in an error with Try again');
    await dead.unroute(/tf\.min\.js/);
    await dead.click('#tx-retry');
    await dead.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    check(true, 'and Try again works');
    // The beat network fails and the chord network comes late: the first sheet does without, a second one uses what came.
    const late = await open();
    await late.route(/beat-model\.bin/, (r) => r.abort());
    await late.route(/chord-model\.bin/, async (r) => {
      await new Promise((resolve) => setTimeout(resolve, 9000));
      await r.continue();
    });
    await late.goto(`${base}/#transcribe`);
    await late.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await late.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await late.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    const first = await late.$eval('#tx-dl-xml', (el) => el.href);
    await late.waitForFunction((old) => document.querySelector('#tx-dl-xml').href !== old, first, { timeout: 30_000 });
    check(true, 'a network that comes late is used, also when the other one fails');
    // A phone where the networks for chords and beat never arrive: it was stuck at "s behind", and after Stop at "Arranging".
    const phone = await open({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${join(FIXTURES, 'ii-v-i.wav')}`],
      context: { ...devices['Pixel 7'], permissions: ['microphone'] },
    });
    const asked = [];
    phone.on('request', (r) => asked.push(new URL(r.url()).pathname));
    await phone.route(/(chord|beat)-model\.bin/, () => {}); // no answer, ever
    await phone.goto(`${base}/#transcribe`);
    await phone.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await phone.tap('#tx-listen');
    await phone.waitForSelector('#tx-chart .chart-chord', { timeout: TIMEOUT });
    check(true, 'live chords while the chord network is missing');
    await phone.tap('#tx-stop');
    await phone.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    check(true, 'and a sheet after Stop');
    const small = asked.findIndex((p) => p.includes('basic-pitch-model/model.json'));
    const big = asked.findIndex((p) => p.includes('piano-model/'));
    check(small >= 0 && (big < 0 || big > small), 'the small files are asked for before the big one');
  },

  /** The piano model itself, on a recording made from the piano and bass of the band. Slow without a graphics card. */
  async piano({ base, open, check, say }) {
    const page = await open({ model: true });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    // Stopping: the rest of a long recording is not heard first.
    const stopped = await page.evaluate(async () => {
      const { hearPiano, pianoReady } = await import('/src/hear/listen.js');
      const { seconds } = await pianoReady({ engine: 'wasm' });
      const noise = Float32Array.from({ length: 60 * 22050 }, () => Math.random() * 0.1);
      const began = performance.now();
      const { notes } = await hearPiano(noise, { shouldStop: () => performance.now() - began > 500 });
      const took = (performance.now() - began) / 1000;
      const silent = await hearPiano(new Float32Array(20 * 22050));
      return { notes, took, seconds, silent: silent.seconds };
    });
    // Several hear at the same time, so `seconds` is only a part of what one piece takes one of them.
    check(stopped.notes === null && stopped.took < 1.5 * stopped.seconds, `it stops when asked (after ${stopped.took.toFixed(1)} s; all of it would take ${(9 * stopped.seconds).toFixed(0)})`);
    check(stopped.silent === 0, 'silence says nothing about how fast it is');
    await uploadPiano(page);
    const begin = Date.now();
    await page.waitForFunction(() => document.querySelector('#tx-score-area')?.dataset.ear === 'close' && document.querySelector('#tx-score svg'), null, { timeout: 2 * TIMEOUT });
    say(`heard with the piano model in ${Math.round((Date.now() - begin) / 1000)} s`);
    const heard = await page.$$eval('#tx-chart .chart-chord', (els) => els.map((e) => e.dataset.symbol).join(' '));
    check(/^Dm9 G13 Cmaj9$/.test(heard), `the chords are right (${heard})`);
    const { pitches, marks } = await page.evaluate(async () => {
      const xml = await (await fetch(document.querySelector('#tx-dl-xml').href)).text();
      return { pitches: [...xml.matchAll(/<voice>1<\/voice>/g)].length, marks: [...xml.matchAll(/<dynamics><(\w+)\/>/g)].map((x) => x[1]) };
    });
    check(pitches >= 7, `the melody is on the sheet (${pitches} notes)`);
    check(marks.length === 1, `the sheet says how loud it is played (${marks})`);
  },

  /** The part of the bass player, on a phone: from a recording with a recorded bass in it, and from one without. */
  async bass({ base, open, check, say }) {
    const line = [38, 45, 43, 47, 36, 43, 40, 45, 38, 45, 43, 47, 36, 43, 36];
    const page = await open({ context: { ...devices['Pixel 7'] } });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    const upload = (name, withBass) => page.evaluate(async ([name, line]) => {
      const { createMix, loadSounds, strike } = await import('/src/band/player.js');
      const sr = 22050;
      const ctx = new OfflineAudioContext(1, 17 * sr, sr);
      const mix = createMix(ctx);
      const [piano, bass, drums] = await Promise.all(['piano', 'bass', 'drums'].map((id) => loadSounds(ctx, id)));
      const chords = [[53, 57, 60, 64], [53, 59, 64, 69], [52, 55, 59, 62], [52, 55, 61, 67]];
      for (let bar = 0; bar < 8; bar++) for (const midi of chords[bar % 4]) strike(ctx, mix, piano, { id: 'piano', midi, amp: 0.4 }, 0.3 + 2 * bar, 1.8);
      line.forEach((midi, i) => strike(ctx, mix, bass, { id: 'bass', midi, amp: 0.8 }, 0.3 + i, 0.9));
      for (let i = 0; line.length && i < 30; i++) strike(ctx, mix, drums, { id: 'drums', midi: i % 2 ? 42 : 51, amp: 0.25 }, 0.3 + i / 2, 0.2);
      const x = (await ctx.startRendering()).getChannelData(0);
      const { wav } = await import('/test/e2e/wav.js');
      const files = new DataTransfer();
      files.items.add(new File([wav(x, sr)], `${name}.wav`, { type: 'audio/wav' }));
      const input = document.querySelector('#tx-file');
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, [name, withBass ? line : []]);
    const ready = () => page.waitForFunction(() => document.querySelector('#transcribe').dataset.stage === 'done' && document.querySelector('#tx-score svg') && document.querySelector('#tx-status').hidden, null, { timeout: TIMEOUT });
    const file = (id) => page.$eval(id, async (link) => ({ name: link.download, bytes: [...new Uint8Array(await (await fetch(link.href)).arrayBuffer())] }));
    const text = async () => { const { name, bytes } = await file('#tx-dl-xml'); return { name, xml: Buffer.from(bytes).toString() }; };
    const named = (name) => page.waitForFunction((n) => document.querySelector('#tx-dl-xml').download === n && document.querySelector('#tx-status').hidden, name, { timeout: TIMEOUT });
    const choose = (version) => page.click(`#tx-version label:has([value="${version}"])`);
    await upload('Trio', true);
    await ready();
    const full = await text();
    const began = Date.now();
    await choose('bass');
    await page.waitForFunction(() => /^Taking the bass out \d+%$/.test(document.querySelector('#tx-status-text').textContent), null, { timeout: 20_000 });
    check((await page.textContent('#tx-score-heading')) === 'Piano score', 'the piano sheet stays until the bass is there');
    await named('Trio (bass).musicxml');
    say(`the bass took ${Math.round((Date.now() - began) / 1000)} s`);
    const { xml } = await text();
    const midis = [...xml.matchAll(/<step>(\w)<\/step>(?:<alter>(-?\d)<\/alter>)?<octave>(\d)<\/octave><\/pitch><duration>\d+<\/duration>(?!<tie type="stop")/g)].map(([, step, alter, octave]) => ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[step] + Number(alter ?? 0) + 12 * octave);
    const right = line.filter((midi) => { const i = midis.indexOf(midi); if (i >= 0) midis.splice(i, 1); return i >= 0; }).length;
    check(right >= 13 && midis.length <= 2, `the line of the bass is on the sheet (${right} of ${line.length} notes, ${midis.length} others)`);
    check(!xml.includes('<staves>') && (xml.match(/<measure /g) ?? []).length === (full.xml.match(/<measure /g) ?? []).length, 'on one staff, with the bars of the piano sheet');
    check((await page.textContent('#tx-score-heading')) === 'Bass score', 'and it is called so');
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'the three versions fit on a phone');
    const [written, played] = [await file('#tx-dl-midi'), await file('#tx-dl-played')];
    check(written.name === 'Trio (bass).mid' && played.name === 'Trio (bass, as played).mid' && [written, played].every(({ bytes }) => bytes.some((v, i) => v === 0xc0 && bytes[i + 1] === 32)), `the files are for a bass, too (${played.name})`);
    // It is played on a bass.
    const sounds = [];
    page.on('request', (r) => /vendor\/(band\/bass|piano\/\d)/.test(r.url()) && sounds.push(/vendor\/(band\/bass|piano)/.exec(r.url())[1]));
    await page.click('#tx-cmp-play');
    await page.waitForFunction(() => Number(document.querySelector('#tx-cmp-seek').value) > 1.2, null, { timeout: 20_000 });
    check(sounds.length > 0 && sounds.every((x) => x === 'band/bass'), `with recorded notes of a bass (${sounds.length})`);
    const lit = await page.$$eval('#tx-keyboard .key.on', (els) => els.map((e) => Number(e.dataset.midi)));
    check(lit.length === 1 && lit[0] < 50, `the keyboard shows its note (${lit})`);
    await page.click('#tx-cmp-play');
    await page.selectOption('#tx-key', '2');
    await page.waitForFunction(() => /^Trio \(bass, in .+\)\.musicxml$/.test(document.querySelector('#tx-dl-xml').download), null, { timeout: TIMEOUT });
    check(true, 'in another key, too');
    await page.selectOption('#tx-key', '0');
    await named('Trio (bass).musicxml');
    await choose('full');
    await named('Trio.musicxml');
    check((await text()).xml === full.xml && (await page.textContent('#tx-score-heading')) === 'Piano score', 'and back to the piano');
    await choose('bass');
    await named('Trio (bass).musicxml');
    check(true, 'the second time it is there at once');
    // Kept with its sheet.
    await page.click('#tx-new');
    await page.waitForSelector('#tx-library .lib-open', { timeout: 20_000 });
    await page.tap('#tx-library .lib-open');
    await ready();
    await choose('bass');
    await named('Trio (bass).musicxml');
    check((await text()).xml === xml, 'it is kept in My sheets');
    // Nobody plays a bass.
    await page.click('#tx-new');
    await upload('Solo', false);
    await ready();
    check(await page.isChecked('#tx-version [value="full"]'), 'a new song begins with its piano');
    await choose('bass');
    await page.waitForFunction(() => /Nobody plays a bass/.test(document.querySelector('#tx-status-text').textContent), null, { timeout: TIMEOUT });
    check((await page.isChecked('#tx-version [value="full"]')) && (await text()).name === 'Solo.musicxml', 'without a bass the piano sheet stays');
  },

  /** Every kind of chord is written on the drawn sheet as everywhere else on the site. */
  async clear({ base, open, check }) {
    const page = await open({ context: { viewport: { width: 390, height: 844 } } });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden])');
    // Transcribe and Clear sound stand side by side on a phone: seen without scrolling, and the one that is open is marked.
    const pair = () => page.$$eval('.pair a', (links) => links.map((a) => { const r = a.getBoundingClientRect(); return { seen: r.width > 100 && r.height >= 44 && r.top > 0 && r.bottom < innerHeight, on: a.getAttribute('aria-current') === 'page' }; }));
    const first = await pair();
    check(first.length === 2 && first.every((x) => x.seen) && first[0].on && !first[1].on, 'both are in sight at once, Transcribe is chosen');
    await page.click('.pair a[href="#clear"]');
    await page.waitForSelector('#clear:not([hidden])');
    const second = await pair();
    check(second.every((x) => x.seen) && !second[0].on && second[1].on, 'one tap opens Clear sound, and it is marked');
    const computer = await open({ context: { viewport: { width: 1280, height: 800 } } });
    await computer.goto(`${base}/#clear`);
    await computer.waitForSelector('#clear:not([hidden])');
    check(await computer.isHidden('.pair') && await computer.isVisible('.tabs a[href="#clear"]'), 'a computer has both in its row of names');
    await computer.close();
    // The example: before, and by itself after. What somebody chose by hand stays.
    const way = () => page.$eval('.cl-example input:checked', (x) => x.value);
    const playing = (on) => page.waitForFunction((want) => /Pause/.test(document.querySelector('.cl-example .cl-play').textContent) === want, on, { timeout: TIMEOUT });
    check(await way() === 'before', 'the example begins with the noisy one');
    await page.click('.cl-example .cl-play');
    await playing(true);
    await page.waitForFunction(() => document.querySelector('.cl-example input:checked').value === 'after', null, { timeout: TIMEOUT });
    await page.click('.cl-example label:has([value="before"])');
    await page.waitForTimeout(400);
    check(await way() === 'before', 'after a few seconds it turns to the clear one, and back by hand it stays');
    await page.evaluate(() => (location.hash = '#chords'));
    await playing(false);
    check(true, 'the example stops on another page');
    await page.evaluate(() => (location.hash = '#clear'));
    await page.waitForSelector('#clear:not([hidden])');
    const done = () => page.waitForSelector('#clear[data-stage="done"]', { timeout: TIMEOUT });
    const upload = (file) => page.setInputFiles('#cl-file', file);
    const bytes = async (press) => {
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: MINUTE }), press()]);
      return { name: file.suggestedFilename(), data: await readFile(await file.path()) };
    };
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(await page.evaluate(() => document.querySelector('.cl-pick label').getBoundingClientRect().bottom < innerHeight), 'the upload button is in sight at once');

    // What cannot be used is said in words, and the next file works.
    await upload({ name: 'letter.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not a sound') });
    await page.waitForSelector('#cl-problem:not([hidden])');
    check((await page.textContent('#cl-problem')).startsWith('This file could not be opened'), 'a file that is no recording is refused in words');
    await upload(join(FIXTURES, 'silence.wav'));
    await page.waitForFunction(() => document.querySelector('#cl-problem').textContent.startsWith('There is no sound'));
    check(await page.isVisible('.cl-pick'), 'after a silent file another one can be chosen');

    // Piano alone: clear, and no slider for a voice that is not there.
    await upload(join(FIXTURES, 'ii-v-i.wav'));
    await page.click('#cl-cancel');
    check(await page.getAttribute('#clear', 'data-stage') === 'start', 'Stop goes back to the start');
    await upload(join(FIXTURES, 'ii-v-i.wav'));
    await done();
    check(await page.isHidden('#cl-problem') && await page.isHidden('#cl-balance-line'), 'piano alone has no slider for a voice');
    check((await page.textContent('#cl-did')).includes('Less noise.') && await page.isVisible('#cl-save'), 'it says what was done, and the download is there');
    check((await wide()) === 0, 'nothing sticks out at the side');
    const painted = () => page.evaluate(() => {
      const c = document.querySelector('#cl-wave');
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      let sum = 0;
      for (let i = 3; i < data.length; i += 4) sum += data[i] > 0;
      return sum / (data.length / 4);
    });
    check((await painted()) > 0.02, 'the sound is drawn');
    await page.click('#cl-play');
    await page.waitForFunction(() => Number(document.querySelector('#cl-seek').value) > 0.3, null, { timeout: MINUTE });
    await page.click('.cl-done .cl-ways label:has([value="before"])');
    const then = Number(await page.inputValue('#cl-seek'));
    await page.waitForFunction((t) => Number(document.querySelector('#cl-seek').value) > t + 0.3, then, { timeout: MINUTE });
    check(await page.getAttribute('#cl-play', 'aria-pressed') === 'true', 'Before and After change while it plays');
    await page.evaluate(() => (location.hash = '#chords'));
    await page.waitForSelector('#clear', { state: 'hidden' });
    await page.evaluate(() => (location.hash = '#clear'));
    await page.waitForSelector('#clear:not([hidden])');
    check(await page.getAttribute('#cl-play', 'aria-pressed') === 'false' && await page.isVisible('#cl-save'), 'another page silences it, and the result is still there');

    // With a singer: two sliders. What is no M4A and no video comes back as an MP3, or as a WAV.
    await upload(join(FIXTURES, 'sung.wav'));
    await page.waitForSelector('#clear[data-stage="busy"]');
    await done();
    check(await page.isVisible('#cl-balance') && await page.isVisible('#cl-part-voice'), 'a singer gets a slider and a part of the picture');
    const whole = await bytes(() => page.click('#cl-save'));
    check(whole.name === 'sung (clear).mp3' && whole.data.length > 50_000, `the download is an MP3 with a clear name (${whole.name}, ${whole.data.length} bytes)`);
    await page.click('[data-balance="-100"]');
    const piano = await bytes(() => page.click('#cl-wav'));
    await page.click('[data-balance="100"]');
    const voice = await bytes(() => page.click('#cl-wav'));
    const size = (b) => Math.sqrt(new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length)).reduce((s, v) => s + v * v, 0) / (b.length / 2));
    check(piano.data.length === voice.data.length && size(piano.data) > 300 && size(voice.data) > 300 && !piano.data.equals(voice.data), `only the piano and only the voice are two sounds (${size(piano.data).toFixed(0)}, ${size(voice.data).toFixed(0)})`);

    // A video comes back with the very same picture.
    await upload(join(ROOT, 'test/clips/clip.mp4'));
    await page.waitForSelector('#clear[data-stage="busy"]');
    await done();
    check((await page.textContent('#cl-save')) === 'Download the video', 'a video comes back as a video');
    const video = await bytes(() => page.click('#cl-save'));
    const was = await readFile(join(ROOT, 'test/clips/clip.mp4'));
    // (That every picture is the same, byte for byte, is in test/clear-video.test.js.)
    const { canCarry } = await import('../../src/clear/mp4.js');
    check(video.name === 'clip (clear).mp4' && await canCarry(new Blob([video.data])) && video.data.length > 0.5 * was.length, `it is a whole video (${video.data.length} bytes)`);
    await page.click('#cl-new');
    check(await page.isVisible('.cl-pick') && await page.isHidden('.cl-done'), 'Another file goes back to the start');
  },

  async names({ base, open, check }) {
    const page = await open();
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden])');
    const wrong = await page.evaluate(async () => {
      const { createScore } = await import('/src/ui/score.js');
      const { arrange } = await import('/src/arrange/arrange.js');
      const { CHORD_TYPES } = await import('/src/music/chords.js');
      const { pc, prettySymbol } = await import('/src/music/theory.js');
      const paper = document.createElement('div');
      paper.style.width = '1200px';
      document.body.append(paper);
      const [xml, midi, pdf, name] = ['a', 'a', 'button', 'input'].map((tag) => document.createElement(tag));
      const score = createScore(paper, { xml, midi, pdf, name });
      const out = [];
      for (const { quality, intervals } of CHORD_TYPES) {
        for (const [root, letter] of [[10, 'Bb'], [6, 'F#']]) {
          const notes = [0, 2].flatMap((start) => intervals.map((x, i) => ({ midi: (i ? 60 : 36) + root + x, start, end: start + 1.9, amp: 0.7 })));
          const arr = arrange(notes, { bpm: 120 });
          const symbol = letter + quality;
          const chord = { ...arr.chords[0].chord, root, quality, bass: null, symbol, tones: intervals.map((x) => pc(root + x)) };
          await score.render({ ...arr, chords: [{ ...arr.chords[0], start: 0, end: 4, unsure: false, chord }] }, 'x');
          if (![...paper.querySelectorAll('svg text')].some((t) => t.textContent === prettySymbol(symbol))) out.push(symbol);
        }
      }
      return out;
    });
    check(!wrong.length, `every kind of chord has its own name on the sheet${wrong.length ? `, not ${wrong.join(' ')}` : ''}`);
  },

  /** Fix the barlines on a phone: the whole song, from a bar on, and back again. */
  async barlines({ base, open, check }) {
    const page = await open({ context: devices['iPhone 13'] });
    await page.goto(`${base}/#transcribe`);
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    check(await page.isHidden('#tx-bars-open'), 'nothing to fix before there is a sheet');
    await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
    await page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    const sheet = () => page.evaluate(async () => (await fetch(document.querySelector('#tx-dl-xml').href)).text());
    /** In how many bars a chord stands on beat 1. */
    const onOne = (xml) => xml.split('<measure ').slice(1).filter((m) => m.includes('<harmony') && m.indexOf('<harmony') < m.indexOf('<note')).length;
    const press = async (id, times = 1) => {
      const before = await page.getAttribute('#tx-dl-xml', 'href');
      for (let i = 0; i < times; i++) await page.tap(id);
      await page.waitForFunction((href) => document.querySelector('#tx-dl-xml').getAttribute('href') !== href && document.querySelector('#tx-score svg'), before, { timeout: 15_000 });
      await page.waitForTimeout(300);
    };
    const first = await sheet();
    check(onOne(first) === 3, 'the chords stand on beat 1');

    await openTools(page);
    await page.tap('#tx-bars-open');
    check((await page.textContent('#tx-bars-from')).startsWith('Tap the bar'), 'it says what to do');
    const room = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, low: Math.min(...['earlier', 'later', 'done'].map((x) => document.querySelector(`#tx-bars-${x}`).getBoundingClientRect().height)) }));
    check(room.over <= 0 && room.low >= 44, `the buttons fit the screen and a thumb (${JSON.stringify(room)})`);
    const y = await page.evaluate(() => scrollY);
    await press('#tx-bars-later');
    check(onOne(await sheet()) === 0, 'one beat later: no chord stands on beat 1');
    check(Math.abs((await page.evaluate(() => scrollY)) - y) < 3, 'the page stays where it is');
    await press('#tx-bars-earlier');
    check((await sheet()) === first, 'one beat earlier: the same sheet as before');

    // From the second chord on.
    await page.$eval('#tx-cmp-seek', (el) => {
      el.value = '2.5';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const mark = await page.$eval('#tx-score .score-mark', (el) => {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      return el.getBoundingClientRect().toJSON();
    });
    await page.touchscreen.tap(mark.x + mark.width / 2, mark.y + mark.height / 2);
    check((await page.textContent('#tx-bars-from')) === 'Move the barlines from bar 2 on', 'a tap picks the bar');
    check((await page.getAttribute('#tx-cmp-play', 'data-on')) !== 'true', 'and does not start the music');
    await press('#tx-bars-later');
    check(onOne(await sheet()) === 1, 'one beat later from there on: only the first chord stays on beat 1');
    await press('#tx-bars-later', 3);
    await press('#tx-bars-earlier', 4);
    check((await sheet()) === first, 'and back again');
    // A press while a new split is worked out: the sheet gets both.
    const href = await page.getAttribute('#tx-dl-xml', 'href');
    await page.$eval('#tx-split', (el) => {
      el.value = '72';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.tap('#tx-bars-later');
    await page.waitForFunction((was) => { const a = document.querySelector('#tx-dl-xml'); return a.getAttribute('href') !== was && a.dataset.split === '72' && document.querySelector('#tx-status').hidden; }, href, { timeout: 20_000 });
    await page.waitForTimeout(600);
    check(onOne(await sheet()) < 3 && (await page.isHidden('#tx-status')), 'a press while the sheet is worked out again is not lost, and loses nothing');
    await page.tap('#tx-bars-done');
    check(await page.isHidden('#tx-bars'), 'Done puts the buttons away');
    // A name, and the download pressed at once, with the keyboard still open.
    await openTools(page);
    await page.tap('#tx-name');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Nắng ấm');
    const pdf = await saved(page, () => page.evaluate(() => document.querySelector('#tx-dl-pdf').click()));
    check(pdf.name === 'Nắng ấm.pdf' && pdf.pages >= 1, 'phone: the PDF has the name that was typed just now');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'phone: no sideways scroll beside the downloads');
  },

  /** "My sheets", on a phone: every sheet is kept, and can be opened without its recording. */
  async library({ base, open, check }) {
    const page = await open({ context: devices['iPhone 13'] });
    const ready = async () => {
      await page.goto(`${base}/#transcribe`);
      await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    };
    const finished = () => page.waitForSelector('#transcribe[data-stage="done"] #tx-score svg', { timeout: TIMEOUT });
    const names = () => page.locator('#tx-library .lib-name').allTextContents();
    const tools = () => openTools(page);
    const sheet = () => page.evaluate(async () => (await fetch(document.querySelector('#tx-dl-xml').href)).text());
    const file = join(FIXTURES, 'ii-v-i.wav');
    await ready();
    check(await page.isHidden('#tx-library'), 'no list while there is nothing in it');
    await page.setInputFiles('#tx-file', file);
    await finished();
    await page.waitForSelector('#tx-song-kept:not([hidden])', { timeout: MINUTE });
    check(await page.isHidden('#tx-library'), 'the sheet is kept by itself; the list stays out of the way');
    await tools();
    await page.fill('#tx-name', 'Rời Em');
    await page.waitForFunction(() => document.querySelector('#tx-song-name').textContent === 'Rời Em');
    const before = await sheet();
    await page.tap('#tx-new');
    check((await names()).join() === 'Rời Em' && (await page.isVisible('#tx-library')), 'on the start page: the list, with the new name');
    check((await page.isHidden('#tx-compare')) && (await page.isHidden('#tx-score')), 'and nothing of the old sheet in its way');
    check(/^0:0\d\s*\d+ bpm\s*\d+\/\d+\/20\d\d$/.test((await page.locator('.lib-about').innerText()).replace(/\n/g, ' ')), `how long, how fast, and from when (${(await page.locator('.lib-about').innerText()).replace(/\n/g, ' ')})`);
    const size = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, high: document.querySelector('.lib-open').getBoundingClientRect().height }));
    check(size.over <= 0 && size.high >= 44, 'it fits the phone and a thumb');
    await page.locator('.lib-picture').scrollIntoViewIfNeeded();
    await page.waitForSelector('.lib-picture[data-drawn="true"]');
    check(await page.$eval('.lib-picture', (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter((v, i) => i % 4 === 3 && v).length > 100), 'with a picture of its notes');
    await page.screenshot({ path: SCREENSHOT.replace('transcribe', 'library') });

    await ready();
    await page.reload();
    await page.waitForSelector('#tx-library:not([hidden]) .lib-open');
    check((await names()).join() === 'Rời Em', 'still there on the next visit');
    await page.tap('.lib-open');
    await finished();
    check((await sheet()) === before, 'opened: the same sheet, to the last sign');
    check((await page.inputValue('#tx-name')) === 'Rời Em' && (await page.isHidden('#tx-cmp-hear label:has([value="recording"])')) && (await page.isVisible('#tx-cmp-hear label:has([value="played"])')) && (await page.isVisible('#tx-cmp-play')), 'with its name; it can be played, but there is no recording to compare it with');
    await page.tap('#tx-cmp-play');
    await page.waitForFunction(() => Number(document.querySelector('#tx-cmp-seek').value) > 0.5, null, { timeout: 30_000 });
    check(true, 'it plays');
    await page.tap('#tx-cmp-play');
    // Barlines put right by hand are kept, also when the hands are divided elsewhere after that.
    const onOne = (xml) => xml.split('<measure ').slice(1).filter((m) => m.includes('<harmony') && m.indexOf('<harmony') < m.indexOf('<note')).length;
    const changed = async (work) => {
      const was = await page.getAttribute('#tx-dl-xml', 'href');
      await work();
      await page.waitForFunction((old) => document.querySelector('#tx-dl-xml').getAttribute('href') !== old && document.querySelector('#tx-status').hidden, was, { timeout: 30_000 });
      await page.waitForTimeout(500);
      return sheet();
    };
    // Nobody has changed it by hand: the same recording again writes it anew.
    await page.tap('#tx-new');
    await page.setInputFiles('#tx-file', file);
    await finished();
    await page.waitForSelector('#tx-song-kept:not([hidden])', { timeout: MINUTE });
    check((await page.textContent('#tx-song-kept')) === 'Kept in My sheets.' && (await names()).length === 1, 'the same recording again takes the place of a sheet that nobody has changed');
    await openTools(page);
    await page.tap('#tx-bars-open');
    const moved = await changed(() => page.tap('#tx-bars-later'));
    await page.tap('#tx-new');
    await page.tap('.lib-open');
    await finished();
    check((await sheet()) === moved && onOne(moved) !== onOne(before), 'moved barlines are kept');
    const divided = await changed(() => page.$eval('#tx-split', (el) => { el.value = '72'; el.dispatchEvent(new Event('change', { bubbles: true })); }));
    check(divided !== moved && onOne(divided) === onOne(moved), 'and stay when the hands are divided elsewhere');
    const own = await page.textContent('#tx-key option:checked');
    const inKey = await changed(() => page.selectOption('#tx-key', '-3'));
    await page.tap('#tx-new');
    await page.tap('.lib-open');
    await finished();
    check(inKey !== divided && (await sheet()) === inKey && (await page.inputValue('#tx-key')) === '-3', 'a sheet in another key is kept in it');
    check((await page.textContent('#tx-key option:nth-child(7)')) === own, 'and still knows its own');
    // The tools work without the recording, too.
    await tools();
    const href = await page.getAttribute('#tx-dl-xml', 'href');
    await page.tap('#tx-half');
    await page.waitForFunction((old) => document.querySelector('#tx-dl-xml').getAttribute('href') !== old, href, { timeout: 30_000 });
    const slower = await sheet();
    const tempo = (xml) => Number(/<per-minute>([\d.]+)/.exec(xml)?.[1] ?? /tempo="([\d.]+)/.exec(xml)?.[1]);
    check(Math.abs(2 * tempo(slower) - tempo(before)) <= 2, `half as fast (${tempo(before)} -> ${tempo(slower)})`);

    // Chosen on the Chords and Band pages while it is closed, then opened here: they still say which song it is.
    await page.tap('#tx-new');
    const lists = { band: '#bd-song', chords: '#ci-song', jazzier: '#jz-song' };
    for (const [tab, list] of Object.entries(lists)) {
      await page.evaluate((to) => (location.hash = `#${to}`), tab);
      await page.waitForSelector(`#${tab}:not([hidden])`);
      await page.selectOption(list, { label: 'Rời Em' });
    }
    await page.waitForFunction(() => !document.querySelector('#bd-lead-field').hidden, null, { timeout: 20_000 });
    const [bars, line] = await page.evaluate(() => ['#bd-bars', '#ci-line'].map((x) => document.querySelector(x).textContent));
    await page.evaluate(() => (location.hash = '#transcribe'));
    await page.tap('.lib-open');
    await finished();
    const now = await page.evaluate(() => ['#bd-song', '#ci-song', '#jz-song', '#bd-bars', '#ci-line'].map((x) => document.querySelector(x).value ?? document.querySelector(x).textContent));
    check(now.join() === ['open', 'open', 'open', bars, line].join(), `Band, Chords and Jazzier know the song by its name, closed or open (${now.map((x) => x.slice(0, 30)).join(' / ')}; before ${[bars, line].map((x) => x.slice(0, 30)).join(' / ')})`);

    // The same recording once more: no second entry, and it keeps its name.
    await page.tap('#tx-new');
    await page.setInputFiles('#tx-file', file);
    await finished();
    await page.waitForSelector('#tx-song-kept:not([hidden])', { timeout: MINUTE });
    check((await page.textContent('#tx-song-name')) === 'Rời Em' && (await page.inputValue('#tx-name')) === 'Rời Em', 'the same recording again comes under its name');
    check(/^Your earlier sheet/.test(await page.textContent('#tx-song-kept')) && (await sheet()) !== slower, 'and leaves the sheet from before alone');
    await page.tap('#tx-new');
    check((await names()).length === 1, 'it is not kept twice');
    await page.tap('.lib-open');
    await finished();
    check((await sheet()) === slower, 'what was put right by hand is still there');
    await page.tap('#tx-new');

    await page.tap('#tx-library-edit');
    await page.tap('#tx-library li .btn');
    check(await page.isVisible('.lib-sure'), 'deleting asks first');
    await page.locator('.lib-sure .btn').last().tap();
    check((await names()).length === 1 && !(await page.isVisible('.lib-sure')), 'Keep it');
    await page.tap('#tx-library li .btn');
    await page.locator('.lib-sure .btn').first().tap();
    await page.waitForSelector('#tx-library', { state: 'hidden' });
    await page.reload();
    await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-input');
    await page.waitForTimeout(500);
    check(await page.isHidden('#tx-library'), 'deleted for good');
  },

  /** Ear training, at phone width: play, answer, feedback, shortcuts, any level, notes level. */
  async ear({ base, open, check }) {
    const ear = await open({ context: { viewport: { width: 360, height: 800 } } });
    await ear.goto(`${base}/#ear`);
    await ear.waitForSelector('#ear[data-ready="true"]:not([hidden]) .ear-level');
    check((await ear.$$('.ear-level:not([disabled])')).length === 9, 'all nine levels are open from the start');
    await ear.click('#ear-play');
    await ear.waitForSelector('#ear-choices .ear-choice');
    check((await ear.$$('#ear-choices .ear-choice')).length === 2, 'L1 shows two answer buttons');
    await ear.click('#ear-choices .ear-choice >> nth=0');
    await ear.waitForSelector('#ear-feedback:not([hidden])');
    const result = await ear.textContent('#ear-result');
    check(/Correct|Not quite/.test(result), `feedback appears (${result})`);
    check((await ear.$$('#ear-keyboard .key.on')).length >= 3, 'correct chord shown on the keyboard');
    check((await ear.textContent('#ear-score')).endsWith('/ 1'), 'score counts the answer');
    // Next, then keyboard shortcuts: Space replays, 1 answers.
    await ear.click('#ear-next');
    await ear.waitForSelector('#ear-choices .ear-choice:not([disabled])');
    await ear.keyboard.press('Space');
    await ear.keyboard.press('1');
    await ear.waitForSelector('#ear-feedback:not([hidden])');
    check((await ear.textContent('#ear-score')).endsWith('/ 2'), 'key 1 answered the question');
    check(await ear.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal page scroll at 360 px');
    // A new visitor goes straight to a "find every note" level.
    await ear.evaluate(() => localStorage.removeItem('jcl-ear-v1'));
    await ear.reload();
    await ear.waitForSelector('#ear[data-ready="true"] .ear-level');
    await ear.click('.ear-level[data-level="L5"]');
    await ear.click('#ear-play');
    await ear.waitForSelector('#ear-keyboard .key');
    await ear.click('#ear-keyboard .key[data-midi="60"]');
    await ear.click('#ear-check');
    await ear.waitForSelector('#ear-feedback:not([hidden])');
    const detail = await ear.textContent('#ear-detail');
    check(/Missing:/.test(detail) || /Correct/.test(await ear.textContent('#ear-result')), `notes feedback names missing notes (${detail})`);
    check((await ear.$$('#ear-keyboard .key.on.missing')).length > 0, 'missing notes are marked on the keyboard');
    await ear.screenshot({ path: SCREENSHOT.replace('transcribe', 'ear'), fullPage: true });
    // On a phone everything has its place: nobody scrolls from question to question.
    const phone = await open({ context: { ...devices['iPhone 13'], defaultBrowserType: undefined } });
    await phone.goto(`${base}/#ear`);
    await phone.waitForSelector('#ear[data-ready="true"] .ear-level');
    await phone.tap('.ear-level[data-level="L3"]');
    await phone.waitForFunction(() => document.querySelector('.ear-main').getBoundingClientRect().top >= 0);
    await phone.waitForTimeout(500);
    await phone.tap('#ear-play');
    const place = () => phone.evaluate(() => ['.ear-choices', '#ear-keyboard', '.ear-controls'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().top)).join());
    const asked = await place();
    const four = await phone.locator('.ear-choice').count();
    await phone.tap('.ear-choice >> nth=0');
    const then = await place();
    check(then === asked, `nothing jumps when the answer comes (${asked}, ${then})`);
    const edges = await phone.evaluate(() => [document.querySelector('#ear-next').getBoundingClientRect().bottom, document.querySelector('#keys-below').getBoundingClientRect().top, scrollY].map(Math.round));
    check(four === 4 && edges[0] <= edges[1], `with four answers Next is in view (${edges})`);
    await phone.tap('#ear-next');
    await phone.tap('.ear-choice >> nth=1');
    check((await phone.locator('.ear-history :is(.right, .wrong)').count()) === 2, 'two answers, two strings');
  },
};

const wanted = process.argv.slice(2);
for (const name of wanted) if (!PARTS[name]) throw new Error(`no part ${name}: ${Object.keys(PARTS).join(', ')}`);
const names = wanted.length ? wanted : Object.keys(PARTS);
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const queue = [...names];
let failed = 0;
await Promise.all(
  Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      const begin = Date.now();
      const { lines, ok } = await part(name, base, PARTS[name]);
      if (!ok) failed++;
      console.log([...lines, `${ok ? 'passed' : 'FAILED'}: ${name} (${Math.round((Date.now() - begin) / 1000)} s)`].join('\n'));
    }
  }),
);
server.close();
process.exit(failed ? 1 : 0);
