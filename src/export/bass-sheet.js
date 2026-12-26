// The part of a bass player on paper: one staff, chord names above it, an octave higher than it sounds, as bass players
// read it.
import { DIVISIONS, engrave } from './engrave.js';
import { writeMidi } from './midi.js';
import { END, fileXml, harmonyXml, keyIn, keyXml, pitched, tempoXml, unsureXml, voiceXml } from './musicxml.js';
import { spellNote } from '../music/theory.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

export const BASS_PROGRAM = 32; // acoustic bass, in General MIDI

const lineOf = ({ voices }) => [...voices[5], ...voices[6]].sort((a, b) => a.startDiv - b.startDiv);

/** @param {Arrangement} arr from bassPart() @param {{title?:string}} [meta] */
export function bassToMusicXML(arr, meta = {}) {
  const sheet = engrave(arr);
  const { chords, measures, measure, swing, compound, keys } = sheet;
  const line = lineOf(sheet);
  const total = measures * measure;
  const marks = chords.filter((c) => c.div < total).flatMap(({ div, span }) => [
    ...(span.unsure ? [{ div, xml: (off) => unsureXml(off) }] : []),
    { div, xml: (off) => harmonyXml(span, keyIn(keys, div), off) },
  ]);
  const spell = (midi, div) => spellNote(midi, keyIn(keys, div), chords.findLast((c) => c.div <= div)?.span.chord);
  const how = { ...pitched(spell, 1), compound };
  let body = '';
  for (let m = 0; m < measures; m++) {
    const [lo, hi] = [m * measure, (m + 1) * measure];
    body += `<measure number="${m + 1}">`;
    if (m === 0) {
      body +=
        `<attributes><divisions>${compound ? (DIVISIONS * 2) / 3 : DIVISIONS}</divisions>${keyXml(keyIn(keys, 0))}` +
        `<time><beats>${(measure / DIVISIONS) * (compound ? 3 : 1)}</beats><beat-type>${compound ? 8 : 4}</beat-type></time>` +
        '<clef><sign>F</sign><line>4</line></clef><transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose></attributes>' +
        tempoXml(Math.round(arr.bpm || 120), swing, compound);
    } else if (keys.some((k) => k.div === lo)) body += `<attributes>${keyXml(keyIn(keys, lo))}</attributes>`;
    body += `${voiceXml(line, lo, measure, 1, how, '', marks.filter((x) => x.div >= lo && x.div < hi))}${hi >= total ? END : ''}</measure>`;
  }
  return fileXml(
    meta.title || 'Noctave transcription',
    `<score-part id="P1"><part-name>Bass</part-name><score-instrument id="bass"><instrument-name>Bass</instrument-name></score-instrument><midi-instrument id="bass"><midi-channel>1</midi-channel><midi-program>${BASS_PROGRAM + 1}</midi-program></midi-instrument></score-part>`,
    `<part id="P1">${body}</part>`,
  );
}

/** @param {Arrangement} arr from bassPart() */
export function bassToMidi(arr) {
  const sheet = engrave(arr);
  return writeMidi({ bpm: arr.bpm, perBar: sheet.measure / DIVISIONS, swing: sheet.swing, compound: sheet.compound }, [{ name: 'Bass', events: lineOf(sheet), channel: 0, program: BASS_PROGRAM }]);
}
