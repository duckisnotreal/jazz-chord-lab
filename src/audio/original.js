// The uploaded file itself, played by the browser (a media element): in stereo, with all its high tones, and read bit
// by bit, so that a long one needs no memory. It starts when it likes, and not every browser can play every file. So the
// recording that the page keeps is heard until this one is there and in time.

const NEAR = 0.02; // s: in time
const LOST = 0.08; // s: while it is heard it may be a little further off
const FAR = 0.3; // s: go there instead of catching up
const STEADY = 4; // looks in a row that found it in time
const FASTER = 0.1; // or slower, at most, while it catches up unheard
const LEAD = 0.1; // s that going to a place takes, until it is known
const MOST = 0.6; // s, more is not learned
const ENOUGH = 3; // readyState: it can go on playing
const SOUND = 1e-4; // more than silence

/**
 * @param {Blob} file
 * @param {{Audio?:any}} [env] browser objects (for tests)
 */
export function createOriginal(file, env = {}) {
  const url = URL.createObjectURL(file);
  let el = null;
  let out = null;
  let mine = null; // the audio context it plays in
  let meter = null; // some phones play a file without a sound: it has to be heard here first
  let sounds = false;
  let steady = 0;
  let lead = LEAD;
  let gone = null; // the place it has just gone to, until it moves on from there

  const goTo = (t) => {
    steady = 0;
    el.playbackRate = 1;
    el.currentTime = gone = Math.max(0, t + lead);
  };
  return {
    /** Get going at this place, unheard. The first time inside a tap. @param {AudioContext} ctx @param {AudioNode} into */
    start(ctx, into, t) {
      if (mine !== ctx) {
        el?.pause();
        mine = ctx;
        el = new (env.Audio ?? globalThis.Audio)();
        el.src = url;
        out = ctx.createGain();
        out.gain.value = 0;
        out.connect(into);
        meter = ctx.createAnalyser();
        sounds = false;
        const source = ctx.createMediaElementSource(el);
        source.connect(meter);
        source.connect(out);
      }
      goTo(t);
      el.play()?.catch?.(() => {}); // not this file, or not in this browser
    },
    /** How loud it is. */
    get gain() {
      return out.gain;
    },
    /** Keep it with the music. @param {number} t where the music is @returns {boolean} whether it can be heard */
    follow(t) {
      if (!el || el.error || el.paused || el.ended || el.seeking || el.readyState < ENOUGH) {
        steady = 0;
        return false;
      }
      if (gone !== null && Math.abs(el.currentTime - gone) < 1e-3) return false; // on its way
      if (!sounds) {
        const wave = new Float32Array(meter.fftSize);
        meter.getFloatTimeDomainData(wave);
        sounds = wave.some((v) => Math.abs(v) > SOUND);
      }
      const off = el.currentTime - t;
      if (gone !== null) lead = Math.min(MOST, Math.max(0, lead - off)); // it is better the next time
      gone = null;
      const heard = steady >= STEADY;
      if (Math.abs(off) > FAR) goTo(t);
      else if (Math.abs(off) > (heard ? LOST : NEAR)) {
        steady = 0;
        el.playbackRate = 1 - Math.max(-FASTER, Math.min(FASTER, 2 * off));
      } else {
        el.playbackRate = 1;
        if (!heard) steady++;
      }
      return sounds && steady >= STEADY;
    },
    stop() {
      steady = 0;
      el?.pause();
    },
    /** Another song. */
    end() {
      el?.pause();
      el?.removeAttribute?.('src');
      out?.disconnect();
      URL.revokeObjectURL(url);
    },
  };
}
