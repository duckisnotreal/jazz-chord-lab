// The notes of a singer, from the pitch of the voice moment by moment. A voice glides into a note, trembles around it, and
// is silent for a consonant in the middle of it: the line of keys that explains all this with the fewest changes counts.

const LOWEST = 36; // C2
const KEYS = 52; // up to D#6
const SILENCE = KEYS;
const FAR = 2.5; // semitones: a moment further away than this says no more against a key
const NOBODY = 0.35; // the cost of silence in a moment with a pitch, and of a note in one without
const CHANGE = 2.2; // the cost of a new note
const SHORT = 0.09; // s: what is shorter is no note
const DIP = 0.45; // so much softer for a moment, and the same key is sung again
const REACH = 0.1; // s before and after a dip
const APART = 0.12; // s between two strikes

/** How far a singer is above or below the keys on the whole, in semitones. @param {number[]} pitches */
function offKeys(pitches) {
  let [x, y] = [0, 0];
  for (const m of pitches) {
    x += Math.cos(2 * Math.PI * m);
    y += Math.sin(2 * Math.PI * m);
  }
  return Math.atan2(y, x) / (2 * Math.PI);
}

/**
 * @param {import('./tune-line.js').SungLine} line
 * @param {number} [off] semitones that the recording is above the keys
 * @returns {{midi:number, start:number, end:number, amp:number}[]}
 */
export function sungNotes({ at, step, midi, loud }, off = 0) {
  const n = midi.length;
  if (!n) return [];
  let cost = new Float64Array(KEYS + 1).fill(CHANGE);
  cost[SILENCE] = 0;
  const came = new Uint8Array(n * (KEYS + 1));
  for (let k = 0; k < n; k++) {
    let best = 0;
    for (let s = 1; s <= KEYS; s++) if (cost[s] < cost[best]) best = s;
    const next = new Float64Array(KEYS + 1);
    for (let s = 0; s <= KEYS; s++) {
      const moved = cost[best] + (s === SILENCE ? CHANGE / 2 : CHANGE);
      const from = moved < cost[s] ? best : s;
      came[k * (KEYS + 1) + s] = from;
      const here = midi[k] ? (s === SILENCE ? NOBODY * 2 : Math.min(FAR, Math.abs(midi[k] - off - LOWEST - s)) / FAR) : s === SILENCE ? 0 : NOBODY;
      next[s] = Math.min(moved, cost[s]) + here;
    }
    cost = next;
  }
  const keys = new Uint8Array(n);
  let s = cost.indexOf(Math.min(...cost));
  for (let k = n - 1; k >= 0; k--) {
    keys[k] = s;
    s = came[k * (KEYS + 1) + s];
  }
  const time = (k) => at + k * step;
  const out = [];
  for (let from = 0, k = 1; k <= n; k++) {
    if (k < n && keys[k] === keys[from]) continue;
    if (keys[from] !== SILENCE) for (const [a, b] of strikes(loud, from, k, step)) {
      if ((b - a) * step >= SHORT) out.push({ midi: LOWEST + keys[from], start: time(a), end: time(b), amp: loud.slice(a, b).reduce((x, y) => Math.max(x, y), 0) });
    }
    from = k;
  }
  const most = out.reduce((x, y) => Math.max(x, y.amp), 0) || 1;
  return out.map((x) => ({ ...x, amp: x.amp / most }));
}

/** The same key, sung more than once: between two syllables the voice is softer. @returns {[number, number][]} */
function strikes(loud, from, to, step) {
  const reach = Math.round(REACH / step);
  const cuts = [from];
  for (let k = from + reach; k < to - reach; k++) {
    let [before, after] = [0, 0];
    for (let i = 1; i <= reach; i++) [before, after] = [Math.max(before, loud[k - i]), Math.max(after, loud[k + i])];
    if (loud[k] < DIP * Math.min(before, after) && loud[k] <= loud[k - 1] && loud[k] < loud[k + 1] && (k - cuts.at(-1)) * step > APART) cuts.push(k);
  }
  return cuts.map((a, i) => [a, cuts[i + 1] ?? to]);
}

const LEAP = 9; // semitones: hardly anybody jumps so far to a short note and back
const PASSING = 0.4; // s

/** A short note far away from the ones before and after it is the wrong octave, or a noise. @template {{midi:number, start:number, end:number}} T @param {T[]} notes @returns {T[]} */
function withoutLeaps(notes) {
  return notes.flatMap((x, i) => {
    const near = [notes[i - 1], notes[i + 1]].filter((y) => y);
    if (near.length < 2 || x.end - x.start > PASSING) return [x];
    const far = (midi) => Math.min(...near.map((y) => Math.abs(y.midi - midi)));
    if (far(x.midi) < LEAP) return [x];
    const octave = [x.midi - 12, x.midi + 12].find((midi) => far(midi) <= 12 - LEAP + 2);
    return octave ? [{ ...x, midi: octave }] : [];
  });
}

const DRIFT = 0.3; // semitones: nobody sings further beside a piano for a whole song

/** What a singer sings in a recording, as notes. @param {import('./tune-line.js').SungLine|null|undefined} line @param {number} [tune] the pitch of the recording, see detectNotes */
export function singerNotes(line, tune = 1) {
  if (!line) return [];
  const keys = 12 * Math.log2(tune);
  const drift = offKeys([...line.midi].filter((m) => m).map((m) => m - keys));
  return withoutLeaps(sungNotes(line, keys + Math.max(-DRIFT, Math.min(DRIFT, drift))));
}
