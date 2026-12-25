// Where the lines of a sheet end. The library that draws it fills each line with as many bars as fit, so that one
// simple bar may be stretched over a whole line, right above three that are pressed together. A typesetter looks at all
// lines together and gives them about the same room.

const LOOSE = 1.15; // times the least width of its notes: a line that is easy to read
const TIGHT = 4; // a line that is closer than that is this many times worse than one that is wider
const TOO_WIDE = 1; // the cost of a bar that does not even fit on a line of its own
const LONELY = 0.15; // the cost of one bar alone on the last line
const PHRASE = 0.02; // the cost of a line that begins inside a pair of bars, counted from the last double bar

/**
 * The bars that begin a new line, the first one left out.
 * @param {number[]} widths of the notes of each bar, at least
 * @param {(from:number, to:number)=>number} room for the notes of these bars on a line of their own
 * @param {boolean[]} [parts] the bars that begin a new part, with another key
 * @returns {number[]}
 */
export function evenLines(widths, room, parts = []) {
  const n = widths.length;
  const best = [{ cost: 0, from: 0 }]; // for the first bars, up to each bar line
  let since = 0; // the bar where the part began
  const begins = widths.map((_, i) => (parts[i] ? (since = i) : since));
  for (let to = 1; to <= n; to++) {
    best[to] = { cost: Infinity, from: to - 1 };
    for (let from = to - 1, sum = 0; from >= 0; from--) {
      sum += widths[from];
      const wide = room(from, to - 1) / sum;
      const alone = to - from === 1;
      if (wide < 1 && !alone) break;
      const off = Math.log(wide / LOOSE) ** 2;
      let cost = wide < 1 ? TOO_WIDE : wide < LOOSE ? off * TIGHT : off;
      if (to === n) cost = alone && n > 1 ? LONELY : wide < LOOSE ? cost : 0; // the last line is not stretched
      if ((from - begins[from]) % 2) cost += PHRASE;
      if (best[from].cost + cost < best[to].cost) best[to] = { cost: best[from].cost + cost, from };
      if (parts[from]) break; // a new key begins a line
    }
  }
  const out = [];
  for (let i = best[n]?.from ?? 0; i > 0; i = best[i].from) out.unshift(i);
  return out;
}

const CLEF = 6; // staff spaces at the start of a line, for the clef
const SIGN = 0.9; // and for each sharp or flat
const METER = 4.5; // and for 4/4, on the first one
const BARLINE = 1.5; // around each bar
const SPARE = 1;
const NAME_GAP = 0.8; // between two chord names

/** The least room for a bar of one staff: for its notes, and for the chord names above them. */
function least(bar) {
  const names = bar.staffEntries.flatMap((x) => x.graphicalChordContainers ?? []);
  return Math.max(bar.minimumStaffEntriesWidth, names.reduce((sum, x) => sum + x.PositionAndShape.Size.width + NAME_GAP, 0));
}

/** Let the library break the lines like that. */
function breakLines({ MusicSystemBuilder: { prototype }, MusicSheetCalculator }) {
  const build = prototype.buildMusicSystems;
  prototype.buildMusicSystems = function buildEvenly() {
    const bars = this.measureList.filter((staves) => staves?.[0]);
    const signs = [];
    const parts = [];
    bars.forEach((staves, i) => {
      const begin = staves[0].parentSourceMeasure.FirstInstructionsStaffEntries.flatMap((x) => x?.Instructions ?? []);
      const keys = begin.map((x) => x.Key).filter(Number.isFinite);
      signs.push(keys.length ? Math.max(...keys.map(Math.abs)) : signs[i - 1] ?? 0);
      parts.push(keys.length > 0);
    });
    const width = this.getFullPageSystemWidth() - SPARE;
    const players = MusicSheetCalculator.prototype.maxInstrNameLabelLength.call(this); // their names, in front of the first line
    const first = METER + (players && players + this.rules.SystemLabelsRightMargin);
    const room = (from, to) => width - CLEF - SIGN * signs[from] - (from ? 0 : first) - BARLINE * (to - from + 1) - (parts[to + 1] ? SIGN * (signs[to] + signs[to + 1]) : 0);
    const starts = new Set(evenLines(bars.map((staves) => Math.max(...staves.map(least))), room, parts));
    bars.forEach((staves, i) => (staves[0].parentSourceMeasure.printNewSystemXml = starts.has(i)));
    return build.call(this);
  };
}

/**
 * How far each chord name of a line moves so that none touches the next and all are inside the line. Names that need
 * more room than there is overlap a little, all by the same.
 * @param {{at:number, width:number}[]} names from left to right
 * @param {number} start of the line
 * @param {number} end
 * @returns {number[]}
 */
export function apart(names, start, end) {
  const wide = names.reduce((sum, x) => sum + x.width, 0);
  const gap = Math.min(NAME_GAP, (end - start - wide) / Math.max(1, names.length - 1));
  const to = [];
  names.forEach(({ at }, i) => to.push(Math.max(at, i ? to[i - 1] + names[i - 1].width + gap : start)));
  let room = end;
  for (let i = names.length - 1; i >= 0 && to[i] + names[i].width > room; i--) {
    to[i] = room - names[i].width;
    room = to[i] - gap;
  }
  return to.map((x, i) => x - names[i].at);
}

/** The library stretches a bar until its chord names fit where they are. That is limited in `style`; here they move. */
function partNames({ MusicSheetCalculator: { prototype } }) {
  const place = prototype.calculateChordSymbolsXPositions;
  let line = []; // the names since the line began
  prototype.calculateChordSymbolsXPositions = function placeApart(bar, i, system) {
    place.call(this, bar, i, system);
    if (i === 0) line = [];
    line.push(...bar.staffEntries.flatMap((x) => x.graphicalChordContainers ?? []).map((x) => x.PositionAndShape));
    if (i < bar.ParentStaffLine.Measures.length - 1) return;
    const names = line.map((box) => ({ at: box.Parent.AbsolutePosition.x + box.RelativePosition.x + box.BorderLeft, width: box.Size.width }));
    const start = bar.ParentStaffLine.Measures[0].PositionAndShape.AbsolutePosition.x;
    apart(names, start, system.PositionAndShape.Size.width).forEach((by, k) => (line[k].RelativePosition.x += by));
  };
}

const STRETCH = 1.15; // how much wider a bar may get for its chord names

/** Once, when the library is loaded. @param {any} lib OpenSheetMusicDisplay */
export function teach(lib) {
  breakLines(lib);
  partNames(lib);
}

/** For each sheet. @param {any} rules its EngravingRules */
export function style(rules) {
  rules.NewSystemAtXMLNewSystemAttribute = true; // the breaks from evenLines
  rules.MaximumLyricsElongationFactor = STRETCH;
}
