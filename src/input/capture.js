// Tab-audio capture: open the video link in a new tab, ask the user to share
// that tab with its audio, and stream mono PCM chunks (~0.5 s) to a callback.
// Pure helpers (canCaptureTabAudio, describeCaptureFailure) run anywhere.

const MSG_CANCELLED = "Sharing was cancelled. Click Listen and choose the video's tab.";
const MSG_NO_AUDIO =
  "No sound came through. In Chrome's box, pick the tab and switch on **Also share tab audio**.";
const MSG_GENERIC = "Couldn't start listening to the tab. Please try again, or upload the file instead.";

/**
 * True only for desktop Chromium (Chrome / Edge) with getDisplayMedia: the
 * browsers that can share a tab's audio. Safari, Firefox and phones get false.
 * @param {any} [nav]
 * @param {string} [ua]
 */
export function canCaptureTabAudio(nav = globalThis.navigator, ua = nav?.userAgent ?? '') {
  if (typeof nav?.mediaDevices?.getDisplayMedia !== 'function') return false;
  if (/Android|iPhone|iPad|iPod|Mobile|CriOS|EdgiOS|FxiOS/i.test(ua)) return false;
  return /\b(Chrome|Chromium|Edg)\/\d+/.test(ua);
}

/**
 * A short message for the user explaining why capture failed.
 * @param {unknown} err
 * @param {{getAudioTracks:()=>unknown[]}} [stream]
 * @returns {string}
 */
export function describeCaptureFailure(err, stream) {
  const name = /** @type {any} */ (err)?.name;
  if (name === 'NotAllowedError') return MSG_CANCELLED;
  if (name === 'NoAudioTrackError') return MSG_NO_AUDIO;
  if (stream && typeof stream.getAudioTracks === 'function' && stream.getAudioTracks().length === 0) {
    return MSG_NO_AUDIO;
  }
  return MSG_GENERIC;
}

/**
 * The link a retry should open: '' (just ask to share again) while the tab we
 * opened is still there, else the link.
 * @param {any} err the error openAndCapture threw
 * @param {string} url
 */
export function retryUrl(err, url) {
  if (err?.name === 'NoAudioTrackError') return '';
  return err?.openedTab && !err.openedTab.closed ? '' : url;
}

// AudioWorklet: mixes inputs to mono and posts Float32Array chunks.
const WORKLET_SRC = `
class PcmTap extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.size = options.processorOptions.chunk;
    this.buf = new Float32Array(this.size);
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const len = input[0].length;
    const k = 1 / input.length;
    for (let i = 0; i < len; i++) {
      let v = 0;
      for (let c = 0; c < input.length; c++) v += input[c][i];
      this.buf[this.n++] = v * k;
      if (this.n === this.size) {
        this.port.postMessage(this.buf, [this.buf.buffer]);
        this.buf = new Float32Array(this.size);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm-tap', PcmTap);
`;

const CHUNK_SEC = 0.5;
const RESUME_MS = 1500; // resume() never settles while the browser wants a click

/** Asks the browser to leave our tab in front after the share (Chrome 109+); undefined elsewhere. */
function focusController(Controller) {
  if (typeof Controller !== 'function') return undefined;
  try {
    const controller = new Controller();
    controller.setFocusBehavior('no-focus-change');
    return controller;
  } catch {
    return undefined;
  }
}

/** Start a suspended context; throws when it stays suspended (it would hear nothing). */
async function ensureRunning(ctx, ms) {
  if (ctx.state !== 'suspended') return;
  let timer;
  await Promise.race([ctx.resume(), new Promise((r) => (timer = setTimeout(r, ms)))]);
  clearTimeout(timer);
  if (ctx.state === 'suspended') throw new Error('The browser kept audio suspended');
}

/**
 * Open `url` in a new tab and capture that tab's audio. window.open runs
 * synchronously inside the click, before getDisplayMedia is awaited, so popup
 * blockers allow it. If the user cancels, the tab we opened is closed.
 * Throws a NoAudioTrackError when the share has no audio. Errors carry the tab
 * we opened as `openedTab` (see retryUrl).
 * @param {string} url
 * @param {(chunk:Float32Array, sr:number)=>void} onPcm
 * @param {{win?:any, nav?:any, AudioContext?:any, AudioWorkletNode?:any, CaptureController?:any, resumeMs?:number}} [env] browser objects (for tests)
 * @returns {Promise<{stop:()=>void, ended:Promise<void>}>} ended resolves when the share stops
 */
export async function openAndCapture(url, onPcm, env = {}) {
  const win = env.win ?? globalThis.window;
  const tab = url ? win.open(url, '_blank') : null;
  try {
    return await capture(tab, onPcm, env);
  } catch (err) {
    if (err && typeof err === 'object') err.openedTab = tab;
    throw err;
  }
}

async function capture(tab, onPcm, env) {
  const nav = env.nav ?? globalThis.navigator;
  const controller = focusController(env.CaptureController ?? globalThis.CaptureController);

  let stream;
  try {
    stream = await nav.mediaDevices.getDisplayMedia({
      video: true,
      audio: { suppressLocalAudioPlayback: false },
      preferCurrentTab: false,
      selfBrowserSurface: 'exclude',
      ...(controller && { controller }),
    });
  } catch (err) {
    // Never shared: close the tab only if we opened it.
    if (tab && !tab.closed) tab.close();
    throw err;
  }

  stream.getVideoTracks().forEach((t) => t.stop());
  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    const err = new Error(MSG_NO_AUDIO);
    err.name = 'NoAudioTrackError';
    throw err;
  }

  const AC = env.AudioContext ?? globalThis.AudioContext;
  const Worklet = env.AudioWorkletNode ?? globalThis.AudioWorkletNode;
  const ctx = new AC();
  const workletUrl = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
  let source, tap, mute;
  try {
    await ctx.audioWorklet.addModule(workletUrl);
    source = ctx.createMediaStreamSource(stream);
    tap = new Worklet(ctx, 'pcm-tap', {
      numberOfOutputs: 1,
      processorOptions: { chunk: Math.round(ctx.sampleRate * CHUNK_SEC) },
    });
    // A silent path to the destination keeps the worklet pulled (no echo:
    // the tab itself still plays its sound).
    mute = ctx.createGain();
    mute.gain.value = 0;
    tap.port.onmessage = (e) => onPcm(e.data, ctx.sampleRate);
    source.connect(tap).connect(mute).connect(ctx.destination);
    await ensureRunning(ctx, env.resumeMs ?? RESUME_MS);
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    throw err;
  } finally {
    URL.revokeObjectURL(workletUrl);
  }

  let resolveEnded;
  const ended = new Promise((r) => (resolveEnded = r));
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    tap.port.onmessage = null;
    source.disconnect();
    tap.disconnect();
    mute.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    resolveEnded();
  };
  // The user pressed "Stop sharing" (or closed the tab).
  audioTracks[0].addEventListener('ended', stop);
  return { stop, ended };
}
