// MusicXML writer: one piano part on a grand staff, chord symbols as <harmony>.
// Staff 1 (treble): voice 1 = melody, voice 2 = right-hand voicing.
// Staff 2 (bass):   voice 5 = bass,   voice 6 = left-hand voicing.
import { octaveOf, pc, spellNote, spellRoot } from '../music/theory.js';
import { DIVISIONS, MEASURE, arrangementGrid } from './quantize.js';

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

// Written note values: duration in divisions -> type, dots, triplet.
// Cost prefers plain values, then dotted, then triplets.
const VALUES = [
  { dur: 48, type: 'whole' },
  { dur: 36, type: 'half', dot: true },
  { dur: 24, type: 'half' },
  { dur: 18, type: 'quarter', dot: true },
  { dur: 16, type: 'half', triplet: true },
  { dur: 12, type: 'quarter' },
  { dur: 9, type: 'eighth', dot: true },
  { dur: 8, type: 'quarter', triplet: true },
  { dur: 6, type: 'eighth' },
  { dur: 4, type: 'eighth', triplet: true },
  { dur: 3, type: '16th' },
  { dur: 2, type: '16th', triplet: true },
  { dur: 1, type: '32nd', triplet: true },
].map((v) => ({ ...v, cost: v.triplet ? 2 : v.dot ? 1.2 : 1 }));

/** Split a duration (1..48) into written values, fewest/cheapest first, longest first. */
const SPLITS = (() => {
  const best = [{ cost: 0, parts: [] }];
  for (let d = 1; d <= MEASURE; d++) {
    let pick = null;
    for (const v of VALUES) {
      if (v.dur > d) continue;
      const cost = best[d - v.dur].cost + v.cost;
      if (!pick || cost < pick.cost - 1e-9) pick = { cost, parts: [v, ...best[d - v.dur].parts] };
    }
    best[d] = { cost: pick.cost, parts: [...pick.parts].sort((a, b) => b.dur - a.dur) };
  }
  return best.map((b) => b.parts);
})();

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

