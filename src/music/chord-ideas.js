// Ideas for one chord: where it likes to go, and which chords pass from it to the next one.
import { MOVES } from './chord-moves.js';
import { CHORD_TYPES, chordTones, parseSymbol } from './chords.js';
import { inSignature, pc, spellRoot } from './theory.js';

/** @typedef {import('./theory.js').Key} Key */
/** @typedef {'maj'|'min'|'dom'|'dim'} Kind */
/** @typedef {{chords:string[], style:'soft'|'jazzy'|'spicy', why:string}} Passing chords between two others; why: one sentence */

const INTERVALS = new Map(CHORD_TYPES.map((t) => [t.quality, t.intervals]));

/** What a chord is at heart. @param {string} quality @returns {Kind} */
export function kindOf(quality) {
  const has = (i) => INTERVALS.get(quality).includes(i);
  if (/sus/.test(quality)) return has(10) ? 'dom' : 'maj';
  if (has(4)) return has(10) ? 'dom' : 'maj';
  return has(6) && !has(7) ? 'dim' : 'min';
}

const rootName = (symbol) => /^[A-G][#b]?/.exec(symbol)[0];
const LETTERS = 'CDEFGAB';
const WHITE = [0, 2, 4, 5, 7, 9, 11];

/** A note so many letters and semitones above another: the 5th of B is F#, the half step under D is C#. */
function above(name, letters, semitones) {
  const from = LETTERS.indexOf(name[0]);
  const p = pc(WHITE[from] + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0) + semitones);
  const to = (from + letters + 7) % 7;
  const alter = pc(p - WHITE[to] + 6) - 6;
  const hard = Math.abs(alter) > 1 || (alter === -1 && 'CF'.includes(LETTERS[to])) || (alter === 1 && 'EB'.includes(LETTERS[to]));
  return hard ? spellRoot(p) : LETTERS[to] + ['b', '', '#'][alter + 1];
}

/** The key that one chord alone sounds in. @param {string} symbol @returns {Key} */
export function keyAround(symbol) {
  const { root, quality } = parseSymbol(symbol);
  const kind = kindOf(quality);
  const sharps = rootName(symbol)[1] === '#';
  const of = (tonic, mode) => ({ tonic: pc(tonic), mode, ...(sharps && { sharps }) });
  if (kind === 'dom') return of(root + 5, 'major');
  if (kind === 'dim') return of(root + 1, quality === 'm7b5' ? 'major' : 'minor');
  return of(root, kind === 'min' ? 'minor' : 'major');
}

const PLAIN = { maj: '', min: 'm', dom: '7', dim: 'dim' };

/** The chords that follow this one most often in pop songs. @param {string} symbol @param {Key} key @returns {{symbol:string, share:number}[]} share in hundredths */
export function afterInPop(symbol, key) {
  const { root, quality } = parseSymbol(symbol);
  const from = pc(root - key.tonic);
  const kind = kindOf(quality);
  // A chord that pop songs hardly know: what its plain form does.
  const kinds = { dom: ['dom', 'maj'], dim: ['dim', 'min'], min: ['min', 'maj'], maj: ['maj', 'min'] }[kind];
  const moves = kinds.map((k) => MOVES[key.mode][`${from} ${k}`]).find((x) => x) ?? [];
  return moves.map(([to, share]) => {
    const [step, next] = to.split(' ');
    return { symbol: spellRoot(pc(key.tonic + Number(step)), key, PLAIN[next]) + PLAIN[next], share };
  });
}

/** The chords that follow this one in a song. @param {string[]} song its chords in order @param {string} symbol @returns {{symbol:string, times:number}[]} the most frequent first */
export function afterInSong(song, symbol) {
  const line = song.filter((x, i) => x !== song[i - 1]);
  const times = new Map();
  line.forEach((x, i) => x === symbol && line[i + 1] && times.set(line[i + 1], (times.get(line[i + 1]) ?? 0) + 1));
  return [...times].map(([to, n]) => ({ symbol: to, times: n })).sort((a, b) => b.times - a.times);
}

