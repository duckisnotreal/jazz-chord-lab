import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { hasLetters, outline, textWidth, toPdf } from '../src/export/pdf.js';

const file = (name) => new Uint8Array(readFileSync(new URL(`../vendor/pdf-fonts/${name}`, import.meta.url)));
const letters = JSON.parse(readFileSync(new URL('../vendor/pdf-fonts/fonts.json', import.meta.url), 'utf8'));
const black = [0, 0, 0];
const line = { kind: 'path', d: 'M20 30L400 30', fill: null, stroke: black, width: 1, dash: [] };
const text = (words, more = {}) => ({ kind: 'text', x: 20, y: 60, size: 20, text: words, style: 'regular', fill: black, ...more });

/** The objects of a PDF, found through its own table. */
function read(pdf) {
  const raw = Buffer.from(pdf).toString('latin1');
  const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(raw)[1]);
  assert.equal(raw.slice(table, table + 5), 'xref\n');
  const count = Number(/^xref\n0 (\d+)\n/.exec(raw.slice(table))[1]);
  const rows = raw.slice(raw.indexOf('\n', table + 5) + 1).slice(0, 20 * count);
  const objects = [null];
  for (let i = 1; i < count; i++) {
    const at = Number(rows.slice(20 * i, 20 * i + 10));
    assert.ok(raw.startsWith(`${i} 0 obj\n`, at), `object ${i} is where the table says`);
    const body = raw.slice(at, raw.indexOf('endobj', at));
    const start = body.indexOf('stream\n') + 7;
    const long = Number(/\/Length (\d+)/.exec(body)?.[1]);
    const inside = body.includes('stream\n') ? Buffer.from(raw.slice(at + start, at + start + long), 'latin1') : null;
    if (inside) assert.ok(raw.startsWith('\nendstream', at + start + long), `the length of stream ${i}`);
    objects.push({ body, stream: inside && (body.includes('/FlateDecode') ? inflateSync(inside) : inside) });
  }
  return { raw, objects, pages: objects.slice(1).filter((o) => o.body.includes('/Type/Page/')).map((o) => objects[Number(/\/Contents (\d+)/.exec(o.body)[1])].stream.toString()) };
}
const words = (page) => [...page.matchAll(/<([0-9a-f]+)> Tj/g)].map(([, hex]) => hex.match(/.{4}/g).map((h) => [...letters.chars][parseInt(h, 16) - 1]).join(''));

test('PDF: straight lines and curves', () => {
  assert.equal(outline('M20 176.5L401.734 176.5'), '20 176.5 m\n401.73 176.5 l');
  assert.equal(outline('M1 2H5V9Z'), '1 2 m\n5 2 l\n5 9 l\nh');
  assert.equal(outline('M0 0C1,2,3,4,5,6'), '0 0 m\n1 2 3 4 5 6 c');
  assert.equal(outline('M0 0Q3 3 6 0'), '0 0 m\n2 2 4 2 6 0 c', 'a curve with one handle');
  assert.equal(outline('M0 0 1 1-2-3'), '0 0 m\n1 1 l\n-2 -3 l', 'more points after M, and signs without spaces');
  assert.throws(() => outline('M0 0l1 1'), /not known/);
});

test('PDF: the arcs of a dot make a circle', () => {
  const curves = outline('M291.52 201.5 A2 2 0 0 0 287.52 201.5M287.52 201.5 A2 2 0 0 0 291.52 201.5').split('\n');
  let from = null;
  let seen = 0;
  for (const row of curves) {
    const v = row.match(/-?[\d.]+/g).map(Number);
    if (row.endsWith('c')) {
      for (const t of [0.25, 0.5, 0.75, 1]) {
        const at = (i) => (1 - t) ** 3 * from[i] + 3 * t * (1 - t) ** 2 * v[i] + 3 * t * t * (1 - t) * v[i + 2] + t ** 3 * v[i + 4];
        assert.ok(Math.abs(Math.hypot(at(0) - 289.52, at(1) - 201.5) - 2) < 0.02);
        seen++;
      }
    }
    from = v.slice(-2);
  }
  assert.equal(seen, 16);
  // The way round: with sweep 1 the upper half (y grows downwards) goes from left to right.
  assert.match(outline('M0 0A5 5 0 0 1 10 0'), / 5 -5 c/);
  assert.match(outline('M0 0A5 5 0 0 0 10 0'), / 5 5 c/);
});

