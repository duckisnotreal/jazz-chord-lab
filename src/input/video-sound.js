// The sound of a video file, without its picture. A video from a phone's camera can
// be hundreds of megabytes; reading all of it to get at the sound is more than a
// phone's browser can hold. An MP4 or MOV file has an index (moov) that says where
// every piece of sound is: only the index and those pieces are read. The pieces
// (AAC frames) get the short header (ADTS) that lets a browser decode them alone.

const MAX_INDEX = 64 * 2 ** 20; // bytes
const AT_ONCE = 8; // reads at a time
const JOIN = 4096; // pieces closer than this are read together
const ADTS = 7; // bytes
const FRAME = 1024; // samples
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

export const name = (v, at) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));

/** The boxes between two places: [name, start of the content, end]. */
export function* boxes(v, from, to) {
  for (let at = from; at + 8 <= to; ) {
    let size = v.getUint32(at);
    let head = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = Number(v.getBigUint64(at + 8));
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head || at + size > to) return;
    yield [name(v, at + 4), at + head, at + size];
    at += size;
  }
}

/** The content of a box inside boxes, e.g. ['mdia', 'minf']. */
export function inside(v, range, ...path) {
  for (const want of path) {
    if (!range) return null;
    let found = null;
    for (const [n, a, b] of boxes(v, ...range)) {
      if (n === want) {
        found = [a, b];
        break;
      }
    }
    range = found;
  }
  return range;
}

/** The index of the file, wherever it is. */
async function readIndex(file) {
  const read = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
  let at = 0;
  for (let i = 0; i < 10_000 && at + 8 <= file.size; i++) {
    const v = await read(at, at + 16);
    let size = v.getUint32(0);
    let head = 8;
    if (size === 1 && v.byteLength === 16) {
      size = Number(v.getBigUint64(8));
      head = 16;
    } else if (size === 0) size = file.size - at;
    const kind = name(v, 4);
    if (i === 0 && !['ftyp', 'wide', 'moov', 'mdat', 'free', 'skip'].includes(kind)) return null; // no MP4 or MOV
    if (size < head) return null;
    if (kind === 'moov') return size > MAX_INDEX ? null : read(at + head, at + size);
    at += size;
  }
  return null;
}

/** What a decoder has to know about the AAC frames; null when it is something else. */
function aacOf(v, [a, b]) {
  // The description is at different depths in MP4 and MOV: look for its name.
  let at = a;
  while (at + 8 < b && name(v, at) !== 'esds') at++;
  if (at + 8 >= b) return null;
  at += 8; // the name, version and flags
  const part = () => {
    const tag = v.getUint8(at++);
    let size = 0;
    let more;
    do {
      more = v.getUint8(at++);
      size = (size << 7) | (more & 127);
    } while (more & 128);
    return [tag, size];
  };
  if (part()[0] !== 3) return null;
  const flags = v.getUint8(at + 2);
  at += 3 + (flags & 128 ? 2 : 0) + (flags & 32 ? 2 : 0);
  if (flags & 64) at += 1 + v.getUint8(at);
  if (part()[0] !== 4 || v.getUint8(at) !== 0x40) return null;
  at += 13;
  if (part()[0] !== 5) return null;
  const bits = (v.getUint8(at) << 8) | v.getUint8(at + 1);
  const kind = bits >> 11;
  const rate = (bits >> 7) & 15;
  const channels = (bits >> 3) & 15;
  if (rate > 12 || channels < 1 || channels > 7) return null;
  // 5 and 29 are frames of kind 2 with an extra that decoders find by themselves.
  const profile = kind === 5 || kind === 29 ? 2 : kind;
  return profile >= 1 && profile <= 4 ? { profile, rate, channels } : null;
}

/** Where every frame of a track is: [place, size]. */
function framesOf(v, table) {
  const box = (n) => inside(v, table, n)?.[0];
  const [stsz, stsc, stco, co64] = ['stsz', 'stsc', 'stco', 'co64'].map(box);
  if (stsz === undefined || stsc === undefined || (stco ?? co64) === undefined) return [];
  const same = v.getUint32(stsz + 4);
  const count = v.getUint32(stsz + 8);
  const sizeOf = (i) => same || v.getUint32(stsz + 12 + 4 * i);
  const runs = v.getUint32(stsc + 4);
  const places = v.getUint32((stco ?? co64) + 4);
  const placeOf = (c) => (stco !== undefined ? v.getUint32(stco + 8 + 4 * c) : Number(v.getBigUint64(co64 + 8 + 8 * c)));
  const frames = [];
  let run = 0;
  for (let c = 0; c < places && frames.length < count; c++) {
    while (run + 1 < runs && v.getUint32(stsc + 8 + 12 * (run + 1)) <= c + 1) run++;
    let at = placeOf(c);
    for (let k = v.getUint32(stsc + 12 + 12 * run); k > 0 && frames.length < count; k--) {
      const size = sizeOf(frames.length);
      frames.push([at, size]);
      at += size;
    }
  }
  return frames;
}

