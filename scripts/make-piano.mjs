// Makes the piano of the site (vendor/piano, src/audio/grand-levels.js) from the lossless Salamander Grand Piano V3:
//   node scripts/make-piano.mjs [folder that keeps the originals]
// Needs ffmpeg. Every third half tone from A0 to C8, eight of the sixteen loudness layers. Each note starts at its first
// sound, dies away early where it would be cut, and is as loud as an even keyboard has it. For single chords there is a
// short, light file of each note.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const FROM = 'https://raw.githubusercontent.com/sfzinstruments/SalamanderGrandPiano/master/Samples/';
const OUT = fileURLToPath(new URL('../vendor/piano/', import.meta.url));
const TABLE = fileURLToPath(new URL('../src/audio/grand-levels.js', import.meta.url));
const NAMES = ['C', 'D#', 'F#', 'A'];
const FLAT = { C: 'C', 'D#': 'Eb', 'F#': 'Gb', A: 'A' };
const STEP = { C: 0, 'D#': 3, 'F#': 6, A: 9 };
/** Layers of the original, and the middle of the touch (1 to 127) each was recorded for. */
const LAYERS = { 2: 30, 4: 40, 6: 49, 8: 61, 10: 77, 12: 93, 14: 109, 16: 124 };
const RATE = 32000; // a piano has next to nothing above 16 kHz
const QUALITY = '3'; // of the MP3 files: the error stays 40 dB below the sound
const PEAK = 0.89;
/** The two microphones hang far apart: on the speaker of a phone they would weaken each other. A little nearer. */
const NEARER = 'pan=stereo|c0=0.84*c0+0.16*c1|c1=0.16*c0+0.84*c1';
const BEFORE = 0.002; // s kept before the first sound
const USUAL = 61; // the touch that the loudness of all files is told against
const EVEN = 0.75; // how far an uneven note is brought to its neighbours
const CHORD = { folder: 'chords', layer: 8, seconds: 3.2, fade: 0.6, quality: '5' };

const notes = [];
for (let octave = 0; octave <= 8; octave++) {
  for (const name of NAMES) {
    const midi = 12 * (octave + 1) + STEP[name];
    if (midi >= 21 && midi <= 108) notes.push({ name, octave, midi, file: `${FLAT[name]}${octave}` });
  }
}
/** Seconds of each note that are kept: low strings ring longer. */
const secondsFor = (midi) => (midi < 45 ? 12 : midi < 57 ? 11 : midi < 69 ? 9 : midi < 81 ? 7 : midi < 93 ? 4 : 2.2);
/** Cents that each string of the original is above the even steps, A0 to C8 (from its partials, without their stiffness). */
const HIGH = [-25, -25, -17, -11, -6, -9, -6, -4, -2, -8, -2, -5, -1, -1, 0, -3, 1, 4, 3, 4, 7, 7, 10, 12, 9, 20, 17, 24, 35, 74];

const keep = process.argv[2] ?? (await mkdtemp(join(tmpdir(), 'piano-')));
await mkdir(keep, { recursive: true });
async function original({ name, octave }, layer) {
  const path = join(keep, `${name.replace('#', 's')}${octave}v${layer}.flac`);
  if (!(await stat(path).catch(() => null))?.size) {
    const answer = await fetch(`${FROM}${encodeURIComponent(name)}${octave}v${layer}.flac`);
    if (!answer.ok) throw new Error(`${answer.status} for ${name}${octave}`);
    await writeFile(path, Buffer.from(await answer.arrayBuffer()));
  }
  return path;
}
const ffmpeg = (args) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { encoding: 'buffer', maxBuffer: 1 << 28 });

/** How loud a strike is to the ear: without the lowest part, which small speakers and ears hardly notice. dB */
function loudness(pcm, from) {
  const to = Math.min(pcm.length / 2, from + 0.7 * RATE);
  let sum = 0;
  for (let c = 0; c < 2; c++) {
    let low = 0;
    for (let i = from; i < to; i++) {
      const x = pcm[2 * i + c];
      low += 0.04 * (x - low); // about 200 Hz
      sum += (x - low) ** 2;
    }
  }
  return 10 * Math.log10(sum / (2 * (to - from)) + 1e-12);
}

async function measure(note, layer) {
  const path = await original(note, layer);
  const { stdout } = await ffmpeg(['-i', path, '-t', '4', '-af', NEARER, '-ar', String(RATE), '-ac', '2', '-f', 'f32le', '-']);
  const pcm = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength));
  let peak = 0;
  for (const x of pcm) peak = Math.max(peak, Math.abs(x));
  let first = 0;
  while (Math.max(Math.abs(pcm[2 * first]), Math.abs(pcm[2 * first + 1])) < 0.02 * peak) first++;
  return { note, layer, path, peak, start: Math.max(0, first / RATE - BEFORE), loud: loudness(pcm, first) };
}

