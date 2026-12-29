// Gives the sound of the microphone to the ear, a stretch of the last seconds at a time, whenever something was struck. The ear
// takes a moment for each stretch, so it is asked again as soon as it has answered, for as long as there is something new.

export const EAR_SR = 22050;
const LONG = 1.6; // s that it hears at once
const ENTRY = 0.25; // s: where a stretch begins, strings that ring already sound as if they were struck
const STEP = 0.12; // s of new sound before it is asked again
const TAIL = 0.5; // s after a strike that it keeps listening
const RISE = 1.5; // dB: something was struck
const QUIET = -68; // dB: nobody plays
const ANYWAY = 0.8; // s: while it sounds it is asked at least so often, or a soft strike in a loud chord would be missed
const BEFORE = 4; // chunks that a chunk is compared with

/**
 * @param {{ask:(pcm:Float32Array)=>Promise<import('./by-ear.js').Strike[]>, onHeard:(strikes:import('./by-ear.js').Strike[], now:number)=>void,
 *   onLevel?:(level:number)=>void}} on ask: what is struck in this stretch; onHeard: the same in s since it began; onLevel: how loud it is, 0..1
 */
export function createKeyEar({ ask, onHeard, onLevel = () => {} }) {
  const kept = new Float32Array(Math.round(LONG * EAR_SR));
  let samples = 0;
  let asked = 0; // s, the last time
  let until = -Infinity;
  let deaf = -Infinity; // s: what sounds before that is the page itself
  let busy = false;
  let closed = false;
  let before = 0;
  const levels = [];
  const now = () => samples / EAR_SR;

  const listen = async () => {
    if (busy || closed || now() > until + STEP || now() - asked < STEP || now() < deaf) return;
    busy = true;
    asked = now();
    const till = now();
    const from = Math.max(0, till - LONG);
    try {
      const strikes = await ask(kept.slice(kept.length - Math.round((till - from) * EAR_SR)));
      if (!closed) onHeard(strikes.filter((x) => from === 0 || x.at > ENTRY).map((x) => ({ ...x, at: x.at + from })).filter((x) => x.at > deaf), till);
    } catch { /* this stretch is lost; the next one brings most of it again */ }
    busy = false;
    listen();
  };

  return {
    now,
    /** @param {Float32Array} chunk at EAR_SR */
    push(chunk) {
      if (closed || !chunk.length) return;
      kept.copyWithin(0, chunk.length);
      kept.set(chunk, kept.length - chunk.length);
      samples += chunk.length;
      // The edges of the sound: a strike has many, a string that rings has few.
      let edges = 0;
      let all = 0;
      for (const v of chunk) {
        edges += (v - before) ** 2;
        all += v * v;
        before = v;
      }
      const db = (sum) => 10 * Math.log10(sum / chunk.length + 1e-10);
      const [sharp, loud] = [db(edges), db(all)];
      onLevel(Math.max(0, Math.min(1, (loud + 55) / 45)));
      if (loud > QUIET && (sharp > Math.min(...levels, Infinity) + RISE || now() - asked > ANYWAY)) until = now() + TAIL;
      levels.push(sharp);
      if (levels.length > BEFORE) levels.shift();
      listen();
    },
    /** The page itself plays now: not to be mistaken for the piano. @param {number} seconds */
    ignore(seconds) {
      deaf = Math.max(deaf, now() + seconds);
    },
    close() {
      closed = true;
    },
  };
}
