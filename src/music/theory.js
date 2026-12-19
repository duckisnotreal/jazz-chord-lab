// Music theory core: pitch classes, key-aware spelling, display symbols.

/** @typedef {{start:number,end:number,midi:number,amp:number}} Note   // seconds, MIDI 21-108, amp 0..1 (confidence) */
/** @typedef {{tonic:number,mode:'major'|'minor',score:number}} Key     // tonic = pitch class 0-11 */
/** @typedef {{symbol:string,root:number,quality:string,bass:number|null,tones:number[],score:number}} ChordGuess
 *   symbol is ASCII ('Bb7b9', 'F/A'); display via prettySymbol(); tones = pitch classes */
/** @typedef {{start:number,end:number,notes:Note[],chord:ChordGuess,candidates:ChordGuess[],unsure:boolean}} ChordSpan */
/** @typedef {{bpm:number,beats:number[],key:Key,chords:ChordSpan[],melody:Note[],voicing:Note[],bass:Note[],split:number}} Arrangement */

const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Major-key tonics (pitch classes) that are spelled with flats: F, Bb, Eb, Ab, Db.
// Tonic 6 is spelled F# (sharps).
const FLAT_MAJOR_TONICS = new Set([5, 10, 3, 8, 1]);

/** Pitch class 0-11 of a MIDI note number. */
export function pc(midi) {
  return ((midi % 12) + 12) % 12;
}

/**
 * Whether a key is spelled with flats. A minor key uses its relative major (tonic + 3).
 * With no key, flats are used.
 * @param {{tonic:number,mode:string}} [key]
 */
export function usesFlats(key) {
  if (!key) return true;
  const majorTonic = key.mode === 'minor' ? pc(key.tonic + 3) : pc(key.tonic);
  return FLAT_MAJOR_TONICS.has(majorTonic);
}

/**
 * Spell a pitch class, e.g. 'Bb' or 'F#'. C major and A minor have no
 * accidentals of their own, so they spell black keys with the default names
 * (Db Eb F# Ab Bb), like no key. Other sharp keys use sharps.
 */
export function spellPc(p, key) {
  const noAccidentals = key && pc(key.mode === 'minor' ? key.tonic + 3 : key.tonic) === 0;
  const names = !key || noAccidentals || usesFlats(key) ? FLAT_NAMES : SHARP_NAMES;
  return names[pc(p)];
}

/** Note name with octave, MIDI 60 = 'C4'. */
export function noteName(midi, key) {
  return spellPc(midi, key) + (Math.floor(midi / 12) - 1);
}

/**
 * ASCII chord symbol to display form: accidental 'b' -> flat sign, '#' -> sharp sign.
 * A 'b' is an accidental when it follows a root letter (A-G) or precedes a digit.
 */
export function prettySymbol(symbol) {
  return symbol.replace(/(?<=[A-G])b|b(?=\d)/g, '\u266D').replace(/#/g, '\u266F');
}
