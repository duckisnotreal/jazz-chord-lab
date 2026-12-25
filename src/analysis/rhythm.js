// Rhythm on a beat grid: seconds to beats, swing, and the plainest way to write each beat.

export const DIVISIONS = 12; // per quarter note
const LONE_TRIPLET = 1.2; // extra cost of a triplet for a single offbeat note
const SWING_MIN = 0.57; // offbeats later than this share of the beat are swung
const STRAIGHT = 0.54; // offbeats before this are straight eighths
const SOME = 0.25; // of the offbeats: where so many are straight, the late ones are triplets that are meant
const FULL = 1; // beats with a whole triplet for each beat with one late offbeat: so many make a piece in triplets
const DOTTED = 0.715; // and later than this they are dotted: three to one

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

/** What is struck inside each beat, as parts of it. @returns {number[][]} */
function insides(positions) {
  const byBeat = new Map();
  for (const p of positions) {
    const beat = Math.floor(p + 0.15);
    const f = p - beat;
    if (f > 0.15) byBeat.set(beat, [...(byBeat.get(beat) ?? []), f]);
  }
  return [...byBeat.values()];
}

const single = (beats) => beats.filter((fs) => fs.length === 1 && fs[0] > 0.4 && fs[0] < 0.76).map((fs) => fs[0]);

/** Where the offbeats fall: 0.5 for straight eighths, about 0.6-0.7 when swung. */
export function offbeat(positions) {
  const offs = single(insides(positions));
  if (offs.length < 3) return 0.5;
  offs.sort((a, b) => a - b);
  const mid = offs[offs.length >> 1];
  return mid >= SWING_MIN && mid < DOTTED ? mid : 0.5;
}

/** The same, but 0.5 too for a piece with triplets that only looks like swing: it has straight eighths as well, or whole triplets all the time. */
export function swung(positions) {
  const off = offbeat(positions);
  if (off === 0.5) return off;
  const beats = insides(positions);
  const offs = single(beats);
  const near = (fs, at) => fs.some((f) => Math.abs(f - at) < 0.07);
  const whole = beats.filter((fs) => near(fs, 1 / 3) && near(fs, 2 / 3)).length;
  return offs.filter((f) => f < STRAIGHT).length > SOME * offs.length || whole > FULL * offs.length ? 0.5 : off;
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

// All strikes of a song together. One by one they go to the nearest place, and where the beat is off by a hair, four even
// notes become a crooked triplet. What a musician means is the time from strike to strike, and each hand is read by itself.
const PLACE = 0.17; // of a beat: so far a strike may easily be from its place
const STEP = 0.1; // of a beat: so far the time between two strikes may easily be from the written one
const LOOSE = 0.06; // more of it for each beat between them: the tempo breathes
const REACH = 0.42; // of a beat: places that are tried
const OTHER = 0.5; // what the time since the strike before counts for, when the other hand played it
const LONE = 1.2; // extra cost of a triplet for a single strike between the beats
const FASTEST = 0.055; // s: nobody plays an even row faster than this
// Two strikes of one hand in one place are a rolled chord, or a small note and its note. The more time between them, the less likely.
const LOST = 6;
const AT_ONCE = 0.05; // s
const LATER = 0.08; // s: so much more costs LOST
const LOST_MOST = 2; // times LOST
const APART = 0.06; // s: so far apart two hands may easily be that are written together
const HOPELESS = 16; // so much harder than the best reading so far: not followed any further
/** The ways to divide a beat, plainest first: the places in it that are used, how hard it is to read, how usual it is. */
const KINDS = [
  { at: [0], hard: 0, usual: 0 },
  { at: [0, 6], hard: 0.3, usual: 0 },
  { at: [0, 4, 8], hard: 1.3 + LONE, usual: 0.5 },
  { at: [0, 3, 6, 9], hard: 2, usual: 1 },
  { at: [0, 2, 4, 6, 8, 10], hard: 3, usual: 0.15 },
  { at: [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5], hard: 6, usual: 0.1 },
  { at: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], hard: 8, usual: 0.03 },
];
const PLAIN = 2; // the kinds before this one say nothing about the others
const TRIPLET = 2;
const SWUNG = 3; // swung: only the kinds before this one, sixteenths are written as triplets
const WINDOW = 6; // beats: how far around a beat its neighbours count
const NEIGHBOUR = 0.5; // what the other hand says about this one
const SECOND = 0.35; // of its cost: the easier hand
const AGAINST = 1; // two against three
const CLASH = 3; // other rhythms that do not fit together
const PASSES = 3;
const PLACES = [...new Set(KINDS.flatMap((k) => k.at))].sort((a, b) => a - b);
const N = KINDS.length;
const within = (a, b) => KINDS[a].at.every((p) => KINDS[b].at.includes(p));
/** The plainest kind that has all these places, or -1. */
const holds = (places) => KINDS.findIndex((k) => places.every((p) => k.at.includes(p)));
/** What a hand needs when one more place of the beat is used: NEXT[index of the place][need so far]. */
const NEXT = PLACES.map((p) => KINDS.map((k) => holds([...k.at, p])));
/** What it costs that the hands play different rhythms, by need of the one * N + need of the other. */
const DIFFERENT = Array.from({ length: N * N }, (_, i) => {
  const [a, b] = [Math.floor(i / N), i % N];
  return within(a, b) || within(b, a) ? 0 : a + b === 1 + TRIPLET ? AGAINST : CLASH;
});

