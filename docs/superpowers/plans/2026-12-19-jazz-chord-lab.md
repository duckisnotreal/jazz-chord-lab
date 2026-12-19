# Jazz Chord Lab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static website, hosted on GitHub Pages, that listens to a piano recording, either a shared browser tab or an uploaded file. It shows jazz chord names and voicings live, writes a clean, double-checked two-hand piano arrangement as sheet music, and includes chord ear training.

**Architecture:** Plain ES modules with no build step. Pure music logic (chord naming, key and progression smoothing, voicings, arrangement, verification, quantisation, MusicXML and MIDI writers, drills) lives in `src/music`, `src/arrange`, `src/export` and `src/ear`, and is unit-tested with `node --test`. Browser-only code (audio input, the Basic Pitch note detector, piano sound, score rendering, UI) lives in `src/audio`, `src/input` and `src/ui`, and is checked by one Playwright smoke test on a generated WAV fixture.

**Tech Stack:** Vanilla JS (ES2022 modules), `@spotify/basic-pitch@1.0.1` (note detection, model files vendored under `vendor/basic-pitch-model/`), Tone.js (piano Sampler, Salamander samples), OpenSheetMusicDisplay (renders MusicXML), Node 20+ `node:test`, Playwright (pre-installed Chromium) for the smoke test.

**Spec:** `docs/superpowers/specs/2026-12-19-piano-chord-transcriber-design.md`

## Global Constraints

- Must be a normal website (GitHub Pages, HTTPS), not a Claude-hosted page. No backend, no install, no paid service.
- Inputs: (a) paste link → open in new tab → user shares that tab with "Also share tab audio" (desktop Chrome/Edge); (b) upload an audio or video file (MP3, WAV, MP4…), which works in any modern browser.
- Live display runs "a second or two behind" while listening. If it can't keep up, it falls further behind. No lighter fallback mode.
- Chord names are jazz-aware: e.g. `Dm11`, `G13`, `G7♭9`, `Cmaj9`, `F/A`. Never triads only when the notes clearly carry 7ths or extensions.
- Score = clean piano arrangement: melody on top (right hand), chord voicing under it, bass note in the left hand. Hands split at middle C (MIDI 60) by default, and the split point is adjustable.
- "Check twice": key- and neighbour-aware chord choice. Melody is one line in a playable range, in key or fitting the chord. Render the arrangement, compare it with the source section by section, re-analyse mismatches once, and mark anything that still mismatches "unsure".
- Show uncertainty: confidence shading on detected notes, "unsure" marks in score and chart.
- Suggested voicings per chord: shell (1-3-7 / 1-7-3), rootless A and B, drop-2, quartal where it fits, each playable.
- Export MusicXML and MIDI, and print.
- Ear training: chord quality → inversions → find every note → jazz extensions → ii–V–I progressions. Levels unlock with accuracy, plus score, streak and stats in `localStorage` (wrapped in try/catch).
- UI states that solo or jazz piano recordings give the best results, and band mixes are best effort.
- Library scripts pinned to exact versions at least two weeks old.

## Review Focus

1. **Silence or no notes detected** (a quiet intro, the wrong tab shared): the UI shows "No notes heard yet" and no exception; `arrange()` and `toMusicXML()` on empty input return a valid empty score. Tests: Task 5 and Task 7.
2. **Share dialog without audio** (user forgot "Also share tab audio", or cancelled): a clear message explaining the tick box, and a retry button. No silent hang. Test: Task 8 (`describeCaptureFailure`).
3. **Flat-key spelling**: in B♭ or E♭ the app writes `B♭7`, `E♭maj7`, `A♭` (not `A#7`, `D#maj7`, `G#`), in symbols, keyboard labels and MusicXML. Tests: Task 1 and Task 7.
4. **Long files (8–10+ minutes)**: progress shows as a percentage, and the UI stays responsive. Note detection runs in chunks of ≤ 30 s of audio. Test: Task 6 (chunk planner).
5. **Unsupported browser for tab capture** (Safari, Firefox, phones): the Listen button is replaced by an explanation, and upload is offered. Test: Task 8 (`canCaptureTabAudio`).

