import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ENTRIES } from '../src/i18n-vi.js';
import { vietnamese } from '../src/i18n.js';
import { LEVELS, INVERSIONS, makeQuestion, qualityLabel } from '../src/ear/drills.js';
import { LEVELS as JAZZ, explain, jazzier, keyOfChords, readChords } from '../src/music/jazzier.js';
import { PLAYERS, STYLES } from '../src/band/parts.js';
import { suggestVoicings } from '../src/music/voicings.js';
import { CHORD_TYPES } from '../src/music/chords.js';
import { keyName, prettySymbol } from '../src/music/theory.js';
import { describeCaptureFailure, describeMicFailure } from '../src/input/capture.js';

const missing = (texts) => [...new Set(texts)].filter((t) => vietnamese(t) === null);
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
/** Not words: symbols, numbers, chord names, ii-V-I. */
const wordless = (t) => !/[a-z]{3}/i.test(t.replace(/\b[A-G][#b]?(m|maj|dim|sus|add|alt)?\d*\b/g, ''));
const decode = (t) => t.replace(/&nbsp;/g, ' ').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—').replace(/&#9654;/g, '▶').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

test('Vietnamese: every text of the page itself', () => {
  const body = read('../index.html').replace(/^[\s\S]*<body>/, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<button id="language"[\s\S]*?<\/button>/, '').replace(/<button[^>]*translate="no"[\s\S]*?<\/button>/g, '').replace(/<h1>.*?<\/h1>/, '');
  const texts = body.split(/<[^>]*>/).map(decode);
  const attributes = [...body.matchAll(/(?:aria-label|placeholder|title|data-empty)="([^"]*)"/g)].map((m) => decode(m[1]));
  assert.deepEqual(missing([...texts, ...attributes].filter((t) => t && !wordless(t))), []);
});

test('no text hides in the style sheet, where it cannot be translated', () => {
  assert.deepEqual([...read('../styles.css').matchAll(/content:\s*['"]([^'"]*[a-z]{3}[^'"]*)['"]/gi)].map((m) => m[1]), []);
});

test('Vietnamese: every text written by the code', () => {
  // Whole sentences and labels in the parts that write to the page.
  const files = ['ui/account.js', 'ui/admin.js', 'ui/buy.js', 'ui/shop.js', 'ui/library.js', 'ui/transcribe.js', 'ui/score.js', 'ui/jazzier.js', 'ui/band.js', 'ui/ear.js', 'ui/voicing-panel.js', 'ui/chords.js', 'music/voicing-book.js', 'music/chord-ideas.js', 'ui/keyboard.js', 'input/capture.js', 'input/file.js', 'input/video.js'];
  const texts = files.flatMap((f) => {
    const code = read(`../src/${f}`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
    const strings = [...code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)].map((m) => JSON.parse(`"${(m[1] ?? m[2]).replace(/\\'/g, "'").replace(/(?<!\\)"/g, '\\"')}"`));
    // `Couldn't draw the score: ${why}`: what fills a gap does not matter here.
    const templates = [...code.matchAll(/`([^`]*)`/g)].map((m) => m[1].replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, 'C7').replace(/\\u([0-9A-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
    strings.push(...templates.filter((t) => /[a-z]{3,} |[a-z]{4,}$/.test(t)));
    const errors = new Set([...code.matchAll(/new Error\(\s*'([^']*)'/g)].map((m) => m[1])); // seen by developers only
    return strings.filter((t) => /^[A-Z■▶][^=<>_]*[a-z][.!?…]?$/.test(t) && !/^[A-Z][a-zA-Z]+(Error|Key|Audio)$/.test(t) && !errors.has(t));
  }).flatMap((t) => t.split('**')).map((t) => t.trim()).filter((t) => t.length > 1 && !['Enter', 'Escape', 'Space', 'Backspace', 'Endless'].includes(t) && !/\S\.[a-z]+$/.test(t));
  assert.ok(texts.length > 30, `found the texts (${texts.length})`);
  assert.deepEqual(missing(texts), []);
});

test('Vietnamese: ear training, all levels', () => {
  const texts = [...LEVELS.map((l) => l.name), ...INVERSIONS, ...PLAYERS.flatMap((p) => [p.name, `${p.name} volume`]), ...STYLES.map((s) => s.name)];
  for (const l of LEVELS) {
    texts.push(...l.qualities.filter((q) => l.kind === 'quality' || l.kind === 'extension').map(qualityLabel));
    for (let i = 0; i < 40; i++) {
      const q = makeQuestion(l.id);
      texts.push(q.prompt, `It was ${prettySymbol(q.explain)}.`, `Level 1: ${l.name}`);
      texts.push(`The chord was ${prettySymbol(q.explain)}: C E G. Missing: E. Extra: F A.`);
    }
  }
  assert.deepEqual(missing(texts.filter((t) => !wordless(t))), []);
  assert.equal(vietnamese('It was C♯m7 (Minor 7th).'), 'Đó là C♯m7 (Thứ bảy (m7)).');
  assert.equal(vietnamese('It was F, 1st inversion.'), 'Đó là F, đảo 1.');
  assert.equal(vietnamese('Level 2: Triads +'), 'Cấp 2: Hợp âm ba +');
});

test('Vietnamese: jazzier chords, every explanation', () => {
  const texts = JAZZ.flatMap((l) => [l.name, l.hint]);
  for (const root of ['C', 'F#', 'Bb']) for (const { quality } of CHORD_TYPES) for (const level of [1, 2, 3]) {
    const { chords } = readChords(`${root}${quality} F Dm G7 C`);
    texts.push(`Find it for me (${keyName(keyOfChords(chords))})`);
    for (const passing of [false, true]) for (const step of jazzier(chords, { level, passing })) for (const to of step.options) texts.push(prettySymbol(explain(step, to)));
  }
  assert.deepEqual(missing(texts), []);
  const [step] = jazzier(readChords('C').chords, { level: 2 });
  assert.equal(vietnamese(explain(step)), 'Thêm nốt 7 trưởng (B) và nốt 9 (D).');
  assert.ok(!texts.map(vietnamese).some((t) => /\b(the|and|Adds|flat|sharp)\b/.test(t)), 'nothing left in English');
});

test('Vietnamese: voicings and messages', () => {
  const names = CHORD_TYPES.flatMap(({ quality }) => suggestVoicings(`C${quality}`).map((v) => v.name));
  assert.deepEqual(missing([...names, 'Voicings for Dm9', 'Play Dm9']), []);
  const errors = ['NotAllowedError', 'NotFoundError', 'NoAudioTrackError', 'x'].flatMap((name) => [describeMicFailure({ name }), describeCaptureFailure({ name })]);
  assert.deepEqual(missing(errors.map((t) => t.split('**')[0])), []);
  assert.equal(vietnamese('Listening closely 45%'), 'Đang nghe kỹ 45%');
  assert.equal(vietnamese('Listening · analysing… 2.0 s behind'), 'Đang nghe · đang phân tích… chậm 2.0 giây');
});

test('Vietnamese: chord names, numbers and links stay as they are', () => {
  for (const t of ['Dm9', 'C♯m7♭5', '121', '0:04', 'G7/B', 'https://youtu.be/x', '']) assert.equal(vietnamese(t), null, t);
});

test('Vietnamese: no entry twice, no gap lost', () => {
  const keys = ENTRIES.map(([en]) => en);
  assert.equal(new Set(keys).size, keys.length);
  for (const [en, vi] of ENTRIES) assert.deepEqual((vi.match(/\{\w+\}/g) ?? []).sort(), (en.match(/\{\w+\}/g) ?? []).sort(), en);
});

test('Vietnamese: every entry with a gap is the one that is used for its own text', () => {
  for (const [en, vi] of ENTRIES) {
    if (!/\{\w+\}/.test(en)) continue;
    const fill = (text) => text.replace(/\{(\w+)\}/g, (_, name) => `7${name.length}`);
    assert.equal(vietnamese(fill(en)), fill(vi), en);
  }
});
