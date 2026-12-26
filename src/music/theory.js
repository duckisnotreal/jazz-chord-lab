// Music theory core: pitch classes, key-aware spelling, display symbols.

/** @typedef {{start:number,end:number,midi:number,amp:number}} Note   // seconds, MIDI 21-108, amp 0..1 (confidence) */
/** @typedef {{tonic:number,mode:'major'|'minor',score:number,sharps?:boolean}} Key     // tonic = pitch class 0-11; sharps: F# major, not Gb */
/** @typedef {{symbol:string,root:number,quality:string,bass:number|null,tones:number[],score:number}} ChordGuess
 *   symbol is ASCII ('Bb7b9', 'F/A'); display via prettySymbol(); tones = pitch classes */
/** @typedef {{start:number,end:number,notes:Note[],chord:ChordGuess,candidates:ChordGuess[],unsure:boolean}} ChordSpan */
/** bar = how many beats a bar has and which beat is the first beat 1.
 * keys = where the song moves to another key, from the start on; key is the one it is in most.
 * @typedef {{bpm:number,beats:number[],bar?:{perBar:number,first:number},key:Key,keys?:{start:number,key:Key}[],chords:ChordSpan[],melody:Note[],voicing:Note[],bass:Note[],split:number,touched?:boolean,followed?:boolean,pedal?:{start:number,end:number}[],doubt?:boolean,easy?:boolean,part?:'bass',grid?:{off:number,compound:boolean,shift?:number,bars?:number},by?:number}} Arrangement   // doubt: the beat was hard to hear; easy: made by easy.js; part: whose part it is, when it is not the piano; grid: its notes stand exactly on places of the sheet, or, with bars, it has the bars of another sheet of the same song; touched: amp is how hard each key was struck, not only how sure the ear is; followed: the beats keep to the player, so a longer one means that they slow down; pedal: when the right pedal is down, s */

const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Major-key tonics (pitch classes) that are spelled with flats: F, Bb, Eb, Ab, Db
// and Gb, as jazz charts have it (F# only when the key asks for sharps).
const G_FLAT = 6;
const FLAT_MAJOR_TONICS = new Set([5, 10, 3, 8, 1, G_FLAT]);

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
  return FLAT_MAJOR_TONICS.has(majorTonic) && !(majorTonic === G_FLAT && key.sharps);
}

/**
 * Spell a pitch class, e.g. 'Bb' or 'F#'. C major and A minor have no
 * accidentals of their own, so they spell black keys with the default names
 * (Db Eb F# Ab Bb), like no key. Other sharp keys use sharps.
 */
export function spellPc(p, key) {
  const noAccidentals = key && pc(key.mode === 'minor' ? key.tonic + 3 : key.tonic) === 0;
  if (!key || noAccidentals) return FLAT_NAMES[pc(p)];
  if (!usesFlats(key)) return SHARP_NAMES[pc(p)];
  if (pc(p) === 11 && pc(key.mode === 'minor' ? key.tonic + 3 : key.tonic) === G_FLAT) return 'Cb';
  return pc(p) === 6 ? 'Gb' : FLAT_NAMES[pc(p)]; // no flat key has an F# (Db major has Gb)
}

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const LEADING_QUALITIES = new Set(['dim', 'dim7', 'm7b5', 'm9b5']);

/** Whether a pitch class is in the key's signature (a minor key counts as its relative major). */
export function inSignature(p, key) {
  return MAJOR_SCALE.includes(pc(p - (key.mode === 'minor' ? key.tonic + 3 : key.tonic)));
}