---

## File Structure

```
index.html                 shell: header, two tabs (#transcribe, #ear), footer
styles.css
package.json               "type":"module", scripts.test = "node --test test/"
src/music/theory.js        pitch classes, note naming/spelling, key-aware
src/music/chords.js        jazz chord dictionary + nameChord
src/music/key.js           key estimation
src/music/progression.js   Viterbi smoothing of chord candidates
src/music/voicings.js      suggested jazz voicings
src/analysis/spans.js      group notes into chord spans; chunk planner
src/analysis/tempo.js      bpm/beat estimate, tap tempo
src/analysis/chroma.js     chromagram from PCM (for verification)
src/arrange/arrange.js     clean arrangement (melody / voicing / bass)
src/arrange/verify.js      render-and-compare check, unsure marking
src/export/quantize.js     grid quantisation (eighths + triplets)
src/export/musicxml.js     MusicXML writer (grand staff + <harmony>)
src/export/midi.js         minimal SMF type-1 writer
src/audio/detect.js        Basic Pitch wrapper (browser)
src/audio/piano.js         Tone.js Sampler (browser)
src/audio/render.js        offline sine/additive render of notes → PCM (pure, used by verify)
src/input/capture.js       open link, getDisplayMedia, PCM stream (browser)
src/input/file.js          decode uploaded file (browser)
src/ear/drills.js          question generators + answer check
src/ear/progress.js        levels, streak, stats persistence
src/ui/keyboard.js         on-screen 88-key piano (render + highlight + tap)
src/ui/transcribe.js       Transcribe tab wiring
src/ui/ear.js              Ear Training tab wiring
src/main.js                tab routing (#transcribe / #ear)
vendor/basic-pitch-model/  model.json + weight shards copied from npm package
test/*.test.js             node unit tests
test/e2e/smoke.mjs         Playwright smoke test
scripts/make-fixture.mjs   writes test/fixtures/ii-v-i.wav
.github/workflows/pages.yml  test + deploy to GitHub Pages
```

## Shared types (JSDoc, defined in `src/music/theory.js`, imported everywhere)

```js
/** @typedef {{start:number,end:number,midi:number,amp:number}} Note   // seconds, MIDI 21–108, amp 0..1 (confidence) */
/** @typedef {{tonic:number,mode:'major'|'minor',score:number}} Key     // tonic = pitch class 0–11 */
/** @typedef {{symbol:string,root:number,quality:string,bass:number|null,tones:number[],score:number}} ChordGuess
 *   symbol is ASCII ('Bb7b9', 'F/A'); display via prettySymbol(); tones = pitch classes */
/** @typedef {{start:number,end:number,notes:Note[],chord:ChordGuess,candidates:ChordGuess[],unsure:boolean}} ChordSpan */
/** @typedef {{bpm:number,beats:number[],key:Key,chords:ChordSpan[],melody:Note[],voicing:Note[],bass:Note[],split:number}} Arrangement */
```

---

### Task 1: Repo scaffold + music theory core

**Files:**
- Create: `package.json`, `index.html`, `styles.css`, `src/main.js`, `src/music/theory.js`, `.github/workflows/pages.yml`, `README.md`
- Test: `test/theory.test.js`

**Interfaces:**
- Produces: `pc(midi:number):number`; `spellPc(pc:number, key?:Key):string` (returns `'Bb'`, `'F#'`…); `noteName(midi:number, key?:Key):string` (`'Bb3'`); `prettySymbol(symbol:string):string` (every accidental `b`→`♭`, `#`→`♯`, including inside the quality, e.g. `'m7b5'`→`'m7♭5'`); `usesFlats(key:Key):boolean`; shared typedefs above.

