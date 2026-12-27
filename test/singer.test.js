import { test } from 'node:test';
import assert from 'node:assert/strict';
import { singerNotes } from '../src/hear/sung-notes.js';
import { sungLine } from '../src/hear/tune-line.js';
import { linePart, moveLine } from '../src/arrange/line-part.js';
import { lineToMidi, lineToMusicXML } from '../src/export/line-sheet.js';
import { engrave } from '../src/export/engrave.js';

const SR = 22050;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
/** Somebody sings: gliding from note to note, with a tremble, softer between two syllables. off: semitones beside the keys */
function voice(notes, seconds, off = 0) {
  let [phase, midi, loud] = [0, notes[0].midi, 0];
  return Float32Array.from({ length: seconds * SR }, (_, i) => {
    const t = i / SR;
    const now = notes.find((x) => t >= x.start && t < x.end);
    if (now) midi += (now.midi - midi) * 0.003;
    loud += ((now ? 1 : 0) - loud) * 0.004;
    phase += hz(midi + off + 0.35 * Math.sin(2 * Math.PI * 5.5 * t)) / SR;
    return loud * [1, 0.7, 0.5, 0.3].reduce((sum, a, k) => sum + 0.2 * a * Math.sin(2 * Math.PI * (k + 1) * phase), 0);
  });
}
const note = (midi, start, end) => ({ midi, start, end, amp: 0.8 });
const tune = [note(62, 0.5, 0.95), note(62, 1, 1.45), note(65, 1.5, 1.95), note(69, 2, 2.95), note(67, 3.5, 3.95), note(65, 4, 5.9)];
const heard = singerNotes(sungLine(voice(tune, 7)));

test('singerNotes: a voice as notes, also when a syllable begins on the same key', () => {
  assert.deepEqual(heard.map((x) => x.midi), tune.map((x) => x.midi));
  heard.forEach((x, i) => assert.ok(Math.abs(x.start - tune[i].start) < 0.1 && Math.abs(x.end - tune[i].end) < 0.12, `${x.midi}: ${x.start} to ${x.end}`));
  assert.ok(heard.every((x) => x.amp > 0 && x.amp <= 1));
});

test('singerNotes: a recording or a singer a little beside the keys; nobody at all', () => {
  assert.deepEqual(singerNotes(sungLine(voice(tune, 7, 0.25))).map((x) => x.midi), tune.map((x) => x.midi));
  assert.deepEqual(singerNotes(sungLine(voice(tune, 7, 0.45)), 2 ** (0.45 / 12)).map((x) => x.midi), tune.map((x) => x.midi));
  assert.deepEqual(singerNotes(sungLine(new Float32Array(3 * SR))), []);
  assert.deepEqual(singerNotes(null), []);
});

test('singerNotes: a short note that falls out of its octave comes back', () => {
  const line = sungLine(voice(tune, 7));
  const at = (t) => Math.round((t - line.at) / line.step);
  line.midi.fill(53, at(1.55), at(1.9)); // the F of 1.5 s, an octave too low
  assert.deepEqual(singerNotes(line).map((x) => x.midi).filter((m) => m < 60), []);
});

const chord = (symbol, root, start, end) => ({ start, end, notes: [], unsure: false, chord: { symbol, root, quality: '', bass: null, tones: [root], score: 1 } });
const song = {
  bpm: 120, beats: Array.from({ length: 17 }, (_, i) => i / 2), bar: { perBar: 4, first: 0 }, key: { tonic: 0, mode: 'major' }, split: 60,
  chords: [chord('F', 5, 0, 4), chord('C', 0, 4, 8)], melody: [note(72, 0, 1), note(74, 4, 5)], voicing: [note(60, 0, 2)], bass: [note(41, 0, 4), note(36, 4, 8)],
};

test('linePart: the singer has the bars of the sheet, one note at a time, and no glides', () => {
  const sung = [note(63, 0.9, 1), note(64, 1, 1.95), note(65, 2, 2.02), note(67, 2.03, 2.9), note(70, 4, 5)];
  const part = linePart('singer', song, sung);
  assert.equal(part.part, 'singer');
  assert.deepEqual(part.melody.map((x) => x.midi), [64, 67, 70], 'Eb slides into E; Bb is long enough to be meant');
  assert.equal(part.melody[0].start, 0.9);
  assert.deepEqual([part.bass, part.voicing], [[], []]);
  assert.equal(engrave(part).measures, engrave(song).measures);
  assert.deepEqual(moveLine('singer', [note(29, 0, 1)], -2).map((x) => x.midi), [27], 'only a bass has strings');
});

test('lineToMusicXML and lineToMidi: the singer on one staff, a low voice in the clef of a tenor', () => {
  const xml = lineToMusicXML(linePart('singer', song, [note(67, 0, 1), note(69, 1, 2), note(65, 4, 6)]), { title: 'Test (singer)' });
  assert.ok(xml.includes('<part-name>Voice</part-name>') && !xml.includes('<staves>') && !xml.includes('<transpose>'));
  assert.ok(xml.includes('<sign>G</sign><line>2</line></clef>') && xml.includes('<step>G</step><octave>4</octave>'));
  assert.equal((xml.match(/<harmony/g) ?? []).length, 2);
  const low = lineToMusicXML(linePart('singer', song, [note(55, 0, 1), note(57, 1, 2)]));
  assert.ok(low.includes('<clef-octave-change>-1</clef-octave-change>') && low.includes('<step>G</step><octave>3</octave>'));
  assert.ok(Buffer.from(lineToMidi(linePart('singer', song, [note(67, 0, 1)]))).includes(Buffer.from('Voice')));
});
