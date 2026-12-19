# Piano Chord Transcriber & Ear Trainer — Design

Date: 2026-12-19

## Intent and the why

The user is a pianist. Melodies are easy for them to pick out by ear. **Chords are
not**: dense chords hold too many notes to hear them all. They want a website that
(1) listens to a song from a music video and writes it out as piano sheet music, with
the chords named and their notes shown, and (2) trains their ear so that over time
they can hear chords themselves. They play jazz, so chord names and voicings must be
jazz-aware (extensions, alterations, rootless voicings).

Success: they paste a link to a video of a song they like and get back a
two-handed piano score with jazz chord symbols. While it plays, they see each chord's
name and notes live on a keyboard, and they can see a few jazz voicings they could
play for that chord. Separately, they practise chord ear training that builds up to
jazz chords.

## Goals

1. **Transcription from a video link** (the flow the user described):
   - The user pastes a video link (YouTube or any site) into the website.
   - The website opens that link in a new browser tab.
   - The user shares that tab's audio with the website, using Chrome's tab-share box:
     pick the tab and tick "Also share tab audio". Browsers require this click; it
     cannot be skipped.
   - The website listens while the song plays and produces:
     - a **live chord display**: the current chord name (jazz-aware, e.g. `Dm11`,
       `G13`, `G7♭9`, `Cmaj9`, `F/A`), a scrolling chord chart, and the detected
       notes lit up on an on-screen piano keyboard, a second or two behind the music;
     - **piano sheet music** once listening stops: a grand staff (right hand treble,
       left hand bass) with chord symbols above.
   - Upload an audio or video file (MP3, WAV, MP4…) as a second input, using the same
     analysis. With a file, the whole song is analysed first, then chords and notes
     stay in sync with playback.
2. **Voicings: both kinds**, per chord:
   - **As played:** the exact notes detected in the recording, on the keyboard and in
     the score, each with a confidence shading so unsure notes look unsure.
   - **Suggested jazz voicings:** for the detected chord symbol, a few ways to play
     it, at least shell (1-3-7 / 1-7-3), rootless A and B forms, drop-2, and quartal
     where it fits. Each is shown on the keyboard and can be played back with a
     piano sound.
2b. **The score is a clean piano arrangement, not every detected note** (user's
   decision): melody on top in the right hand, the chord voicing under it, bass note
   in the left hand. Notes that don't belong to the arrangement are dropped.
2c. **Check twice before writing the score** (user's decision: "the chords have to
   make sense, the melody has to make sense, according to the video"):
   - *Musical sense:* chords are chosen in the context of the song's key and
     neighbouring chords (e.g. a ii–V–I is preferred over three unrelated
     guesses), not one window at a time. The melody stays a single line in a
     playable range, follows the key, and fits the chord under it or is a plausible
     passing tone.
   - *Matches the recording:* the finished arrangement is rendered back to audio
     internally and compared with the original, section by section (pitch-class
     content). Sections that don't match are re-analysed once. If they still
     don't match, they are marked "unsure" in the score and chord chart, not
     silently kept.
3. **Export:** download the transcription as MusicXML and MIDI (for MuseScore and
   similar) and print the score.
4. **Ear training, chord-focused**, answered on an on-screen keyboard and buttons,
   with a piano sound:
   - chord quality (major, minor, dim, aug, sus, then maj7, m7, 7, m7♭5, dim7);
   - inversions;
   - "find every note": a chord plays, and the user taps each of its notes;
   - jazz extensions (9, 11, 13, altered) and progressions (ii–V–I and similar);
   - levels that unlock as accuracy rises, a score and streak, and stats saved in
     the browser.

## Non-goals

- A perfect or publication-ready transcription. It is a strong first draft for
  the user to correct in MuseScore.
- Melody-focused transcription features (the user doesn't need help there).
- Downloading audio straight from a YouTube URL. Browsers can't, and it would break
  YouTube's terms.
- Accounts, cloud sync, sharing, mobile tab-capture (tab audio capture is desktop
  Chrome/Edge only; on phones only file upload works).

## Anti-goals (failure even if it "works")

- Presenting guessed notes as certain. Uncertainty must be visible.
- Needing an install, a server or a paid service to use it.
- Chord names that are only triads when the music is clearly jazz harmony.

## Main input (user's decision)

Tune everything for **solo piano and jazz piano recordings** (piano covers, solo
jazz, piano trio). Full songs with vocals and a band must still work, but on a
best-effort basis: no dedicated vocal/bass/horn separation in this version. The UI
says that piano recordings give the best results.

## Constraints

- **Must be a normal website, not a Claude-hosted page.** Claude artifact pages
  block screen/tab capture and `window.open`, which the core flow needs.
  The site is plain static files, hosted on **GitHub Pages** (free, HTTPS, which
  tab capture requires).
- Everything runs in the user's browser. No backend.
- Known accuracy limits, to be stated in the UI: solo piano recordings work well,
  and full band mixes give extra and missing notes, with extensions (9/11/13) most
  often lost.

## Approaches considered

- **A. Chord names only** (chroma/template matching, live, light). Names the chord
  but gives no voicing. Rejected: the user wants the voicing.
- **B. Full polyphonic note detection** (neural model) for everything, then chord
  naming from the notes. Gives the voicing, with more errors and more compute.
- **C. A live chord chart for the whole song plus note detection only on a looped
  tricky spot.** Rejected by the user in favour of D.
- **D (chosen by the user):** live chord names for the whole song **and** the
  voicing for every chord, plus suggested jazz voicings. In practice this is B
  run continuously: polyphonic note detection over the whole song (in chunks
  while listening, or all at once for a file). Chord names and the score come
  from the detected notes.

## Decided "how"

- Static website on GitHub Pages; works in desktop Chrome (tab capture) and any
  modern browser (file upload).
- Input: link → new tab + tab-audio share; or file upload.
- Output: live chord display + keyboard, grand-staff sheet music with chord
  symbols, MusicXML/MIDI export, print.

## Left to the builder (Claude's calls, stated for the user to check)

- **Note detection:** Spotify's Basic Pitch (TF.js, runs in the browser), with
  model files shipped as part of the site. While listening, process audio in
  overlapping chunks of a few seconds.
- **Chord naming:** group notes into chord spans (on beats, or where the notes
  change), weight by duration and loudness, and match against a jazz chord
  dictionary (e.g. tonal.js), preferring the lowest sustained note as the bass for
  slash chords.
- **Live delay:** if live analysis can't keep up, the chord display falls further
  behind and the score finishes after listening stops. No lighter fallback mode.
- **Rhythm for the score:** estimate tempo and beats, and quantise to a simple grid
  (eighths/triplets). The user can correct the tempo or tap it in. Hands split at
  middle C by default, with an adjustable split point.
- **Score rendering:** generate MusicXML and render it with OpenSheetMusicDisplay
  (or VexFlow); MIDI export via @tonejs/midi.
- **Piano sound:** Tone.js sampler with hosted piano samples (Salamander).
- Visual design, layout, level structure and exact drill contents.
- Repository name and structure: a new repository in the user's own GitHub
  account, which the user creates, served with GitHub Pages.
