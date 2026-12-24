// The band's parts on paper: a full score as MusicXML and a MIDI file with one
// track per player. Everything sounds as written, except the bass, which is
// written an octave higher than it sounds, as bass players read it.
import { DIVISIONS } from '../export/engrave.js';
import { writeMidi } from '../export/midi.js';
import { END, fileXml, harmonyXml, keyIn, keyXml, pitched, tempoXml, voiceXml } from '../export/musicxml.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { spellNote } from '../music/theory.js';
import { DRUM, PLAYERS } from './parts.js';

/** @typedef {import('./parts.js').Song} Song */
/** @typedef {Record<string, import('./parts.js').Event[]>} Parts */

const TREBLE = '<clef><sign>G</sign><line>2</line></clef>';
const PAPER = {
  trumpet: { program: 56, clef: TREBLE },
  sax: { program: 66, clef: TREBLE },
  strings: { program: 48, clef: TREBLE },
  piano: { program: 0, clef: TREBLE },
  bass: { program: 32, clef: '<clef><sign>F</sign><line>4</line></clef>', octaves: 1 },
  drums: { clef: '<clef><sign>percussion</sign></clef>' },
};
const DRUM_CHANNEL = 9;

// Drum -> [place on the staff, cross as note head, name].
const KIT = {
  [DRUM.kick]: ['F4', false, 'Bass drum'],
  [DRUM.pedal]: ['D4', true, 'Hi-hat pedal'],
  [DRUM.snare]: ['C5', false, 'Snare'],
  [DRUM.rim]: ['C5', true, 'Rim click'],
  [DRUM.hat]: ['G5', true, 'Hi-hat'],
  [DRUM.ride]: ['F5', true, 'Ride cymbal'],
  [DRUM.crash]: ['A5', true, 'Crash cymbal'],
};
const drumNotes = {
  pitch: (midi) => `<unpitched><display-step>${KIT[midi][0][0]}</display-step><display-octave>${KIT[midi][0][1]}</display-octave></unpitched>`,
  instrument: (midi) => `<instrument id="drums-${midi}"/>`,
  head: (midi) => (KIT[midi][1] ? '<notehead>x</notehead>' : ''),
};

const playing = (parts) => PLAYERS.filter((p) => parts[p.id]?.length);

/** What the part list says about a player. */
function partXml({ id, name }, i) {
  if (id !== 'drums') {
    return (
      `<score-part id="P${i + 1}"><part-name>${name}</part-name><score-instrument id="${id}"><instrument-name>${name}</instrument-name></score-instrument>` +
      `<midi-instrument id="${id}"><midi-channel>${i + 1}</midi-channel><midi-program>${PAPER[id].program + 1}</midi-program></midi-instrument></score-part>`
    );
  }
  const kit = Object.entries(KIT);
  return (
    `<score-part id="P${i + 1}"><part-name>${name}</part-name>` +
    kit.map(([midi, [, , drum]]) => `<score-instrument id="drums-${midi}"><instrument-name>${drum}</instrument-name></score-instrument>`).join('') +
    kit.map(([midi]) => `<midi-instrument id="drums-${midi}"><midi-channel>${DRUM_CHANNEL + 1}</midi-channel><midi-unpitched>${Number(midi) + 1}</midi-unpitched></midi-instrument>`).join('') +
    '</score-part>'
  );
}

/**
 * The full score.
 * @param {Song} song
 * @param {Parts} parts
 * @param {{title?:string, swing?:boolean}} [meta]
 */
export function bandToMusicXML(song, parts, meta = {}) {
  const { total } = song;
  const keys = song.keys?.length ? song.keys : [{ div: 0, key: song.key }];
  const measure = song.per * DIVISIONS;
  const chords = song.chords.map((c) => ({ div: c.start, chord: { ...parseSymbol(c.symbol), symbol: c.symbol, tones: chordTones(c.symbol) } }));
  const spell = (midi, div) => spellNote(midi, keyIn(keys, div), chords.findLast((c) => c.div <= div)?.chord);
  const symbols = chords.filter((c, i) => c.chord.symbol !== chords[i - 1]?.chord.symbol).map((c) => ({ div: c.div, xml: (off) => harmonyXml(c, keyIn(keys, c.div), off) }));
  const players = playing(parts);
  const rhythm = players.some(({ id }) => id === 'piano' || id === 'bass');
  /** Chord symbols stand over those who play from them, or else over the first player. */
  const readsChords = (id, i) => (rhythm ? id === 'piano' || id === 'bass' : i === 0);
  const body = players.map(({ id }, i) => {
    const { clef, octaves = 0 } = PAPER[id];
    const how = id === 'drums' ? drumNotes : pitched(spell, octaves);
    let xml = '';
    for (let lo = 0, n = 1; lo < total; lo += measure, n++) {
      xml += `<measure number="${n}">`;
      if (n === 1) {
        xml +=
          `<attributes><divisions>${DIVISIONS}</divisions>${id === 'drums' ? '<key><fifths>0</fifths></key>' : keyXml(keyIn(keys, 0))}<time><beats>${song.per}</beats><beat-type>4</beat-type></time>${clef}` +
          `${octaves ? `<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>${-octaves}</octave-change></transpose>` : ''}</attributes>` +
          (i === 0 ? tempoXml(Math.round(song.bpm), meta.swing) : '');
      } else if (id !== 'drums' && keys.some((k) => k.div === lo)) xml += `<attributes>${keyXml(keyIn(keys, lo))}</attributes>`;
      const marks = readsChords(id, i) ? symbols.filter((m) => m.div >= lo && m.div < lo + measure) : [];
      xml += `${voiceXml(parts[id], lo, measure, 1, how, '', marks)}${lo + measure >= total ? END : ''}</measure>`;
    }
    return `<part id="P${i + 1}">${xml}</part>`;
  });
  return fileXml(meta.title || 'Noctave band', players.map(partXml).join(''), body.join(''));
}

/**
 * One MIDI track per player.
 * @param {Song} song
 * @param {Parts} parts
 * @param {{swing?:boolean}} [meta]
 */
export function bandToMidi(song, parts, meta = {}) {
  return writeMidi(
    { bpm: song.bpm, perBar: song.per, swing: Boolean(meta.swing) },
    playing(parts).map(({ id, name }, i) => ({ name, events: parts[id], channel: id === 'drums' ? DRUM_CHANNEL : i, program: PAPER[id].program })),
  );
}
