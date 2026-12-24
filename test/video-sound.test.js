import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAsBlob, readFileSync } from 'node:fs';
import { videoSound } from '../src/input/video-sound.js';

const fixture = (name) => new URL(`./clips/${name}`, import.meta.url).pathname;

/** A file that counts what is read of it. */
const counted = (blob) => {
  const file = { size: blob.size, read: 0, slice: (a, b) => {
    const part = blob.slice(a, b);
    file.read += part.size;
    return part;
  } };
  return file;
};

// clip.aac: what "ffmpeg -c:a copy -f adts" makes of the same sound track.
for (const name of ['clip.mp4', 'clip.mov']) {
  test(`videoSound: the sound of ${name}, frame by frame`, async () => {
    const file = counted(await openAsBlob(fixture(name)));
    const sound = await videoSound(file);
    assert.deepEqual(Buffer.from(sound.bytes), readFileSync(fixture('clip.aac')));
    assert.ok(sound.from > 0 && sound.from < 0.1, `the silence of the encoder is known (${sound.from})`);
    assert.ok(Math.abs(sound.length - 2) < 0.05, `${sound.length} s`);
    assert.ok(file.read < 0.4 * file.size, `the picture is not read (${file.read} of ${file.size} bytes)`);
  });
}

test('videoSound: other files are left to the browser', async () => {
  assert.equal(await videoSound(new Blob(['RIFF\x24\x00\x00\x00WAVEfmt ', new Uint8Array(500)])), null);
  assert.equal(await videoSound(new Blob([])), null);
  assert.equal(await videoSound(new Blob([new Uint8Array(100).fill(7)])), null);
  const cut = new Uint8Array(readFileSync(fixture('clip.mp4'))).subarray(0, 3000);
  assert.equal(await videoSound(new Blob([cut])).catch(() => null), null, 'a download that broke off');
});
