// Playwright smoke test of the Transcribe and Ear training tabs: upload the ii-V-I fixture,
// wait for the chord chart and score, check the chords, the score SVG and the
// downloads; then upload a silent WAV and check "No notes heard yet".
// Run: npm run e2e (writes the fixtures first). Serves the repo itself.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIXTURES = join(ROOT, 'test/fixtures');
const SCREENSHOT = process.env.SMOKE_SCREENSHOT || '/tmp/claude-0/s/217770991028/scratchpad/transcribe.png';
const TIMEOUT = 180_000; // detection runs at about 0.9x realtime headless, plus model load
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.bin': 'application/octet-stream',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
};

function serve() {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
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

function check(ok, msg) {
  if (!ok) throw new Error(`FAIL: ${msg}`);
  console.log(`ok - ${msg}`);
}

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // No outside network in the test: answer font and sample requests with nothing.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ status: 200, body: '' }));

  await page.goto(`${base}/#transcribe`);
  await page.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-hero');

  // 1. The ii-V-I fixture.
  await page.setInputFiles('#tx-file', join(FIXTURES, 'ii-v-i.wav'));
  await page.waitForSelector('#tx-chart .chart-chord', { timeout: TIMEOUT });
  await page.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
  const chart = await page.$$eval('#tx-chart .chart-chord', (els) =>
    els.map((e) => ({ symbol: e.dataset.symbol, unsure: e.dataset.unsure === 'true' })),
  );
  console.log('chart:', chart.map((c) => c.symbol + (c.unsure ? ' (unsure)' : '')).join(' | '));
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
  const xml = await page.evaluate(async (u) => (await fetch(u)).text(), xmlHref);
  check(xml.includes('<score-partwise') && xml.includes('<harmony'), 'MusicXML has a score and chord symbols');

  // Clicking a chord opens the voicing panel with suggested voicings.
  await page.click('#tx-chart .chart-chord >> nth=1');
  const cards = await page.$$eval('#tx-voicings .voicing-card', (els) => els.length);
  check(cards >= 3, `voicing panel shows As played plus suggestions (${cards} cards)`);

  // Changing the split re-runs the arrangement without re-detecting.
  await page.selectOption('#tx-split', '55');
  await page.waitForFunction(() => document.querySelector('#tx-dl-xml')?.dataset.split === '55', null, {
    timeout: 30_000,
  });
  check(true, 'split change re-renders the score');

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
  console.log(`screenshot: ${SCREENSHOT}`);

  // The chart goes to the Jazzier tab.
  await page.click('#tx-jazzier a');
  await page.waitForSelector('#jazzier:not([hidden]) .jz-chord');
  check((await page.inputValue('#jz-input')).startsWith('Dm9 G'), 'the transcribed chords are sent to the Jazzier tab');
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

  // On a phone: the link box is there, the video plays in the page and the microphone listens.
  const phoneBrowser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${join(FIXTURES, 'ii-v-i.wav')}%noloop`],
  });
  try {
    const context = await phoneBrowser.newContext({ ...devices['Pixel 7'], permissions: ['microphone'] });
    const phone = await context.newPage();
    phone.on('pageerror', (e) => errors.push(String(e)));
    await phone.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '' }));
    await phone.goto(`${base}/#transcribe`);
    await phone.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-hero');
    check(await phone.isVisible('#tx-link') && await phone.isVisible('#tx-listen'), 'phone: the link box is there');
    check(await phone.isVisible('#tx-mic-steps') && await phone.isHidden('#tx-steps'), 'phone: the steps are for the microphone');
    await phone.goto(`${base}/?text=A%20song%20https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ%3Fsi%3Dabc#transcribe`);
    await phone.waitForSelector('#transcribe[data-ready="true"]:not([hidden]) .tx-hero');
    check((await phone.inputValue('#tx-link')) === 'https://youtu.be/dQw4w9WgXcQ?si=abc', 'phone: a link from the Share menu is filled in');
    await phone.tap('#tx-listen');
    await phone.waitForSelector('#tx-player iframe', { timeout: 15_000 });
    check((await phone.getAttribute('#tx-player iframe', 'src')).includes('/embed/dQw4w9WgXcQ'), 'phone: the video plays inside the page');
    check(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'phone: no sideways scroll');
    await phone.screenshot({ path: SCREENSHOT.replace('.png', '-phone.png') });
    await phone.waitForTimeout(9000); // the recording is 7 s long
    await phone.tap('#tx-stop');
    check(await phone.isHidden('#tx-player'), 'phone: Stop puts the video away');
    await phone.waitForSelector('#tx-score svg', { timeout: TIMEOUT });
    const heard = await phone.$$eval('#tx-chart .chart-chord', (els) => els.map((e) => e.dataset.symbol).join(' '));
    check(/^Dm9 G(7|9|13) Cmaj9$/.test(heard), `phone: the microphone hears the chords (${heard})`);
  } finally {
    await phoneBrowser.close();
  }

  // Jazzier chords, at phone width.
  const jz = await browser.newPage({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1 });
  jz.on('pageerror', (e) => errors.push(String(e)));
  await jz.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ status: 200, body: '' }));
  await jz.goto(`${base}/#jazzier`);
  await jz.waitForSelector('#jazzier[data-ready="true"]:not([hidden])');
  const jzChords = () => jz.$$eval('.jz-chord', (els) => els.map((e) => e.dataset.symbol).join(' '));
  check((await jzChords()) === 'Cmaj9 Am9 Fmaj9 G13', 'C Am F G becomes Cmaj9 Am9 Fmaj9 G13');
  await jz.fill('#jz-input', 'C');
  await jz.press('#jz-input', 'Enter');
  check((await jzChords()) === 'Cmaj9', 'C becomes Cmaj9');
  await jz.click('.jz-choices .btn[data-symbol="C69"]');
  check((await jzChords()) === 'C69', 'another choice replaces the suggestion');
  await jz.fill('#jz-input', 'Dm hello G C');
  await jz.check('#jz-passing');
  await jz.click('#jz-form button[type="submit"]');
  check((await jz.textContent('#jz-problem')).includes('hello'), 'an unknown chord is named');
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
  await jz.click('.jz-seg label >> nth=2');
  check((await jzChords()) === 'Dm11 Db9 Cmaj13', 'your own pick stays when an option changes');
  await jz.fill('#jz-input', Array(40).fill('Dm7 G7 Cmaj7 A7').join(' '));
  await jz.click('#jz-form button[type="submit"]');
  check((await jzChords()).split(' ').length === 160, 'a long song is not cut');
  check(await jz.isVisible('#jz-hint'), 'a long song starts with no chord open');
  await jz.click('.jz-chord >> nth=100');
  const gap = await jz.evaluate(() => document.querySelector('#jz-detail').getBoundingClientRect().top - document.querySelectorAll('.jz-chord')[100].getBoundingClientRect().bottom);
  check(gap >= 0 && gap < 60, `the details open right under the chord (${Math.round(gap)} px)`);
  await jz.setViewportSize({ width: 320, height: 700 });
  check(await jz.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll at 320 px (Jazzier)');
  await jz.fill('#jz-input', '???');
  await jz.click('#jz-form button[type="submit"]');
  check(await jz.isHidden('#jz-result'), 'nothing to show without a chord');
  await jz.close();

  // 4. Ear training, at phone width: play, answer, feedback, shortcuts, locked levels, notes level.
  const ear = await browser.newPage({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1 });
  const earErrors = [];
  ear.on('pageerror', (e) => earErrors.push(String(e)));
  ear.on('console', (m) => m.type() === 'error' && earErrors.push(m.text()));
  await ear.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ status: 200, body: '' }));
  await ear.goto(`${base}/#ear`);
  await ear.waitForSelector('#ear[data-ready="true"]:not([hidden]) .ear-level');
  check((await ear.textContent('#ear')).includes('80% of your last 20 unlocks the next level'), 'ear: unlock rule shown');
  check(await ear.isDisabled('.ear-level[data-level="L2"]'), 'ear: L2 is locked at first');
  check(!(await ear.isDisabled('.ear-level[data-level="L1"]')), 'ear: L1 is open');
  await ear.click('#ear-play');
  await ear.waitForSelector('#ear-choices .ear-choice');
  check((await ear.$$('#ear-choices .ear-choice')).length === 2, 'ear: L1 shows two answer buttons');
  await ear.click('#ear-choices .ear-choice >> nth=0');
  await ear.waitForSelector('#ear-feedback:not([hidden])');
  const result = await ear.textContent('#ear-result');
  check(/Correct|Not quite/.test(result), `ear: feedback appears (${result})`);
  check((await ear.$$('#ear-keyboard .key.on')).length >= 3, 'ear: correct chord shown on the keyboard');
  check((await ear.textContent('#ear-score')).endsWith('/ 1'), 'ear: score counts the answer');
  // Next, then keyboard shortcuts: Space replays, 1 answers.
  await ear.click('#ear-next');
  await ear.waitForSelector('#ear-choices .ear-choice:not([disabled])');
  await ear.keyboard.press('Space');
  await ear.keyboard.press('1');
  await ear.waitForSelector('#ear-feedback:not([hidden])');
  check((await ear.textContent('#ear-score')).endsWith('/ 2'), 'ear: key 1 answered the question');
  check(await ear.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'ear: no horizontal page scroll at 360 px');
  // Unlock through L4 with saved progress, then try a "find every note" level.
  await ear.evaluate(() => {
    const h = () => ({ history: Array(20).fill(true), correct: 20, total: 20 });
    localStorage.setItem('jcl-ear-v1', JSON.stringify({ levels: { L1: h(), L2: h(), L3: h(), L4: h() }, streak: 0, best: 0, current: 'L5' }));
  });
  await ear.reload();
  await ear.waitForSelector('#ear[data-ready="true"] .ear-level');
  check(!(await ear.isDisabled('.ear-level[data-level="L5"]')), 'ear: saved progress unlocks L5');
  await ear.click('#ear-play');
  await ear.waitForSelector('#ear-keyboard .key');
  await ear.click('#ear-keyboard .key[data-midi="60"]');
  await ear.click('#ear-check');
  await ear.waitForSelector('#ear-feedback:not([hidden])');
  const detail = await ear.textContent('#ear-detail');
  check(/Missing:/.test(detail) || /Correct/.test(await ear.textContent('#ear-result')), `ear: notes feedback names missing notes (${detail})`);
  check((await ear.$$('#ear-keyboard .key.on.missing')).length > 0, 'ear: missing notes are marked on the keyboard');
  await ear.screenshot({ path: SCREENSHOT.replace('transcribe', 'ear'), fullPage: true });
  check(earErrors.length === 0, `ear: no console errors${earErrors.length ? `: ${earErrors.join(' | ')}` : ''}`);

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (err) {
  failed = true;
  console.error(err.message);
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
