// Decode an uploaded audio or video file (MP3, WAV, MP4...) to mono PCM.

const DECODE_SR = 44100;

/**
 * Average channels into one mono track.
 * @param {Float32Array[]} channels
 * @returns {Float32Array}
 */
export function mixDown(channels) {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  const k = 1 / channels.length;
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] * k;
  return out;
}

/**
 * Decode a file in the browser (no user gesture needed: OfflineAudioContext).
 * @param {File} file
 * @returns {Promise<{pcm:Float32Array, sr:number, duration:number}>}
 */
export async function decodeFile(file) {
  const bytes = await file.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, DECODE_SR);
  const buf = await ctx.decodeAudioData(bytes);
  const channels = [];
  for (let c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c));
  return { pcm: mixDown(channels), sr: buf.sampleRate, duration: buf.duration };
}