/** What each pair of needs costs, the left hand's * N + the right hand's. @param {number[]} left @param {number[]} right */
const pairs = (left, right) => DIFFERENT.map((d, i) => {
  const [a, b] = [left[Math.floor(i / N)], right[i % N]];
  return Math.max(a, b) + SECOND * Math.min(a, b) + d;
});

/** What each kind costs. @param {number[]} n how often it is there */
function costs(n) {
  const sum = n.slice(PLAIN).reduce((a, b) => a + b);
  return KINDS.map((k, i) => k.hard - (i < PLAIN ? 0 : Math.log(n[i] / sum)));
}
const USUAL = KINDS.map((k) => k.usual);
const FIRST = pairs(costs(USUAL), costs(USUAL));

/**
 * How unlikely each way to divide a beat is, from the beats around it: in a song of sixteenths nobody expects a triplet.
 * @param {number[]} all the positions
 * @param {number[]} hands
 * @param {Map<number, number>} snap a first reading
 * @returns {(beat:number)=>number[]} what each pair of needs costs there
 */
function byNeighbours(all, hands, snap) {
  const kinds = [0, 1].map((hand) => {
    const places = new Map();
    all.forEach((p, i) => {
      if (!(hands[i] & (1 << hand))) return;
      const beat = Math.floor(snap.get(p) / DIVISIONS);
      places.set(beat, [...(places.get(beat) ?? []), snap.get(p) - beat * DIVISIONS]);
    });
    return [...places].map(([beat, list]) => [beat, holds(list)]).filter(([, kind]) => kind >= PLAIN);
  });
  const seen = new Map();
  const at = (beat) => {
    const [left, right] = kinds.map((list) => {
      const n = KINDS.map(() => 0);
      for (const [other, kind] of list) if (other !== beat) n[kind] += Math.exp(-0.5 * ((other - beat) / WINDOW) ** 2) + 1 / list.length;
      return n;
    });
    const both = (own, other) => costs(USUAL.map((u, i) => u + own[i] + NEIGHBOUR * other[i]));
    return pairs(both(left, right), both(right, left));
  };
  return (beat) => {
    if (!seen.has(beat)) seen.set(beat, at(beat));
    return seen.get(beat);
  };
}

/**
 * Where all strikes are written, chosen together: near their place in the beat, with steps between them that are true, and
 * easy to read.
 * @param {number[]} positions in beats
 * @param {number} off where the offbeats fall
 * @param {number} [bpm]
 * @param {Map<number, number>} [hands] which hand plays at a position: 1 = left, 2 = right, 3 = both
 * @returns {{snap:Map<number, number>, cost:number}} position -> divisions; how hard it is to write them so
 */
export function together(positions, off, bpm = 100, hands = new Map()) {
  const all = [...new Set(positions)].sort((a, b) => a - b);
  const who = all.map((p) => hands.get(p) ?? 2);
  const before = strikesBefore(who);
  let read = placed(all, who, before, off, bpm, () => FIRST);
  for (let i = 1; i < PASSES; i++) read = placed(all, who, before, off, bpm, byNeighbours(all, who, read.snap));
  return read;
}