test('PDF: pages, text and title can be read back', async () => {
  const title = 'Ro\u0302\u0300i Em Se\u0303 Ga\u0323\u0306p'; // letters and accents apart, as file names of a Mac have them
  const pdf = await toPdf([
    { width: 1000, height: 1414, shapes: [line, text(title), text('B♭m7♭5/F♯')] },
    { width: 1000, height: 1414, shapes: [text('mp', { style: 'bolditalic' }), line] },
  ], { title, letters, fonts: { regular: file('regular.ttf'), bolditalic: file('bolditalic.ttf') } });
  const { raw, objects, pages } = read(pdf);
  assert.ok(raw.startsWith('%PDF-1.5\n'));
  assert.equal(pages.length, 2);
  assert.deepEqual(words(pages[0]), ['Rồi Em Sẽ Gặp', 'B♭m7♭5/F♯', '1 / 2']);
  assert.deepEqual(words(pages[1]), ['mp', '2 / 2']);
  const stored = /\/Title<feff([0-9a-f]+)>/.exec(raw)[1].match(/.{4}/g).map((h) => String.fromCharCode(parseInt(h, 16))).join('');
  assert.equal(stored, 'Rồi Em Sẽ Gặp');
  for (const style of ['regular', 'bolditalic']) assert.ok(objects.some((o) => o?.stream && Buffer.compare(o.stream, Buffer.from(file(`${style}.ttf`))) === 0), `${style} is in the file`);
  assert.match(raw, /\/MediaBox\[0 0 595.28 841.89\]/);
});

test('PDF: one page has no number, and an empty title is no trouble', async () => {
  const { pages } = read(await toPdf([{ width: 1000, height: 1414, shapes: [line] }], { letters, fonts: { regular: file('regular.ttf') } }));
  assert.deepEqual(words(pages[0]), []);
});

test('PDF: a picture of letters, and what is see-through is not painted', async () => {
  const pixels = { width: 2, height: 1, gray: Uint8Array.of(0, 255) };
  const { objects, pages, raw } = read(await toPdf([{ width: 100, height: 100, shapes: [{ kind: 'image', x: 10, y: 20, w: 4, h: 2, pixels }, { ...line, stroke: null }] }], { letters, fonts: { regular: file('regular.ttf') } }));
  assert.match(pages[0], /q 4 0 0 -2 10 22 cm \/i0 Do Q/);
  assert.doesNotMatch(pages[0], / [mlSf]\b/);
  assert.match(raw, /\/XObject<<\/i0 \d+ 0 R>>/);
  assert.ok(objects.some((o) => o?.stream?.equals(Buffer.of(0, 255))));
});

test('PDF: where a browser cannot pack, the file is only larger', async (t) => {
  const pack = globalThis.CompressionStream;
  t.after(() => (globalThis.CompressionStream = pack));
  delete globalThis.CompressionStream;
  const { raw, pages } = read(await toPdf([{ width: 1000, height: 1414, shapes: [line, text('Cmaj7')] }], { letters, fonts: { regular: file('regular.ttf') } }));
  assert.doesNotMatch(raw, /FlateDecode/);
  assert.deepEqual(words(pages[0]), ['Cmaj7']);
});

test('PDF: the fonts have the letters of a sheet', () => {
  for (const good of ['Rồi Em Sẽ Gặp Một Chàng Trai Khác', 'Đừng Hỏi Em, Ước Gì (piano)', 'C♯m7♭5/G♯', 'rit. a tempo con Ped. 8va = 56', 'Für Elise – “Clair de lune”…', 'mMaj7 ø °']) assert.ok(hasLetters(letters, good), good);
  for (const other of ['夜に駆ける', 'Песня', '🎹']) assert.ok(!hasLetters(letters, other), other);
  const count = [...letters.chars].length;
  assert.equal(count, letters.chars.length, 'one place for each letter');
  for (const [style, { widths }] of Object.entries(letters.styles)) {
    assert.equal(widths.length, count, style);
    const data = Buffer.from(file(`${style}.ttf`));
    const tables = Object.fromEntries(Array.from({ length: data.readUInt16BE(4) }, (_, i) => [data.toString('latin1', 12 + 16 * i, 16 + 16 * i), data.readUInt32BE(20 + 16 * i)]));
    assert.ok(data.readUInt16BE(tables['maxp'] + 4) > count);
    const wide = (glyph) => Math.round((data.readUInt16BE(tables['hmtx'] + 4 * glyph) * 1000) / data.readUInt16BE(tables['head'] + 18));
    for (const c of 'A♭ồi') assert.equal(widths[letters.chars.indexOf(c)], wide(letters.chars.indexOf(c) + 1), `${style} ${c}`);
  }
  assert.ok(Math.abs(textWidth(letters, { text: 'Cm7', style: 'regular', size: 1000 }) - (667 + 778 + 500)) <= 2);
});
