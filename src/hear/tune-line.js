// What a singer sings: the pitch of the voice, moment by moment, from the voice alone. With it, the notes that an ear has
// written down from the singing can be told from those of the piano.

const SR = 11025; // half of what the page has: enough for a voice
const HOP = 128; // samples, 12 ms
const WINDOW = 512;
const SHORTEST = Math.floor(SR / 1000); // of a wave, samples: 1000 Hz
const LONGEST = Math.ceil(SR / 75);
const PURE = 0.15; // so little is left when a wave is laid over the next one: a clear pitch
const DOUBTFUL = 0.25;
const DEEPER = 0.2; // a wave twice as long that fits so much better is the real one: the first was its octave
const QUIET = 0.08; // of the loud moments
const OFTEN = 0.95; // where the loud moments begin
const AROUND = 0.2; // s before and after a moment
const OCTAVE = 2; // semitones: so near to an octave

/** @typedef {{at:number, step:number, midi:Float32Array, loud:Float32Array}} SungLine midi: 0 where nobody sings; at, step: when each moment is, s */

/** @param {Float32Array} voice at 22050 Hz @returns {SungLine} */
export function sungLine(voice) {
  const x = new Float32Array(voice.length >> 1);
  for (let i = 0; i < x.length; i++) x[i] = (voice[2 * i] + (voice[2 * i + 1] + (voice[2 * i - 1] ?? 0)) / 2) / 2;
  const count = Math.max(0, Math.floor((x.length - WINDOW - LONGEST) / HOP));
  const midi = new Float32Array(count);
  const loud = new Float32Array(count);
  const rest = new Float32Array(LONGEST + 1); // what is left of the sound after a shift
  for (let k = 0; k < count; k++) {
    const from = k * HOP;
    let own = 0;
    for (let i = 0; i < WINDOW; i++) own += x[from + i] ** 2;
    loud[k] = Math.sqrt(own / WINDOW);
    if (loud[k] < 1e-3) continue;
    let sum = 0;
    let best = SHORTEST;
    let found = 0;
    let until = LONGEST;
    for (let lag = 1; lag <= until; lag++) {
      let d = 0;
      for (let i = 0; i < WINDOW; i++) d += (x[from + i] - x[from + i + lag]) ** 2;
      sum += d;
      rest[lag] = sum ? (d * lag) / sum : 1;
      if (lag < SHORTEST) continue;
      if (rest[lag] < rest[best]) best = lag;
      // The first clear dip counts, down to its bottom.
      if (!found && lag > SHORTEST && rest[lag - 1] < PURE && rest[lag] >= rest[lag - 1]) {
        found = lag - 1;
        until = Math.min(LONGEST, Math.ceil(found * 2.06) + 1);
      }
    }
    let lag = found || best;
    if (found) {
      let twice = Math.min(LONGEST, Math.floor(found * 1.94));
      for (let l = twice; l < until; l++) if (rest[l] < rest[twice]) twice = l;
      if (twice > found * 1.9 && rest[twice] < DEEPER * rest[found]) lag = twice;
    }
    if (rest[lag] > DOUBTFUL || lag <= SHORTEST || lag >= LONGEST) continue;
    const [a, b, c] = [rest[lag - 1], rest[lag], rest[lag + 1]];
    const bend = a - 2 * b + c;
    midi[k] = 69 + 12 * Math.log2(SR / (lag + (bend > 0 ? (0.5 * (a - c)) / bend : 0)) / 440);
  }
  const usual = [...loud].sort((a, b) => a - b)[Math.floor(count * OFTEN)] ?? 0;
  for (let k = 0; k < count; k++) if (loud[k] < QUIET * usual) midi[k] = 0;
  return { at: (WINDOW / 2) / SR, step: HOP / SR, midi: steady(midi, Math.round((AROUND * SR) / HOP)), loud };
}

/** A moment that is an octave away from what is sung around it belongs to that. */
function steady(midi, reach) {
  return midi.map((m, k) => {
    if (!m) return 0;
    const near = midi.slice(Math.max(0, k - reach), k + reach + 1).filter((x) => x).sort();
    const off = m - near[near.length >> 1];
    return Math.abs(Math.abs(off) - 12) < OCTAVE ? m - 12 * Math.sign(off) : m;
  });
}

const EARLY = 0.12; // s: an ear hears a sung note begin somewhere in its glide
const LONG = 0.4; // s of a note that are looked at
const NEAR = 0.7; // semitones
const FEW = 4; // moments

/** For how much of the beginning of a note the singer is on its pitch, or near it, 0..1. @param {{midi:number, start:number, end:number}} note @param {SungLine} line @param {number} [near] semitones */
export function isSung({ midi, start, end }, line, near = NEAR) {
  const index = (t) => Math.round((t - line.at) / line.step);
  let [all, same] = [0, 0];
  for (let k = Math.max(0, index(start - EARLY)); k <= Math.min(line.midi.length - 1, index(Math.max(start + 0.2, Math.min(end, start + LONG) + 0.05))); k++) {
    if (!line.midi[k]) continue;
    all++;
    if (Math.abs(midi - line.midi[k]) < near) same++;
  }
  return all < FEW ? 0 : same / all;
}

const SAME = 0.3; // so much of a note on the pitch of the singer is the singer
const GLIDE = 2.3; // semitones: what an ear writes while a voice moves from one note to the next
const GLIDES = 0.5;
const TOGETHER = 0.05; // s
const DEEP = 48; // C3: below it hardly anybody sings
const CERTAIN = 2; // how sure both rounds are of a note that the piano plays together with the singer
const SUNG = 4; // and so much surer, the more of it is on the pitch of the singer

/** The line as the small ear hears it: that one plays a recording at the speed at which it is in tune. @param {SungLine} line @param {number} tune */
export const inTune = (line, tune) => ({
  ...line, at: line.at * tune, step: line.step * tune, midi: line.midi.map((m) => (m ? m - 12 * Math.log2(tune) : 0)),
});

/**
 * The notes without what the singer sings. A note that the piano plays on the pitch of the singer stays only where the ear
 * is very sure of it (`sure`, from both rounds: see settleTwice); where it does not say how sure it is, the note is gone.
 * @template {{midi:number, start:number, end:number, sure?:number}} T
 * @param {T[]} notes
 * @param {SungLine|null|undefined} line
 * @param {number} [tune] the pitch of the recording, see detectNotes
 * @returns {T[]}
 */
export function withoutTune(notes, line, tune = 1) {
  if (!line) return notes;
  const off = 12 * Math.log2(tune);
  const right = off ? { ...line, midi: line.midi.map((m) => (m ? m - off : 0)) } : line;
  const byTime = [...notes].sort((a, b) => a.start - b.start);
  const alone = new Set(byTime.filter((x, i) => !(byTime[i + 1]?.start - x.start < TOGETHER) && !(x.start - byTime[i - 1]?.start < TOGETHER)));
  return notes.filter((x) => {
    if (x.midi < DEEP) return true;
    const sung = isSung(x, right);
    if (x.sure !== undefined && x.sure - SUNG * sung > CERTAIN) return true;
    return !(sung > SAME || (alone.has(x) && isSung(x, right, GLIDE) > GLIDES));
  });
}
