// Playwright smoke test of the Transcribe tab: upload the ii-V-I fixture,
// wait for the chord chart and score, check the chords, the score SVG and the
// downloads; then upload a silent WAV and check "No notes heard yet".
// Run: npm run e2e (writes the fixtures first). Serves the repo itself.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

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

  await page.screenshot({ path: SCREENSHOT, fullPage: true });
  console.log(`screenshot: ${SCREENSHOT}`);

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

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} catch (err) {
  failed = true;
  console.error(err.message);
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