/** Which part of the track is played, in seconds: the start of a sound track is silence of the encoder, or cut off. */
function playedPart(v, track, movieScale, scale) {
  const list = inside(v, track, 'edts', 'elst')?.[0];
  if (list === undefined) return { from: 0, length: Infinity, late: 0 };
  let late = 0; // an empty piece in front: the sound begins after the picture
  const long = v.getUint8(list) === 1;
  const parts = [];
  for (let i = 0, at = list + 8; i < v.getUint32(list + 4); i++, at += long ? 20 : 12) {
    const length = long ? Number(v.getBigUint64(at)) : v.getUint32(at);
    const from = long ? Number(v.getBigInt64(at + 8)) : v.getInt32(at + 4);
    if (from >= 0) parts.push({ from: from / scale, length: length / movieScale || Infinity });
    else if (i === 0) late = length / movieScale || 0;
  }
  return { ...(parts.length === 1 ? parts[0] : { from: 0, length: Infinity }), late };
}

/**
 * The sound track of a video file.
 * @param {Blob} file
 * @returns {Promise<{bytes:Uint8Array, from:number, length:number, late:number, whole:number}|null>} an AAC file, which part of it
 *   is played (s), how long after the picture it begins and how long all of it is; null for a file that is no MP4 or MOV video, or whose sound is not AAC
 */
export async function videoSound(file) {
  const v = await readIndex(file);
  if (!v) return null;
  const all = [0, v.byteLength];
  const scaleOf = (at) => (at === undefined ? 0 : v.getUint32(at + (v.getUint8(at) === 1 ? 20 : 12)));
  let picture = false;
  let sound = null;
  for (const [n, ...track] of boxes(v, ...all)) {
    if (n !== 'trak') continue;
    const kind = inside(v, track, 'mdia', 'hdlr');
    const what = kind && name(v, kind[0] + 8);
    if (what === 'vide') picture = true;
    if (what !== 'soun' || sound) continue;
    const table = inside(v, track, 'mdia', 'minf', 'stbl');
    const format = table && inside(v, table, 'stsd');
    const aac = format && name(v, format[0] + 12) === 'mp4a' ? aacOf(v, format) : null;
    const frames = aac ? framesOf(v, table) : [];
    if (frames.length) sound = { aac, frames, ...playedPart(v, track, scaleOf(inside(v, all, 'mvhd')?.[0]), scaleOf(inside(v, track, 'mdia', 'mdhd')?.[0])) };
  }
  if (!picture || !sound) return null;

  const { aac, frames, from, length, late } = sound;
  const bytes = new Uint8Array(frames.reduce((s, [, size]) => s + ADTS + size, 0));
  const reads = []; // frames that lie together
  let to = 0;
  for (const [at, size] of frames) {
    const last = reads.at(-1);
    if (last && at >= last.end && at - last.end < JOIN) last.end = at + size;
    else reads.push({ start: at, end: at + size, frames: [] });
    reads.at(-1).frames.push([at, size, to]);
    const whole = ADTS + size;
    bytes[to] = 0xff;
    bytes[to + 1] = 0xf1;
    bytes[to + 2] = ((aac.profile - 1) << 6) | (aac.rate << 2) | (aac.channels >> 2);
    bytes[to + 3] = ((aac.channels & 3) << 6) | (whole >> 11);
    bytes[to + 4] = (whole >> 3) & 255;
    bytes[to + 5] = ((whole & 7) << 5) | 31;
    bytes[to + 6] = 0xfc;
    to += whole;
  }
  let next = 0;
  const reader = async () => {
    while (next < reads.length) {
      const { start, end, frames: some } = reads[next++];
      const got = new Uint8Array(await file.slice(start, end).arrayBuffer());
      if (got.length !== end - start) throw new Error('The video file ends too early');
      for (const [at, size, place] of some) bytes.set(got.subarray(at - start, at - start + size), place + ADTS);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, reader));
  return { bytes, from, length, late, whole: (frames.length * FRAME) / RATES[aac.rate] };
}
