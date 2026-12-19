// Write the smoke-test fixtures: test/fixtures/ii-v-i.wav (Dm9 -> G13 -> Cmaj9,
// 2 s each, rendered with renderNotes) and test/fixtures/silence.wav (3 s).
// 22050 Hz, mono, 16-bit PCM.
import { mkdirSync, writeFileSync } from 'node:fs';
import { renderNotes } from '../src/audio/render.js';

const SR = 22050;
const dir = new URL('../test/fixtures/', import.meta.url);

const at = (midis, start, dur = 2) => midis.map((midi) => ({ start, end: start + dur, midi, amp: 1 }));
const NOTES = [
  ...at([38, 53, 57, 60, 64, 76], 0), // Dm9: D2 F3 A3 C4 E4, melody E5
  ...at([43, 53, 59, 64, 69, 74], 2), // G13: G2 F3 B3 E4 A4, melody D5
  ...at([36, 52, 55, 59, 62, 76], 4), // Cmaj9: C2 E3 G3 B3 D4, melody E5
];

/** Mono float PCM to a 16-bit WAV file, normalised to a 0.8 peak. */
export function wav(pcm, sr = SR) {
  let peak = 0;
  for (const v of pcm) peak = Math.max(peak, Math.abs(v));
  const k = peak > 0 ? 0.8 / peak : 0;
  const buf = Buffer.alloc(44 + pcm.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + pcm.length * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * k * 32767))), 44 + i * 2);
  }
  return buf;
}

mkdirSync(dir, { recursive: true });
writeFileSync(new URL('ii-v-i.wav', dir), wav(renderNotes(NOTES, SR, 6.5)));
writeFileSync(new URL('silence.wav', dir), wav(new Float32Array(3 * SR)));
console.log('wrote test/fixtures/ii-v-i.wav and test/fixtures/silence.wav');
