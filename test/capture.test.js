import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCaptureTabAudio, canUseMicrophone, describeCaptureFailure, describeMicFailure, openAndCapture, openMicrophone, retryUrl } from '../src/input/capture.js';
import { linkIn, sharedLink, youtubePlayer } from '../src/input/video.js';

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

// ---- after the share: audio graph ----

/** A share with one audio track, and a fake AudioContext whose resume() may or may not work. */
function audioEnv({ state = 'running', resume = 'works', addModule = async () => {} } = {}) {
  const env = fakeEnv({ share: () => Promise.resolve(env.stream) });
  const audio = { ...env.track('audio'), addEventListener() {} };
  env.stream = { getAudioTracks: () => [audio], getVideoTracks: () => [], getTracks: () => [audio] };
  env.audio = audio;
  const node = () => ({ port: {}, gain: {}, connect: (x) => x, disconnect() {} });
  env.AudioContext = class {
    constructor() { this.state = state; this.sampleRate = 48000; this.audioWorklet = { addModule }; env.ctx = this; }
    createMediaStreamSource() { return node(); }
    createGain() { return node(); }
    resume() {
      env.log.push('resume');
      if (resume === 'works') this.state = 'running';
      return resume === 'hangs' ? new Promise(() => {}) : Promise.resolve();
    }
    close() { this.state = 'closed'; }
  };
  env.AudioWorkletNode = function () { return node(); };
  env.resumeMs = 5;
  return env;
}

test('openAndCapture: keeps our tab in front where CaptureController exists', async () => {
  const env = audioEnv();
  env.CaptureController = class { setFocusBehavior(b) { env.log.push(`focus ${b}`); } };
  await openAndCapture('', () => {}, env);
  assert.ok(env.opts.controller instanceof env.CaptureController);
  assert.deepEqual(env.log, ['focus no-focus-change', 'gdm']);
});

test('openAndCapture: a CaptureController that refuses does not stop the capture', async () => {
  const env = audioEnv();
  env.CaptureController = class { setFocusBehavior() { throw new Error('InvalidStateError'); } };
  await openAndCapture('', () => {}, env);
  assert.ok(env.opts);
});

test('openAndCapture: resumes a suspended AudioContext', async () => {
  const env = audioEnv({ state: 'suspended' });
  await openAndCapture('', () => {}, env);
  assert.ok(env.log.includes('resume'));
  assert.equal(env.ctx.state, 'running');
  const running = audioEnv();
  await openAndCapture('', () => {}, running);
  assert.ok(!running.log.includes('resume'));
});

test('openAndCapture: a context that will not resume fails instead of listening to nothing', async () => {
  const env = audioEnv({ state: 'suspended', resume: 'hangs' });
  await assert.rejects(openAndCapture('https://example.com/v', () => {}, env));
  assert.equal(env.audio.stopped, true);
  assert.equal(env.ctx.state, 'closed');
});

test('retryUrl: no second tab while the one we opened is there', async () => {
  const url = 'https://example.com/v';
  // Failed after the share: our tab is still open
  const env = audioEnv({ addModule: () => Promise.reject(new Error('boom')) });
  const err = await openAndCapture(url, () => {}, env).catch((e) => e);
  assert.equal(retryUrl(err, url), '');
  env.tab.closed = true; // the user closed it since
  assert.equal(retryUrl(err, url), url);
  // Cancelled: we closed the tab, so a retry opens it again
  const no = fakeEnv({ share: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) });
  assert.equal(retryUrl(await openAndCapture(url, () => {}, no).catch((e) => e), url), url);
  // No audio: ask again without a new tab
  assert.equal(retryUrl({ name: 'NoAudioTrackError' }, url), '');
});

// ---- phones: the microphone ----

test('canUseMicrophone: phones and Safari, not browsers inside other apps', () => {
  assert.equal(canUseMicrophone({ mediaDevices: { getUserMedia() {} } }), true);
  assert.equal(canUseMicrophone({ mediaDevices: {} }), false);
  assert.equal(canUseMicrophone({}), false);
  assert.equal(canUseMicrophone(undefined), false);
});