/** Where jazz takes a chord. @param {string} symbol @param {Key} key @returns {{symbol:string, why:string}[]} */
export function afterInJazz(symbol, key) {
  const { root, quality } = parseSymbol(symbol);
  const kind = kindOf(quality);
  const name = rootName(symbol);
  const to = (letters, semitones, q) => above(name, letters, semitones) + q;
  const major = key.mode === 'minor' ? key.tonic + 3 : key.tonic;
  const fourth = pc(root + 5);
  const minorFourth = (key.mode === 'minor' && fourth === key.tonic) || [2, 4, 9].includes(pc(fourth - major));
  if (kind === 'dom') return [
    { symbol: to(3, 5, minorFourth ? 'm7' : 'maj7'), why: 'Home: the strongest move there is, a fifth down.' },
    { symbol: to(3, 5, '7'), why: 'On to the next dominant, a fifth down.' },
    { symbol: to(0, -1, 'maj7'), why: 'The other way home: everything slides down a half step.' },
  ];
  if (kind === 'dim') return [
    { symbol: to(3, 5, '7b9'), why: 'The two and the five of a minor key.' },
    { symbol: to(1, 1, 'm7'), why: 'Up a half step, where it wants to go.' },
  ].slice(quality === 'm7b5' ? 0 : 1);
  if (kind === 'min') return [
    { symbol: to(3, 5, '7'), why: 'Two to five: the move that most jazz tunes are made of.' },
    { symbol: to(0, -1, '7'), why: 'The same with a tritone substitute: the bass goes down a half step.' },
    { symbol: to(3, 5, 'm7'), why: 'A fifth down to the next minor chord.' },
  ];
  if (pc(root - major) === 5) return [
    { symbol: above(name, 0, 0) + 'm6', why: 'Major turns minor: a bittersweet way home.' },
    { symbol: to(3, 5, '7'), why: 'The back door: this one goes home a whole step up.' },
    { symbol: to(-1, -1, 'm7'), why: 'Down the scale, to the third chord of the key.' },
  ];
  return [
    { symbol: to(1, 2, 'm7'), why: 'To the two, for a two-five-one.' },
    { symbol: to(5, 9, '7'), why: 'The first step of a turnaround: it leads to the two.' },
    { symbol: to(3, 5, 'maj7'), why: 'Up a fourth: open and calm.' },
  ];
}

/** The chord of the scale on a note. */
function ofScale(p, key) {
  const major = key.mode === 'minor' ? key.tonic + 3 : key.tonic;
  const quality = { 0: '', 2: 'm', 4: 'm', 5: '', 7: '', 9: 'm' }[pc(p - major)];
  return quality === undefined ? null : spellRoot(pc(p), key, quality) + quality;
}

/**
 * Chords that pass from one chord to the next.
 * @param {string} from
 * @param {string} to
 * @param {Key} key
 * @returns {Passing[]} plain ones first
 */
export function passingChords(from, to, key) {
  const [a, b] = [from, to].map(parseSymbol);
  const goal = rootName(to);
  const small = ['min', 'dim'].includes(kindOf(b.quality)); // the goal has a minor third
  const at = (letters, semitones, quality) => above(goal, letters, semitones) + quality;
  const out = [];
  const add = (chords, style, why) => {
    const before = [from, ...chords];
    // Nothing that is there already, or that stands still.
    if (chords.some((x, i) => x === to || x === before[i]) || out.some((x) => x.chords.join() === chords.join())) return;
    out.push({ chords, style, why });
  };
  const fall = pc(b.root - a.root);
  const pulls = pc(a.root - b.root) === 7; // the first chord is on the five of the second

  // Along the scale: a bass note between two chords that are a third apart.
  const steps = [];
  const down = fall > 6;
  for (let k = 1; k < (down ? 12 - fall : fall); k++) if (inSignature(pc(a.root + (down ? -k : k)), key)) steps.push(pc(a.root + (down ? -k : k)));
  if ([3, 4, 8, 9].includes(fall) && steps.length === 1) {
    const [bass] = steps;
    const name = spellRoot(bass, key);
    if (!down) {
      const chord = ofScale(bass, key);
      if (chord) add([chord], 'soft', 'It is the chord of the scale between them: the bass walks up.');
    } else if (kindOf(a.quality) === 'min') add([`${rootName(from)}m/${name}`], 'soft', 'The chord stays and only the bass walks down.');
    else {
      const third = [3, 4].map((i) => pc(bass - i)).find((r) => ofScale(r, key) && pc(r + (ofScale(r, key).endsWith('m') ? 3 : 4)) === bass);
      if (third !== undefined) add([`${ofScale(third, key)}/${name}`], 'soft', 'The bass walks down the scale.');
    }
  }
  // The fives.
  if (pulls) {
    if (kindOf(a.quality) === 'maj') add([`${rootName(from)}7`], 'soft', 'Add the 7th to the first chord, and it pulls into the next.');
    if (kindOf(a.quality) === 'maj' && a.bass === null && !/^sus/.test(a.quality)) add([`${rootName(from)}/${above(goal, -1, -1)}`], 'soft', 'The chord stays, and the bass climbs to the note just under the next one.');
  } else {
    add([at(4, 7, '7')], 'soft', 'The five of the next chord: it pulls you there.');
    if (!small) add([`${above(goal, 3, 5)}/${above(goal, 4, 7)}`], 'soft', 'The four over the five: a soft, open pull, as in gospel.');
  }
  add([at(4, 7, '7sus4'), at(4, 7, '7')], 'soft', 'The five, held back first and then let go.');
  add([at(1, 2, small ? 'm7b5' : 'm7'), at(4, 7, small ? '7b9' : '7')], 'jazzy', 'A two-five: the classic way of jazz into any chord.');
  add([at(1, 2, '7'), at(4, 7, '7')], 'jazzy', 'The five of the five, and then the five: one pull after the other.');
  add([at(-1, -1, 'dim7')], 'jazzy', fall === 2 ? 'The half step between them: the bass climbs, and all the notes lead on.' : 'A half step under the next chord: all its notes lead on.');
  if (fall === 10) add([`${above(rootName(from), -1, -1)}${small ? 'm7' : 'maj7'}`], 'jazzy', 'The half step between them: the whole hand slides down.');
  if (!small && pc(b.root - key.tonic) === 0 && key.mode === 'major') {
    add([at(3, 5, 'm6')], 'jazzy', 'The minor four: a bittersweet way home.');
    add([at(3, 5, 'm7'), at(6, 10, '7')], 'jazzy', 'The back door: home from a whole step below.');
  }
  add([at(1, 1, '7')], 'spicy', 'The tritone substitute: the bass slides down a half step.');
  add([at(5, 8, 'm7'), at(1, 1, '7')], 'spicy', 'A two-five from far away: it lands a half step above the next chord and slides in.');
  add([at(4, 7, small ? '7alt' : '13b9')], 'spicy', 'The five with altered notes: more tension before the next chord.');
  add([at(1, 1, small ? 'm7' : 'maj7')], 'spicy', 'The next chord a half step higher, and then it falls into place.');
  return out;
}

