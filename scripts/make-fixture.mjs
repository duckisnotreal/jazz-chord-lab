// Write the smoke-test fixtures: test/fixtures/ii-v-i.wav (Dm9 -> G13 -> Cmaj9,
// 2 s each, rendered with renderNotes), test/fixtures/sung.wav (the same twice, with a made-up singer) and
// test/fixtures/silence.wav (3 s).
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

/**
 * Somebody who sings "ah": the pulses of a throat through the resonances of a mouth, with a tremble in the voice, gliding from
 * note to note.
 */
function singer(notes, seconds) {
  const mouth = [[700, 90, 1], [1150, 100, 0.6], [2700, 140, 0.35], [3500, 180, 0.2]].map(([hz, wide, loud]) => ({ loud, r: Math.exp((-Math.PI * wide) / SR), turn: Math.cos((2 * Math.PI * hz) / SR), a: 0, b: 0 }));
  let seed = 11;
  const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  let [phase, midi, loud, last, k] = [0, notes[0].midi, 0, 0, 0];
  return Float32Array.from({ length: seconds * SR }, (_, i) => {
    const t = i / SR;
    while (k + 1 < notes.length && notes[k + 1].start <= t) k++;
    midi += (notes[k].midi - midi) * 0.0016;
    loud += ((t >= notes[k].start && t < notes[k].end ? 1 : 0) - loud) * 0.0009;
    const tremble = Math.min(1, (t - notes[k].start) * 2.5) * 0.45 * Math.sin(2 * Math.PI * 5.6 * t);
    phase = (phase + (440 * 2 ** ((midi + tremble - 69) / 12)) / SR) % 1;
    const open = phase < 0.6 ? Math.sin((Math.PI * phase) / 0.6) ** 2 : 0;
    const pulse = (open - last + 0.012 * noise()) * loud;
    last = open;
    return mouth.reduce((sum, m) => {
      const v = pulse + 2 * m.r * m.turn * m.a - m.r * m.r * m.b;
      [m.b, m.a] = [m.a, v];
      return sum + m.loud * v * (1 - m.r);
    }, 0);
  });
}

/** Two recordings on top of each other, the second one so many times as loud as the first. */
function over(a, b, times) {
  const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  const by = (times * rms(a)) / rms(b);
  return a.map((v, i) => v + by * (b[i] ?? 0));
}

mkdirSync(dir, { recursive: true });
writeFileSync(new URL('ii-v-i.wav', dir), wav(renderNotes(NOTES, SR, 6.5)));
// The same chords twice, and somebody who sings to them.
const twice = [...NOTES, ...NOTES.map((x) => ({ ...x, start: x.start + 6, end: x.end + 6 }))];
const sung = [69, 71, 72, 69, 67, 65, 64, 67, 69, 72, 71, 69, 67, 64, 65, 67].map((midi, i) => ({ midi, start: 0.4 + i * 0.7, end: 1 + i * 0.7 }));
writeFileSync(new URL('sung.wav', dir), wav(over(renderNotes(twice, SR, 12.5), singer(sung, 12.5), 1.2)));
writeFileSync(new URL('silence.wav', dir), wav(new Float32Array(3 * SR)));
console.log('wrote test/fixtures/ii-v-i.wav, sung.wav and silence.wav');
