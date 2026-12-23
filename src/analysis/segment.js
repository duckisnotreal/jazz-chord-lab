// Where chords change: the whole song is cut into chords at once, so that each
// piece is explained well by one chord. A bass note and the chord struck after
// it, or a broken chord, are one harmony; a new bass under new notes is not.
import { pc } from '../music/theory.js';
import { CHORD_TYPES } from '../music/chords.js';

/** @typedef {import('../music/theory.js').Note} Note */

export const TUNE = {
  maxBeats: 8,
  change: 0.65, // cost of one more chord, in beats of a perfect fit
  foreign: 2, // a note outside the chord, against 1 for a note inside it
  missing: 0.23, // the 3rd or the 7th is not there
  size: 0.08, // per note over a triad
  unheard: 0.06,
  root: 0.65, // the chord's root is the lowest note
  inBass: 0.03, // another chord note is
  fifth: 0.3, // its fifth is: a left hand moving root - fifth
  thin: 1, // one note alone is not a chord
  absent: 0.14,
  fall: 0.6, // the roots fall a fifth
  rung: 1.4, // a note struck before the piece starts, ringing into it
  odd: 0.4, // a change on beat 2 or 4
  keep: 5, // roots kept per piece
};

const TOGETHER = 0.06; // s
const HEARD = 0.12; // share of the strongest pitch class
const BASS_TOP = 55;

const TYPES = CHORD_TYPES.map((t) => ({
  intervals: t.intervals,
  required: t.required,
  colours: t.intervals.filter((i) => i !== 0 && i !== 7 && !t.required.includes(i)),
}));

/** The best chords for a piece with pitch-class weights `w` and bass share per pitch class `low`. */
function fits(w, low, T) {
  const max = Math.max(...w);
  if (!(max > 0)) return [{ root: -1, q: 0 }];
  const v = w.map((x) => (x < HEARD * max ? 0 : x));
  const total = v.reduce((s, x) => s + x, 0);
  const thin = v.filter((x) => x > 0).length < 2 ? T.thin : 0;
  const out = [];
  for (let root = 0; root < 12; root++) {
    let best = -Infinity;
    for (const t of TYPES) {
      let inside = 0;
      for (const i of t.intervals) inside += v[(root + i) % 12];
      let q = (inside - T.foreign * (total - inside)) / total;
      for (const i of t.required) if (!v[(root + i) % 12]) q -= T.missing;
      for (const i of t.colours) if (!v[(root + i) % 12]) q -= T.unheard;
      q -= T.size * (t.intervals.length - 3);
      let bass = low[root] * T.root;
      for (const i of t.intervals) if (i) bass += low[(root + i) % 12] * (i === 7 ? T.fifth : T.inBass);
      q += bass;
      if (!v[root]) q -= T.absent;
      q -= thin;
      if (q > best) best = q;
    }
    out.push({ root, q: best });
  }
  return out.sort((a, b) => b.q - a.q).slice(0, T.keep);
}

/**
 * Cut the song into chords.
 * @param {Note[]} notes the notes that make the harmony (melody turned down with its amp)
 * @param {number[]} bounds times a chord may change at (beats), with the end last
 * @param {Partial<typeof TUNE>} [tune]
 * @returns {{start:number,end:number}[]}
 */
