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

const SR = 22050; // of the recordings here
const AGAIN = 0.05; // s: the same strike
const LASTS = 0.12; // s
const STAYS = 0.8; // of its sound
const STRIKE = 0.01; // s after which a string sounds
const WINDOW = 2048; // samples
const PARTIALS = 4;
const HIGH = 8000; // Hz

const hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));

/** How strong a tone is in a recording, from a sample on. */
function strength(pcm, hz, from) {
  const turn = (2 * Math.PI * hz) / SR;
  let re = 0;
  let im = 0;
  for (let i = 0; i < WINDOW; i++) {
    const v = (pcm[from + i] ?? 0) * hann[i];
    re += v * Math.cos(turn * i);
    im += v * Math.sin(turn * i);
  }
  return re * re + im * im;
}

/** How much of a note's sound is still there without the singer, 0..1. @param {{midi:number, start:number}} note */
function stays({ midi, start }, pcm, left, tune) {
  const hz = 440 * tune * 2 ** ((midi - 69) / 12);
  const from = Math.round((start + STRIKE) * SR);
  let [all, now] = [0, 0];
  for (let k = 1; k <= PARTIALS && k * hz < HIGH; k++) {
    all += strength(pcm, k * hz, from);
    now += strength(left, k * hz, from);
  }
  return all ? now / all : 1;
}

/**
 * The full piano model writes some singing down as well, mostly as tiny notes. So it has listened twice, the second time
 * without the singer. What it hears both times is the piano. What it hears only with the singer is the singer, unless it
 * is a note of some length whose sound is all still there.
 * @template {{midi:number, start:number, end:number}} T
 * @param {T[]} notes of the recording
 * @param {{midi:number, start:number}[]} again of the recording without the singer
 * @param {Float32Array} pcm at 22050 Hz
 * @param {Float32Array} left the same without the singer
 * @param {number} [tune] the pitch of the recording, see detectNotes
 * @returns {T[]}
 */
export function notSung(notes, again, pcm, left, tune = 1) {
  const strikes = new Map();
  for (const y of again) (strikes.get(y.midi) ?? strikes.set(y.midi, []).get(y.midi)).push(y.start);
  return notes.filter((x) => strikes.get(x.midi)?.some((t) => Math.abs(t - x.start) < AGAIN) || (x.end - x.start >= LASTS && stays(x, pcm, left, tune) > STAYS));
}
