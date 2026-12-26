// MusicXML writer: one piano part on a grand staff, chord symbols as <harmony>.
// Staff 1 (treble): voice 1 = right hand, voice 2 = what it plays under a held note.
// Staff 2 (bass):   voice 5 = left hand,  voice 6 = its chords over a held bass.
import { dynamics } from '../arrange/dynamics.js';
import { tempoMarks } from '../arrange/tempo-marks.js';
import { octaveOf, pc, spellNote, spellRoot, usesFlats } from '../music/theory.js';
import { DIVISIONS, engrave } from './engrave.js';
import { graceStrikes } from './hand-voices.js';
import { cuts, groupOf } from './pieces.js';
import { clefs, octaveShifts } from './range.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

// Major tonic pitch class -> <fifths>.
const FIFTHS = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 5: -1, 10: -2, 3: -3, 8: -4, 1: -5 };

const add = (value, alter = 0) => ({ value, alter, type: 'add' });
const alter = (value, by) => ({ value, alter: by, type: 'alter' });
// Chord quality -> MusicXML <kind> value, display text and <degree>s.
// An 'add' degree-alter is relative to a dominant chord (so add 7 = minor 7th).
const KINDS = {
  '': { kind: 'major' },
  m: { kind: 'minor' },
  dim: { kind: 'diminished' },
  aug: { kind: 'augmented' },
  sus2: { kind: 'suspended-second' },
  sus4: { kind: 'suspended-fourth' },
  6: { kind: 'major-sixth' },
  m6: { kind: 'minor-sixth' },
  69: { kind: 'major-sixth', degrees: [add(9)] },
  maj7: { kind: 'major-seventh' },
  m7: { kind: 'minor-seventh' },
  7: { kind: 'dominant' },
  m7b5: { kind: 'half-diminished' },
  dim7: { kind: 'diminished-seventh' },
  mMaj7: { kind: 'major-minor', text: 'm(maj7)' },
  '7sus4': { kind: 'suspended-fourth', degrees: [add(7)] },
  maj9: { kind: 'major-ninth' },
  m9: { kind: 'minor-ninth' },
  9: { kind: 'dominant-ninth' },
  m11: { kind: 'minor-11th' },
  'maj7#11': { kind: 'major-seventh', degrees: [add(11, 1)] },
  13: { kind: 'dominant-13th' },
  '13sus4': { kind: 'suspended-fourth', degrees: [add(7), add(9), add(13)] },
  '7b9': { kind: 'dominant', degrees: [add(9, -1)] },
  '7#9': { kind: 'dominant', degrees: [add(9, 1)] },
  '7#11': { kind: 'dominant', degrees: [add(11, 1)] },
  '7b13': { kind: 'dominant', degrees: [add(13, -1)] },
  '7alt': { kind: 'dominant', degrees: [{ value: 5, alter: 0, type: 'subtract' }, add(9, -1), add(9, 1), add(13, -1)] },
  m9b5: { kind: 'half-diminished', degrees: [add(9)] },
  add9: { kind: 'major', degrees: [add(9)] },
  maj13: { kind: 'major-13th' },
  m13: { kind: 'minor-13th' },
  '9sus4': { kind: 'suspended-fourth', degrees: [add(7), add(9)] },
  '7#5': { kind: 'augmented-seventh' },
  'maj7#5': { kind: 'major-seventh', degrees: [alter(5, 1)] },
  '9#11': { kind: 'dominant-ninth', degrees: [add(11, 1)] },
  '13#11': { kind: 'dominant-13th', degrees: [alter(11, 1)] },
  '13b9': { kind: 'dominant-13th', degrees: [alter(9, -1)] },
};

/**
 * How a program that names chords by kind and degrees can write them as we do:
 * 7alt and not 7(b9,#9,b13)(omit 5). The names with most degrees come first.
 * @returns {{name:string, kind:string, add:string[], alter:string[], subtract:string[]}[]}
 */
export const chordNames = () =>
  Object.entries(KINDS)
    .map(([name, { kind, degrees = [] }]) => {
      const of = (type) => degrees.filter((d) => d.type === type).map((d) => `${{ [-1]: 'b', 0: '', 1: '#' }[d.alter]}${d.value}`);
      return { name, kind, add: of('add'), alter: of('alter'), subtract: of('subtract') };
    })
    .filter((x) => x.add.length + x.alter.length + x.subtract.length)
    .sort((a, b) => b.add.length + b.subtract.length - a.add.length - a.subtract.length);