- [ ] **Step 1: Write failing tests** — `spellPc(10,{tonic:10,mode:'major'})==='Bb'`; `spellPc(3,{tonic:3,mode:'major'})==='Eb'`; `spellPc(6,{tonic:7,mode:'major'})==='F#'`; `spellPc(1)==='Db'` (default, no key → flats for 1,3,8,10 and `F#` for 6); `noteName(60)==='C4'`; `noteName(70,{tonic:5,mode:'major'})==='Bb4'`; `prettySymbol('G7b9')==='G7♭9'`; `prettySymbol('F#m7b5')==='F♯m7♭5'`.
- [ ] **Step 2: Run** `npm test` → FAIL (module missing).
- [ ] **Step 3: Implement `src/music/theory.js`.** Flat keys: major tonics {5,10,3,8,1,6 when spelled Gb}; minor keys use their relative major. Also write `index.html` (two tabs, a "Best results: solo or jazz piano recordings" note, footer), `styles.css`, and `src/main.js` (show the `#transcribe` or `#ear` section from `location.hash`, defaulting to transcribe). `pages.yml` runs `npm test`, then deploys the repo root with `actions/deploy-pages`.
- [ ] **Step 4: Run** `npm test` → PASS.
- [ ] **Step 5: Commit** `git commit -m "scaffold site and music theory core"`

### Task 2: Jazz chord naming

**Files:** Create `src/music/chords.js`; Test `test/chords.test.js`

**Interfaces:**
- Consumes: `pc`, `spellPc`, typedefs (Task 1).
- Produces: `CHORD_TYPES: {quality:string, intervals:number[], required:number[]}[]`; `pcWeights(notes:Note[]):number[12]` (duration × amp, normalised to max 1); `nameChord(notes:Note[], key?:Key):{best:ChordGuess, candidates:ChordGuess[]}` (top 5, sorted by score desc); `chordTones(symbol:string):number[]`.

Dictionary (quality → intervals from root): `''`[0,4,7], `m`[0,3,7], `dim`[0,3,6], `aug`[0,4,8], `sus2`[0,2,7], `sus4`[0,5,7], `6`[0,4,7,9], `m6`[0,3,7,9], `69`[0,4,7,9,2], `maj7`[0,4,7,11], `m7`[0,3,7,10], `7`[0,4,7,10], `m7b5`[0,3,6,10], `dim7`[0,3,6,9], `mMaj7`[0,3,7,11], `7sus4`[0,5,7,10], `maj9`[0,4,7,11,2], `m9`[0,3,7,10,2], `9`[0,4,7,10,2], `m11`[0,3,7,10,2,5], `maj7#11`[0,4,7,11,6], `13`[0,4,7,10,2,9], `13sus4`[0,5,7,10,2,9], `7b9`[0,4,7,10,1], `7#9`[0,4,7,10,3], `7#11`[0,4,7,10,6], `7b13`[0,4,7,10,8], `7alt`[0,4,10,1,3,8], `m9b5`[0,3,6,10,2]. `required` = the 3rd (or the 4th for sus) plus the 7th/6th when present. The 5th and root are optional (rootless voicings).