test('openMicrophone: music goes through as it is, and stop() lets the microphone go', async () => {
  const env = audioEnv();
  const nodes = [];
  env.AudioWorkletNode = function () { const n = { port: {}, connect: (x) => x, disconnect() {} }; nodes.push(n); return n; };
  env.nav.mediaDevices.getUserMedia = (opts) => {
    env.opts = opts;
    env.log.push(`context first: ${Boolean(env.ctx)}`);
    return Promise.resolve(env.stream);
  };
  const heard = [];
  const cap = await openMicrophone((chunk, sr) => heard.push([chunk, sr]), env);
  assert.deepEqual(env.opts, { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  assert.deepEqual(env.log, ['context first: true'], 'Safari only starts a context made inside the click');
  nodes[0].port.onmessage({ data: 'chunk' });
  assert.deepEqual(heard, [['chunk', 48000]]);
  cap.stop();
  await cap.ended;
  assert.equal(env.audio.stopped, true);
  assert.equal(env.ctx.state, 'closed');
});

test('openMicrophone: goes on after a phone call paused it, but not after stop', async () => {
  const env = audioEnv();
  env.nav.mediaDevices.getUserMedia = () => Promise.resolve(env.stream);
  const cap = await openMicrophone(() => {}, env);
  env.ctx.state = 'interrupted';
  env.ctx.onstatechange();
  assert.deepEqual(env.log, ['resume']);
  cap.stop();
  assert.equal(env.ctx.onstatechange, null);
});

test('openMicrophone: refused, the context is closed and the reason is said', async () => {
  const env = audioEnv();
  env.nav.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
  const err = await openMicrophone(() => {}, env).catch((e) => e);
  assert.equal(env.ctx.state, 'closed');
  assert.match(describeMicFailure(err), /blocked/);
  assert.match(describeMicFailure({ name: 'NotFoundError' }), /No microphone/);
  assert.match(describeMicFailure(new Error('busy')), /try again/);
});

test('youtubePlayer: every kind of YouTube link plays in the page', () => {
  const at = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?playsinline=1&rel=0';
  for (const link of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://m.youtube.com/watch?list=abc&v=dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ&feature=share',
    'https://youtu.be/dQw4w9WgXcQ?si=Zz-abc',
    'https://youtube.com/shorts/dQw4w9WgXcQ?feature=share',
    'https://www.youtube.com/live/dQw4w9WgXcQ',
  ]) assert.equal(youtubePlayer(link), at, link);
  assert.equal(youtubePlayer('https://youtu.be/dQw4w9WgXcQ?t=95'), `${at}&start=95`);
  assert.equal(youtubePlayer('https://youtu.be/dQw4w9WgXcQ?t=1m35s'), `${at}&start=95`);
});

test('youtubePlayer: null for other sites and broken links', () => {
  for (const link of ['https://vimeo.com/1234', 'https://www.youtube.com/@someone', 'https://www.youtube.com/watch?v=short', 'https://notyoutube.com/watch?v=dQw4w9WgXcQ', 'nope', '']) {
    assert.equal(youtubePlayer(link), null, link);
  }
});

test('linkIn: takes the link out of what a phone copies or shares', () => {
  assert.equal(linkIn('Autumn Leaves https://youtu.be/dQw4w9WgXcQ?si=a listen!'), 'https://youtu.be/dQw4w9WgXcQ?si=a');
  assert.equal(linkIn(' youtube.com/watch?v=abc '), 'youtube.com/watch?v=abc');
  assert.equal(linkIn(null), '');
});

test('sharedLink: from the Share menu, whichever field the app used', () => {
  assert.equal(sharedLink('?title=Song&text=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ'), 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(sharedLink('?url=https%3A%2F%2Fexample.com%2Fv&text=hello'), 'https://example.com/v');
  assert.equal(sharedLink('?text=hello'), '');
  assert.equal(sharedLink(''), '');
});

test('openMicrophone: the part that records is loaded while the microphone opens, or the first notes would be lost', async () => {
  let loaded = false;
  const env = audioEnv({ addModule: async () => { loaded = true; } });
  let before = null;
  env.nav = { mediaDevices: { getUserMedia: async () => { before = loaded; return env.stream; } } };
  await openMicrophone(() => {}, env);
  assert.equal(before, true);
});
