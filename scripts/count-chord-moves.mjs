// Counts where chords go in pop songs, for src/music/chord-moves.js: node scripts/count-chord-moves.mjs <folder>
// The folder holds one JSON file for each song of POP909 (https://github.com/music-x-lab/POP909-Dataset, MIT) with
// {chords:[[start, end, 'C:min7/b3'], ...]}. Each song is read in its own key (keyOfChords); a move counts once each time.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { keyOfChords, readChords } from '../src/music/jazzier.js';
import { kindOf } from '../src/music/chord-ideas.js';

const QUALITIES = [[/^maj7|^maj9/, 'maj7'], [/^min7|^min9|^min11/, 'm7'], [/^min6/, 'm6'], [/^minmaj7/, 'mMaj7'], [/^min/, 'm'], [/^hdim7/, 'm7b5'], [/^dim7/, 'dim7'], [/^dim/, 'dim'], [/^aug/, 'aug'], [/^7|^9|^11|^13/, '7'], [/^sus2/, 'sus2'], [/^sus4/, 'sus4'], [/^maj6/, '6'], [/^maj/, '']];
const LEAST = 0.03; // of all moves from a chord
const MOST = 7;
const FEW = 60; // times that a chord must appear

const folder = process.argv[2];
const counts = { major: new Map(), minor: new Map() };
let songs = 0;
for (const file of readdirSync(folder)) {
  const names = JSON.parse(readFileSync(`${folder}/${file}`, 'utf8')).chords.map(([, , name]) => name).filter((x) => x !== 'N' && x !== 'X').map((x) => {
    const [root, rest = 'maj'] = x.split(':');
    return root + (QUALITIES.find(([test]) => test.test(rest))?.[1] ?? '');
  });
  const { chords } = readChords(names.join(' '));
  if (chords.length < 8) continue;
  songs++;
  const key = keyOfChords(chords);
  const mine = counts[key.mode];
  const line = chords.map((c) => `${(c.root - key.tonic + 12) % 12} ${kindOf(c.quality)}`).filter((x, i, all) => x !== all[i - 1]);
  line.forEach((from, i) => {
    const to = line[i + 1];
    if (!to || to.split(' ')[0] === from.split(' ')[0]) return;
    if (!mine.has(from)) mine.set(from, new Map());
    mine.get(from).set(to, (mine.get(from).get(to) ?? 0) + 1);
  });
}
const table = {};
for (const [mode, all] of Object.entries(counts)) {
  table[mode] = {};
  for (const [from, moves] of [...all].sort(([a], [b]) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b))) {
    const sum = [...moves.values()].reduce((a, b) => a + b, 0);
    if (sum < FEW) continue;
    table[mode][from] = [...moves].map(([to, n]) => [to, Math.round((100 * n) / sum)]).filter(([, share]) => share >= 100 * LEAST).sort((a, b) => b[1] - a[1]).slice(0, MOST);
  }
}
writeFileSync(new URL('../src/music/chord-moves.js', import.meta.url), `// Made by scripts/count-chord-moves.mjs from ${songs} songs of POP909 (MIT). Where a chord goes, in hundredths:
// {mode of the key: {'semitones above the tonic, kind': [[the next chord, share], ...]}}
export const MOVES = ${JSON.stringify(table).replace(/"(\d+ \w+)":\[\[/g, '\n  "$1":[[')};
`);
console.log(songs, 'songs', Object.entries(counts).map(([mode, all]) => `${mode}: ${[...all.values()].reduce((s, m) => s + [...m.values()].reduce((a, b) => a + b, 0), 0)} moves`).join(', '));
