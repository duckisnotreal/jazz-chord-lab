// Vendor the browser libraries into vendor/ (no CDN at runtime).
// Fetches exact versions with `npm pack`, extracts them and copies the files
// the site loads. Run: node scripts/vendor.mjs   (then commit vendor/)
// Three folders are made in other ways and left alone: vendor/piano-model
// (scripts/convert-ear.py), vendor/pocket-ear (scripts/pack-pocket-ear.mjs) vendor/piano (scripts/make-piano.mjs) and vendor/band (single notes, see its LICENSE.md).

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'vendor');

/** npm pack + extract one package; returns the extracted package/ directory. */
function fetchPackage(spec, work) {
  const dir = mkdtempSync(join(work, 'pkg-'));
  const tgz = execFileSync('npm', ['pack', spec, '--silent'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').pop();
  execFileSync('tar', ['xzf', tgz], { cwd: dir });
  return join(dir, 'package');
}

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

/** Add '.js' to extensionless relative imports: from './inference' -> from './inference.js'. */
export function fixRelativeImports(src) {
  return src.replace(/(from\s+['"])(\.{1,2}\/[^'"]+?)(['"])/g, (m, a, path, b) =>
    /\.[cm]?js$/.test(path) ? m : `${a}${path}.js${b}`,
  );
}

function stripSourceMap(src) {
  return src.replace(/\n?\/\/# sourceMappingURL=.*$/m, '\n');
}

/** The longest text in a bundle: the program of its worker. */
export function workerInside(bundle) {
  const texts = bundle.match(/`(?:[^`\\]|\\.)*`/gs) ?? [];
  const longest = texts.reduce((a, b) => (b.length > a.length ? b : a), '');
  if (longest.length < bundle.length / 2 || /(?<!\\)\$\{/.test(longest.replace(/\\\\/g, ''))) throw new Error('The worker is not where it was');
  return runInNewContext(longest);
}

function main() {
  const work = mkdtempSync(join(tmpdir(), 'vendor-'));
  try {
    mkdirSync(VENDOR, { recursive: true });

    // Basic Pitch: ESM sources (imports fixed) + model files.
    const bp = fetchPackage('@spotify/basic-pitch@1.0.1', work);
    for (const f of ['inference.js', 'toMidi.js', 'index.js']) {
      const src = readFileSync(join(bp, 'esm', f), 'utf8');
      mkdirSync(join(VENDOR, 'basic-pitch'), { recursive: true });
      writeFileSync(join(VENDOR, 'basic-pitch', f), fixRelativeImports(stripSourceMap(src)));
    }
    copy(join(bp, 'LICENSE'), join(VENDOR, 'basic-pitch', 'LICENSE'));
    for (const f of readdirSync(join(bp, 'model'))) {
      copy(join(bp, 'model', f), join(VENDOR, 'basic-pitch-model', f));
    }

    // TensorFlow.js: UMD bundle, loaded as a classic script (sets window.tf),
    // and the engines that run on the processor and, with WebGPU, on the graphics chip.
    const tf = fetchPackage('@tensorflow/tfjs@4.22.0', work);
    copy(join(tf, 'dist', 'tf.min.js'), join(VENDOR, 'tf.min.js'));
    const wasm = fetchPackage('@tensorflow/tfjs-backend-wasm@4.22.0', work);
    for (const f of ['tf-backend-wasm.min.js', 'tfjs-backend-wasm.wasm', 'tfjs-backend-wasm-simd.wasm']) copy(join(wasm, 'dist', f), join(VENDOR, 'tf', f));
    const webgpu = fetchPackage('@tensorflow/tfjs-backend-webgpu@4.22.0', work);
    writeFileSync(join(VENDOR, 'tf', 'tf-backend-webgpu.min.js'), stripSourceMap(readFileSync(join(webgpu, 'dist', 'tf-backend-webgpu.min.js'), 'utf8')));

    // OpenSheetMusicDisplay: UMD bundle (used by the score view).
    const osmd = fetchPackage('opensheetmusicdisplay@3.0.0', work);
    copy(join(osmd, 'build', 'opensheetmusicdisplay.min.js'), join(VENDOR, 'opensheetmusicdisplay.min.js'));
    copy(join(osmd, 'build', 'opensheetmusicdisplay.min.js.LICENSE.txt'), join(VENDOR, 'opensheetmusicdisplay.min.js.LICENSE.txt'));

    // Firebase: the login and the count of the free songs, loaded only where src/account/config.js names a project.
    const firebase = fetchPackage('firebase@13.5.1', work);
    mkdirSync(join(VENDOR, 'firebase'), { recursive: true });
    for (const part of ['app', 'auth', 'firestore-lite']) {
      const src = readFileSync(join(firebase, `firebase-${part}.js`), 'utf8');
      writeFileSync(join(VENDOR, 'firebase', `firebase-${part}.js`), stripSourceMap(src.replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\//g, './')));
    }

    // uqr: draws the QR codes for payments.
    const uqr = fetchPackage('uqr@0.1.3', work);
    copy(join(uqr, 'dist', 'index.mjs'), join(VENDOR, 'uqr', 'uqr.js'));
    copy(join(uqr, 'LICENSE'), join(VENDOR, 'uqr', 'LICENSE'));

    // The encoders that write clear sound: AAC (FFmpeg's) and MP3 (LAME). Each package carries a whole worker, with its WebAssembly, as
    // one text; only that worker is taken, src/clear/encode.js talks to it.
    for (const [kind, whose] of [['aac', 'ffmpeg'], ['mp3', 'lame']]) {
      const from = fetchPackage(`@mediabunny/${kind}-encoder@1.66.8`, work);
      const to = join(VENDOR, 'encoders');
      mkdirSync(to, { recursive: true });
      const note = `// From @mediabunny/${kind}-encoder 1.66.8 (MPL-2.0, https://github.com/Vanilagy/mediabunny), with ${whose === 'lame' ? 'LAME' : 'FFmpeg'} (LGPL 2.1) inside.\n`;
      writeFileSync(join(to, `${kind}-worker.js`), note + workerInside(readFileSync(join(from, 'dist', 'bundles', `mediabunny-${kind}-encoder.min.mjs`), 'utf8')));
      copy(join(from, 'LICENSE'), join(to, 'LICENSE-mediabunny.txt'));
      copy(join(from, 'licenses', whose, whose === 'lame' ? 'COPYING' : 'COPYING.LGPLv2.1'), join(to, `LICENSE-${whose}.txt`));
    }

    // Shims for the bare imports in Basic Pitch (mapped in index.html's import map).
    writeFileSync(join(VENDOR, 'tf-shim.js'), TF_SHIM);
    writeFileSync(join(VENDOR, 'midi-stub.js'), MIDI_STUB);
    console.log('vendor/ written');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const TF_SHIM = `// Generated by scripts/vendor.mjs. Maps '@tensorflow/tfjs' to the global
// window.tf set by vendor/tf.min.js (load that classic script first).
const tf = globalThis.tf;
if (!tf) throw new Error('vendor/tf.min.js must be loaded before tf-shim.js');
export default tf;
export const {
  loadGraphModel, tidy, tensor, zeros, slice, concat1d, expandDims, signal,
  engine, ready, setBackend, getBackend, dispose, memory,
} = tf;
`;

const MIDI_STUB = `// Generated by scripts/vendor.mjs. Basic Pitch's toMidi.js imports Midi,
// but the site never writes MIDI through it.
export class Midi {}
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