// Written note values: duration in divisions -> type, dot, triplet.
const VALUES = {
  48: { type: 'whole' },
  36: { type: 'half', dot: true },
  24: { type: 'half' },
  18: { type: 'quarter', dot: true },
  12: { type: 'quarter' },
  9: { type: 'eighth', dot: true },
  8: { type: 'quarter', triplet: true },
  6: { type: 'eighth' },
  4: { type: 'eighth', triplet: true },
  4.5: { type: '16th', dot: true },
  3: { type: '16th' },
  2: { type: '16th', triplet: true },
  1.5: { type: '32nd' },
  1: { type: '32nd', triplet: true },
};

// In compound time, where 12 divisions are a dotted quarter.
const COMPOUND = {
  48: { type: 'whole', dot: true },
  24: { type: 'half', dot: true },
  12: { type: 'quarter', dot: true },
  8: { type: 'quarter' },
  6: { type: 'eighth', dot: true },
  4: { type: 'eighth' },
  3: { type: '16th', dot: true },
  2: { type: '16th' },
  1.5: { type: '32nd', dot: true },
  1: { type: '32nd' },
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** <step> and <alter> of a note name, e.g. 'Bb' -> ['B', -1]. */
const stepAlter = (name) => [name[0], name[1] === 'b' ? -1 : name[1] === '#' ? 1 : 0];

function pitchXml(midi, name) {
  const [step, alter] = stepAlter(name);
  return `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octaveOf(midi, name)}</octave></pitch>`;
}

function valueXml(v) {
  return (
    `<type>${v.type}</type>${v.dot ? '<dot/>' : ''}` +
    (v.triplet ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '')
  );
}

/** A note name as <step>/<alter> for a tag prefix ('root' or 'bass'). */
function spelled(prefix, name) {
  const [step, alter] = stepAlter(name);
  return `<${prefix}-step>${step}</${prefix}-step>${alter ? `<${prefix}-alter>${alter}</${prefix}-alter>` : ''}`;
}

export function harmonyXml(span, key, offset) {
  const { root, quality, bass } = span.chord;
  // Spelled as in the symbol, so the score and the chord chart agree.
  const [, rootName, bassName] = /^([A-G][#b]?)[^/]*(?:\/([A-G][#b]?))?$/.exec(span.chord.symbol) ?? [];
  const k = KINDS[quality] ?? { kind: 'other' };
  const text = k.text ?? quality;
  const degrees = (k.degrees ?? [])
    .map((d) => `<degree><degree-value>${d.value}</degree-value><degree-alter>${d.alter}</degree-alter><degree-type>${d.type}</degree-type></degree>`)
    .join('');
  return (
    '<harmony>' +
    `<root>${spelled('root', rootName ?? spellRoot(root, key, quality))}</root>` +
    `<kind text="${esc(text)}">${k.kind}</kind>` +
    (bass !== null && bass !== undefined && pc(bass) !== pc(root) ? `<bass>${spelled('bass', bassName ?? spellRoot(bass, key))}</bass>` : '') +
    degrees +
    (offset ? `<offset>${offset}</offset>` : '') +
    '<staff>1</staff></harmony>'
  );
}

function dynamicsXml(mark, offset) {
  return (
    `<direction placement="below"><direction-type><dynamics><${mark}/></dynamics></direction-type>` +
    (offset ? `<offset>${offset}</offset>` : '') +
    '<staff>1</staff></direction>'
  );
}

const CLEFS = { G: '<sign>G</sign><line>2</line>', F: '<sign>F</sign><line>4</line>' };
const clefXml = (staff, sign) => `<clef number="${staff}">${CLEFS[sign]}</clef>`;

/** "8va" begins ("down": written lower than it sounds), "8vb" ("up"), or one of them ends. */
const octaveXml = (type, staff, offset) =>
  `<direction placement="${staff === 1 ? 'above' : 'below'}"><direction-type><octave-shift type="${type}" size="8" number="${staff}"/></direction-type>` +
  `${offset ? `<offset>${offset}</offset>` : ''}<staff>${staff}</staff></direction>`;

/** The end of the piece, after the last bar. */
export const END = '<barline location="right"><bar-style>light-heavy</bar-style></barline>';

const PEDALLED = 0.4; // of the music with the pedal down: the sheet says so
/** Whether the piece is played with the pedal. @param {{start:number, end:number}[]} pedal @param {number} from @param {number} to s */
function withPedal(pedal, from, to) {
  const down = pedal.reduce((sum, p) => sum + Math.max(0, Math.min(to, p.end) - Math.max(from, p.start)), 0);
  return to > from && down / (to - from) >= PEDALLED;
}
/** "rit." and "a tempo", over the staves. */
const tempoWordXml = (word, offset) =>
  `<direction placement="above"><direction-type><words font-style="italic">${word}</words></direction-type>` +
  `${offset ? `<offset>${offset}</offset>` : ''}<staff>1</staff></direction>`;
const pedalXml = (offset) =>
  '<direction placement="below"><direction-type><words font-style="italic">con Ped.</words></direction-type>' +
  `${offset ? `<offset>${offset}</offset>` : ''}<staff>2</staff></direction>`;

export function unsureXml(offset) {
  return (
    '<direction placement="above"><direction-type><words>?</words></direction-type>' +
    (offset ? `<offset>${offset}</offset>` : '') +
    '<staff>1</staff></direction>'
  );
}

/**
 * One voice of one bar as written pieces: notes and the rests between them.
 * @param {(import('./hand-voices.js').Event & {more?:import('./hand-voices.js').Event[]})[]} events more: what joins it while it is held
 * @returns {{pos:number, dur:number, notes:{midi:number, from:number}[], from:number, tied:boolean, group:number, value:{type:string, dot?:boolean, triplet?:boolean}}[]} tied to the
 *   next piece; group = how its beat is written, see groupOf
 */
function written(events, lo, measure, compound) {
  const hi = lo + measure;
  const places = new Map();
  for (const d of events.flatMap((e) => [e.startDiv, e.startDiv + e.durDiv])) {
    const beat = Math.floor(d / DIVISIONS);
    places.set(beat, [...(places.get(beat) ?? []), d - beat * DIVISIONS]);
  }
  const group = (at) => groupOf(places.get(Math.floor(at / DIVISIONS)) ?? []);
  const out = [];
  let pos = lo;
  const put = (start, end, event) => {
    for (const { at, dur } of cuts(start, end, measure, group, compound)) {
      // Each note since when: one may join a chord that is held.
      const notes = [event, ...(event?.more ?? [])].filter((e) => e && e.startDiv <= at).flatMap((e) => e.notes.map((x) => ({ ...x, from: e.startDiv })));
      out.push({
        pos: at,
        dur,
        group: group(at),
        value: (compound ? COMPOUND : VALUES)[dur],
        notes: event?.more ? notes.sort((a, b) => a.midi - b.midi) : notes,
        grace: at === event?.startDiv ? (event.grace ?? []) : [],
        rolled: at === event?.startDiv && event.roll !== undefined && event.notes.length > 1,
        from: event?.startDiv ?? at,
        tied: Boolean(event) && event.startDiv + event.durDiv > at + dur,
      });
    }
  };
  for (const e of events) {
    const start = Math.max(lo, e.startDiv);
    const end = Math.min(hi, e.startDiv + e.durDiv);
    if (end <= start) continue;
    if (start > pos) put(pos, start, null);
    put(start, end, e);
    pos = end;
  }
  if (pos === lo) return []; // nothing in this bar
  if (pos < hi) put(pos, hi, null);
  return out;
}

const FLAGS = { eighth: 1, '16th': 2, '32nd': 3 };
const flags = (piece) => FLAGS[piece.value.type] ?? 0;

/** <beam> elements per piece: short notes of one beat are joined, the fastest in smaller groups. */
function beams(list, how) {
  const out = list.map(() => '');
  for (let i = 0; i < list.length; ) {
    const beat = Math.floor(list[i].pos / DIVISIONS);
    let j = i;
    while (j < list.length && list[j].notes.length && flags(list[j]) && Math.floor(list[j].pos / DIVISIONS) === beat) j++;
    if (j - i >= 2) {
      const row = list.slice(i, j);
      const fast = row.some((p) => flags(p) > 2);
      const room = (p, level) => (p.group === 3 && level > 2 ? 3 : p.group === 6 || fast ? DIVISIONS / (p.value.triplet || !how.compound ? 2 : 3) : DIVISIONS);
      const joined = (a, b, level) => Boolean(b) && flags(b) >= level && Math.floor(a.pos / room(a, level)) === Math.floor(b.pos / room(a, level));
      row.forEach((p, k) => {
        out[i + k] += `<beam number="1">${k === 0 ? 'begin' : k === row.length - 1 ? 'end' : 'continue'}</beam>`;
        for (let level = 2; level <= flags(p); level++) {
          const before = joined(p, row[k - 1], level);
          const after = joined(p, row[k + 1], level);
          out[i + k] += `<beam number="${level}">${before && after ? 'continue' : before ? 'end' : after ? 'begin' : k > 0 ? 'backward hook' : 'forward hook'}</beam>`;
        }
      });
    }
    i = Math.max(j, i + 1);
  }
  return out;
}

/** Tuplet bracket ends: a triplet fills one beat, half of it or a quarter. */
function tuplet(piece) {
  if (!piece.value.triplet) return '';
  const at = piece.pos % piece.group;
  return (at === 0 ? '<tuplet type="start" bracket="yes"/>' : '') + (at + piece.dur === piece.group ? '<tuplet type="stop"/>' : '');
}

/** How the notes of a tuned instrument are written; spell(midi, div) gives a note's name. */
export const pitched = (spell, octaves = 0) => ({ pitch: (midi, div) => pitchXml(midi + 12 * octaves, spell(midi, div)) });

/**
 * The XML of one voice in one measure, plus the measure-level marks
 * (harmony, ? where unsure) placed before the first note at each position.
 * stem is '' where the hand has one voice. A hand's second voice has no visible rests.
 * @param {{pitch:(midi:number, div:number)=>string, instrument?:(midi:number)=>string, head?:(midi:number)=>string, compound?:boolean}} how
 */
export function voiceXml(events, lo, measure, voice, how, stem, marks = []) {
  const staff = voice < 5 ? 1 : 2;
  const second = voice === 2 || voice === 6;
  const list = written(events, lo, measure, how.compound);
  const before = marks.filter((m) => !m.after);
  const after = marks.filter((m) => m.after);
  if (!list.length) {
    return (
      before.map((m) => m.xml(m.div - lo)).join('') +
      `<note><rest measure="yes"/><duration>${measure}</duration><voice>${voice}</voice><type>whole</type><staff>${staff}</staff></note>` +
      after.map((m) => m.xml(0)).join('')
    );
  }
  const beam = beams(list, how);
  let out = '';
  list.forEach((p, i) => {
    const v = p.value;
    for (const m of after.filter((m) => m.div > p.pos - (list[i - 1]?.dur ?? 0) && m.div <= p.pos)) out += m.xml(0);
    for (const m of before.filter((m) => m.div >= p.pos && m.div < p.pos + p.dur)) out += m.xml(m.div - p.pos);
    const bracket = tuplet(p);
    if (!p.notes.length) {
      out +=
        `<note${second ? ' print-object="no"' : ''}><rest/><duration>${p.dur}</duration><voice>${voice}</voice>${valueXml(v)}<staff>${staff}</staff>` +
        `${bracket ? `<notations>${bracket}</notations>` : ''}</note>`;
      return;
    }
    // One grace note is a small eighth with a slash, more of them are small sixteenths under one beam.
    const small = graceStrikes(p.grace);
    small.forEach((notes, i) => {
      const at = small.length < 2 ? '' : i === 0 ? 'begin' : i === small.length - 1 ? 'end' : 'continue';
      notes.forEach((x, k) => {
        out +=
          `<note><grace${at ? '' : ' slash="yes"'}/>${k ? '<chord/>' : ''}${how.pitch(x.midi, p.from)}<voice>${voice}</voice><type>${at ? '16th' : 'eighth'}</type>` +
          `${stem ? `<stem>${stem}</stem>` : ''}<staff>${staff}</staff>${at && !k ? `<beam number="1">${at}</beam><beam number="2">${at}</beam>` : ''}</note>`;
      });
    });
    p.notes.forEach((x, k) => {
      const held = x.from < p.pos;
      const ties = (held ? '<tie type="stop"/>' : '') + (p.tied ? '<tie type="start"/>' : '');
      const marksHere = (held ? '<tied type="stop"/>' : '') + (p.tied ? '<tied type="start"/>' : '') + (k ? '' : bracket) + (p.rolled ? '<arpeggiate/>' : '');
      out +=
        `<note>${k ? '<chord/>' : ''}${how.pitch(x.midi, x.from)}<duration>${p.dur}</duration>${ties}${how.instrument?.(x.midi) ?? ''}` +
        `<voice>${voice}</voice>${valueXml(v)}${stem && v.type !== 'whole' ? `<stem>${stem}</stem>` : ''}${how.head?.(x.midi) ?? ''}<staff>${staff}</staff>${k ? '' : beam[i]}` +
        (marksHere ? `<notations>${marksHere}</notations>` : '') +
        '</note>';
    });
  });
  const end = list.at(-1).pos;
  return out + after.filter((m) => m.div > end).map((m) => m.xml(0)).join('');
}

export function keyXml(key) {
  const major = key.mode === 'minor' ? pc(key.tonic + 3) : pc(key.tonic);
  return `<key><fifths>${major === 6 && usesFlats(key) ? -6 : FIFTHS[major]}</fifths><mode>${key.mode === 'minor' ? 'minor' : 'major'}</mode></key>`;
}

/** The key at a place, from a list as engrave() gives it. @param {{div:number, key:any}[]} keys */
export const keyIn = (keys, div) => (keys.findLast((k) => k.div <= div) ?? keys[0]).key;

/** The tempo mark of the first bar. */
export const tempoXml = (bpm, swing, compound = false) =>
  '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>' + (compound ? '<beat-unit-dot/>' : '') +
  `<per-minute>${bpm}</per-minute></metronome></direction-type>${swing ? '<direction-type><words>Swing</words></direction-type>' : ''}<staff>1</staff><sound tempo="${compound ? 1.5 * bpm : bpm}"/></direction>`;

/** MusicXML counts in whole numbers: where a thirty-second is one and a half divisions, everything is counted twice as fine. */
const inWhole = (xml) => (/<(?:duration|offset)>-?\d+\.5</.test(xml) ? xml.replace(/<(divisions|duration|offset)>(-?[\d.]+)</g, (_, tag, v) => `<${tag}>${2 * v}<`) : xml);

/** A whole MusicXML 4.0 file. */
export const fileXml = (title, partList, parts) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n' +
  '<score-partwise version="4.0">' +
  `<work><work-title>${esc(title)}</work-title></work>` +
  '<identification><encoding><software>Noctave</software></encoding></identification>' +
  `<part-list>${partList}</part-list>${inWhole(parts)}</score-partwise>\n`;

/**
 * Write the arrangement as MusicXML 4.0 (score-partwise, one piano part, two staves).
 * @param {Arrangement} arr
 * @param {{title?:string}} [meta]
 * @returns {string}
 */
export function toMusicXML(arr, meta = {}) {
  const { voices, chords, measures, measure, swing, compound, keys, seconds } = engrave(arr);
  const total = measures * measure;

  const keyOf = (div) => keyIn(keys, div);

  // Marks attached to voice 1: one harmony per position (the later span wins), ? where unsure.
  const byDiv = new Map();
  for (const c of chords) byDiv.set(Math.min(c.div, total - 1), c.span);
  const marks = [];
  for (const [div, span] of [...byDiv].sort((a, b) => a[0] - b[0])) {
    if (span.unsure) marks.push({ div, xml: (off) => unsureXml(off) });
    marks.push({ div, xml: (off) => harmonyXml(span, keyOf(div), off) });
  }

  // Clefs and 8va where a hand plays far from its staff.
  const staves = [[1, 'G', [...voices[1], ...voices[2]]], [2, 'F', [...voices[5], ...voices[6]]]].map(([staff, home, events]) => {
    const signs = clefs(events, { measures, measure, home });
    const shifts = octaveShifts(events, (div) => signs[Math.floor(div / measure)]).flatMap(({ from, to, by }) => [
      { div: from, xml: (off) => octaveXml(by > 0 ? 'down' : 'up', staff, off) },
      { div: to, after: true, xml: (off) => octaveXml('stop', staff, off) },
    ]);
    return { staff, signs, shifts };
  });
  if (arr.pedal && withPedal(arr.pedal, seconds(0), seconds(total))) staves[1].shifts.push({ div: Math.min(...voices[5].map((e) => e.startDiv), total - 1), xml: pedalXml });
  const inBar = (list, lo) => list.filter((k) => (k.after ? k.div > lo && k.div <= lo + measure : k.div >= lo && k.div < lo + measure));

  if (arr.followed) {
    // Where the player slows down and goes on: told by the beats as they were heard, before every bar got its four.
    const end = seconds(Math.max(...Object.values(voices).flat().map((e) => e.startDiv))); // after the last strike nothing is heard of the beat
    const heard = (arr.bar?.found?.beats ?? arr.beats).filter((t) => t <= end + 0.05);
    const written = Array.from({ length: total / DIVISIONS }, (_, b) => seconds(b * DIVISIONS));
    for (const { beat, mark } of tempoMarks(heard.slice(1).map((t, i) => t - heard[i]))) {
      const far = written.map((t) => Math.abs(t - heard[beat]));
      const at = far.indexOf(Math.min(...far));
      marks.push({ div: at * DIVISIONS, xml: (off) => tempoWordXml(mark, off) });
    }
  }
  if (arr.touched) {
    // How loud: at the first note of the bar where it changes, between the staves.
    const struck = Array.from({ length: measures }, () => []);
    for (const e of Object.values(voices).flat()) struck[Math.floor(e.startDiv / measure)].push(e);
    for (const { bar, mark } of dynamics(struck.map((events) => events.flatMap((e) => e.notes.map((x) => x.amp))))) {
      marks.push({ div: Math.min(...struck[bar].map((e) => e.startDiv)), xml: (off) => dynamicsXml(mark, off) });
    }
  }
  marks.sort((a, b) => a.div - b.div);

  // A note is spelled in the chord it starts in, and keeps that name while it is held.
  const inOrder = [...chords].sort((a, b) => a.div - b.div);
  const how = { ...pitched((midi, div) => spellNote(midi, keyOf(div), inOrder.findLast((c) => c.div <= div)?.span.chord)), compound };

  // Two voices as they are written, see `joins` in hand-voices.js.
  const line = { ...voices };
  for (const [first, second] of [[1, 2], [5, 6]]) {
    const joined = new Set();
    line[first] = voices[first].map((e) => {
      const more = voices[second].filter((x) => x.joins && x.startDiv > e.startDiv && x.startDiv < e.startDiv + e.durDiv);
      for (const x of more) joined.add(x);
      return more.length ? { ...e, more } : e;
    });
    line[second] = voices[second].filter((e) => !joined.has(e));
  }

  const bpm = Math.round(arr.bpm || 120);
  let body = '';
  for (let m = 0; m < measures; m++) {
    const [lo, hi] = [m * measure, (m + 1) * measure];
    const has = (v) => line[v].some((e) => e.startDiv < hi && e.startDiv + e.durDiv > lo);
    let xml = `<measure number="${m + 1}">`;
    if (m === 0) {
      xml +=
        `<attributes><divisions>${compound ? (DIVISIONS * 2) / 3 : DIVISIONS}</divisions>${keyXml(keyOf(0))}` +
        `<time><beats>${(measure / DIVISIONS) * (compound ? 3 : 1)}</beats><beat-type>${compound ? 8 : 4}</beat-type></time><staves>2</staves>` +
        `${staves.map((s) => clefXml(s.staff, s.signs[0])).join('')}</attributes>` +
        tempoXml(bpm, swing, compound);
    } else {
      const signs = (keys.some((k) => k.div === lo) ? keyXml(keyOf(lo)) : '') + staves.filter((s) => s.signs[m] !== s.signs[m - 1]).map((s) => clefXml(s.staff, s.signs[m])).join('');
      if (signs) xml += `<attributes>${signs}</attributes>`;
    }
    const parts = [voiceXml(line[1], lo, measure, 1, how, has(2) ? 'up' : '', inBar([...staves[0].shifts, ...marks], lo))];
    for (const v of [2, 5, 6]) if (v === 5 || has(v)) parts.push(voiceXml(line[v], lo, measure, v, how, v !== 5 ? 'down' : has(6) ? 'up' : '', v === 5 ? inBar(staves[1].shifts, lo) : []));
    xml += parts.join(`<backup><duration>${measure}</duration></backup>`);
    body += `${xml}${m === measures - 1 ? END : ''}</measure>`;
  }

  return fileXml(
    meta.title || 'Noctave transcription',
    '<score-part id="P1"><part-name>Piano</part-name></score-part>',
    `<part id="P1">${body}</part>`,
  );
}

const LONGEST_NAME = 80; // letters; some disks allow 255 bytes, and a letter can have four
/**
 * The title as the name of a file (no extension): only what a disk does not allow is left out.
 * @param {string} [title]
 */
export function fileName(title) {
  const name = String(title ?? '').normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...name].slice(0, LONGEST_NAME).join('').replace(/^[\s.]+|[\s.]+$/g, '') || 'Noctave transcription';
}