const FLATS = { 5: 1, 10: 2, 3: 3, 8: 4, 1: 5, [G_FLAT]: 6 }; // in the signature, by major tonic
// Major chords on these are easier to read in keys with at least so many flats: Cb6 in Ab major has two accidentals,
// B6 has four. With a minor third or a minor seventh the flat name would need double flats.
const FLATTER = { 11: ['Cb', 2], 4: ['Fb', 3] };
const MAJOR_CHORD = /^(6|69|add9|maj7|maj9|maj13|maj7#11)?$/;

/**
 * Spell a chord root: notes of the key as the key has them, chromatic roots
 * flat (Eb and Bb in G, Ab7 as a tritone sub) except the raised 4th (F# in C,
 * C# in G). In a minor key a diminished chord on the leading tone keeps it
 * raised (G#dim7 in A minor).
 * @param {number} p
 * @param {Key} [key]
 * @param {string} [quality] of the chord; left out for a single note
 */
export function spellRoot(p, key, quality) {
  if (!key || inSignature(p, key)) return spellPc(p, key);
  const major = key.mode === 'minor' ? key.tonic + 3 : key.tonic;
  const [flat, from] = FLATTER[pc(p)] ?? [];
  if (flat && quality !== undefined && MAJOR_CHORD.test(quality) && usesFlats(key) && FLATS[pc(major)] >= from) return flat;
  const leading = key.mode === 'minor' && pc(p - key.tonic) === 11 && LEADING_QUALITIES.has(quality);
  if (leading || pc(p - major) === 6) return usesFlats(key) ? spellPc(p, key) : SHARP_NAMES[pc(p)];
  return FLAT_NAMES[pc(p)] === 'F#' ? 'Gb' : FLAT_NAMES[pc(p)];
}

const LETTERS = 'CDEFGAB';
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
// Scale degree (letter steps above the root) of each interval; 3, 6, 8 and 9 depend on the chord.
const DEGREE = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];

/**
 * Spell a note against the chord it sounds in: chord tones as intervals of
 * the spelled root (the 3rd of A7 is C#, of E7 G#), other notes as the key
 * has them, and chromatic ones as tensions (b9, #11, b13).
 * @param {number} p pitch class or MIDI note
 * @param {Key} [key]
 * @param {ChordGuess|null} [chord]
 */
export function spellNote(p, key, chord) {
  if (!chord?.symbol) return spellPc(p, key);
  const inChord = chord.tones.includes(pc(p));
  if (!inChord && key && inSignature(p, key)) return spellPc(p, key);
  const rootName = /^[A-G][#b]?/.exec(chord.symbol)?.[0] ?? spellRoot(chord.root, key, chord.quality);
  const i = pc(p - chord.root);
  const q = chord.quality;
  let degree = DEGREE[i];
  if (inChord) {
    if (i === 3 && chord.tones.includes(pc(chord.root + 4))) degree = 1; // #9
    if (i === 6 && /b5|dim/.test(q)) degree = 4; // b5
    if (i === 8 && /#5|aug/.test(q)) degree = 4; // #5
    if (i === 9 && q === 'dim7') degree = 6; // bb7
  }
  const letter = (LETTERS.indexOf(rootName[0]) + degree) % 7;
  const alter = pc(p - LETTER_PC[letter] + 6) - 6;
  if (Math.abs(alter) > 1) return FLAT_NAMES[pc(p)]; // a double accidental: its plain name
  return LETTERS[letter] + (alter === 1 ? '#' : alter === -1 ? 'b' : '');
}

/** 'C major', 'F# minor'. @param {{tonic:number, mode:string, sharps?:boolean}} key */
export function keyName(key) {
  const major = { tonic: pc(key.tonic + (key.mode === 'minor' ? 3 : 0)), mode: 'major', sharps: key.sharps };
  const name = key.mode === 'minor' && !usesFlats(major) && major.tonic !== 0 ? spellNote(key.tonic, major) : spellRoot(key.tonic, key);
  return `${name} ${key.mode}`;
}

/** 'C', 'F#m': as musicians write it. */
export const shortKey = (key) => keyName(key).replace(' major', '').replace(' minor', 'm');

/** Octave of a MIDI note as spelled: Cb belongs to the octave above, B# to the one below. */
export function octaveOf(midi, name) {
  const alter = name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0;
  return Math.floor((midi - alter) / 12) - 1;
}

/** Note name with octave, MIDI 60 = 'C4'; spelled in its chord when one is given. */
export function noteName(midi, key, chord) {
  const name = spellNote(midi, key, chord);
  return name + octaveOf(midi, name);
}

/**
 * ASCII chord symbol to display form: accidental 'b' -> flat sign, '#' -> sharp sign.
 * A 'b' is an accidental when it follows a root letter (A-G) or precedes a digit.
 */
export function prettySymbol(symbol) {
  return symbol.replace(/(?<=[A-G])b|b(?=\d)/g, '\u266D').replace(/#/g, '\u266F');
}