/**
 * The chords of a sheet as they follow each other, each with what the tune holds over it and what it does while the chord is about to change.
 * @param {{chords:{start:number, end:number, chord:{symbol:string}}[], melody?:{midi:number, start:number, end:number}[]}} arr
 * @returns {{symbol:string, start:number, end:number, over:{pc:number, share:number}[], tune:{at:number, pc:number}[]}[]} start, end: seconds; share: of the time of the chord; at: 0 = its second half begins, 1 = the next chord
 */
export function lineOf({ chords, melody = [] }) {
  const line = [];
  for (const { start, end, chord } of chords) {
    if (!parseSymbol(chord.symbol)) continue;
    const last = line.at(-1);
    if (last?.symbol === chord.symbol) last.end = end;
    else line.push({ symbol: chord.symbol, start, end });
  }
  return line.map(({ symbol, start, end }) => {
    const share = new Map();
    for (const n of melody) {
      const sec = Math.min(n.end, end) - Math.max(n.start, start);
      if (sec > 0) share.set(pc(n.midi), (share.get(pc(n.midi)) ?? 0) + sec / (end - start));
    }
    const half = (start + end) / 2;
    const over = melody.filter((n) => Math.min(n.end, end) - Math.max(n.start, half) > 0.06);
    // The tune rests there: its last note still rings in the ear.
    const heard = over.length ? over : melody.filter((n) => n.start > start - 0.06 && n.start < half).slice(-1);
    return { symbol, start, end, over: [...share].map(([p, part]) => ({ pc: p, share: part })), tune: heard.map((n) => ({ at: Math.max(0, (n.start - half) / (end - half)), pc: pc(n.midi) })) };
  });
}

/** Whether a note of the tune sounds well over a chord: one of its notes, or a colour that rubs against none of them. */
function soundsOver(p, symbol) {
  const { root, quality } = parseSymbol(symbol);
  const tones = chordTones(symbol);
  if (tones.includes(p)) return true;
  if (kindOf(quality) === 'dom' && pc(p - root) !== 5 && pc(p - root) !== 11) return true; // a dominant takes every colour
  return !tones.some((t) => pc(p - t) === 1 || pc(t - p) === 1);
}

/**
 * Do these passing chords go with the tune? They share the second half of the chord before.
 * @param {string[]} chords @param {{at:number, pc:number}[]} tune @returns {boolean|null} null: there is no tune at this place
 */
export function fitsTune(chords, tune) {
  if (!tune?.length) return null;
  return tune.every(({ at, pc: p }) => soundsOver(p, chords[Math.min(chords.length - 1, Math.floor(at * chords.length + 0.05))]));
}
