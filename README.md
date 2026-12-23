# Jazz Chord Lab

**Open it here: https://duckisnotreal.github.io/jazz-chord-lab/**

A website for jazz pianists. It listens to a piano recording and shows you the chord names (like Dm11, G13, G7♭9, Cmaj9, F/A) and how to voice them. It then writes a clean two-hand piano arrangement as sheet music: melody on top, chord voicing underneath, bass note in the left hand. It can also make your own chords jazzier (C becomes Cmaj9), and it has chord ear training.

Nothing to install and no account needed.

## Best results

**Solo or jazz piano recordings work best.** Songs with vocals and a full band are fine too, but the result is best effort.

Bar lines follow small tempo changes, in 4/4 or 3/4 (chosen by where the chords change); for rubato playing, tap the tempo or treat bar lines as approximate.

## How to use it: paste a link

1. Open the site in Chrome or Edge on a computer. Go to the **Transcribe** tab.
2. Paste the link to the recording (for example a YouTube video) and press the button.
3. The video opens in a **new tab**. Start it playing there.
4. Come back to Jazz Chord Lab. Chrome shows a box asking what to share. Pick the tab with your video.
5. Switch on **Also share tab audio** at the bottom of that box. Without this the site hears nothing. If you forget, the site tells you and lets you try again.
6. Chords and voicings appear a second or two behind the music. Press **Stop** when you are done and the score is written.

### On a phone (also Safari and Firefox)

These browsers cannot share a tab's sound, so the site listens through the microphone instead.

1. Press **Paste** (or, with the site on your Android home screen, share a video to **Chord Lab** from the YouTube app).
2. Press **Listen** and allow the microphone.
3. A YouTube video plays inside the page: turn the sound up and take out headphones. Play other videos on another device next to the phone. With an empty link box you can also just play your piano.
4. Press **Stop** when the song ends.

A microphone hears the room too, so uploading a file or using a computer gives a cleaner sheet.

## How to use it: upload a file

Choose an audio or video file (MP3, WAV, MP4 and similar). This works in any modern browser, including Safari, Firefox and phones. Long files show a progress percentage.

## Make your chords jazzier

Go to **Jazzier chords** and type one chord or a whole song, such as `C Am F G`. You get a jazzier version of each chord (`Cmaj9 Am9 Fmaj9 G13`) that still does the same job in the key.

- **How jazzy?** Smooth adds 7ths, Jazzy adds 9ths and 13ths, Spicy adds altered notes.
- **Add passing chords** puts a dominant chord in front of chords that have none.
- Press a chord to see its notes, hear it next to your original, and pick another version.
- After transcribing a song, **Make these chords jazzier** sends its chords here.

## What you get

- Live chord names and voicings: shell (1-3-7 / 1-7-3), rootless A and B, drop-2 (close position for triads and dim7), and quartal where it fits.
- A piano arrangement. The hands split at middle C by default, and you can move the split point.
- The arrangement is checked twice: it is played back and compared with the recording section by section, and anything that still does not match is marked.
- Export as MusicXML or MIDI, or print the score.

## What "unsure" means

Some bars carry an **unsure** mark. It means the app re-checked that section against the recording and the arrangement still did not match well enough. The chord may be right, but check it by ear. Notes are also shaded by how confident the detection was.

If nothing is heard (a quiet intro, or the wrong tab shared) the site says "No notes heard yet".

## Ear training

Levels unlock as your accuracy improves (80% of your last 20 answers):

1. Major or minor
2. Triads plus diminished, augmented and sus4
3. Seventh chords
4. Inversions
5. Find every note: triads
6. Find every note: sevenths
7. Jazz extensions
8. ii–V–I
9. ii–V–I altered

Your score, streak and stats are saved in your browser.

## Privacy

Everything runs in your browser. Your audio and files are never uploaded anywhere. Ear-training progress is stored only in your own browser.

## For developers

Plain ES modules, no build step, no backend. Node 20 or newer.

    npm test                    # unit tests
    npm run e2e                 # browser smoke test (Playwright Chromium)
    node scripts/vendor.mjs     # refresh the vendored libraries
    python3 -m http.server      # then open http://localhost:8000

Folder map:

- `index.html`, `styles.css`: the page
- `src/music`: chord naming, key, progressions, voicings, jazzier chords
- `src/analysis`: note clean-up, tempo and beats, rhythm grid, chord spans, chroma
- `src/arrange`: arrangement and the check-twice verification
- `src/export`: notation layout, MusicXML, MIDI
- `src/audio`, `src/input`: note detection, piano sound, tab capture and file loading
- `src/ear`: ear-training drills and progress
- `src/ui`: on-screen keyboard, score, tab wiring
- `vendor/`: libraries and the note-detection model, copied in by `scripts/vendor.mjs`
- `test/`: unit tests and `test/e2e/smoke.mjs`
- `docs/`: design spec

Pushing to `main` runs the tests and deploys the site files (`index.html`, `styles.css`, `manifest.webmanifest`, `icons/`, `src/`, `vendor/`) to GitHub Pages via `.github/workflows/pages.yml`. Pull requests run the tests only. The site goes live from `main`, and the repository's Pages source (Settings, Pages, Build and deployment) must be set to "GitHub Actions".