/** A smooth curve through points: least squares, of the third degree. */
function curve(points) {
  const n = 4;
  const at = (x) => [1, x, x * x, x ** 3];
  const A = Array.from({ length: n }, () => Array(n + 1).fill(0));
  for (const [x, y] of points) at(x).forEach((p, i) => { at(x).forEach((q, j) => (A[i][j] += p * q)); A[i][n] += p * y; });
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = A[k][i] / A[i][i];
      for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j];
    }
  }
  const c = A.map((row, i) => row[n] / row[i]);
  return (x) => at(x).reduce((s, p, i) => s + p * c[i], 0);
}
const place = (midi) => (midi - 64) / 44;

const jobs = Object.keys(LAYERS).flatMap((layer) => notes.map((note) => ({ note, layer: Number(layer) })));
const done = [];
await Promise.all(Array.from({ length: 4 }, async () => { for (let j; (j = jobs.shift()); ) done.push(await measure(j.note, j.layer)); }));

const average = (layer) => {
  const mine = done.filter((x) => x.layer === layer);
  return mine.reduce((a, x) => a + x.loud, 0) / mine.length;
};
const usual = average(Number(Object.keys(LAYERS).find((layer) => LAYERS[layer] === USUAL)));

await rm(OUT, { recursive: true, force: true });
const levels = {};
let bytes = 0;
/** One file. Seconds, how it dies away, and its quality. */
async function write(folder, x, { seconds, fade, quality }) {
  const file = join(OUT, folder, `${x.note.file}.mp3`);
  await ffmpeg(['-ss', x.start.toFixed(4), '-t', String(seconds), '-i', x.path, '-af', `${NEARER},volume=${(PEAK / x.peak).toFixed(5)},afade=t=out:st=${(seconds - fade).toFixed(2)}:d=${fade.toFixed(2)}:curve=qsin,aresample=${RATE}`, '-ac', '2', '-codec:a', 'libmp3lame', '-joint_stereo', '1', '-q:a', quality, '-map_metadata', '-1', '-id3v2_version', '0', file]);
  bytes += (await stat(file)).size;
}
for (const layer of Object.keys(LAYERS).map(Number)) {
  const mine = done.filter((x) => x.layer === layer).sort((a, b) => a.note.midi - b.note.midi);
  const even = curve(mine.map((x) => [place(x.note.midi), x.loud]));
  for (const folder of [String(LAYERS[layer]), CHORD.folder]) await mkdir(join(OUT, folder), { recursive: true });
  levels[LAYERS[layer]] = mine.map((x) => {
    const wanted = x.loud + EVEN * (even(place(x.note.midi)) - x.loud); // of the original
    return Math.round(10 * (20 * Math.log10(PEAK / x.peak) + x.loud - wanted + average(layer) - usual)) / 10;
  });
  const queue = [...mine];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let x; (x = queue.shift()); ) {
      const seconds = secondsFor(x.note.midi);
      await write(String(LAYERS[layer]), x, { seconds, fade: seconds * 0.3, quality: QUALITY });
      if (layer === CHORD.layer) await write(CHORD.folder, x, CHORD);
    }
  }));
  const spread = mine.map((x) => x.loud - even(place(x.note.midi)));
  console.log(`touch ${LAYERS[layer]}: ${(mine.reduce((a, x) => a + x.loud, 0) / mine.length).toFixed(1)} dB on average, uneven by up to ${Math.max(...spread.map(Math.abs)).toFixed(1)} dB`);
}
const row = ([touch, list]) => `  ${touch}: [${list.join(', ')}],`;
await writeFile(TABLE, `// Made by scripts/make-piano.mjs. The recorded notes of the piano, and for each touch (1 to 127) they were struck with:
// how much louder (dB) the file of each note is than that note on an even keyboard, struck with touch ${USUAL}.
export const RECORDED = [${notes.map((n) => n.midi).join(', ')}];
/** Cents that each recorded string is above the even steps. */
export const HIGH = [${HIGH.join(', ')}];
export const LOUDER = {
${Object.entries(levels).map(row).join('\n')}
};
`);
await writeFile(join(OUT, 'LICENSE.md'), await readFile(join(OUT, 'LICENSE.md')).catch(() => `# The piano

Single notes of the Salamander Grand Piano V3 (Yamaha C5) by Alexander Holm, from
https://github.com/sfzinstruments/SalamanderGrandPiano. Creative Commons Attribution 3.0,
https://creativecommons.org/licenses/by/3.0/. Changed: shortened, evened out in loudness and made into MP3 files
(\`scripts/make-piano.mjs\`). A folder for each touch (30 soft to 124 loud), files with flat note names; \`chords\` has a
short, light file of each note for single chords.
`));
console.log(`${done.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
