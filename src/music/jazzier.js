// Make plain chords jazzier: C -> Cmaj9, G -> G13, E -> E7b9. Each chord keeps
// its job in the key; the added notes depend on that job.
import { fitsTune } from './chord-ideas.js';
import { CHORD_TYPES, chordTones, parseSymbol } from './chords.js';
import { pc, spellNote, spellRoot } from './theory.js';
import { suggestVoicings } from './voicings.js';

/** @typedef {import('./theory.js').Key} Key */
/** @typedef {{over?:{pc:number, share:number}[], tune?:{at:number, pc:number}[]}} Tune what the song sings over a chord, from lineOf */
/** @typedef {{symbol:string, root:number, quality:string, bass:number|null, name:string, slash:string} & Tune} Chord name = the root as typed, slash = '/E' or '' */
/** @typedef {{from:string, to:string, options:string[], added:boolean, target:string} & Tune} Step
 *  from is '' for an added passing chord; target = the chord a dominant leads to, or '' */

const INTERVALS = new Map(CHORD_TYPES.map((t) => [t.quality, t.intervals]));
export const LEVELS = [
  { id: 1, name: 'Smooth', hint: '7ths' },
  { id: 2, name: 'Jazzy', hint: '9ths and 13ths' },
  { id: 3, name: 'Spicy', hint: 'altered notes' },
];

// ---- reading what people type ----

const ALIASES = new Map(Object.entries({
  M: '', maj: '', major: '', min: 'm', mi: 'm', '-': 'm', minor: 'm',
  M7: 'maj7', Maj7: 'maj7', ma7: 'maj7', '\u0394': 'maj7', '\u03947': 'maj7', '\u25B3': 'maj7', '\u25B37': 'maj7', M9: 'maj9', ma9: 'maj9', M13: 'maj13',
  min7: 'm7', mi7: 'm7', '-7': 'm7', min9: 'm9', '-9': 'm9', min11: 'm11', '-11': 'm11', min6: 'm6', '-6': 'm6',
  '\u00F8': 'm7b5', '\u00F87': 'm7b5', 'min7b5': 'm7b5', '-7b5': 'm7b5', 'm7(b5)': 'm7b5', '\u00B0': 'dim', o: 'dim', '\u00B07': 'dim7', o7: 'dim7',
  '+': 'aug', '+7': '7#5', '7+': '7#5', aug7: '7#5', sus: 'sus4', '7sus': '7sus4', '9sus': '9sus4', '13sus': '13sus4', sus9: '9sus4',
  '6/9': '69', '6add9': '69', add2: 'add9', 2: 'add9', '7(b9)': '7b9', '7(#9)': '7#9', '7(#11)': '7#11', '7(b13)': '7b13', alt: '7alt', 'm(maj7)': 'mMaj7', mM7: 'mMaj7', mmaj7: 'mMaj7',
  11: '9sus4', '7b5': '7#11', 5: '', mb5: 'dim', 713: '13', 'm7-5': 'm7b5', 'min7-5': 'm7b5', '7-9': '7b9', '7+9': '7#9', '7+11': '7#11', MAJ: '', MIN: 'm', madd9: 'm', 'm6/9': 'm6', m69: 'm6', 'min6/9': 'm6', '-6/9': 'm6',
  'maj7#5': 'maj7#5', 'M7#5': 'maj7#5', 'M7#11': 'maj7#11', '9#5': '7#5', '7#5#9': '7alt', '7#9#5': '7alt', '7b9b13': '7alt', '7#9b13': '7alt', '7b9#5': '7alt', '7b13b9': '7alt', '7b5b9': '7alt', '7b5#9': '7alt',
}));

/** Other spellings of the same thing: CMA7, C^7, C-maj7, Cm6/9. */
const plainer = (rest) =>
  rest
    .replace(/^(MIN|MI)(?![a-z])/, 'm')
    .replace(/^(MAJ|MA)(?![a-z])/, 'maj')
    .replace(/^[\u2206\u0394\u25B3^]7?/, (x) => (/7$/.test(x) || rest.length === x.length ? 'maj7' : 'maj'))
    .replace(/^(-|min|mi)(?=maj|M|\u0394|\u2206)/, 'm')
    .replace(/^m(M|ma|\u0394|\u2206)7$/, 'mMaj7');

