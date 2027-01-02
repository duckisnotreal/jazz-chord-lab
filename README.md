# Noctave

**Open it here: https://duckisnotreal.github.io/jazz-chord-lab/**

A website for jazz pianists. It listens to a piano recording and shows you the chord names (like Dm11, G13, G7♭9, Cmaj9, F/A) and how to voice them. It then writes what was played as sheet music for two hands: the melody on top, the real voicings underneath, the bass in the left hand. It can also make your own chords jazzier (C becomes Cmaj9), and it has chord ear training.

Nothing to install.

## Best results

**It is made for recordings of a piano alone**: jazz, pop covers or classical. Singing or other instruments make the sheet less exact. A recording with a bass player also gives a **bass sheet**: the button *Bass* beside *Full* and *Easy* takes the bass out of the recording, writes its line on one staff under the same chords and bars, and plays it on a recorded bass. In a test with ten songs and a sampled bass whose notes are known, 98 of 100 notes are right on a graphics chip and 94 without one. Real recordings are harder.

Where somebody sings, the button *Singer* shows the **melody of the singer** in the same way, on one staff under the chords; it is played on the piano. Its notes come from the pitch of the voice (`src/hear/sung-notes.js`), which the site follows anyway to keep the singing off the piano sheet. Against the notes that two people wrote down for one singer without a band, 91 and 86 of 100 fit within a tenth of a second; the two people fit each other in 89. Taken out of a mix with a piano, 96 of 100 notes are the same as from the voice alone, 84 without a graphics chip.

**Learn this piece** helps to practise a sheet (`src/practice`, `src/ui/practice.js`). The piece is cut into parts of 2, 4 or 8 bars, and a way leads through each: the right hand alone, the left hand alone, both slowly, both faster, and then together with the part before; *Got it* goes on. The notes fall onto the keys, so that they are seen before they are needed, with the bar that is counted in. A part is played round after round, with the left hand, the right or both, from 40 to 100% of the speed and a little faster each round if wanted, and one can hear what one plays, only the other hand, both hands or only the beat. *Key by key* shows the next keys and waits for them. *Listen to me* hears through the microphone which keys are pressed, on any piano and in every browser: the pocket ear listens to the last 1.6 s whenever something was struck (`src/practice/key-ear.js`), and `src/practice/by-ear.js` judges it; the sound does not leave the device. In a test with 20 performances on five sampled pianos it heard 96% of the chords, about half a second after they were struck, and did not go on at any of 74 wrong ones. A digital piano that is connected by MIDI tells it at once (in Chrome, Edge and Firefox; Safari cannot do this), and without either a button goes on. What somebody can play already is ticked off and kept in the browser.

**Clear sound** makes a recording better that is noisy, muffled or too quiet (`src/clear`). It takes steady noise and clicks away, evens out a boomy or dull tone, brings a singer forward who is hard to hear, and makes it as loud as other music. An MP3 comes back as an MP3; a video (MP4 or MOV) comes back with exactly the same picture and the new sound. *Before* and *After* can be compared while it plays, and with a singer there is a slider from only the piano to only the voice. Like everything else it runs in the browser. It cannot bring back what the recording never caught, and strong echo stays. *Transcribe* uses the same step by itself: when there is noise in a recording, the quick ear hears it without the noise, and a judge that was taught with noisy recordings decides which notes were played. The sheet says so.

The **Chords** tab is a row of chords, tapped together, typed or taken from a song (the one that is open, or one of *My sheets*), with one keyboard. For the chosen chord it shows one of three things: voicings (`src/music/voicing-book.js`), where the chord often goes, and passing chords to the next one (`src/music/chord-ideas.js`). A tap plays an idea, *Add* takes it. Where nobody chose a voicing, the hand goes the short way from the chord before. In a song, the passing chords that go with the tune come first. Where chords go in pop is counted in the 909 songs of POP909 (`scripts/count-chord-moves.mjs`); the moves of jazz and the passing chords are rules. The row can be played, taken back and sent to the band.

