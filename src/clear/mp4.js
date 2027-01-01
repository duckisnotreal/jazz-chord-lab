// Gives a video another sound and leaves its picture alone. Nothing is made anew but the sound: every byte of the old file stays where
// it is, the new sound is put behind it, and the index (moov) is written again so that it points there. So the picture cannot get
// worse, and a film of a gigabyte is never read into memory: the new file is a list of pieces of the old one.
import { boxes, inside, name } from '../input/video-sound.js';

const MAX_INDEX = 64 * 2 ** 20; // bytes
const FRAME = 1024; // samples of an AAC frame
const TOGETHER = 48; // frames that lie together: about a second
const FAR = 2 ** 32; // bytes: places behind this need longer numbers
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];

const u16 = (...x) => x.flatMap((v) => [(v >> 8) & 255, v & 255]);
const u32 = (...x) => x.flatMap((v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
const u64 = (v) => u32(Math.floor(v / FAR), v % FAR);
const text = (x) => [...x].map((c) => c.charCodeAt(0));
const zeros = (n) => new Array(n).fill(0);

/** One box: its size, its name and what is in it (lists of bytes). */
function box(kind, ...parts) {
  const size = 8 + parts.reduce((sum, x) => sum + x.length, 0);
  const out = new Uint8Array(size);
  out.set(u32(size));
  out.set(text(kind), 4);
  let at = 8;
  for (const x of parts) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

/** The boxes of the file itself: [{kind, at, head, size, open}]; null when it is no MP4 or MOV. open: it goes on to the end of the file. */
async function outline(file) {
  const all = [];
  for (let at = 0; at + 8 <= file.size; ) {
    const v = new DataView(await file.slice(at, at + 16).arrayBuffer());
    const kind = name(v, 4);
    let size = v.getUint32(0);
    let head = 8;
    const open = size === 0;
    if (open) size = file.size - at;
    else if (size === 1 && v.byteLength === 16) {
      size = Number(v.getBigUint64(8));
      head = 16;
    }
    if (!all.length && !['ftyp', 'wide', 'moov', 'mdat', 'free', 'skip'].includes(kind)) return null;
    if (size < head || at + size > file.size) break; // something behind the film that does not belong to it
    all.push({ kind, at, head, size, open });
    at += size;
  }
  return all;
}

const childrenOf = (v, range) => [...boxes(v, ...range)].map(([kind, a, b]) => ({ kind, range: [a, b], bytes: new Uint8Array(v.buffer, v.byteOffset + a, b - a) }));

/** A description of AAC for the players: what a decoder has to know, in the wrapping they expect. */
function describe({ config, rate, channels }, quicktime) {
  const part = (tag, bytes) => [tag, 128, 128, 128, bytes.length, ...bytes];
  const esds = box('esds', u32(0), part(3, [...u16(0), 0, ...part(4, [0x40, 0x15, 0, 0, 0, ...u32(0, 0), ...part(5, [...config])]), ...part(6, [2])]));
  const common = [...zeros(6), ...u16(1)];
  const entry = quicktime
    ? box('mp4a', common, u16(1, 0, 0, 0, channels, 16, 0xfffe, 0, rate, 0), u32(FRAME, 0, 0, 2), box('wave', box('frma', text('mp4a')), box('mp4a', u32(0)), esds, u32(8, 0)))
    : box('mp4a', common, zeros(8), u16(channels, 16, 0, 0, rate, 0), esds);
  return box('stsd', u32(0, 1), entry);
}

/** The bytes that describe the AAC of a track; null when it is something else. */
function configOf(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = 0;
  while (at + 8 < bytes.length && name(v, at) !== 'esds') at++;
  for (at += 8; at + 2 < bytes.length; at++) {
    if (bytes[at] !== 5) continue; // the tag of what the decoder has to know; its size is written in one to four bytes
    let size = 0;
    let p = at + 1;
    while (bytes[p] & 128) size = (size << 7) | (bytes[p++] & 127);
    size = (size << 7) | bytes[p++];
    if (size >= 2 && size <= 32 && p + size <= bytes.length) return bytes.subarray(p, p + size);
  }
  return null;
}

/**
 * @typedef {{frames:Uint8Array[], rate:number, channels:number, before:number, length:number}} Sound AAC frames; the music begins after
 *   `before` samples and is `length` samples long
 */

/** A track with the new sound, made from the old one: its number, language and delay stay. */
function soundTrack(v, track, sound, { movieScale, places, far, quicktime }) {
  const config = new Uint8Array(u16((2 << 11) | (RATES.indexOf(sound.rate) << 7) | (sound.channels << 3)));
  const played = Math.round((sound.length / sound.rate) * movieScale);
  // A sound track that begins later than the picture says so with an empty piece in front.
  const list = inside(v, track, 'edts', 'elst')?.[0];
  let wait = 0;
  if (list !== undefined && v.getUint32(list + 4) > 0) {
    const long = v.getUint8(list) === 1;
    const from = long ? Number(v.getBigInt64(list + 16)) : v.getInt32(list + 12);
    if (from === -1) wait = long ? Number(v.getBigUint64(list + 8)) : v.getUint32(list + 8);
  }
  const edits = [...(wait ? [[wait, -1]] : []), [played, sound.before]];
  const edts = box('edts', box('elst', u32(0, edits.length), ...edits.map(([long, from]) => [...u32(long, from), ...u16(1, 0)])));
  const many = sound.frames.length;
  const rest = many % TOGETHER;
  const runs = [...(many >= TOGETHER ? [[1, TOGETHER]] : []), ...(rest ? [[places.length, rest]] : [])];

  const table = (stsd) =>
    box(
      'stbl',
      stsd,
      box('stts', u32(0, 1, many, FRAME)),
      box('stsc', u32(0, runs.length), ...runs.map(([first, frames]) => u32(first, frames, 1))),
      box('stsz', u32(0, 0, many), Uint8Array.from(sound.frames.flatMap((x) => u32(x.length)))),
      far ? box('co64', u32(0, places.length), ...places.map(u64)) : box('stco', u32(0, places.length), ...places.map((x) => u32(x))),
      // (Each frame needs the one before it: players that jump to a place have to know.)
      box('sgpd', [1, 0, 0, 0], text('roll'), u32(2, 1), u16(0xffff)),
      box('sbgp', u32(0), text('roll'), u32(1, many, 1)),
    );
  const mediaOf = (range) =>
    box(
      'mdia',
      ...childrenOf(v, range).map(({ kind, range: inner, bytes }) => {
        if (kind === 'mdhd') {
          const long = bytes[0] === 1;
          const language = bytes.subarray(long ? 32 : 20, long ? 36 : 24);
          const times = long ? [...bytes.subarray(8, 12), ...bytes.subarray(16, 20)] : bytes.subarray(4, 12);
          return box('mdhd', u32(0), times, u32(sound.rate, many * FRAME), language);
        }
        if (kind !== 'minf') return box(kind, bytes);
        return box(
          'minf',
          ...childrenOf(v, inner).map((x) => {
            if (x.kind !== 'stbl') return box(x.kind, x.bytes);
            const old = childrenOf(v, x.range).find((y) => y.kind === 'stsd')?.bytes;
            const same = old && name(new DataView(old.buffer, old.byteOffset), 12) === 'mp4a' && configOf(old)?.join() === config.join();
            return table(same ? box('stsd', old) : describe({ ...sound, config }, quicktime));
          }),
        );
      }),
    );

  return box(
    'trak',
    ...childrenOf(v, track).flatMap(({ kind, range, bytes }) => {
      if (kind === 'tkhd') {
        const head = bytes.slice();
        head[3] |= 1; // it is played
        const long = head[0] === 1;
        head.set(long ? u64(wait + played) : u32(wait + played), long ? 28 : 20);
        return [box('tkhd', head), edts];
      }
      if (kind === 'edts' || kind === 'tref') return [];
      return [kind === 'mdia' ? mediaOf(range) : box(kind, bytes)];
    }),
  );
}

const numberOf = (v, track) => {
  const head = inside(v, track, 'tkhd')[0];
  return v.getUint32(head + (v.getUint8(head) === 1 ? 20 : 12));
};

/** A track as it is, but without what it says about tracks that are gone. */
function otherTrack(v, track, gone) {
  const children = childrenOf(v, track);
  if (!children.some((x) => x.kind === 'tref')) return box('trak', ...children.map((x) => box(x.kind, x.bytes)));
  return box(
    'trak',
    ...children.flatMap((x) => {
      if (x.kind !== 'tref') return [box(x.kind, x.bytes)];
      const left = childrenOf(v, x.range).flatMap((ref) => {
        const numbers = [];
        for (let at = ref.range[0]; at + 4 <= ref.range[1]; at += 4) if (!gone.includes(v.getUint32(at))) numbers.push(v.getUint32(at));
        return numbers.length ? [box(ref.kind, u32(...numbers))] : [];
      });
      return left.length ? [box('tref', ...left)] : [];
    }),
  );
}

/** What has to be known of a file before its sound can be changed; null for a file of another kind, or one that is written in many small films, one after another. */
async function study(file) {
  const all = await outline(file);
  const index = all?.find((x) => x.kind === 'moov');
  if (!index || index.size > MAX_INDEX || all.some((x) => x.kind === 'moof')) return null;
  const v = new DataView(await file.slice(index.at + index.head, index.at + index.size).arrayBuffer());
  const children = childrenOf(v, [0, v.byteLength]);
  const movie = children.find((x) => x.kind === 'mvhd');
  if (!movie || children.some((x) => x.kind === 'mvex' || x.kind === 'cmov')) return null;
  const tracks = children.filter((x) => x.kind === 'trak');
  const what = (x) => {
    const at = inside(v, x.range, 'mdia', 'hdlr')?.[0];
    return at === undefined ? '' : name(v, at + 8);
  };
  const isAac = (x) => {
    const at = inside(v, x.range, 'mdia', 'minf', 'stbl', 'stsd')?.[0];
    return at !== undefined && name(v, at + 12) === 'mp4a';
  };
  const sounds = tracks.filter((x) => what(x) === 'soun');
  const mine = sounds.find(isAac) ?? sounds[0];
  const open = all.find((x) => x.open && x !== index);
  if (!mine || open?.size >= FAR) return null;
  return { all, index, v, children, movieScale: v.getUint32(movie.range[0] + (movie.bytes[0] === 1 ? 20 : 12)), sounds, mine, open, film: tracks.some((x) => what(x) === 'vide') };
}

/** Whether a file can be given another sound, and what it is. @param {Blob} file @returns {Promise<'video'|'m4a'|null>} */
export async function canCarry(file) {
  const known = await study(file);
  return known && (known.film ? 'video' : 'm4a');
}

/**
 * The same video with another sound; or the same M4A file, which is a video without a picture.
 * @param {Blob} file an MP4, MOV or M4A file
 * @param {Sound} sound
 * @returns {Promise<Blob|null>} null when it cannot be done, see canCarry
 */
export async function withSound(file, sound) {
  const known = await study(file);
  if (!known) return null;
  const { all, index, v, children, movieScale, sounds, mine, open, film } = known;
  const gone = sounds.filter((x) => x !== mine).map((x) => numberOf(v, x.range)); // the same sound once more, for other speakers

  const start = all[0].kind === 'ftyp' ? new DataView(await file.slice(all[0].at + 8, all[0].at + 12).arrayBuffer()) : null;
  const quicktime = !start || name(start, 0) === 'qt  ';

  // An index at the end of the file is replaced; one in front becomes an empty place, or the new one takes its place.
  const end = all.at(-1);
  const atEnd = end === index;
  const kept = atEnd ? index.at : end.at + end.size;
  const size = sound.frames.reduce((sum, x) => sum + x.length, 0);
  const far = kept + size + 16 >= FAR;
  const places = [];
  let at = kept + 8;
  sound.frames.forEach((x, i) => {
    if (i % TOGETHER === 0) places.push(at);
    at += x.length;
  });
  const fresh = box(
    'moov',
    ...children.flatMap((x) => {
      if (x.kind !== 'trak' || !sounds.includes(x)) return [x.kind === 'trak' ? otherTrack(v, x.range, gone) : box(x.kind, x.bytes)];
      return x === mine ? [soundTrack(v, x.range, sound, { movieScale, places, far, quicktime })] : [];
    }),
  );

  const changes = []; // pieces of the old file that are written anew: [from, to, bytes]
  const room = index.size - fresh.length;
  const fits = !atEnd && (room === 0 || room >= 8);
  if (fits) changes.push([index.at, index.at + index.size, [fresh, ...(room ? [new Uint8Array([...u32(room), ...text('free')]), new Uint8Array(room - 8)] : [])]]);
  else if (!atEnd) changes.push([index.at + 4, index.at + 8, [new Uint8Array(text('free'))]]);
  if (open) changes.push([open.at, open.at + 4, [new Uint8Array(u32(open.size))]]);
  changes.sort((a, b) => a[0] - b[0]);
  const pieces = [];
  let from = 0;
  for (const [a, b, bytes] of changes) {
    pieces.push(file.slice(from, a), ...bytes);
    from = b;
  }
  pieces.push(file.slice(from, kept), new Uint8Array([...u32(size + 8), ...text('mdat')]), ...sound.frames);
  if (!fits) pieces.push(fresh);
  return new Blob(pieces, { type: !film ? 'audio/mp4' : quicktime ? 'video/quicktime' : 'video/mp4' });
}
