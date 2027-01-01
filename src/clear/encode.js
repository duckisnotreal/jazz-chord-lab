// Writes the clear sound down: as AAC for videos and M4A files, as MP3, or as WAV. The encoders (FFmpeg's and LAME, compiled for the
// browser) are loaded only when somebody takes a file home. The same ones on every device, so that the sound always sits on the picture.

const ENCODERS = new URL('../../vendor/encoders/', import.meta.url);
const ON_THE_WAY = 24; // pieces that are sent before the first comes back
const AAC_BEFORE = 1024; // samples of silence the encoder puts in front
const AAC_FRAME = 1024; // samples
const MP3_PIECE = 1152 * 16; // samples
const WAV_PIECE = 2 ** 16; // samples

/**
 * @typedef {{rate:number, channels:number, length:number, pull:(from:number, count:number)=>Float32Array[]}} Source the sound, asked for in
 *   order, piece by piece; behind its end comes silence
 * @typedef {{onProgress?:(f:number)=>void, shouldStop?:()=>boolean}} On
 */

/** Talks to the worker of an encoder: one answer for every question, in order. */
function open(kind) {
  const worker = new Worker(new URL(`${kind}-worker.js`, ENCODERS));
  const waiting = new Map();
  let number = 0;
  let broken = null;
  const fail = (error) => {
    broken = error;
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  worker.onmessage = ({ data }) => {
    const { resolve, reject } = waiting.get(data.id) ?? {};
    waiting.delete(data.id);
    if (data.success) resolve?.(data.data);
    else reject?.(data.error instanceof Error ? data.error : new Error(String(data.error)));
  };
  worker.onerror = (e) => fail(new Error(e.message || 'The encoder could not be loaded'));
  return {
    ask(type, data = {}, move = []) {
      if (broken) return Promise.reject(broken);
      return new Promise((resolve, reject) => {
        waiting.set(number, { resolve, reject });
        worker.postMessage({ id: number++, command: { type, data } }, move);
      });
    },
    close: () => worker.terminate(),
  };
}

/** Sends the whole sound through an encoder. `piece` makes the question out of samples, `take` gets every answer. */
async function through(encoder, source, size, samples, piece, take, { onProgress = () => {}, shouldStop = () => false }) {
  const way = [];
  for (let from = 0; from < samples; from += size) {
    if (shouldStop()) return false;
    const [data, move] = piece(source.pull(from, size), from);
    way.push(encoder.ask('encode', data, move));
    if (way.length >= ON_THE_WAY) {
      take(await way.shift());
      onProgress(from / samples);
    }
  }
  for (const answer of way) take(await answer);
  return true;
}

/**
 * @param {Source} source
 * @param {number} bitrate bits in a second
 * @param {On} [on]
 * @returns {Promise<import('./mp4.js').Sound|null>} null when stopped
 */
export async function toAac(source, bitrate, on = {}) {
  const { rate, channels, length } = source;
  const encoder = open('aac');
  try {
    const { ctx, frameSize } = await encoder.ask('init', { numberOfChannels: channels, sampleRate: rate, bitrate });
    if (frameSize !== AAC_FRAME) throw new Error('The encoder cuts the sound in another way');
    const frames = [];
    const take = ({ packets }) => frames.push(...packets.map((x) => new Uint8Array(x.encodedData)));
    const mixed = (parts, from) => {
      const audio = new Float32Array(AAC_FRAME * channels);
      for (let c = 0; c < channels; c++) for (let i = 0; i < AAC_FRAME; i++) audio[i * channels + c] = parts[c][i];
      return [{ ctx, audioData: audio.buffer, timestamp: from }, [audio.buffer]];
    };
    if (!(await through(encoder, source, AAC_FRAME, length, mixed, take, on))) return null;
    take(await encoder.ask('flush', { ctx }));
    return { frames, rate, channels, before: AAC_BEFORE, length };
  } finally {
    encoder.close();
  }
}

/**
 * @param {Source} source
 * @param {number} bitrate bits in a second
 * @param {On} [on]
 * @returns {Promise<Blob|null>} null when stopped
 */
export async function toMp3(source, bitrate, on = {}) {
  const { rate, channels, length } = source;
  const encoder = open('mp3');
  try {
    await encoder.ask('init', { numberOfChannels: channels, sampleRate: rate, bitrate });
    const pieces = [];
    const take = (x) => pieces.push(x.encodedData ?? x.flushedData);
    const apart = (parts) => {
      const audio = new Int16Array(MP3_PIECE * channels);
      for (let c = 0; c < channels; c++) for (let i = 0; i < MP3_PIECE; i++) audio[c * MP3_PIECE + i] = Math.round(parts[c][i] * 32767);
      return [{ audioData: audio.buffer, numberOfFrames: MP3_PIECE }, [audio.buffer]];
    };
    if (!(await through(encoder, source, MP3_PIECE, length, apart, take, on))) return null;
    take(await encoder.ask('flush'));
    return new Blob(pieces, { type: 'audio/mpeg' });
  } finally {
    encoder.close();
  }
}

/**
 * @param {Source} source
 * @returns {Blob}
 */
export function toWav({ rate, channels, length, pull }) {
  const size = length * channels * 2;
  const head = new DataView(new ArrayBuffer(44));
  const text = (at, x) => [...x].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  head.setUint32(4, 36 + size, true);
  text(8, 'WAVEfmt ');
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, channels, true);
  head.setUint32(24, rate, true);
  head.setUint32(28, rate * channels * 2, true);
  head.setUint16(32, channels * 2, true);
  head.setUint16(34, 16, true);
  text(36, 'data');
  head.setUint32(40, size, true);
  const pieces = [head.buffer];
  for (let from = 0; from < length; from += WAV_PIECE) {
    const many = Math.min(WAV_PIECE, length - from);
    const parts = pull(from, WAV_PIECE);
    const out = new DataView(new ArrayBuffer(many * channels * 2));
    for (let i = 0; i < many; i++) for (let c = 0; c < channels; c++) out.setInt16((i * channels + c) * 2, Math.round(parts[c][i] * 32767), true);
    pieces.push(out.buffer);
  }
  return new Blob(pieces, { type: 'audio/wav' });
}
