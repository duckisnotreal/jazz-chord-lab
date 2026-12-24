// Notes far above or below their staff are hard to read. As in printed music, a
// passage that stays up there is written an octave lower with "8va" above it,
// and a hand that plays where the other one belongs gets the other clef.

const LETTER = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6]; // of each pitch class, C = 0
const LINES = { G: [30, 38], F: [18, 26] }; // lowest and highest line of the staff, counted in letters from C-1
const EASY = 2; // ledger lines that everybody reads
const CLEF_CHANGE = 6; // ledger lines too many that a passage must save to be worth a sign
const SHIFT_CHANGE = 2.5;
const SHIFTED = 0.8; // for each strike under 8va that is easy without it

/** @typedef {import('./hand-voices.js').Event} Event */

/** How many ledger lines a note needs. @param {number} midi @param {'G'|'F'} clef */
export function ledgerLines(midi, clef) {
  const place = 7 * (Math.floor(midi / 12) - 1) + LETTER[midi % 12];
  const [low, high] = LINES[clef];
  return Math.max(0, Math.floor((place - high) / 2), Math.floor((low - place) / 2));
}
const pitches = (e) => [...(e.grace ?? []), ...e.notes].map((x) => x.midi);
/** What it costs to read a strike: the ledger lines of its highest and lowest note that are too many. */
const effort = (e, clef, octave = 0) => {
  const all = pitches(e).map((m) => m - octave);
  const over = (m) => Math.max(0, ledgerLines(m, clef) - EASY);
  const [high, low] = [Math.max(...all), Math.min(...all)];
  return over(high) + (low < high ? over(low) : 0);
};

/** The cheapest way through: a state for each step. @param {number[][]} costs step, state @param {(step:number)=>number} change */
function cheapest(costs, change) {
  let sum = costs[0] ?? [];
  const back = costs.slice(1).map((now, i) => {
    const from = now.map((_, s) => (sum[s] <= sum[1 - s] + change(i + 1) ? s : 1 - s));
    sum = now.map((c, s) => c + sum[from[s]] + (from[s] === s ? 0 : change(i + 1)));
    return from;
  });
  let s = sum[1] < sum[0] ? 1 : 0;
  const out = costs.length ? [s] : [];
  for (const from of back.reverse()) out.unshift((s = from[s]));
  return out;
}

/**
 * The clef of a staff in each bar.
 * @param {Event[]} events of both voices of the staff
 * @param {{measures:number, measure:number, home:'G'|'F'}} score
 * @returns {('G'|'F')[]}
 */
export function clefs(events, { measures, measure, home }) {
  const signs = [home, home === 'G' ? 'F' : 'G'];
  const costs = Array.from({ length: measures }, () => [0, 0]);
  for (const e of events) signs.forEach((sign, s) => (costs[Math.floor(e.startDiv / measure)][s] += effort(e, sign)));
  // A held note is not written in two clefs.
  const held = (bar) => events.some((e) => e.startDiv < bar * measure && e.startDiv + e.durDiv > bar * measure);
  const way = cheapest([[0, CLEF_CHANGE], ...costs], (step) => (step > 1 && held(step - 1) ? Infinity : CLEF_CHANGE));
  return way.slice(1).map((s) => signs[s]);
}

/**
 * Where "8va" stands.
 * @param {Event[]} events of both voices of the staff
 * @param {(div:number)=>'G'|'F'} clefAt
 * @returns {{from:number, to:number}[]} divisions
 */
export function octaveShifts(events, clefAt) {
  const inOrder = [...events].sort((a, b) => a.startDiv - b.startDiv);
  const starts = [...new Set(inOrder.map((e) => e.startDiv))];
  const at = starts.map((t) => inOrder.filter((e) => e.startDiv === t));
  const costs = at.map((list, i) =>
    clefAt(starts[i]) === 'G' ? [0, 12].map((octave) => list.reduce((sum, e) => sum + effort(e, 'G', octave) + (octave && !effort(e, 'G') ? SHIFTED : 0), 0)) : [0, Infinity],
  );
  const held = (t) => inOrder.some((e) => e.startDiv < t && e.startDiv + e.durDiv > t);
  const usual = [0, Infinity]; // before and after the music
  const way = cheapest([usual, ...costs, usual], (step) => (held(starts[step - 1]) ? Infinity : SHIFT_CHANGE)).slice(1, -1);
  const out = [];
  way.forEach((s, i) => {
    if (!s) return;
    const to = Math.max(...at[i].map((e) => e.startDiv + e.durDiv));
    if (way[i - 1]) out.at(-1).to = Math.max(out.at(-1).to, to);
    else out.push({ from: starts[i], to });
  });
  return out;
}
