// The one audio context everything on the site plays through (browser), and what
// phones need before they make a sound. An iPhone mutes a page in silent mode
// unless it says that it plays music, only starts sound inside a tap, and stops
// it when another app takes over; it may never start the same context again.

const CHECK_MS = 1000; // a context that has not moved by then is stuck

const RATE = 'noctave-rate';
const USUAL_RATE = 48000;

/** How many samples a second the speakers want, as far as it is known before the first tap. */
export function likelyRate() {
  if (ctx) return ctx.sampleRate;
  try {
    return Number(localStorage.getItem(RATE)) || USUAL_RATE;
  } catch {
    return USUAL_RATE;
  }
}

/** How long after its time on the audio clock a sound is heard, in seconds: a wireless loudspeaker takes a while. */
export const speakerDelay = () => ctx?.outputLatency || ctx?.baseLatency || 0;

let ctx = null;
let stuck = false;
let checking = 0;
let recording = false;

/** Tell the phone what the page does with sound; other browsers have no such setting. */
function session(type, nav = globalThis.navigator) {
  try {
    if (nav?.audioSession) nav.audioSession.type = type;
  } catch { /* an older phone without this kind */ }
}

/** The microphone is about to open (true) or was closed (false): music alone would block it. */
export function setRecording(on, nav) {
  recording = on;
  session(on ? 'play-and-record' : 'auto', nav);
}

/**
 * Get the audio context ready to play. Call it inside a tap, before any await.
 * Notes may be given to it at once: they sound when it starts.
 * @param {{nav?:any, AudioContext?:any}} [env] browser objects (for tests)
 * @returns {AudioContext}
 */
export function wakeSound(env = {}) {
  if (!recording) session('playback', env.nav);
  if (ctx && (stuck || ctx.state === 'closed')) {
    ctx.close?.()?.catch?.(() => {});
    ctx = null;
  }
  if (!ctx) {
    ctx = new (env.AudioContext ?? globalThis.AudioContext)();
    try {
      localStorage.setItem(RATE, String(ctx.sampleRate));
    } catch { /* only a little later the next time */ }
  }
  stuck = false;
  const mine = ctx;
  // 'suspended', or on a phone 'interrupted' after a call or another app.
  if (mine.state !== 'running') {
    mine.resume().catch(() => {});
    const silence = mine.createBufferSource();
    silence.buffer = mine.createBuffer(1, 1, 22050);
    silence.connect(mine.destination);
    silence.start(0);
  }
  const before = mine.currentTime;
  clearTimeout(checking);
  checking = setTimeout(() => {
    if (ctx === mine) stuck = mine.currentTime === before; // the next tap gets a new one
  }, CHECK_MS);
  checking.unref?.();
  return mine;
}
