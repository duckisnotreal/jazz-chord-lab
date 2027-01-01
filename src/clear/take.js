// The file to take home: of the same kind as the one that was given, and a video with exactly its own picture.
import { toAac, toMp3, toWav } from './encode.js';
import { canCarry, withSound } from './mp4.js';

const AAC = 112_000; // bits a second for each channel
const MP3 = { 1: 160_000, 2: 256_000 }; // bits a second
const ENDING = /\.[^.\\/]{1,5}$/;

/**
 * What can be taken home, the best first.
 * @param {File} file the one that was given
 * @returns {Promise<('video'|'m4a'|'mp3'|'wav')[]>}
 */
export async function kindsFor(file) {
  const same = await canCarry(file).catch(() => null);
  return [...(same ? [same] : []), 'mp3', 'wav'];
}

/** The name of the new file. `word` tells it from the old one. */
export function nameFor(file, kind, word) {
  const ending = kind === 'video' || kind === 'm4a' ? file.name.match(ENDING)?.[0] ?? (kind === 'm4a' ? '.m4a' : '.mp4') : `.${kind}`;
  return `${file.name.replace(ENDING, '') || 'Noctave'} (${word})${ending}`;
}

/**
 * @param {File} file
 * @param {'video'|'m4a'|'mp3'|'wav'} kind
 * @param {import('./encode.js').Source} source
 * @param {import('./encode.js').On} on
 * @returns {Promise<Blob|null>} null when stopped
 */
export async function makeFile(file, kind, source, on) {
  if (kind === 'wav') return toWav(source);
  if (kind === 'mp3') return toMp3(source, MP3[source.channels], on);
  const sound = await toAac(source, AAC * source.channels, on);
  if (!sound) return null;
  const made = await withSound(file, sound);
  if (!made) throw new Error('This file cannot carry another sound');
  return made;
}