When somebody sings, only the piano is written. The voice, the bass and the drums are taken out of the recording and the full piano model listens a second time. Both rounds decide together: for every possible note each says how sure it is, and the round without the singer counts more. A note must also be heard in that round by itself, or it may be a rest of the singing; only in very fast passages, where the rounds miss more than they make up, that is not asked, unless some singing is still heard there. A doubtful note that is an overtone of a much surer one goes as well. On ten pop songs with a singer 46 of 1460 notes are missing and 52 are too many in the end (tested only). At the end the site follows the pitch of the voice through the song (`src/hear/tune-line.js`) and takes out the notes that are on it, on every device. A note that the piano plays together with the singer stays only where both rounds are very sure of it; on a phone that cannot run the full model it goes, too. On a graphics chip Demucs takes the voice out. In a test with twelve concert recordings and real singers, 149 of 2977 notes are missing and 31 are too many in the end. Without a graphics chip, or when that network is too much for a device, smaller networks (Spleeter) do it, not as well. Older phones, which cannot run the full model, listen twice as well, first without the voice, then without the band, and both rounds decide together. That brings them from 76 to 90 of 100 in a test with ten pop songs. The networks for this (44 MB with a graphics chip, 20 MB on older phones) are loaded only when somebody sings.

Each hand's rhythm is read by itself, from eighths to thirty-seconds, with triplets, fast triplets and two against three; a quick slide into a note is written as small notes. On 229 recordings of concert pianists whose printed music is known, 90 of 100 notes stand where they are printed once the beat is right (tested only, never learned from).

The barlines follow a player who speeds up or slows down, in 4/4 or 3/4, or in 12/8 and 9/8 where a song goes in triplets nearly all the time. Where the beat network is not sure, more tempos are tried, and the site takes the beats along which the notes are easiest to write (`src/analysis/clear-beat.js`). On 160 of those recordings, with all that the site does, 84 of 100 steps from note to note are written right; without it 75. Where a doubt remains, the page says so and offers to tap the beat. A recording made to a click is noticed as well: all its strikes lie on one even grid, which nobody plays by chance. When a drummer is in it, the snare tells which lines of that grid are the beats 2 and 4, also where the long chords fall between the beats. Very free playing (rubato) stays hard: treat the barlines there as approximate, or tap the beat yourself.

## How to use it: paste a link

1. Open the site in Chrome or Edge on a computer. Go to the **Transcribe** tab.
2. Paste the link to the recording (for example a YouTube video) and press the button.
3. The video opens in a **new tab**. Start it playing there.
4. Come back to Noctave. Chrome shows a box asking what to share. Pick the tab with your video.
5. Switch on **Also share tab audio** at the bottom of that box. Without this the site hears nothing. If you forget, the site tells you and lets you try again.
6. Chords and voicings appear a second or two behind the music. Press **Stop** when you are done and the score is written.

### On a phone (also Safari and Firefox)

These browsers cannot share a tab's sound, so the site listens through the microphone instead.

1. Press **Paste** (or, with the site on your Android home screen, share a video to **Noctave** from the YouTube app).
2. Press **Listen** and allow the microphone.
3. A YouTube video plays inside the page: turn the sound up and take out headphones. Play other videos on another device next to the phone. With an empty link box you can also just play your piano.
4. Press **Stop** when the song ends.

A microphone hears the room too, so uploading a file or using a computer gives a cleaner sheet.

## How to use it: upload a file

Choose an audio or video file (MP3, WAV, MP4 and similar). This works in any modern browser, including Safari, Firefox and phones. Long files show a progress percentage.

## Make your chords jazzier

Go to **Jazzier** and choose a song from the list, or press **Change chords** and type your own, such as `C Am F G`. You get a jazzier version of each chord (`Cmaj9 Am9 Fmaj9 G13`) that still does the same job in the key. The chords of a song also go with its tune: over a long C there is no `Cmaj9`, whose B would rub against it, but `C69`.