export function segmentChords(notes, bounds, tune = {}) {
  const T = { ...TUNE, ...tune };
  const n = bounds.length - 1;
  if (n < 1) return [];
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const steps = bounds.slice(1).map((b, i) => b - bounds[i]).sort((a, b) => a - b);
  const unit = T.unit ?? steps[n >> 1]; // s, one beat
  const longest = Math.max(0, ...notes.map((x) => x.end - x.start));

  // A chord starts where something is struck; a silent stretch stays its own piece.
  const struckAt = new Array(n).fill(false);
  let b = 0;
  for (const x of sorted) {
    while (b + 1 < n && bounds[b + 1] - TOGETHER <= x.start) b++;
    if (x.amp >= 0.15) struckAt[b] = true;
  }
  /** All pieces starting at beat i, one more beat at a time. */
  const piecesFrom = (i) => {
    const from = bounds[i];
    let reach = Math.min(n, i + T.maxBeats);
    if (i && !struckAt[i]) for (let k = i + 1; k < reach; k++) if (struckAt[k]) { reach = k; break; }
    const near = [];
    for (const x of sorted) {
      if (x.start >= bounds[Math.min(n, i + T.maxBeats)]) break;
      if (x.end > from && x.start > from - longest - 1) near.push(x);
    }
    const out = [];
    for (let j = i + 1; j <= reach; j++) {
      const to = bounds[j];
      const w = new Array(12).fill(0);
      const low = new Array(12).fill(0);
      const bassNotes = [];
      for (const x of near) {
        const s = Math.max(x.start, from);
        const e = Math.min(x.end, to);
        if (x.start > to - TOGETHER && j < n) continue; // the next chord, a little early
        if (e - s < 0.04) continue;
        const early = x.start < from - TOGETHER;
        const weight = x.amp * Math.min(1, 0.35 + (0.65 * (e - s)) / (unit * 1.5)) * (early ? T.rung : 1);
        w[pc(x.midi)] += weight;
        if (x.midi < BASS_TOP) bassNotes.push({ x, s, e, weight, early });
      }
      // The first struck bass note counts most, others by how long they are the lowest.
      const struck = bassNotes.filter((b) => !b.early && b.x.amp >= 0.25);
      // Until a bass is struck, the one that rings on is the bass.
      const late = struck.length > 0 && Math.min(...struck.map((b) => b.s)) > from + unit / 2;
      const list = struck.length && !late ? struck : bassNotes;
      let sum = 0;
      for (const b of list) {
        const under = list.some((c) => c.x.midi < b.x.midi && c.s < b.s + TOGETHER && c.e > b.s + 0.1);
        if (under) continue;
        const first = b.s < from + TOGETHER ? 2 : 1;
        const share = first * b.weight;
        low[pc(b.x.midi)] += share;
        sum += share;
      }
      if (sum) for (let p = 0; p < 12; p++) low[p] /= sum;
      out.push({ j, fits: fits(w, low, T) });
    }
    return out;
  };

  // best[j] = the ways to cut everything before beat j, one per last root
  const run = (phase) => {
    const best = Array.from({ length: n + 1 }, () => []);
    best[0] = [{ score: 0, root: -1, from: -1, prev: null }];
    for (let i = 0; i < n; i++) {
      if (!best[i].length) continue;
      const odd = i > 0 && (i - phase) % 2 !== 0 ? T.odd : 0;
      for (const piece of pieces[i]) {
        for (const f of piece.fits) {
          let top = null;
          for (const p of best[i]) {
            const fall = p.root >= 0 && f.root >= 0 && pc(p.root - f.root) === 7 ? T.fall : 0;
            const score = p.score + fall;
            if (!top || score > top.score) top = { score, p };
          }
          const score = top.score + f.q * ((bounds[piece.j] - bounds[i]) / unit) - T.change - odd;
          const same = best[piece.j].find((x) => x.root === f.root);
          if (!same) best[piece.j].push({ score, root: f.root, from: i, prev: top.p });
          else if (score > same.score) Object.assign(same, { score, from: i, prev: top.p });
        }
      }
    }
    return best[n].reduce((a, b) => (b.score > a.score ? b : a));
  };
  const pieces = Array.from({ length: n }, (_, i) => piecesFrom(i));
  const [even, oddRun] = [run(0), run(1)];
  let at = oddRun.score > even.score ? oddRun : even;
  const out = [];
  for (let j = n; at && at.from >= 0; at = at.prev) {
    out.unshift({ start: bounds[at.from], end: bounds[j] });
    j = at.from;
  }
  return out;
}