function harmonyXml(span, key, offset) {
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

function unsureXml(offset) {
  return (
    '<direction placement="above"><direction-type><words>unsure</words></direction-type>' +
    (offset ? `<offset>${offset}</offset>` : '') +
    '<staff>1</staff></direction>'
  );
}

/** Overlapping notes of the same pitch in one voice become one note. */
function mergeSamePitch(notes) {
  const out = [];
  for (const x of [...notes].sort((a, b) => a.midi - b.midi || a.startDiv - b.startDiv)) {
    const prev = out.at(-1);
    if (prev && prev.midi === x.midi && x.startDiv < prev.startDiv + prev.durDiv) {
      prev.durDiv = Math.max(prev.durDiv, x.startDiv + x.durDiv - prev.startDiv);
    } else out.push({ ...x });
  }
  return out;
}

/**
 * One voice cut into segments: wherever the set of sounding notes changes,
 * and at every barline. Each segment is a rest (empty) or a chord of pitches.
 * @returns {{start:number,end:number,notes:{midi:number,startDiv:number,durDiv:number}[]}[]}
 */
function segments(input, total) {
  const notes = mergeSamePitch(input);
  const cuts = new Set([0, total]);
  for (let m = MEASURE; m < total; m += MEASURE) cuts.add(m);
  for (const x of notes) {
    cuts.add(x.startDiv);
    cuts.add(Math.min(total, x.startDiv + x.durDiv));
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const segs = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const [a, b] = [sorted[i], sorted[i + 1]];
    const byPitch = new Map();
    for (const x of notes) if (x.startDiv <= a && x.startDiv + x.durDiv >= b) byPitch.set(x.midi, x);
    const here = [...byPitch.values()].sort((p, q) => p.midi - q.midi);
    const prev = segs.at(-1);
    // consecutive rests in one measure are merged
    if (!here.length && prev && !prev.notes.length && Math.floor(prev.start / MEASURE) === Math.floor(a / MEASURE)) prev.end = b;
    else segs.push({ start: a, end: b, notes: here });
  }
  return segs;
}

/**
 * The XML of one voice in one measure, plus the measure-level marks
 * (harmony, unsure) placed before the first note at each position.
 * spell(note) gives a note's name.
 */
function voiceXml(segs, voice, staff, spell, marks) {
  const stem = voice === 1 || voice === 5 ? 'up' : 'down';
  let out = '';
  for (const seg of segs) {
    let pos = seg.start;
    const full = seg.end - seg.start === MEASURE && !seg.notes.length;
    for (const v of full ? [VALUES[0]] : SPLITS[seg.end - seg.start]) {
      for (const m of marks.filter((m) => m.div >= pos && m.div < pos + v.dur)) out += m.xml(m.div - pos);
      if (!seg.notes.length) {
        const rest = full ? '<rest measure="yes"/>' : '<rest/>';
        out += `<note>${rest}<duration>${v.dur}</duration><voice>${voice}</voice>${full ? '' : valueXml(v)}${full ? '<type>whole</type>' : ''}<staff>${staff}</staff></note>`;
      } else {
        seg.notes.forEach((x, i) => {
          const tieStop = x.startDiv < pos;
          const tieStart = x.startDiv + x.durDiv > pos + v.dur;
          const ties = (tieStop ? '<tie type="stop"/>' : '') + (tieStart ? '<tie type="start"/>' : '');
          const tied = (tieStop ? '<tied type="stop"/>' : '') + (tieStart ? '<tied type="start"/>' : '');
          out +=
            `<note>${i ? '<chord/>' : ''}${pitchXml(x.midi, spell(x))}<duration>${v.dur}</duration>${ties}` +
            `<voice>${voice}</voice>${valueXml(v)}${v.type === 'whole' ? '' : `<stem>${stem}</stem>`}<staff>${staff}</staff>` +
            (tied ? `<notations>${tied}</notations>` : '') +
            '</note>';
        });
      }
      pos += v.dur;
    }
  }
  return out;
}

function keyXml(key) {
  const major = key.mode === 'minor' ? pc(key.tonic + 3) : pc(key.tonic);
  return `<key><fifths>${FIFTHS[major]}</fifths><mode>${key.mode === 'minor' ? 'minor' : 'major'}</mode></key>`;
}

/**
 * Write the arrangement as MusicXML 4.0 (score-partwise, one piano part, two staves).
 * @param {Arrangement} arr
 * @param {{title?:string}} [meta]
 * @returns {string}
 */
export function toMusicXML(arr, meta = {}) {
  const key = arr.key ?? { tonic: 0, mode: 'major' };
  const { voices, chords } = arrangementGrid(arr);
  const ends = Object.values(voices).flat().map((x) => x.startDiv + x.durDiv);
  const last = Math.max(0, ...ends, ...chords.map((c) => c.div + 1));
  const measures = Math.max(1, Math.ceil(last / MEASURE));
  const total = measures * MEASURE;

  // Marks attached to voice 1: one harmony per position (the later span wins), unsure words.
  const byDiv = new Map();
  for (const c of chords) byDiv.set(Math.min(c.div, total - 1), c.span);
  const marks = [];
  for (const [div, span] of [...byDiv].sort((a, b) => a[0] - b[0])) {
    if (span.unsure) marks.push({ div, xml: (off) => unsureXml(off) });
    marks.push({ div, xml: (off) => harmonyXml(span, key, off) });
  }

  // A note is spelled in the chord it starts in, and keeps that name while it is held.
  const inOrder = [...chords].sort((a, b) => a.div - b.div);
  const spell = (x) => spellNote(x.midi, key, inOrder.findLast((c) => c.div <= x.startDiv)?.span.chord);

  const segs = Object.fromEntries(Object.entries(voices).map(([v, notes]) => [v, segments(notes, total)]));
  const bpm = Math.round(arr.bpm || 120);
  let body = '';
  for (let m = 0; m < measures; m++) {
    const [lo, hi] = [m * MEASURE, (m + 1) * MEASURE];
    const inBar = (v) => segs[v].filter((s) => s.start >= lo && s.end <= hi);
    const has = (v) => inBar(v).some((s) => s.notes.length);
    let xml = `<measure number="${m + 1}">`;
    if (m === 0) {
      xml +=
        `<attributes><divisions>${DIVISIONS}</divisions>${keyXml(key)}` +
        '<time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves>' +
        '<clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>' +
        '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>' +
        `<per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${bpm}"/></direction>`;
    }
    const parts = [voiceXml(inBar(1), 1, 1, spell, marks.filter((k) => k.div >= lo && k.div < hi))];
    if (has(2)) parts.push(voiceXml(inBar(2), 2, 1, spell, []));
    parts.push(voiceXml(inBar(5), 5, 2, spell, []));
    if (has(6)) parts.push(voiceXml(inBar(6), 6, 2, spell, []));
    xml += parts.join(`<backup><duration>${MEASURE}</duration></backup>`);
    body += `${xml}</measure>`;
  }

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n' +
    '<score-partwise version="4.0">' +
    `<work><work-title>${esc(meta.title || 'Jazz Chord Lab transcription')}</work-title></work>` +
    '<identification><encoding><software>Jazz Chord Lab</software></encoding></identification>' +
    '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>' +
    `<part id="P1">${body}</part></score-partwise>\n`
  );
}

/**
 * A safe base file name (no extension) from a title.
 * @param {string} [title]
 */
export function fileName(title) {
  const slug = String(title ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
  return slug || 'jazz-chord-lab-transcription';
}
