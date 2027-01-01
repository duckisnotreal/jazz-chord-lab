import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAsBlob } from 'node:fs';
import { boxes, inside, name, videoSound } from '../src/input/video-sound.js';
import { canCarry, withSound } from '../src/clear/mp4.js';
import { kindsFor, nameFor } from '../src/clear/take.js';

const clip = (kind) => openAsBlob(new URL(`./clips/clip.${kind}`, import.meta.url).pathname);
const view = async (blob) => new DataView(await blob.arrayBuffer());
const u32 = (...x) => Uint8Array.from(x.flatMap((v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]));
const box = (kind, ...parts) => new Uint8Array([...u32(8 + parts.reduce((n, x) => n + x.length, 0)), ...Buffer.from(kind), ...parts.flatMap((x) => [...x])]);
const list = (v, range) => [...boxes(v, ...range)];
const bytesOf = (v, a, b) => new Uint8Array(v.buffer, v.byteOffset + a, b - a);
const movie = (v) => list(v, [0, v.byteLength]).find(([kind]) => kind === 'moov').slice(1);
const tracks = (v) => list(v, movie(v)).filter(([kind]) => kind === 'trak').map(([, a, b]) => [a, b]);
const kindOf = (v, track) => name(v, inside(v, track, 'mdia', 'hdlr')[0] + 8);
const only = (v, kind) => tracks(v).filter((t) => kindOf(v, t) === kind);

/** Every sample of a track, as the players find it. */
function samples(v, track) {
  const table = (kind) => inside(v, track, 'mdia', 'minf', 'stbl', kind)?.[0];
  const [sizes, chunks, places] = [table('stsz'), table('stsc'), table('stco')];
  const same = v.getUint32(sizes + 4);
  const out = [];
  for (let chunk = 1, entry = 0; chunk <= v.getUint32(places + 4); chunk++) {
    if (entry + 1 < v.getUint32(chunks + 4) && v.getUint32(chunks + 8 + 12 * (entry + 1)) <= chunk) entry++;
    let at = v.getUint32(places + 4 + 4 * chunk);
    for (let i = 0; i < v.getUint32(chunks + 12 + 12 * entry); i++) {
      const size = same || v.getUint32(sizes + 12 + 4 * out.length);
      out.push(Buffer.from(bytesOf(v, at, at + size)));
      at += size;
    }
  }
  return out;
}

/** A new sound of `many` frames, each with bytes of its own. */
const sound = (many = 90, more = {}) => ({
  frames: Array.from({ length: many }, (_, i) => Uint8Array.from({ length: 150 + (i % 90) }, (_, j) => (i * 31 + j * 7) & 255)),
  rate: 48000, channels: 2, before: 1024, length: 2 * 48000, ...more,
});

async function check(file, given, kind) {
  const made = await withSound(file, given);
  const [old, v] = [await view(file), await view(made)];
  assert.deepEqual(only(v, 'vide').map((t) => samples(v, t)), only(old, 'vide').map((t) => samples(old, t)), 'every picture is the same, byte for byte');
  assert.equal(only(v, 'soun').length, 1);
  assert.deepEqual(samples(v, only(v, 'soun')[0]), given.frames.map((x) => Buffer.from(x)), 'and the sound is the new one');
  assert.equal(made.type, kind);
  if (!only(v, 'vide').length) return v;
  const read = await videoSound(made);
  assert.ok(Math.abs(read.from - given.before / given.rate) < 1e-3, `the silence of the encoder is known (${read.from})`);
  assert.ok(Math.abs(read.length - given.length / given.rate) < 0.01, `${read.length} s`);
  return v;
}

test('withSound: an MP4 and a MOV keep their picture', async () => {
  await check(await clip('mp4'), sound(), 'video/mp4');
  await check(await clip('mov'), sound(), 'video/quicktime');
  await check(await clip('mp4'), sound(47, { channels: 1, rate: 44100, length: 47 * 1024 }), 'video/mp4');
});

/** The clip with its index in front, as the videos of the web have it. */
async function indexFirst(file, room = 0) {
  const v = await view(file);
  const [a, b] = movie(v);
  const index = bytesOf(v, a - 8, b).slice();
  const shift = index.length + room;
  const w = new DataView(index.buffer);
  for (const [, x, y] of list(w, [8, index.length]).filter(([kind]) => kind === 'trak')) {
    const at = inside(w, [x, y], 'mdia', 'minf', 'stbl', 'stco')[0];
    for (let i = 0; i < w.getUint32(at + 4); i++) w.setUint32(at + 8 + 4 * i, w.getUint32(at + 8 + 4 * i) + shift);
  }
  const head = list(v, [0, v.byteLength])[0][2];
  return new Blob([file.slice(0, head), index, ...(room ? [box('free', new Uint8Array(room - 8))] : []), file.slice(head, a - 8)]);
}