/** One typed chord, or null. */
function readChord(token) {
  const text = token.replace(/\u266D/g, 'b').replace(/\u266F/g, '#');
  const m = /^([A-Ga-g])([#b]?)(.*)$/.exec(text);
  if (!m) return null;
  let rest = m[3];
  let slash = '';
  const s = /\/([A-Ga-g])([#b]?)$/.exec(rest);
  if (s) {
    slash = `/${s[1].toUpperCase()}${s[2]}`;
    rest = rest.slice(0, s.index);
  }
  const known = (q) => (INTERVALS.has(q) ? q : ALIASES.get(q));
  const quality = known(rest) ?? known(plainer(rest));
  if (quality === undefined) return null;
  const name = m[1].toUpperCase() + m[2];
  const symbol = name + quality + slash;
  const parsed = parseSymbol(symbol);
  return parsed && { ...parsed, symbol, name, slash };
}

/**
 * Chords from typed text: spaces, commas, bars, arrows or dashes between them.
 * @param {string} text
 * @returns {{chords:Chord[], unknown:string[]}}
 */
export function readChords(text) {
  const chords = [];
  const unknown = [];
  const tokens = text
    // C7 (#9, b13) is one chord; (G7) and (x2) stand alone.
    .replace(/\s*\(([^()]*)\)/g, (_, x) => (/^\s*([#b\u266D\u266F+\d-]|add|maj|sus|alt|no|omit)/.test(x) ? x.replace(/[\s,]/g, '') : ` ${x} `))
    // A minor, C maj 7, G sus4
    .replace(/\b([A-G][#b\u266D\u266F]?)\s+(major|minor|maj|min|sus|dim|aug|add)(?![a-z])(?:\s*(\d+))?/g, (_, a, b, d = '') => a + (/^min/.test(b) ? 'm' : /^maj/.test(b) ? (d ? 'maj' : '') : b) + d)
    // 'A- D-' is A minor, D minor; a dash with a space on both sides or on none (C-Am) separates.
    .replace(/(^|\s)-(?=\s*[A-G])|-(?=[A-G])|[\u2013\u2014](?=\s*[A-G])/g, ' ')
    .split(/[\s,|;:>\u2192%]+/);
  for (const t of tokens) {
    if (!t || /^[-\u2013\u2014.*]+$/.test(t)) continue;
    const chord = readChord(t);
    if (chord) chords.push(chord);
    else unknown.push(t);
  }
  return { chords, unknown };
}

// ---- what each chord does ----

const family = (quality) => {
  const has = (i) => INTERVALS.get(quality).includes(i);
  if (/sus/.test(quality)) return quality === 'sus2' ? 'sus2' : 'sus';
  if (has(4)) return has(10) ? 'dom' : has(8) && !has(7) ? 'aug' : 'maj';
  if (has(6) && !has(7)) return has(10) ? 'halfdim' : 'dim';
  return 'min';
};

// Triads of a major key by degree; a minor key also has its major V.
const DIATONIC = new Map([[0, 'maj'], [2, 'min'], [4, 'min'], [5, 'maj'], [7, 'maj'], [9, 'min'], [11, 'dim']]);
const relativeMajor = (key) => pc(key.tonic + (key.mode === 'minor' ? 3 : 0));
const fallsTo = (a, b) => pc(a.root - b.root) === 7;
const PULLS = ['maj', 'dom', 'sus']; // families that can be a V

// How much says 'this is home', next to 1 for a chord that is in the key. Set by
// comparing with the known keys of 150 songs and chord loops.
const HOME_FIRST = 0.5;
const HOME_AS_II = 0.2; // a minor chord first, but going on to a V: Dm7 G7
const HOME_LAST = 1; // the song comes home: to its first chord, or from the V
const HOME_LAST_OPEN = 0.2; // a loop may as well end on its V: F C Dm G
const HOME_AFTER_V = 0.5;
const OTHER_DOMINANT = 0.8; // a dominant in the key, but not on its V

/**
 * The key a chord list sounds in.
 * @param {Chord[]} chords
 * @returns {Key}
 */
export function keyOfChords(chords) {
  let best = { tonic: 0, mode: 'major', score: -Infinity };
  for (const mode of ['major', 'minor']) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const key = { tonic, mode };
      let score = 0;
      chords.forEach((c, i) => {
        const f = family(c.quality);
        const plain = f === 'dom' || f === 'sus' ? 'maj' : f === 'halfdim' ? 'dim' : f;
        const degree = pc(c.root - relativeMajor(key));
        const isV = pc(c.root - tonic) === 7;
        if (DIATONIC.get(degree) === plain) score += f === 'dom' && !isV ? OTHER_DOMINANT : 1;
        else if (mode === 'minor' && isV && plain === 'maj') score += 1;
        else if (DIATONIC.has(degree)) score += 0.2;
        // Home may also be a dominant, as in a blues.
        if (c.root !== tonic || plain !== (mode === 'minor' ? 'min' : 'maj')) return;
        if (i === 0) {
          const after = chords.find((x) => x.root !== c.root);
          const two = mode === 'minor' && after && fallsTo(c, after) && PULLS.includes(family(after.quality));
          score += two ? HOME_AS_II : HOME_FIRST;
        }
        if (i === chords.length - 1) {
          const came = chords.findLast((x) => x.root !== c.root);
          const arrives = c.root === chords[0].root || (fallsTo(came, c) && PULLS.includes(family(came.quality)));
          score += arrives ? HOME_LAST : HOME_LAST_OPEN;
        }
        const before = chords[i - 1];
        if (before && f !== 'dom' && fallsTo(before, c) && PULLS.includes(family(before.quality))) score += HOME_AFTER_V;
      });
      if (score > best.score + 1e-9) best = { tonic, mode, score };
    }
  }
  // F# or Gb, D#m or Ebm: as it was typed.
  const typed = (sign) => chords.filter((c) => c.name?.[1] === sign).length;
  if (relativeMajor(best) === 6 && typed('#') > typed('b')) best.sharps = true;
  return best;
}

/** What a chord does: its family, and for a dominant the chord it leads to. */
function role(c, next, key) {
  const f = family(c.quality);
  const degree = pc(c.root - relativeMajor(key));
  const leads = next && fallsTo(c, next) ? next : null;
  const minorV = key.mode === 'minor' && pc(c.root - key.tonic) === 7;
  const outside = DIATONIC.get(degree) !== 'maj';
  // A plain major chord is a dominant on V, or when it is not in the key and falls a fifth (E to Am).
  const plainDom = f === 'maj' && ['', 'add9'].includes(c.quality) && (degree === 7 || minorV || (outside && leads));
  if (f === 'aug' && leads) return { kind: 'augDom', leads };
  if (f === 'dom' || plainDom) {
    const toMinor = leads ? ['min', 'halfdim', 'dim'].includes(family(leads.quality)) : minorV;
    // Flat 9s and altered notes want to resolve: only for a chord that does, or the V of a minor key.
    return { kind: toMinor ? 'domMinor' : leads ? 'dom' : degree === 7 ? 'domHeld' : 'domFree', leads };
  }
  if (f === 'maj') return { kind: degree === 5 ? 'four' : 'maj', leads: null };
  if (f === 'min') return { kind: degree === 4 ? 'three' : 'min', leads: null };
  if (f === 'dim') return { kind: degree === 11 ? 'halfdim' : 'dim', leads: null };
  if (f === 'sus2') {
    // The key decides the 3rd: Gsus2 in F is a minor chord, in C a dominant.
    const third = DIATONIC.get(degree);
    return { kind: degree === 7 ? 'sus2dom' : third === 'min' ? 'sus2min' : 'sus2', leads: null };
  }
  return { kind: f, leads: null };
}

// Qualities per job and level, best first. The first one that keeps every note of the chord is used.
const IDEAS = {
  maj: [['maj7', '6'], ['maj9', '69', 'maj7#5'], ['maj13', '69', 'maj9']],
  four: [['maj7', '6'], ['maj9', '69'], ['maj7#11', 'maj13', 'maj9', '69']],
  min: [['m7', 'm6', 'mMaj7'], ['m9', 'm7'], ['m11', 'm13', 'm9']],
  three: [['m7'], ['m7'], ['m7', 'm11']], // its 9th is outside the key
  dom: [['7', '9'], ['13', '9', '9#11'], ['13b9', '13#11', '7alt', '13']],
  domHeld: [['7', '9'], ['13', '9', '9#11'], ['13', '9', '9#11']], // V that does not go home
  domFree: [['7', '9'], ['13', '9', '9#11'], ['13#11', '9#11', '13']], // blues I and IV, bVII, bII
  augDom: [['7#5'], ['7#5', '7alt'], ['7alt', '7#5']],
  domMinor: [['7'], ['7b9', '7#9', '7b13'], ['7alt', '13b9', '7b9']],
  sus: [['7sus4'], ['9sus4', '13sus4'], ['13sus4']],
  sus2: [['add9'], ['maj9'], ['69', 'maj9']],
  sus2min: [['m9'], ['m9'], ['m11', 'm9']],
  sus2dom: [['9'], ['13', '9'], ['13', '9']],
  aug: [['maj7#5'], ['maj7#5'], ['maj7#5']],
  halfdim: [['m7b5'], ['m7b5'], ['m9b5', 'm7b5']],
  dim: [['dim7'], ['dim7'], ['dim7']],
};

/** Whether `to` keeps every note of `from` (the root and a plain 5th may go). */
function keeps(from, to) {
  if (from === 'sus2') return INTERVALS.get(to).includes(2);
  const have = INTERVALS.get(to);
  return INTERVALS.get(from).every((i) => i === 0 || i === 7 || have.includes(i));
}

// A note of the tune counts when it sounds for a fifth of the chord: shorter ones pass by.
const HELD = 0.2;

/**
 * Does a chord go with the tune that is sung over it? A note it adds must not
 * lie a half step beside one that the tune holds: under a C, the B of Cmaj9.
 * @param {{from:string, added?:boolean} & Tune} step @param {string} symbol
 * @returns {boolean|null} null: there is no tune here
 */
export function goesWithTune({ from, added, over, tune }, symbol) {
  if (added) return fitsTune([symbol], tune ?? []);
  if (!over?.length) return null;
  const before = chordTones(from);
  const news = chordTones(symbol).filter((p) => !before.includes(p));
  const rubs = over.filter((n) => !news.includes(n.pc) && news.some((p) => [1, 11].includes(pc(n.pc - p))));
  return rubs.reduce((sum, n) => sum + n.share, 0) < HELD;
}

/** The chord a tritone away, which slides down a half step to the next chord. */
function tritoneSub(c, leads) {
  const root = pc(c.root + 6);
  const next = leads.name;
  // Spelled a half step above the next chord's letter: Db9 to C, Bb9 to A.
  const letters = 'CDEFGAB';
  const letter = letters[(letters.indexOf(next[0]) + 1) % 7];
  const base = [0, 2, 4, 5, 7, 9, 11][letters.indexOf(letter)];
  const alter = pc(root - base + 6) - 6;
  const plain = !(alter === -1 && 'CF'.includes(letter)) && !(alter === 1 && 'EB'.includes(letter)); // E9, not Fb9
  const name = plain && Math.abs(alter) <= 1 ? letter + (alter === 1 ? '#' : alter === -1 ? 'b' : '') : spellRoot(root);
  return `${name}9`;
}

/**
 * Jazzier chords for a list. With `passing`, a dominant is added before
 * chords that have none leading to them. Chords of a song bring its tune, and
 * get only what goes with it.
 * @param {Chord[]} chords
 * @param {{level?:number, key?:Key, passing?:boolean}} [opts]
 * @returns {Step[]}
 */
export function jazzier(chords, opts = {}) {
  const { level = 2, key = keyOfChords(chords), passing = false } = opts;
  const out = [];
  // Where a chord goes: the next one with another root (a chord may be written once per bar), after the last the first.
  const goesTo = (i) => {
    const after = chords.slice(i + 1).find((c) => c.root !== chords[i].root) ?? chords[0];
    return after.root !== chords[i].root ? after : null;
  };
  const startsPlain = chords.length > 1 && family(chords[0].quality) === 'maj' && chords.some((c) => c.root === chords[0].root && family(c.quality) === 'dom');
  chords.forEach((c, i) => {
    const next = goesTo(i);
    let { kind, leads } = role(c, next, key);
    // C and C7 in one song that starts on C: the plain one is home, not a dominant.
    if (kind.startsWith('dom') && family(c.quality) === 'maj' && startsPlain && c.root === chords[0].root) [kind, leads] = ['maj', null];
    // C7 for four bars: only the last one pulls.
    if (kind === 'dom' && chords[i + 1]?.root === c.root) kind = 'domHeld';
    const ideas = IDEAS[kind];
    const fits = (q) => keeps(c.quality, q);
    const name = (q) => c.name + q + c.slash;
    const heard = { from: c.symbol, over: c.over };
    let quality = c.quality;
    for (let l = level - 1; l >= 0; l--) {
      const q = ideas[l].find((x) => fits(x) && goesWithTune(heard, name(x)) !== false);
      if (q === undefined) continue;
      // Never plainer than what was typed.
      if (INTERVALS.get(q).length >= INTERVALS.get(c.quality).length) quality = q;
      break;
    }
    const options = [...ideas.flat().filter(fits).map(name)];
    if (leads && !c.slash) options.push(tritoneSub(c, leads));
    const to = name(quality);
    out.push({ from: c.symbol, to, options: [...new Set([to, ...options, c.symbol])], added: false, target: leads?.symbol ?? '', ...(c.over ? { over: c.over } : {}) });

    const after = chords[i + 1];
    if (!passing || !after || after.root === c.root || leads) return;
    const target = family(after.quality);
    if (role(after, goesTo(i + 1), key).kind.startsWith('dom') || !['maj', 'min'].includes(target)) return;
    if (pc(c.root - after.root) === 1 && family(c.quality) === 'dom') return; // already a tritone sub
    const root = pc(after.root + 7);
    if (root === c.root) return;
    const rootName = spellNote(root, undefined, { symbol: after.symbol, root: after.root, quality: '', tones: chordTones(after.name) });
    const list = target === 'min' ? ['7b9', '7alt', '7'] : ['13', '9', '13b9', '7'];
    const best = target === 'min' ? ['7', '7b9', '7alt'][level - 1] : ['7', '13', '13b9'][level - 1];
    // It sounds in the second half of the chord before.
    const pick = [best, ...list].find((q) => goesWithTune({ from: '', added: true, tune: c.tune }, rootName + q) !== false);
    if (pick === undefined) return;
    out.push({ from: '', to: rootName + pick, options: [...new Set([rootName + pick, ...list.map((q) => rootName + q)])], added: true, target: after.symbol, ...(c.tune ? { tune: c.tune } : {}) });
  });
  return out;
}

// ---- why ----

const DEGREE_NAMES = {
  1: 'flat 9', 2: '9th', 3: 'sharp 9', 5: '11th', 6: 'sharp 11', 8: 'flat 13', 9: '13th', 10: '7th', 11: 'major 7th',
};

/** One plain sentence on what changed. `to` may be any of the step's options. */
export function explain(step, to = step.to) {
  const b = parseSymbol(to);
  const a = parseSymbol(step.from);
  const lead = step.target && /^[A-G][#b]?/.exec(step.target)[0] + (/^[A-G][#b]?m(?!aj)/.test(step.target) ? 'm' : '');
  if (step.added) return `New chord. It pulls into ${lead}.`;
  if (to === step.from) return 'As it was written.';
  if (a.root !== b.root) return `Replaces ${step.from}. ${step.target.includes('/') ? 'It leads' : 'The bass slides down a half step'} to ${lead}.`;
  const chord = { symbol: to, root: b.root, quality: b.quality, tones: chordTones(to) };
  const before = INTERVALS.get(a.quality);
  const extra = INTERVALS.get(b.quality).filter((i) => !before.includes(i));
  const sixth = !INTERVALS.get(b.quality).some((i) => i === 10 || i === 11);
  const label = (i) => {
    if (b.quality === 'dim7' && i === 9) return 'diminished 7th';
    if (i === 9 && sixth) return '6th';
    if (i === 8 && /#5/.test(b.quality)) return 'sharp 5';
    if (i === 5 && /sus/.test(b.quality)) return '4th';
    if (i === 4 || (i === 3 && !INTERVALS.get(b.quality).includes(4))) return '3rd';
    return i === 7 ? '5th' : DEGREE_NAMES[i];
  };
  const parts = extra.map((i) => `the ${label(i)} (${spellNote(b.root + i, undefined, chord)})`);
  if (!parts.length) return 'A lighter version of your chord.';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  const pull = lead && /^(7|9|13)(?!.*sus)/.test(b.quality) ? ` It pulls into ${lead}.` : '';
  return `Adds ${list}.${pull}`;
}

// ---- playing them ----

const RH_LOW = 53;
const RH_HIGH = 81;
const RH_LOW_UNDER = 48; // where a tune is over it
const RH_CENTER = 64;
const OVER = 1.5; // for each half step over the top that is allowed

/** The notes that give a chord its colour: everything but the root and a plain 5th. */
const colours = (quality) => INTERVALS.get(quality).filter((i) => i !== 0 && i !== 7);

/** How far the fingers go from one grip to another, in half steps. @param {number[]} a @param {number[]} b */
export function distance(a, b) {
  const near = (x, list) => Math.min(...list.map((y) => Math.abs(x - y)));
  return (a.reduce((s, x) => s + near(x, b), 0) / a.length + b.reduce((s, x) => s + near(x, a), 0) / b.length) / 2;
}

/**
 * A two-hand voicing per chord, chosen so the right hand moves little and the
 * colour notes are there.
 * @param {string[]} symbols
 * @param {number[]|null} [prev] the right hand before the first of them
 * @param {number[]} [tops] the highest key for each of them, where a tune needs the room above
 * @returns {{lh:number[], rh:number[]}[]}
 */
export function voiceChords(symbols, prev = null, tops = []) {
  return symbols.map((symbol, i) => {
    const { root, quality } = parseSymbol(symbol);
    const tones = chordTones(symbol);
    const wanted = colours(quality).map((i) => pc(root + i));
    let best = null;
    for (const v of suggestVoicings(symbol)) {
      for (const shift of [-12, 0, 12]) {
        const rh = v.rh.map((m) => m + shift);
        if (Math.min(...rh) < (tops[i] < RH_HIGH ? RH_LOW_UNDER : RH_LOW) || Math.max(...rh) > RH_HIGH) continue;
        const missing = wanted.filter((p) => !rh.some((m) => pc(m) === p)).length;
        const middle = rh.reduce((s, m) => s + m, 0) / rh.length;
        const outside = rh.filter((m) => !tones.includes(pc(m))).length;
        const cost = 5 * missing + 8 * outside + (rh.length < 3 ? 6 : 0) + 0.15 * Math.abs(middle - RH_CENTER) + (prev ? distance(rh, prev) : 0) + OVER * Math.max(0, Math.max(...rh) - (tops[i] ?? RH_HIGH));
        if (!best || cost < best.cost) best = { cost, lh: v.lh, rh };
      }
    }
    prev = best.rh;
    return { lh: best.lh, rh: best.rh };
  });
}