- **How jazzy?** Smooth adds 7ths, Jazzy adds 9ths and 13ths, Spicy adds altered notes.
- **Add passing chords** puts a dominant chord in front of chords that have none. One you don't want can be left out.
- **Play jazzier** and **Play original** let you compare. Press a chord to see its notes and pick another version.
- A song plays **With the tune**: the melody over the new chords, and a red ball shows it on the keys. Switch it off to hear the chords alone. **Play with a band** takes the melody along.
- After transcribing a song, **Tools**, then **Make these chords jazzier** opens the song here.

## Arrange for a band

Go to **Band** and choose a song from the list, or press **Change chords** and type them with `|` between the bars, such as `Dm9 | G13 | Cmaj9 A7b9`. A small jazz band plays them: trumpet, saxophone, strings, piano, bass and drums.

- Pick a style (swing, bossa nova, ballad, jazz waltz) and a tempo. **Try another version** writes new parts.
- Each player is a key that goes down when it plays. Switch your own instrument off and play along. Press a bar to start there.
- Give the score a name, and download it as PDF, as MusicXML, or as MIDI with a track for each player.
- After transcribing a song, **Tools**, then **Arrange it for a band** brings its chords and its melody here; from **Jazzier**, use **Play with a band**.

## Tiếng Việt

The **Tiếng Việt** button at the top shows the whole site in Vietnamese. The translation is part of the site (`src/i18n-vi.js`), not a translation service.

## How it listens

A piano transcription model (Transkun, about 27 MB, loaded once) finds the notes. It runs on the graphics chip: on computers, and on phones with WebGPU (iPhones from iOS 26 on, newer Android phones). Without one it runs on the processor and takes a few minutes; there up to three workers share a song on a computer, and `src/hear/kernels.wasm` (built from `scripts/kernels.c` by `scripts/build-kernels.sh`) does the steps that TensorFlow.js does slowly. On phones the first sheet comes from two smaller models and is replaced when the exact one is ready. Where the exact model is too slow or cannot run, the two smaller ones do it alone: Basic Pitch, which knows any instrument, and the "pocket ear" (Onsets and Frames, 11 MB), which knows the piano. A small network, the judge, decides note by note which of them is right, and the chords are read from both. When a singer was taken out of the recording, a second network that learned from such leftovers decides with it. If the recording is not a piano, the exact model leaves it to these two. A small neural network then reads the chords from the notes, and the tempo is chosen so that the chords and the bass make sense in bars.

## What you get

- Live chord names and voicings: shell (1-3-7 / 1-7-3), rootless A and B, drop-2 (close position for triads and dim7), and quartal where it fits.
- A piano score of what was played: every note that was heard, shared between the hands as a player would, with nothing added. The hands meet around middle C by default, and you can move that point.
- It is written like printed music: loudness marks (p, mf, f) from how hard the keys were struck, "con Ped." where the pedal was used, "8va" and other clefs where notes would need many ledger lines.
- The arrangement is checked twice: it is played back and compared with the recording section by section, and anything that still does not match is marked.
- **Play** above the sheet plays what is written on a recorded concert grand, as hard as the keys were struck and with the pedal of the recording: while it is down, the other strings ring along. Switch to **As played** and you hear every note the site heard, exactly when and how it was played, on a piano whose tone is brought close to the one in the recording, or to **Recording** for the original. All three stay at the same place, so you can judge how close the sheet is. Tap a bar to start there.
- **Full or easy:** *Easy* writes the tune alone in the right hand, without notes that come too fast, and under it each chord as one hand can hold it. The player, the PDF and the other files follow the version that is shown.
- **Another key:** *Key* moves the whole song, for a singer or for fewer flats: the sheet, the chord names, the voicings, the band score and the files. **As played** sounds in the new key as well; only the recording stays in its own.
- **Fix the barlines** (in **Tools**): if beat 1 is in the wrong place, tap the bar where it goes wrong and move the barlines a beat earlier or later from there on. The notes stay as they are.
- **Tap the beat** (in **Tools**): where the beat itself is wrong, press Start and tap along with the recording on every beat, from a beat 1 on: the whole song, or only the part that is wrong. A finger that is late or uneven does no harm: the beat goes to the notes that were meant (`src/analysis/tapped.js`). The sheet is written again with your beat.
- Where the player waits or hurries, the barlines follow, and where they clearly slow down the sheet says "rit.". If the song moves to another key, the sheet gets a new key signature.
- **½×** and **2×** beside the tempo: many songs can be counted slow or fast. If the notes look too short or too long, one tap writes the sheet the other way.
- Give the sheet a name, and download it as PDF, MusicXML or MIDI, or print it. **MIDI as played** is the performance itself: every note at its own time and as hard as it was struck, with the pedal.

