// The part of one player or singer on paper: one staff with the chord names above it.
import { DIVISIONS, engrave } from './engrave.js';
import { writeMidi } from './midi.js';
import { END, fileXml, harmonyXml, keyIn, keyXml, pitched, tempoXml, unsureXml, voiceXml } from './musicxml.js';
import { spellNote } from '../music/theory.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const TREBLE = '<clef><sign>G</sign><line>2</line></clef>';
const LOW_TREBLE = '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>';
const LOW = 60; // midi: a singer whose middle note is below it reads the clef of a tenor

/** @type {Record<'bass'|'singer', {name:string, program:number, voices:number[], up:number, clef:(notes:{midi:number}[])=>string}>} program in General MIDI; up: octaves that it is written higher */
export const LINES = {
  // As bass players read it: an octave higher than it sounds.
  bass: { name: 'Bass', program: 32, voices: [5, 6], up: 1, clef: () => '<clef><sign>F</sign><line>4</line></clef><transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>' },
  // Played on a piano: that tells best whether a note is right.
  singer: { name: 'Voice', program: 0, voices: [1, 2], up: 0, clef: (notes) => (notes.length && [...notes].sort((a, b) => a.midi - b.midi)[notes.length >> 1].midi < LOW ? LOW_TREBLE : TREBLE) },
};

const lineOf = ({ voices }, of) => of.voices.flatMap((v) => voices[v]).sort((a, b) => a.startDiv - b.startDiv);

/** @param {Arrangement} arr from linePart() @param {{title?:string}} [meta] */
export function lineToMusicXML(arr, meta = {}) {
  const of = LINES[arr.part];
  const sheet = engrave(arr);
  const { chords, measures, measure, swing, compound, keys } = sheet;
  const line = lineOf(sheet, of);
  const total = measures * measure;
  const marks = chords.filter((c) => c.div < total).flatMap(({ div, span }) => [
    ...(span.unsure ? [{ div, xml: (off) => unsureXml(off) }] : []),
    { div, xml: (off) => harmonyXml(span, keyIn(keys, div), off) },
  ]);
  const spell = (midi, div) => spellNote(midi, keyIn(keys, div), chords.findLast((c) => c.div <= div)?.span.chord);
  const how = { ...pitched(spell, of.up), compound };
  let body = '';
  for (let m = 0; m < measures; m++) {
    const [lo, hi] = [m * measure, (m + 1) * measure];
    body += `<measure number="${m + 1}">`;
    if (m === 0) {
      body +=
        `<attributes><divisions>${compound ? (DIVISIONS * 2) / 3 : DIVISIONS}</divisions>${keyXml(keyIn(keys, 0))}` +
        `<time><beats>${(measure / DIVISIONS) * (compound ? 3 : 1)}</beats><beat-type>${compound ? 8 : 4}</beat-type></time>` +
        `${of.clef([...arr.melody, ...arr.bass])}</attributes>` +
        tempoXml(Math.round(arr.bpm || 120), swing, compound);
    } else if (keys.some((k) => k.div === lo)) body += `<attributes>${keyXml(keyIn(keys, lo))}</attributes>`;
    body += `${voiceXml(line, lo, measure, 1, how, '', marks.filter((x) => x.div >= lo && x.div < hi))}${hi >= total ? END : ''}</measure>`;
  }
  return fileXml(
    meta.title || 'Noctave transcription',
    `<score-part id="P1"><part-name>${of.name}</part-name><score-instrument id="${arr.part}"><instrument-name>${of.name}</instrument-name></score-instrument><midi-instrument id="${arr.part}"><midi-channel>1</midi-channel><midi-program>${of.program + 1}</midi-program></midi-instrument></score-part>`,
    `<part id="P1">${body}</part>`,
  );
}

/** @param {Arrangement} arr from linePart() */
export function lineToMidi(arr) {
  const of = LINES[arr.part];
  const sheet = engrave(arr);
  return writeMidi({ bpm: arr.bpm, perBar: sheet.measure / DIVISIONS, swing: sheet.swing, compound: sheet.compound }, [{ name: of.name, events: lineOf(sheet, of), channel: 0, program: of.program }]);
}
