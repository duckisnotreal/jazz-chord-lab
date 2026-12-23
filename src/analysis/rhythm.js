// Rhythm on a beat grid: seconds to beats, swing, and the plainest way to write each beat.

export const DIVISIONS = 12; // per quarter note
const LONE_TRIPLET = 1.2; // extra cost of a triplet for a single offbeat note
const SWING_MIN = 0.57; // offbeats later than this share of the beat are swung

/** Slots a beat can be divided into, plainest first, with a cost for the harder ones. */
const GRIDS = [
  { divs: [0], cost: 0 },
  { divs: [0, 6], cost: 0.3 },
  { divs: [0, 4, 8], cost: 1.3 },
  { divs: [0, 3, 6, 9], cost: 2 },
];

/** Seconds to beats (fractional), along the tracked beats and past both ends at the tempo. */
export function beatClock(beats, bpm, earliest) {
  const period = 60 / bpm;
  const b = beats?.length ? beats : [earliest];
  return (t) => {
    if (t <= b[0]) return (t - b[0]) / period;
    let lo = 0;
    let hi = b.length - 1;
    if (t >= b[hi]) return hi + (t - b[hi]) / period;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (b[m] <= t) lo = m;
      else hi = m;
    }
    return lo + (t - b[lo]) / (b[hi] - b[lo]);
  };
}

/** The way back: a position in beats to seconds. */
export function beatTime(beats, bpm, earliest) {
  const period = 60 / bpm;
  const b = beats?.length ? beats : [earliest];
  return (p) => {
    if (p <= 0) return b[0] + p * period;
    const hi = b.length - 1;
    if (p >= hi) return b[hi] + (p - hi) * period;
    const lo = Math.floor(p);
    return b[lo] + (p - lo) * (b[lo + 1] - b[lo]);
  };
}

/** Where the offbeats fall: 0.5 for straight eighths, about 0.6-0.7 when swung. */
export function offbeat(positions) {
  const byBeat = new Map();
  for (const p of positions) {
    const beat = Math.floor(p + 0.15);
    const f = p - beat;
    if (f > 0.15) byBeat.set(beat, [...(byBeat.get(beat) ?? []), f]);
  }
  const offs = [...byBeat.values()].filter((fs) => fs.length === 1 && fs[0] > 0.4 && fs[0] < 0.76).map((fs) => fs[0]);
  if (offs.length < 3) return 0.5;
  offs.sort((a, b) => a - b);
  const mid = offs[offs.length >> 1];
  return mid >= SWING_MIN ? mid : 0.5;
}

/**
 * Snap every start to one grid per beat, shared by all voices, so eighths and
 * triplets are never mixed inside a beat.
 * @returns {{snap:Map<number,number>, cost:number, beats:number}} position -> divisions, how
 * hard the rhythm is to read, and the number of beats that hold a strike
 */
export function snapper(positions, off) {
  const swing = off > 0.5;
  const at = (div) => (swing && div === 6 ? off : div / DIVISIONS);
  const beats = new Map();
  for (const p of new Set(positions)) {
    // Anything within a sixth of the next beat may be an early note of that beat.
    const beat = Math.floor(p);
    beats.set(beat, [...(beats.get(beat) ?? []), p]);
  }
  const snap = new Map();
  let total = 0;
  for (const [beat, ps] of beats) {
    let best = null;
    for (const g of GRIDS) {
      if (swing && g.divs.length === 4) continue; // swung sixteenths are written as triplets
      const slots = [...g.divs, DIVISIONS];
      const used = new Map();
      let cost = g.cost;
      const pick = ps.map((p) => {
        const f = p - beat;
        const div = slots.reduce((a, d) => (Math.abs((d === DIVISIONS ? 1 : at(d)) - f) < Math.abs((a === DIVISIONS ? 1 : at(a)) - f) ? d : a));
        cost += (((div === DIVISIONS ? 1 : at(div)) - f) / 0.1) ** 2;
        // Two separate strikes on one slot lose one of them.
        if (used.has(div) && Math.abs(used.get(div) - f) > 0.12) cost += 4;
        used.set(div, f);
        return [p, beat * DIVISIONS + div];
      });
      if (g.divs.length === 3 && [...used.keys()].filter((d) => d === 4 || d === 8).length === 1) cost += LONE_TRIPLET;
      if (!best || cost < best.cost - 1e-9) best = { cost, pick };
    }
    for (const [p, div] of best.pick) snap.set(p, div);
    total += best.cost;
  }
  return { snap, cost: total, beats: new Set([...snap.values()].map((d) => Math.floor(d / DIVISIONS))).size };
}