## What the "?" means

Some chords carry a **?**. It means the app checked that section against the recording a second time and the chord still did not match well enough. The chord may be right, but check it by ear. Notes are also shaded by how confident the detection was.

If nothing is heard (a quiet intro, or the wrong tab shared) the site says "No notes heard yet".

## Ear training

Nine levels, all open from the start:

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

## My sheets

Every sheet you make is kept by itself. The list is under the upload button: tap a sheet to open it, on any phone or computer where you are logged in. It opens as you left it, with its name and the barlines you moved. You can play it, change its tempo and download it. Only the recording is not kept, so there is nothing to compare it with.

- The same recording again does not make a second entry, and opening a sheet costs no song.
- **Edit** shows the buttons that delete a sheet, everywhere.
- Sheets that were opened on a device are there without internet, too.

## Free songs, and more

Four songs are free. To make a sheet you log in with Google or any mail address. The same recording again costs nothing, and Jazzier, Band and Ear training are free without an account.

After that you can buy songs, when they are for sale: press the round button with your letter, then **Buy songs**. Scan the QR code with any bank app in Vietnam and leave the message as it is. The songs arrive by themselves.

## Privacy

Everything runs in your browser. Your audio and files are never uploaded anywhere. Ear-training progress, the language you chose and the piano model are stored only in your own browser. Your account keeps your mail address, your sheets, how many songs you made and bought, and a mark of the device and its network.

## For developers

Plain ES modules, no build step, no backend. Node 20 or newer.

    npm test                    # unit tests
    npm run e2e                 # browser test (Playwright Chromium), all parts
    node test/e2e/smoke.mjs band # one part of it
    node scripts/vendor.mjs     # refresh the vendored libraries
    python3 -m http.server      # then open http://localhost:8000

Folder map:

- `index.html`, `styles.css`: the page
- `src/hear`: the piano model: features, network, decoding, worker, live listening
- `src/music`: the chord network, chord naming, key, progressions, voicings, jazzier chords
- `src/band`: the band's parts, score, sounds and player
- `src/analysis`: note clean-up, the beat network, tempo and barlines, rhythm grid, chord spans, chroma
- `src/arrange`: arrangement, the network that shares the notes between the hands, and the check-twice verification
- `src/export`: notation layout, MusicXML, MIDI, PDF
- `src/audio`, `src/input`: note detection, piano sound (`concert.js` works it out ahead of time, in a worker), tab capture and file loading
- `src/ear`: ear-training drills and progress
- `src/library`: "My sheets", on the device and in the account
- `src/ui`: on-screen keyboard, score, tab wiring
- `scripts/preload.mjs`: writes into `index.html` which files the page needs to begin, so that a browser asks for all of them at once. Run it after adding an import; a test tells when it is due
- `src/i18n.js`, `src/i18n-vi.js`: Vietnamese; every new text on the page needs a line there (a test checks it)
- `src/account/`: who may make a sheet: the login and the free songs, off until [it is set up](docs/login-setup.md); the server's side is `firebase/firestore.rules`
- `server/`: the small server at Cloudflare that hears from SePay that a payment came; [how to sell songs](docs/selling.md)
- `vendor/`: libraries and the lighter note model, copied in by `scripts/vendor.mjs`; the piano model, converted by `scripts/convert-ear.py`; the pocket ear, packed by `scripts/pack-pocket-ear.mjs`; the networks that take a voice and a band out, packed by `scripts/pack-parts-model.mjs` (for a graphics chip) and `scripts/pack-voice-model.mjs` (for a processor); the letters in PDF files, made by `scripts/make-pdf-fonts.py`; single notes for the band
- `test/`: unit tests and `test/e2e/smoke.mjs`
- `docs/`: design spec