test('withSound: an index in front of the film, with room for the new one and without', async () => {
  const file = await indexFirst(await clip('mp4'));
  await check(file, sound(20), 'video/mp4'); // shorter than the old one: it takes its place
  await check(file, sound(400), 'video/mp4'); // longer: it goes to the end
  await check(await indexFirst(await clip('mov'), 64), sound(), 'video/quicktime');
});

test('withSound: a film that goes on to the end of its file gets an end', async () => {
  const front = await view(await indexFirst(await clip('mp4')));
  const at = list(front, [0, front.byteLength]).find(([kind]) => kind === 'mdat')[1] - 8;
  front.setUint32(at, 0);
  const file = new Blob([front]);
  const v = await check(file, sound(400), 'video/mp4');
  assert.equal(v.getUint32(at), front.byteLength - at);
});

test('withSound: a second sound track goes, and nothing speaks of it any more', async () => {
  const v = await view(await clip('mp4'));
  const [a, b] = movie(v);
  const extra = bytesOf(v, ...only(v, 'soun')[0]).slice();
  const head = list(new DataView(extra.buffer), [0, extra.length]).find(([kind]) => kind === 'tkhd')[1];
  extra.set(u32(77), head + 12);
  const [film] = only(v, 'vide');
  const parts = list(v, [a, b]).map(([kind, x, y]) => (x === film[0] ? box(kind, bytesOf(v, x, y), box('tref', box('fall', u32(77)), box('cdsc', u32(2)))) : box(kind, bytesOf(v, x, y))));
  const file = new Blob([bytesOf(v, 0, a - 8), box('moov', ...parts, box('trak', extra))]);
  const made = await check(file, sound(), 'video/mp4');
  const tref = inside(made, only(made, 'vide')[0], 'tref');
  assert.deepEqual(list(made, tref).map(([kind]) => kind), ['cdsc']);
});

test('withSound: a sound that begins later than the picture still does', async () => {
  const v = await view(await clip('mp4'));
  const [a, b] = movie(v);
  const track = only(v, 'soun')[0];
  const later = list(v, track).map(([kind, x, y]) => (kind === 'edts' ? box('edts', box('elst', u32(0, 2, 500, 0xffffffff, 0x10000, 2000, 1024, 0x10000))) : box(kind, bytesOf(v, x, y))));
  const file = new Blob([bytesOf(v, 0, a - 8), box('moov', ...list(v, [a, b]).map(([kind, x, y]) => (x === track[0] ? box('trak', ...later) : box(kind, bytesOf(v, x, y)))))]);
  const late = (await videoSound(file)).late;
  assert.ok(late > 0.4, `${late} s`);
  const made = await withSound(file, sound());
  assert.equal((await videoSound(made)).late, late);
});

test('a recording without a picture is an M4A, and keeps its kind', async () => {
  const v = await view(await clip('mp4'));
  const [a, b] = movie(v);
  const [film] = only(v, 'vide');
  const file = new Blob([bytesOf(v, 0, a - 8), box('moov', ...list(v, [a, b]).filter(([, x]) => x !== film[0]).map(([kind, x, y]) => box(kind, bytesOf(v, x, y))))]);
  assert.equal(await canCarry(file), 'm4a');
  await check(file, sound(60, { channels: 1 }), 'audio/mp4');
  assert.deepEqual(await kindsFor(file), ['m4a', 'mp3', 'wav']);
});

test('what cannot carry another sound is known beforehand', async () => {
  assert.equal(await canCarry(await clip('mp4')), 'video');
  assert.equal(await canCarry(await clip('aac')), null);
  assert.equal(await canCarry(new Blob([])), null);
  assert.equal(await canCarry(new Blob([new Uint8Array(500).fill(9)])), null);
  const v = await view(await clip('mp4'));
  const [a, b] = movie(v);
  const silent = new Blob([bytesOf(v, 0, a - 8), box('moov', ...list(v, [a, b]).filter(([, x]) => x !== only(v, 'soun')[0][0]).map(([kind, x, y]) => box(kind, bytesOf(v, x, y))))]);
  assert.equal(await canCarry(silent), null, 'a film without sound');
  assert.equal(await canCarry(new Blob([await clip('mp4'), box('moof', new Uint8Array(20))])), null, 'a film in many small ones');
  assert.deepEqual(await kindsFor(new Blob([v.buffer.slice(0, 3000)])), ['mp3', 'wav'], 'a download that broke off');
  assert.equal(await withSound(await clip('aac'), sound()), null);
});

test('the new file has the name of the old one, and a word more', () => {
  const name = (old, kind) => nameFor({ name: old }, kind, 'clear');
  assert.equal(name('IMG_3082.MOV', 'video'), 'IMG_3082 (clear).MOV');
  assert.equal(name('My song.m4a', 'm4a'), 'My song (clear).m4a');
  assert.equal(name('My song.v2.mp4', 'mp3'), 'My song.v2 (clear).mp3');
  assert.equal(name('recording', 'video'), 'recording (clear).mp4');
  assert.equal(name('.mp3', 'wav'), 'Noctave (clear).wav');
});
