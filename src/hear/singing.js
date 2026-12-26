// Does somebody sing? A voice trembles and glides from one key to the next, while the strings of a piano stand still. The
// quick ear (Basic Pitch) follows every tone on three lines for each key, so it can tell while it listens.

const LINES = 3; // for each key
const LOWEST = 27 * LINES; // C3, where the lines begin at A0
const HIGHEST = 63 * LINES; // C6
const CLEAR = 0.25; // strength of a tone that counts
const NEAR = 2; // lines: from one moment to the next it is still the same tone
const SINGS = 0.0035; // share of moments in which a tone moves: most pianos 0 to 0.002, a soft singer 0.005, others 0.01 to 0.03
const FEW = 100; // moments
const MANY = 4000; // the tones of about 20 s
const LITTLE = 0.02; // of the sound

/** Collects what the quick ear follows. */
export function createSingerCheck() {
  let steps = 0;
  let moves = 0;
  return {
    /** The next stretch of the recording. @param {ArrayLike<number>[]} rows how strong each line is, for each moment */
    take(rows) {
      let before = []; // nothing goes on from one stretch to the next
      for (const row of rows) {
        const now = [];
        for (let b = LOWEST; b < HIGHEST; b++) if (row[b] > CLEAR && row[b] >= row[b - 1] && row[b] > row[b + 1]) now.push(b);
        for (const b of now) {
          const was = before.find((y) => Math.abs(y - b) <= NEAR);
          if (was === undefined) continue;
          steps++;
          if (was !== b) moves++;
        }
        before = now;
      }
    },
    /** The share of moments in which a tone has moved to another line. */
    get moving() {
      return steps < FEW ? 0 : moves / steps;
    },
    /** So clear that the rest of the recording need not be heard for it. */
    get surely() {
      return steps > MANY && moves / steps > 2 * SINGS;
    },
    /** Three of 16 concert pieces with many trills are taken for singing too: see voiceWasThere. */
    get sings() {
      return this.moving > SINGS;
    },
  };
}

/** Whether what was taken out of a recording was a voice at all: of a piano alone next to nothing is missing. @param {Float32Array} pcm @param {Float32Array} left */
export function voiceWasThere(pcm, left) {
  let all = 0;
  let gone = 0;
  for (let i = 0; i < pcm.length; i++) {
    all += pcm[i] * pcm[i];
    gone += (pcm[i] - left[i]) ** 2;
  }
  return gone > LITTLE * all;
}

const AGAIN = 0.05; // s: the same strike
const DEEP = 48; // C3: below it hardly anybody sings, and a chord needs its bass

/**
 * An ear writes some singing down as well, and notes of the band. So it has listened twice, the second time to what is left
 * without them. What it hears both times is the piano. The networks give low notes of a piano to the bass: those stay.
 * @template {{midi:number, start:number}} T
 * @param {T[]} notes of the recording, or of the recording without the singer
 * @param {{midi:number, start:number}[]} again of the piano alone
 * @returns {T[]}
 */
export function heardTwice(notes, again) {
  const strikes = new Map();
  for (const y of again) (strikes.get(y.midi) ?? strikes.set(y.midi, []).get(y.midi)).push(y.start);
  return notes.filter((x) => x.midi < DEEP || strikes.get(x.midi)?.some((t) => Math.abs(t - x.start) < AGAIN));
}