const FAR = 8; // strikes back
/**
 * What a strike is measured from: the last strike of the same hand, and the last one of all.
 * @param {number[]} hands
 * @returns {{back:number, own:boolean}[][]} for each strike; back = so many strikes before
 */
function strikesBefore(hands) {
  const last = [-1, -1];
  return hands.map((hand, i) => {
    const out = [];
    for (const k of [0, 1]) {
      if (!(hand & (1 << k))) continue;
      const back = i - last[k];
      if (last[k] >= 0 && back <= FAR && !out.some((x) => x.back === back)) out.push({ back, own: true });
      last[k] = i;
    }
    if (i && !out.some((x) => x.back === 1)) out.push({ back: 1, own: false });
    return out;
  });
}

function placed(all, hands, before, off, bpm, hard) {
  const swing = off > 0.5;
  const at = (div) => {
    const inside = div % DIVISIONS;
    return (div - inside) / DIVISIONS + (swing && inside === 6 ? off : inside / DIVISIONS);
  };
  const most = swing ? SWUNG : N;
  const possible = KINDS.map((k, i) => i < most && (i <= SWUNG || ((k.at[1] / DIVISIONS) * 60) / bpm >= FASTEST));
  const places = PLACES.map((place, i) => ({ place, next: NEXT[i] })).filter(({ place }) => KINDS.some((k, i) => possible[i] && k.at.includes(place)));
  const loose = (gap) => STEP + LOOSE * Math.max(0, gap - 0.5);
  let states = [{ cost: 0, div: -Infinity, at: -Infinity, beat: -Infinity, left: 0, right: 0, from: null, triplets: 0 }];
  all.forEach((p, i) => {
    const from = before[i].map(({ back, own }) => {
      const gap = p - all[i - back];
      const s = (gap * 60) / bpm;
      return {
        back, gap, wide: loose(gap), counts: own ? 1 : OTHER,
        once: own ? LOST * Math.min(LOST_MOST, Math.max(0, (s - AT_ONCE) / LATER)) : Math.min(9, (s / APART) ** 2),
      };
    });
    const next = [];
    let least = Infinity;
    for (let beat = Math.floor(p - REACH); beat <= p + REACH; beat++) {
      const costly = hard(beat);
      for (const { place, next: needs } of places) {
        const div = beat * DIVISIONS + place;
        const here = at(div);
        if (Math.abs(here - p) > REACH) continue;
        const own = ((here - p) / PLACE) ** 2;
        const best = []; // by need
        for (const s of states) {
          if (s.div > div) continue;
          const same = s.beat === beat;
          const left = hands[i] & 1 ? needs[same ? s.left : 0] : same ? s.left : 0;
          const right = hands[i] & 2 ? needs[same ? s.right : 0] : same ? s.right : 0;
          if (!possible[left] || !possible[right]) continue;
          const need = left * N + right;
          let cost = s.cost + own + costly[need] - (same ? costly[s.left * N + s.right] : 0);
          // A triplet with one note in it is hard to believe.
          const some = left === TRIPLET || right === TRIPLET;
          const triplets = some ? (same ? s.triplets : 0) + (s.div !== div && place % DIVISIONS && place % 4 === 0 ? 1 : 0) : 0;
          if (triplets === 2 && s.triplets === 1) cost -= LONE;
          else if (same && !some && s.triplets > 1) cost += LONE;
          if (cost > least + HOPELESS) continue;
          for (const f of from) {
            let then = s;
            for (let k = 1; k < f.back; k++) then = then.from;
            cost += then.div === div ? f.once : f.counts * Math.min(9, ((here - then.at - f.gap) / f.wide) ** 2);
          }
          if (!best[need] || cost < best[need].cost) best[need] = { cost, div, at: here, beat, left, right, triplets, from: s };
          if (cost < least) least = cost;
        }
        for (const s of best) if (s) next.push(s);
      }
    }
    const lone = Math.round(p);
    states = next.length ? next.filter((s) => s.cost <= least + HOPELESS) : [{ ...states[0], div: lone * DIVISIONS, at: lone, beat: lone, left: 0, right: 0, triplets: 0, from: states[0] }];
  });
  let s = states.reduce((a, b) => (b.cost < a.cost ? b : a));
  const { cost } = s;
  const snap = new Map();
  for (let i = all.length - 1; i >= 0; i--, s = s.from) snap.set(all[i], s.div);
  return { snap, cost };
}