Made by Liber.

Credits: [Transkun](https://github.com/Yujia-Yan/Transkun) by Yujia Yan (MIT), [Basic Pitch](https://github.com/spotify/basic-pitch-ts) by Spotify (Apache 2.0), [Onsets and Frames](https://github.com/magenta/magenta-js) by Google Magenta (Apache 2.0; weights repacked by `scripts/pack-pocket-ear.mjs`), [Demucs](https://github.com/facebookresearch/demucs) by Meta (MIT; Hybrid Transformer Demucs, converted by `scripts/convert-demucs.py` and `scripts/pack-parts-model.mjs`), [Spleeter](https://github.com/deezer/spleeter) by Deezer (MIT; one network of "2 stems" and the four of "4 stems", repacked by `scripts/pack-voice-model.mjs`), [TensorFlow.js](https://www.tensorflow.org/js) (Apache 2.0), [OpenSheetMusicDisplay](https://opensheetmusicdisplay.org/) (BSD 3-Clause), [Firebase](https://github.com/firebase/firebase-js-sdk) (Apache 2.0), [uqr](https://github.com/unjs/uqr) (MIT) for the QR codes, [Liberation Serif](https://github.com/liberationfonts) (SIL OFL 1.1, cut down for the PDF files, see `vendor/pdf-fonts/LICENSE.md`), the FluidR3 soundfont by Frank Wen and the Salamander Grand Piano by Alexander Holm (CC BY 3.0, see `vendor/band/LICENSE.md` and `vendor/piano/LICENSE.md`), and the [POP909](https://github.com/music-x-lab/POP909-Dataset) dataset (MIT) used in training the chord network, the hands network and the judge and in finding the tempo and the bars, the [OpenScore Lieder Corpus](https://github.com/OpenScore/Lieder) (CC0) used in training the hands network and the judge, and the pianos of the [Versilian Community Sample Library](https://github.com/sgossner/VCSL) (CC0), on which the judge learned to hear and which showed how the strings of a grand ring along while the pedal is down, and speech from [LibriSpeech](https://www.openslr.org/12) (CC BY 4.0), from which the judge learned what a voice leaves behind. The fonts are [Anybody](https://github.com/Etcetera-Type-Co/Anybody) and [Be Vietnam Pro](https://github.com/bettergui/BeVietnamPro) (SIL Open Font License). Clear sound writes its files with the encoders of [Mediabunny](https://github.com/Vanilagy/mediabunny) by Vanilagy (MPL 2.0), which contain parts of [FFmpeg](https://ffmpeg.org) (AAC, LGPL 2.1) and [LAME](https://lame.sourceforge.io) (MP3, LGPL 2.1); the licences are in `vendor/encoders`.

Pushing to `main` runs the tests and deploys the site files (`index.html`, `styles.css`, `manifest.webmanifest`, `icons/`, `src/`, `vendor/`) to GitHub Pages via `.github/workflows/pages.yml`. Pull requests run the tests only. The site goes live from `main`, and the repository's Pages source (Settings, Pages, Build and deployment) must be set to "GitHub Actions".
