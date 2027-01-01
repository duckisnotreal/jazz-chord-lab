// Opens a recording in full quality: both channels, and for a video exactly the part that is heard with the picture.
import { videoSound } from '../input/video-sound.js';

export const RATE = 48000; // everything is worked on at this rate, which every device and every video knows
const ENCODER_START = 3000; // samples that some browsers cut off at the front by themselves
const SAME = 1e-4; // less than this between left and right: it is mono
const ASIDE = 0.7; // how loud the loudspeakers in the middle and behind go into left and right

/** One or two channels of their own memory. @param {AudioBuffer} buffer */
function channelsOf(buffer, from, to) {
  const get = (c) => buffer.getChannelData(c).slice(from, to);
  if (buffer.numberOfChannels === 1) return [get(0)];
  const [left, right] = [get(0), get(1)];
  for (let c = 2; c < buffer.numberOfChannels; c++) {
    if (c === 3 && buffer.numberOfChannels > 4) continue; // only the rumble of a cinema
    const more = get(c);
    for (let i = 0; i < left.length; i++) {
      if (c === 2 || c % 2 === 0) left[i] += ASIDE * more[i];
      if (c === 2 || c % 2 === 1) right[i] += ASIDE * more[i];
    }
  }
  return left.every((v, i) => Math.abs(v - right[i]) < SAME) ? [left] : [left, right];
}

/**
 * @param {Blob} file
 * @param {number} longest s
 * @returns {Promise<{channels:Float32Array[], late:number}|{tooLong:true}>} late: how long after the picture of a video the sound begins (s)
 */
export async function openSound(file, longest) {
  const decode = (bytes) => new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
  const sound = await videoSound(file).catch(() => null);
  if (sound && Math.min(sound.whole, sound.length) > longest) return { tooLong: true };
  const track = sound && (await decode(sound.bytes.buffer).catch(() => null));
  const buffer = track ?? (await decode(await file.arrayBuffer()));
  let [from, to] = [0, buffer.length];
  if (track) {
    const cut = sound.whole - track.duration;
    from = Math.round(Math.max(0, sound.from - (cut > 0 && cut * RATE < ENCODER_START ? cut : 0)) * RATE);
    to = Math.min(to, from + Math.round(sound.length * RATE));
  }
  if (to - from > longest * RATE) return { tooLong: true };
  return { channels: channelsOf(buffer, from, to), late: sound?.late ?? 0 };
}