Scoring (the algorithm the tests don't fully fix):
```
score = Σ w[tone ∈ template]            // coverage
      − 1.0 × Σ w[pc ∉ template]         // foreign weight
      − 0.6 × (#required tones with w<0.15)
      − 0.04 × (template.length − 3)     // simplicity prior
      + 0.35 if lowest sustained note's pc == root
      + 0.10 if key given and root is diatonic to key
slash chord: if lowest note's pc ≠ root and ∈ template → symbol `${root}${q}/${bass}`;
             if ∉ template and weight ≥0.3 → also allowed as slash with −0.2
```

- [ ] **Step 1: Failing tests** (build notes with a helper `n(midi, dur=1, amp=1)`):
  - D2+F3+A3+C4+E4+G4 → `'Dm11'`
  - G2+F3+B3+E4+A4 → `'G13'`
  - G2+B3+F4+Ab4 → `'G7b9'`; with key Bb major the symbol stays `'G7b9'` (G is not flattened)
  - C3+E4+G4+B4+D5 → `'Cmaj9'`
  - A2+C4+F4 → `'F/A'`
  - Bb2+D4+Ab4 with key Bb → `'Bb7'` (not `A#7`)
  - rootless: D3+F3+A3+C4 over no D bass, notes E4 G4 B4 D5 alone → candidates include `'Cmaj9'` or `'Em7'` within top 2
  - C3+E3+G3 → `'C'` (triad stays a triad)
  - `nameChord([])` → `best.symbol===''`, `best.score===0`, no throw
- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** Implement `src/music/chords.js` per the scoring above. Tune the weights only until all tests pass, and note any weight changes in a comment.
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5:** Commit `"jazz chord naming"`

### Task 3: Key estimate + progression smoothing

**Files:** Create `src/music/key.js`, `src/music/progression.js`; Test `test/progression.test.js`

**Interfaces:**
- Consumes: `nameChord`, `pcWeights` (Task 2).
- Produces: `estimateKey(notes:Note[]):Key` (Krumhansl–Kessler profiles, correlation); `smoothChords(spans:{start,end,notes}[], key:Key):ChordSpan[]`, Viterbi over each span's top-5 candidates.

Transition score (log-domain, added to candidate scores):
```
same chord: +0.3 ; root falls a 5th (ii→V, V→I): +0.4 ;
tritone sub (root down a half step into target of a dominant): +0.25 ;
both diatonic to key: +0.1 ; otherwise 0
```

- [ ] **Step 1: Failing tests:** `estimateKey(notes of C major scale, heavier C/E/G)` → `{tonic:0, mode:'major'}`; B♭-major scale → tonic 10. An ambiguous middle span, whose notes fit `G7sus4` and `Dm11` about equally, placed between `Dm9` and `Cmaj9` → smoothed to `G13sus4`/`G7sus4` (root G). A ii–V–I (`Dm9`, `G13`, `Cmaj9`) passes through unchanged. Empty `spans` → `[]`.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS
- [ ] **Step 5:** Commit `"key estimate and progression smoothing"`

### Task 4: Suggested jazz voicings

**Files:** Create `src/music/voicings.js`; Test `test/voicings.test.js`

**Interfaces:**
- Consumes: `chordTones`, `CHORD_TYPES` (Task 2).
- Produces: `suggestVoicings(symbol:string, opts?:{low?:number,high?:number}):{name:'Shell'|'Shell (7 below)'|'Rootless A'|'Rootless B'|'Drop 2'|'Quartal', lh:number[], rh:number[]}[]`. Defaults: low 36, high 84. Left-hand root around C2–C3, right-hand voicing between middle C and C5 (MIDI 60–84).

Rules: Shell = root + 3rd + 7th (or 6th). Shell (7 below) = root + 7th + 3rd. Rootless A = 3-5-7-9 and Rootless B = 7-9-3-5, substituting 13 for 5 on dominant chords and 11 for 3 on m11. Drop 2 = close-position 4-note voicing with the second-from-top note dropped an octave. Quartal = stacked 4ths from the 3rd or 9th, only for m7/m9/m11/7sus4/13sus4/6/69. Omit a voicing type that doesn't apply.

- [ ] **Step 1: Failing tests:** `suggestVoicings('Dm9')` includes `Rootless A` whose rh pitch classes = {5,9,0,4} (F A C E) and `Rootless B` = {0,4,5,9}; `suggestVoicings('G13')` Rootless A pcs = {11,4,5,9} (B E F A); every returned note within [low, high]; `Shell` of `Cmaj7` = lh pcs {0}, rh pcs ⊇ {4,11}; `Quartal` absent for `G7b9`; `suggestVoicings('')` → `[]`.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS
- [ ] **Step 5:** Commit `"suggested jazz voicings"`

### Task 5: Spans, tempo, clean arrangement

**Files:** Create `src/analysis/spans.js`, `src/analysis/tempo.js`, `src/arrange/arrange.js`; Test `test/arrange.test.js`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `estimateTempo(notes:Note[]):{bpm:number, beats:number[]}`: onset autocorrelation in 60–200 bpm, beats phase-aligned to the strongest onsets. `tapTempo(times:number[]):number` = median interval → bpm.
  - `makeSpans(notes:Note[], beats:number[]):{start,end,notes}[]`: one span per beat. Adjacent beats merge while the pitch-class set is unchanged (Jaccard ≥ 0.8). Notes overlapping a span count with the overlap duration.
  - `planChunks(durationSec:number, chunk=30, overlap=2):{start,end}[]`
  - `arrange(notes:Note[], opts?:{split?:number, bpm?:number}):Arrangement`, which internally calls `estimateTempo` (unless bpm given), `makeSpans`, `estimateKey`, `smoothChords`.

Arrangement rules:
```
bass   = per span, lowest note with amp ≥ 0.3 and midi < split (else chord root placed in octave 2)
melody = skyline: at each onset the highest note ≥ split; drop notes < 0.08 s;
         keep in MIDI 60–96; a melody note must be in key or a chord tone/tension
         or a passing tone (≤ 0.25 s between two in-key notes a step away), else drop
voicing= per span, detected notes strictly between bass and melody whose pc ∈ chord.tones,
         at most 4, prefer amp; if fewer than 2 remain, fill from suggestVoicings(...)[Rootless A].rh
```

- [ ] **Step 1: Failing tests:**
  - `planChunks(600)` → 20 chunks, each ≤ 32 s, covering 0–600 contiguously (Review Focus 4)
  - `tapTempo([0,0.5,1,1.5])===120`
  - a synthetic ii–V–I (`Dm9`, `G13`, `Cmaj9`, 2 s each, with a top melody line E5 D5 E5) → `chords.map(c=>c.chord.symbol)` deep-equals `['Dm9','G13','Cmaj9']`; `melody` midis are `[76,74,76]`; every `bass` note < 60; every `voicing` pc is a chord tone of its span
  - a stray non-key, non-chord note (F#5 at 0.05 s) is not in `melody`
  - `arrange([])` → `{chords:[], melody:[], voicing:[], bass:[]}` with bpm 120 and no throw (Review Focus 1)
  - `arrange(notes,{split:55})` moves a G3 (55) note from the left hand to the right
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS
- [ ] **Step 5:** Commit `"clean piano arrangement"`

### Task 6: Verify-against-recording ("check twice")

**Files:** Create `src/analysis/chroma.js`, `src/audio/render.js`, `src/arrange/verify.js`; Test `test/verify.test.js`

**Interfaces:**
- Consumes: `arrange`, `nameChord`, `smoothChords`.
- Produces:
  - `renderNotes(notes:Note[], sr=22050, dur?:number):Float32Array`: additive sine (fundamental + 2 harmonics at 0.5/0.25, 10 ms attack, exponential decay).
  - `chromagram(pcm:Float32Array, sr:number, hop=2048):number[][]`: frames × 12, using an FFT of 4096 with Hann window, bins 55–2000 Hz folded into pitch classes, each frame L2-normalised.
  - `verifyArrangement(arr:Arrangement, sourcePcm:Float32Array, sr:number, sourceNotes:Note[]):Arrangement`. Per chord span: cosine(mean source chroma, mean rendered-arrangement chroma). If < 0.75, re-name that span once with `nameChord` on source notes weighted ×(1 + source chroma at their pc), then rebuild the voicing. If it is still < 0.75, set `unsure=true`. Returns a new Arrangement, without mutating the input.

- [ ] **Step 1: Failing tests:** `chromagram(renderNotes([C4,E4,G4 2s]))` mean has its three largest bins at pcs {0,4,7}. Verifying a correct ii–V–I arrangement against its own render → no span unsure. An arrangement whose middle chord was wrongly set to `Ab7` while the source plays `G13` → after verify, the middle span is `G13`, or is marked `unsure:true`, and is never `Ab7` without `unsure`. The input arrangement object is unchanged (deep-equal to a clone taken before).
- [ ] **Step 2:** FAIL → **Step 3:** implement (a radix-2 FFT inline in `chroma.js`) → **Step 4:** PASS
- [ ] **Step 5:** Commit `"verify arrangement against recording"`

### Task 7: Quantise + MusicXML + MIDI export

**Files:** Create `src/export/quantize.js`, `src/export/musicxml.js`, `src/export/midi.js`; Test `test/export.test.js`

**Interfaces:**
- Consumes: `Arrangement`, `spellPc` (Task 1). Not `prettySymbol`: MusicXML uses `<kind>` + `<degree>` elements.
- Produces:
  - `quantize(notes:Note[], bpm:number, beats:number[]):{midi:number,startDiv:number,durDiv:number}[]`: divisions = 12 per quarter. Snap to the nearer of the eighth grid (6) or the triplet grid (4), with a minimum duration of 3.
  - `toMusicXML(arr:Arrangement, meta?:{title?:string}):string`: score-partwise, one part, `<staves>2`, treble/bass clefs, `<key><fifths>` from `arr.key`, 4/4. Right hand = melody + voicing notes ≥ split, as chords. Left hand = bass + voicing notes < split. `<harmony>` per chord span, with `<root-step>/<root-alter>`, `<kind text="m11">`, and `<bass>` for slash chords. An unsure span gets `<words>unsure</words>` in a `<direction>`.
  - `toMidi(arr:Arrangement):Uint8Array`: SMF type 1, 480 ticks per quarter, track 1 = right hand, track 2 = left hand, tempo meta from `arr.bpm`.

- [ ] **Step 1: Failing tests:** For the ii–V–I arrangement from Task 5: the XML contains `<staves>2</staves>`, three `<harmony>` elements, and `kind text="m9"`. An arrangement in key B♭ with a B♭7 chord → `<fifths>-2</fifths>` and `<root-step>B</root-step><root-alter>-1</root-alter>`, with no `A#` anywhere (Review Focus 3). The XML parses (count of `<measure` equals count of `</measure>`). `toMusicXML(arrange([]))` is a valid score with one empty measure (Review Focus 1). `toMidi(...)` starts with bytes `4D 54 68 64` and declares 2 tracks. `quantize` at 90 bpm (quarter = 0.667 s): a note at 0.333 s → `startDiv` 6 (eighth grid); a note at 0.222 s → `startDiv` 4 (triplet grid).
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS
- [ ] **Step 5:** Commit `"musicxml and midi export"`

### Task 8: Audio input, note detection, piano sound (browser)

**Files:** Create `src/input/capture.js`, `src/input/file.js`, `src/audio/detect.js`, `src/audio/piano.js`, `vendor/basic-pitch-model/*`; Test `test/capture.test.js` (pure helpers only)

**Interfaces:**
- Produces:
  - `canCaptureTabAudio(nav=navigator, ua=navigator.userAgent):boolean`: true only for desktop Chromium (Chrome/Edge) with `mediaDevices.getDisplayMedia`.
  - `describeCaptureFailure(err:unknown, stream?:MediaStream):string`. `NotAllowedError` → "Sharing was cancelled. Click Listen and choose the video's tab." A stream with no audio track → "No sound came through. In Chrome's box, pick the tab and switch on **Also share tab audio**." Anything else → a generic retry message.
  - `openAndCapture(url:string, onPcm:(chunk:Float32Array, sr:number)=>void):Promise<{stop:()=>void}>`. `window.open(url,'_blank')`, then `getDisplayMedia({video:true,audio:{suppressLocalAudioPlayback:false}, preferCurrentTab:false, selfBrowserSurface:'exclude'})`. Stop the video track, pipe the audio through an AudioWorklet (blob URL) to `onPcm` every ~0.5 s. Throws when there's no audio track.
  - `decodeFile(file:File):Promise<{pcm:Float32Array, sr:number, duration:number}>`: mono mixdown.
  - `toBasicPitchRate(pcm, sr):Promise<Float32Array>`: OfflineAudioContext resample to 22050.
  - `detectNotes(pcm22k:Float32Array, onProgress?:(f:number)=>void):Promise<Note[]>`. Basic Pitch (`https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@1.0.1/+esm`, model `./vendor/basic-pitch-model/model.json`), processed per `planChunks` with times offset, de-duplicating notes across overlaps. Thresholds onset 0.5, frame 0.3, min length 0.11 s. `amp` = mean frame activation.
  - `piano.playChord(midis:number[], dur=1.5)`, `piano.playSequence(chords:number[][], beatSec=0.9)`, `piano.ready():Promise<void>`. Tone.js Sampler with Salamander samples from `https://tonejs.github.io/audio/salamander/`. Start the AudioContext only on a click.
- [ ] **Step 1: Failing tests** for the pure helpers: `canCaptureTabAudio` with a Chrome desktop UA plus `getDisplayMedia` → true; Safari UA → false; Android Chrome UA → false (Review Focus 5). `describeCaptureFailure` returns the texts above for `{name:'NotAllowedError'}` and for a stream whose `getAudioTracks()` returns `[]` (Review Focus 2).
- [ ] **Step 2:** FAIL → **Step 3:** implement. Copy `node_modules/@spotify/basic-pitch/model/*` into `vendor/basic-pitch-model/` (install as a devDependency only, to copy the model). **Step 4:** PASS
- [ ] **Step 5:** Commit `"audio input, note detection, piano sound"`

### Task 9: Transcribe tab UI

**Files:** Create `src/ui/keyboard.js`, `src/ui/transcribe.js`; Modify `index.html`, `styles.css`, `src/main.js`; Create `scripts/make-fixture.mjs`, `test/e2e/smoke.mjs`

**Interfaces:**
- Consumes: everything above.
- Produces: `createKeyboard(el:HTMLElement, opts?:{low=21,high=108,onTap?:(midi)=>void}):{highlight(notes:{midi,amp}[], cls?:string):void, clear():void}`. Opacity follows `amp`, so confidence shading is visible. `initTranscribe(root:HTMLElement):void`.

Screen (top to bottom):
- A link field and a **Listen** button (or the unsupported-browser explanation), plus **Upload file**.
- The big current chord name (`prettySymbol`), shown with an "unsure" badge when unsure.
- A scrolling chord chart.
- An 88-key keyboard showing the "As played" notes.
- A voicing panel: "As played" and the `suggestVoicings` cards, each with a ▶ button using `piano.playChord`.
- The score area, rendered by OSMD from `toMusicXML`.
- Tempo field + **Tap tempo**, split-point selector (default C4), and **Download MusicXML**, **Download MIDI** and **Print**.

Live mode: every 2 s of new PCM, run `detectNotes` on the last 4 s, then `nameChord` → update the chord name and keyboard. On **Stop**, run the full pipeline: `detectNotes` on all audio → `arrange` → `verifyArrangement` → render, with a progress percentage. File mode runs the full pipeline first, then plays back with an `<audio>` element, and the chord and keyboard follow `currentTime`. "No notes heard yet" shows when there are no notes (Review Focus 1).

- [ ] **Step 1:** Write `scripts/make-fixture.mjs`, which uses `renderNotes` to write `test/fixtures/ii-v-i.wav` (Dm9 → G13 → Cmaj9, 2 s each, 22050 Hz, 16-bit). Write `test/e2e/smoke.mjs`: serve the repo with `npx http-server -p 8080`, open `/#transcribe`, upload the fixture, wait ≤ 120 s for the chord chart. Assert that it contains `Dm9`, `G13`, `Cmaj9` in order (allow `G13`/`G7`/`G9` for the middle span if marked unsure), that the score SVG exists, and that the MusicXML download href is non-empty. Then upload a 3 s silent WAV and assert "No notes heard yet" is visible with no console errors.
- [ ] **Step 2:** `node scripts/make-fixture.mjs && node test/e2e/smoke.mjs` → FAIL
- [ ] **Step 3:** Implement the keyboard and transcribe UI.
- [ ] **Step 4:** Smoke test → PASS; take one screenshot (deviceScaleFactor 1) to check the layout.
- [ ] **Step 5:** Commit `"transcribe tab"`

### Task 10: Ear training

**Files:** Create `src/ear/drills.js`, `src/ear/progress.js`, `src/ui/ear.js`; Modify `index.html`, `src/main.js`; Test `test/ear.test.js`

**Interfaces:**
- Consumes: `CHORD_TYPES`, `suggestVoicings`, `createKeyboard`, `piano`.
- Produces:
  - `LEVELS`: ordered `{id, name, kind:'quality'|'inversion'|'notes'|'extension'|'progression', qualities:string[]}[]`. The levels: 1 triads (`''`,`m`); 2 + `dim`,`aug`,`sus4`; 3 sevenths (`maj7`,`m7`,`7`,`m7b5`,`dim7`); 4 inversions of triads and 7ths; 5 find every note (triads); 6 find every note (7ths); 7 extensions (`maj9`,`m9`,`9`,`13`,`7b9`,`7#9`,`m11`); 8 ii–V–I in random keys (name the three chords); 9 ii–V–I with altered V.
  - `makeQuestion(levelId:string, rng=Math.random):{prompt:string, play:number[][], answer:string|number[], choices?:string[]}`
  - `checkAnswer(q, given):{correct:boolean, missing?:number[], extra?:number[]}`. For `notes` questions, compare pitch classes and report missing and extra.
  - `progress.load():State`, `progress.record(levelId, correct:boolean):State`, and `progress.unlocked(state):string[]`. The next level unlocks at ≥ 80% over the last 20 answers on the current level. The streak resets on a wrong answer. Storage key `jcl-ear-v1`, with try/catch, so it still works without storage.
- [ ] **Step 1: Failing tests:** with seeded rng, `makeQuestion('L3')` answers ∈ {maj7,m7,7,m7b5,dim7} and `choices` contains the answer. `checkAnswer` on a Cmaj7 "notes" question given [C,E,G] → `{correct:false, missing:[11]}`. Given [C,E,G,B] in any octave → correct. 16 of 20 correct on L1 → `unlocked` includes L2; 15 of 20 → not. `progress.load()` with storage throwing → default state, no throw.
- [ ] **Step 2:** FAIL → **Step 3:** implement drills and progress, then `ui/ear.js`. Level list on the left. On the right: a big **Play** button, **Replay**, answer buttons or a keyboard for `notes` levels, then feedback that shows the correct notes on the keyboard. Score, streak and accuracy are shown.
- [ ] **Step 4:** `npm test` → PASS. Extend `smoke.mjs`: open `/#ear`, click Play, click any answer, and assert the feedback appears.
- [ ] **Step 5:** Commit `"ear training"`

### Task 11: Deploy to GitHub Pages

**Files:** Modify `README.md` (what it is, how to use the link flow including the "Also share tab audio" tick box, the best-results note, how to run tests).

- [ ] **Step 1:** Push `main`. Enable Pages with source "GitHub Actions" (`gh api -X POST repos/{owner}/{repo}/pages -f build_type=workflow`, or the user does it in Settings → Pages).
- [ ] **Step 2:** Wait for the `pages.yml` run → green. Open the Pages URL with Playwright, then run the smoke test against it with `BASE_URL`. → PASS
- [ ] **Step 3:** Commit any README fixes `"deploy docs"` and give the user the URL.
