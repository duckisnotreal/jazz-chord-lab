import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCaptureTabAudio, describeCaptureFailure, openAndCapture } from '../src/input/capture.js';

const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EDGE_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const SAFARI_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const FIREFOX_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const CHROME_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const CHROME_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';

const withGDM = { mediaDevices: { getDisplayMedia() {} } };

test('canCaptureTabAudio: desktop Chrome / Edge with getDisplayMedia', () => {
  assert.equal(canCaptureTabAudio(withGDM, CHROME_MAC), true);
  assert.equal(canCaptureTabAudio(withGDM, CHROME_WIN), true);
  assert.equal(canCaptureTabAudio(withGDM, EDGE_WIN), true);
});

test('canCaptureTabAudio: false for Safari, Firefox, phones', () => {
  assert.equal(canCaptureTabAudio(withGDM, SAFARI_MAC), false);
  assert.equal(canCaptureTabAudio(withGDM, FIREFOX_WIN), false);
  assert.equal(canCaptureTabAudio(withGDM, CHROME_ANDROID), false);
  assert.equal(canCaptureTabAudio(withGDM, CHROME_IOS), false);
});

test('canCaptureTabAudio: false without getDisplayMedia or navigator', () => {
  assert.equal(canCaptureTabAudio({ mediaDevices: {} }, CHROME_MAC), false);
  assert.equal(canCaptureTabAudio({}, CHROME_MAC), false);
  assert.equal(canCaptureTabAudio(undefined, CHROME_MAC), false);
});

test('describeCaptureFailure: cancelled share', () => {
  assert.equal(
    describeCaptureFailure({ name: 'NotAllowedError' }),
    "Sharing was cancelled. Click Listen and choose the video's tab.",
  );
});

const NO_AUDIO =
  "No sound came through. In Chrome's box, pick the tab and switch on **Also share tab audio**.";

test('describeCaptureFailure: stream without an audio track', () => {
  const stream = { getAudioTracks: () => [] };
  assert.equal(describeCaptureFailure(new Error('x'), stream), NO_AUDIO);
  assert.equal(describeCaptureFailure({ name: 'NoAudioTrackError' }), NO_AUDIO);
});

test('describeCaptureFailure: anything else is a generic retry message', () => {
  const msg = describeCaptureFailure(new Error('boom'));
  assert.match(msg, /try again/i);
  assert.equal(describeCaptureFailure(undefined), msg);
  // A stream that does carry audio is not the cause.
  assert.equal(describeCaptureFailure(new Error('boom'), { getAudioTracks: () => [{}] }), msg);
});

// Fake browser for openAndCapture: records the call order.
function fakeEnv({ share }) {
  const log = [];
  const tab = { closed: false, close() { this.closed = true; log.push('close'); } };
  const track = (kind) => ({ kind, stopped: false, stop() { this.stopped = true; log.push(`stop-${kind}`); } });
  const env = {
    log,
    tab,
    win: { open(url, target) { log.push(`open ${url} ${target}`); return tab; } },
    nav: {
      mediaDevices: {
        getDisplayMedia(opts) {
          log.push('gdm');
          env.opts = opts;
          return share();
        },
      },
    },
    track,
  };
  return env;
}

test('openAndCapture: opens the tab synchronously, before getDisplayMedia', async () => {
  const env = fakeEnv({ share: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) });
  const p = openAndCapture('https://example.com/v', () => {}, env);
  // Both happen in the same tick as the click.
  assert.deepEqual(env.log, ['open https://example.com/v _blank', 'gdm']);
  await assert.rejects(p, { name: 'NotAllowedError' });
  assert.deepEqual(env.opts, {
    video: true,
    audio: { suppressLocalAudioPlayback: false },
    preferCurrentTab: false,
    selfBrowserSurface: 'exclude',
  });
});

test('openAndCapture: cancelling closes the tab we opened', async () => {
  const env = fakeEnv({ share: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) });
  await assert.rejects(openAndCapture('https://example.com/v', () => {}, env));
  assert.equal(env.tab.closed, true);
});

test('openAndCapture: shared without audio throws NoAudioTrackError, keeps the tab, stops tracks', async () => {
  let env;
  env = fakeEnv({
    share: () => {
      const v = env.track('video');
      env.video = v;
      return Promise.resolve({ getAudioTracks: () => [], getVideoTracks: () => [v], getTracks: () => [v] });
    },
  });
  await assert.rejects(openAndCapture('https://example.com/v', () => {}, env), (err) => {
    assert.equal(err.name, 'NoAudioTrackError');
    assert.equal(describeCaptureFailure(err), NO_AUDIO);
    return true;
  });
  assert.equal(env.tab.closed, false);
  assert.equal(env.video.stopped, true);
});
