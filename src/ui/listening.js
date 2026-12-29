// What is seen while the site listens: the sound of the song itself, and in it the notes, as they are found (browser). Nothing here
// is made up: a line is as high as the music is loud there, and a note stands where an ear has heard it.

const LINE = 3; // px from one line of the sound to the next
const LOW = 28; // midi: the lowest and the highest note that have a place of their own
const HIGH = 96;
const MIDDLE = 60;
const NEW = 520; // ms that a new note shines
const FOLLOW = 0.09; // how much of the way the needle goes with each picture
const SAME = 0.08; // s
const AHEAD = 0.3; // how clearly notes are seen that were found and are listened to once more

/** How loud the sound is in each of `count` stretches, 0 to 1. @param {Float32Array} pcm @param {number} count @returns {Float32Array} */
export function loudness(pcm, count) {
  const out = new Float32Array(count);
  const each = pcm.length / count;
  let top = 1e-6;
  for (let i = 0; i < count; i++) {
    const [from, to] = [Math.floor(i * each), Math.floor((i + 1) * each)];
    const step = Math.max(1, Math.floor((to - from) / 400)); // enough to see it
    let sum = 0;
    let n = 0;
    for (let k = from; k < to; k += step, n++) sum += pcm[k] * pcm[k];
    out[i] = Math.sqrt(sum / Math.max(1, n));
    top = Math.max(top, out[i]);
  }
  return out.map((x) => (x / top) ** 0.7); // soft places are seen as well
}

/** Where a note lies between the lower and the upper edge, 0 to 1. */
export const heightOf = (midi) => Math.max(0, Math.min(1, (midi - LOW) / (HIGH - LOW)));

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{calm?:()=>boolean, clock?:()=>number}} [opts] calm: nothing moves that need not
 */
export function createListening(canvas, { calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches, clock = () => performance.now() } = {}) {
  let pcm = null;
  let seconds = 0;
  let lines = null;
  let notes = [];
  let goal = 0; // how far it has heard, 0 to 1
  let at = 0; // where the needle is
  let far = 0; // the furthest that it was
  let frame = 0;
  const colours = {};

  const draw = () => {
    frame = 0;
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    if (!pcm || !w || !h) return;
    const fine = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * fine) || canvas.height !== Math.round(h * fine)) [canvas.width, canvas.height] = [Math.round(w * fine), Math.round(h * fine)];
    const count = Math.floor(w / LINE);
    if (lines?.length !== count) lines = loudness(pcm, count);
    if (!colours.brass) for (const name of ['brass', 'rh', 'lh', 'text']) colours[name] = getComputedStyle(canvas).getPropertyValue(`--${name}`).trim();
    at = calm() ? goal : at + (goal - at) * FOLLOW;
    if (Math.abs(goal - at) < 0.0005) at = goal;
    far = Math.max(far, at);
    const pen = canvas.getContext('2d');
    pen.setTransform(fine, 0, 0, fine, 0, 0);
    pen.clearRect(0, 0, w, h);
    const needle = at * w;
    pen.fillStyle = colours.brass;
    for (let i = 0; i < count; i++) {
      const x = i * LINE + 1;
      const high = Math.max(1, lines[i] * h * 0.86);
      pen.globalAlpha = x < needle ? 0.13 : 0.62;
      pen.fillRect(x, (h - high) / 2, 1, high);
    }
    const now = clock();
    let shining = false;
    for (const x of notes) {
      const from = (x.start / seconds) * w;
      if (from > far * w) continue;
      x.seen ??= now;
      const age = calm() ? 1 : Math.min(1, (now - x.seen) / NEW);
      if (age < 1) shining = true;
      const long = Math.max(2.5, ((x.end - x.start) / seconds) * w - 0.5);
      const y = h - 6 - heightOf(x.midi) * (h - 12);
      const thick = 2 + 3 * (1 - age) ** 2;
      pen.fillStyle = x.midi < MIDDLE ? colours.lh : colours.rh;
      const heard = Math.max(0, Math.min(long, needle - from));
      const ahead = Math.min(long, far * w - from) - heard;
      pen.globalAlpha = 0.72 + 0.28 * (1 - age);
      if (heard > 0) pen.fillRect(from, y - thick / 2, heard, thick);
      pen.globalAlpha = AHEAD;
      if (ahead > 0) pen.fillRect(from + heard, y - thick / 2, ahead, thick);
    }
    pen.globalAlpha = 1;
    if (at > 0 && at < 1) {
      pen.fillStyle = colours.text;
      pen.fillRect(needle, 0, 1, h);
    }
    if (at !== goal || shining) wake();
  };
  const wake = () => (frame ||= requestAnimationFrame(draw));
  const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(wake);
  size?.observe(canvas);

  return {
    /** A new song, or the same without its singer: nothing of it is known. @param {Float32Array} sound @param {number} sr */
    begin(sound, sr) {
      [pcm, seconds, lines, notes, goal, at, far] = [sound, sound.length / sr, null, [], 0, 0, 0];
      canvas.hidden = false;
      wake();
    },
    /** So far it has heard, 0 to 1. When another ear listens once more, the notes stay. */
    to(f) {
      goal = Math.max(0, Math.min(1, f));
      wake();
    },
    /** Notes that were found; one that is known may have become longer. @param {{midi:number, start:number, end:number}[]} found */
    add(found) {
      for (const { midi, start, end } of found) {
        const known = notes.find((y) => y.midi === midi && y.start < start + SAME && y.end > start + SAME); // struck again when it ends is another one
        if (known) known.end = Math.max(known.end, end);
        else notes.push({ midi, start, end });
      }
      wake();
    },
    end() {
      cancelAnimationFrame(frame);
      [frame, pcm, lines, notes] = [0, null, null, []];
      canvas.hidden = true;
    },
    get notes() {
      return notes.length;
    },
  };
}
