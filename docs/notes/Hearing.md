---
tags: [noctave, hearing]
---

# Hearing

- **Exact version:** Transkun, on the graphics chip or, slower, on the processor (`hear.js`, `network.js`, `decode.js`).
- **Good version:** Basic Pitch, corrected by a small piano model and a judge (`pocket.js`, `judge.js`), where the exact one cannot run.
- **With a singer:** the voice, bass and drums are taken out (`parts.js`), the exact model listens a second time, and both rounds decide together (`settleTwice`). Then what follows the pitch of the singer goes (`withoutTune`), except what both rounds are very sure of: `sure − 4 × (share of the note on the singer's pitch) > 2`.
- **With a singer, good version:** two rounds as well: the recording without the singer, then the piano alone. `both.js` weighs every strike that either of them thinks possible: one small network (146 facts: both rounds, the quick ear, the singer's pitch, the keys around it) for both rounds, one for the first round alone, which is the first sheet. Then 5 log-odds are taken off where the strike is on the pitch of the singer. See [[#A singer over the piano, good version]].

## How good it is

100 is perfect. Tested only, never learned from.

| Recordings | Exact |
|---|---|
| piano alone, clean, or by phone or in a room | 97 to 99 |
| ten pop songs with a singer | 96.7 (46 missed, 52 wrong of 1460) |
| twelve concert recordings with real singers, 25 s of each | 96.9 (149 missed, 31 wrong of 2977) |

Weakest: very fast piano with a singer, 122 notes missed in the fastest piece (20 notes a second).

## Tried, and what came of it

- **Both rounds must hear a note**, up to 10 notes a second: 44 wrong notes fewer in pop, kept. In faster passages it lost 30 real ones, so not there.
- **A rule against ghosts an octave above a note:** looked good, but the ghosts came from one sampled piano. On a Steinway it removed more real notes than ghosts. Dropped. On concert grands there was no ghost in 224 octaves.
- **Bringing back what the piano plays together with the singer** (1 January 2027): `withoutTune` took out 124 real piano notes for 27 sung ones. Both rounds are much surer of the real ones (4.8 against 2). With the rule above 67 real ones came back and not one sung one, chosen on half of the pieces, the same on the other half. Softer rules bring back up to 105, with 5 to 10 sung ones: not worth it, the owner wants no voice in the sheet. In the owner's own song 8 notes came back in two minutes, all of them inside chords.
- **Overtones taken for notes** (1 January 2027): 58 of the 73 wrong notes in the pop songs were an octave, a twelfth or two octaves above a note that is played. `withoutOvertones` takes one out when it is doubtful (`sure` under 1.5) and the low one is surer by 4. Chosen on half of the pieces (9 wrong and 6 right ones gone), on the other half 10 wrong ones and no right one. Asking for less certainty (under 3) takes out 28 wrong, but 19 right ones, too. In the concert pieces wrong notes are rarely overtones: 25 of 43 fit no kind.
- It is not the old rule against ghosts: that one worked without `sure`. This one helps on four of the five sampled pianos of the pop songs and is even on the Steinway (1 wrong, 1 right); on the real grands it takes out 3 notes (2 wrong). In the owner's song 6 of 520.
- **Short thumps in the bass** (1 January 2027): of 26 bass notes that only the first round gave, 15 were wrong. 13 of those are shorter than 0.2 s and not there at all when the singer is taken out: consonants, or a low voice. They go now, with one real note.
- **What is still missed in the concert pieces:** 149 notes; 36 were on the singer's pitch and not sure enough, 35 the model does not hear in the piano alone either, 77 are covered by the singer, half of them in every round.
- **Cleaning a noisy recording before listening** (1 January 2027; noise, echo and a dull or boomy sound added to eight recordings, noise 8 to 30 dB under the music): the exact version hardly minds noise. Piano alone: 39 missed and 9 wrong of 1854, cleaned 37 and 4. With a singer: 110 missed and 12 wrong of 1463, cleaned 103 and 12. Not worth half a minute more for everybody; the singer costs far more notes than the noise. So the exact version takes the recording as it is. The good version is another matter, see the next point.
- **Noisy recordings and the good version** (2 January 2027; the owner: the hearing is bad with background noise, which was true on phones). Six concert pieces of 30 s, 1,608 notes, under rumble, hiss, a fan, a street and people talking, 6 to 12 dB under the music. ==Cleaning the sound for both small ears makes it worse, cleaning it only for the quick ear makes it better:== the pocket ear hears more in the noise than in what the cleaner leaves. The judge had never learned from noise, so there is a second one for noisy recordings (`noisy` in `judge.json`), taught on 170 noisy versions of the free teaching pieces. `withoutRoom` in `src/clear/parts.js` decides in one second whether there is noise (the limit of Clear sound, −43 dB); a clean recording is listened to as before.

| | missed / wrong before | now |
|---|---|---|
| clean | 122 / 54 | 122 / 51 |
| phone microphone, 12 dB | 142 / 90 | 147 / 78 |
| phone microphone, 6 dB | 213 / 226 | 262 / 142 |
| hiss, 6 dB | 144 / 94 | 154 / 73 |
| fan, 6 dB | 257 / 209 | 287 / 103 |
| street, 6 dB | 256 / 340 | 328 / 116 |
| people talking, 12 dB | 180 / 398 | 195 / 251 |

- It trades some missed notes for many fewer invented ones; a milder limit than 0.4 was worse in sum on every kind but the street, where it is even. Other random starts and weights gave the same.
- The exact version must keep the recording as it is, measured on the same pieces (missed / wrong): people talking at 12 dB 47 / 26 as it is, 51 / 25 cleaned; a street at 6 dB 97 / 22 as it is, ==336 / 69 cleaned==.
- **Teaching the pocket ear itself to hear in noise:** tried for a day, dropped (2 January 2027). 320 free pieces with rooms, microphones and seven noises. A first lesson from its own answers on the clean sound made clean concert recordings worse. A second one with the true notes, other piano tones and a pull back to the old weights gave a better ear by itself: missed on a street 511 → 413, noisy phone 411 → 353, clean 182 → 183, with a few more wrong notes. ==Together with the quick ear and the judge next to nothing of it is left:== over the seven kinds 2,217 mistakes in place of 2,248, the street worse, and that was the best of eight settings chosen on the test pieces. Not worth another 11 MB for a phone. A judge must be taught on pieces its ear has never heard: taught on the ear's own lessons it trusts the ear too much.
- **A singer and noise, good version, first round** (eight pieces of 20 s, 1,445 notes): 288 missed, 474 wrong. Taking the noise away before or after the singer: 287 / 498 and 291 / 453, no real difference, so it stays as it is. Without noise it is hardly better (three pieces, 470 notes: 71 / 180): there the singer is the problem, not the noise. The further rounds of `cleanUp` were not measured.
- **The good version listening twice:** nothing for a piano alone, a little with a singer, for twice the time. Dropped.
- **A second judge for the good version, taught with singers taken out:** kept, a little better. It deleted bass notes and hurt fast passages, so it has no say there.
- **A sliver of sound before the first beat** got a chord name of its own. Fixed in `readChords`.

> [!warning] Licences
> ASAP and MAESTRO are for testing only, never for training, and nothing of them goes into the project. Free to learn from: POP909 (MIT), OpenScore Lieder and VCSL (CC0), Salamander (CC BY), vocadito and LibriSpeech (CC BY).

## A singer over the piano, good version

22 pieces (ten pop songs, twelve concert recordings) under real singers, 4,437 notes; no piece or singer of the lesson is in them:

| | missed / wrong before | now | wrong on the singer's pitch |
|---|---|---|---|
| first sheet | 554 / 946 | 736 / 496 | 52, now 7 |
| finished sheet | 785 / 454 | 722 / 389 | 41, now 7 |
| finished, pop songs only (1,460) | 101 / 176 | 67 / 175 | |

- The lesson: 340 free pieces of 25 s with synthesized and real singers (vocadito, LibriSpeech), heard by both rounds as the site does it. 70 pieces gave less, 170 nearly as much as 340; four networks together gave nothing.
- The network alone let **more** of the singing through (81 notes): always count the wrong notes on the singer's pitch by themselves. Taking off 3 log-odds left 12 of them (723 / 359), 5 left 3. The owner wants no singing on the sheet, so it is 5. In the owner's own song 24 of 737 notes are on the singer's pitch, and the exact model hears 22 of these as well.
- **The bass:** the network alone lost it (112 of 481 notes below C3 missed, before 70), and a chord without its bass gets another name: Dm9 G13 Cmaj9 of the test song became Dm13/F G6/B Fmaj7. The numbers of all notes looked fine. So below C3 half a log-odds is added, and the lowest note under three or more keys struck with it stays where the rounds heard it. Costs: 31 missed fewer, 41 wrong more, four of them on the singer's pitch.
- The doubt and the limit were chosen on these same 22 pieces; both halves of them agree.
- The limit for this phone version is what it hears in the piano without a singer: 214 missed, 112 wrong of the 2,977 concert notes.
- If a piano alone were taken for a singer's song: 271 / 74 in place of 214 / 112. In the tests that never happened.
- **The bench counts strikes, not sheets.** `both.js` first dropped the frame `t` of each strike, so every length was NaN and the chord row stayed empty. All numbers above were right all the same; only the browser test (`singing`) saw it. `test/both.test.js` now goes from the sound to the finished notes.
- Dropped: all four networks that take the band out for the second round (no gain, slower), the original recording as a third round (no gain), a simple rule with the mean of both rounds (674 / 520).
- An earlier note said "many wrong notes in its first round". That was the round before the singer's pitch is taken out, not the sheet.

## Clear sound

The page *Clear sound* (`#clear`, wished for on 2027-01-01) makes the recording itself better; it writes no notes. Free and without an account, like everything that is not transcribing.

The way, all at 48 kHz and in the browser (`src/clear/clear-worker.js`, a worker):

1. `noise.js`: finds the steady noise and turns it down by up to 28 dB, see *Noise* below.
2. `parts.js`: the small voice network (`vendor/voice-model`) tells the singer from the rest. A singer counts from 3 % of the time and 1.5 s on.
3. `tone.js`: how loud every half octave is, next to eight clear recordings. Only what lies outside of what those differ by is changed: +7 dB at most, −4 dB at most, nothing above 6 kHz turned down.
4. `loud.js`, `mix.js`: −14 LUFS with a limiter at −1 dB; a singer under the piano is raised by at most 4 dB. The sliders work on the finished parts, so they are heard at once.
5. `encode.js`, `mp4.js`: a video keeps its own picture, byte for byte; only the sound track is a new one. The encoders (AAC, MP3) are `vendor/encoders`.

### Noise

Written anew on 2027-01-02: "theres still background noise". The first version took 1 to 7 dB away where nobody plays, and the loudness step brought that much back. In the user's own recording the rests came out louder than they went in.

How it is found (`findNoise`), no rest needed:

1. Patches of 8 moments by 5 tones are noise where all are about equally loud. A histogram per third of an octave gives the level; towards the bass it may rise by 4 dB an octave at most, or quiet bass notes would count.
2. Where a band is *even* for a second (the mean of the logarithms close to the logarithm of the mean), its noise is simply measured. At least four even bands together say how loud the others are at that second: a phone turns its microphone up and down for all at once.
3. Where by then only noise sounds, it is measured once more, every 0.7 s. More rounds of this take music away.

Files from phones end at 13 to 16 kHz and have holes up there (`endOf`, `HOLES`). Hum of the mains is a tone that is always there.

How it is turned down (`createCleaner`, the rule is called OM-LSA): a tone that goes on over the pictures before and after is music, a single peak is not. What sounds around a moment counts only as far as the moment has some of it itself, or every knock would let noise in around it.

Measured on 12 pieces of 24 s with known noise (phone, pink, hiss, fan, hum, microphone that turns itself up; four with a singer, four without any rest), and on the user's recording:

| | first version | now |
|---|---|---|
| noise taken away in the rests | 3.8 dB | 24.1 dB |
| noise taken away while music sounds | 2.6 dB | 5.9 dB |
| music lost (mean over the bands) | 0.6 dB | 1.5 dB |
| the user's recording, rests, whole way with loudness: −41.9 dB before | −40.3 dB | −57.3 dB |

Clean recordings lose 0.00 to 0.34 dB. Six minutes take 22 s instead of 14 on the test computer, in the same memory.

### Clicks

Since 2027-01-02 (`src/clear/clicks.js`), only in recordings with the noise of a microphone (noise against music above −43 dB; recordings of a room had −19 to −37, finished songs below −49): finished songs have drums and come out exactly as before.

1. **Short ones**, before the noise step: pictures of 5 to 11 ms, 12 bands from 1 to 15 kHz. What is louder in a third of the bands than 13 to 64 ms before *and* after is a click and is turned down to what is around it. A struck key goes on afterwards, so it stays.
2. **Long ones** (a sleeve, 60 to 120 ms), after the noise step and only when the network heard no singer, because an "s" looks the same. Not where the low tones rise by 3 dB close by: there a key was struck.

Measured on the user's recording, whole way: eleven clicks 15 dB quieter (above 5 kHz), two of four sleeves 14 to 18 dB, two untouched because keys are struck there. 47 strikes: 0.0 dB at 200 to 1000 Hz, −0.25 dB at 1 to 2.5 kHz. A loud singer alone loses 3 dB or more in about 1 of 100 strong moments; with a piano next to it 1 in 1000. Six minutes take 5 s for each of the two steps.

Dropped: wider windows for the short ones (they take a "t" and "k" in 7 of 100 strong moments); doubting more in the noise step to get at the noise under the music (four variants: for 0.1 to 0.3 dB less noise the music lost as much).

**A lesson:** one number for "distance to the clean one" hid all this, and for a day these notes said that taking away more noise makes things worse. Look at the rests and at the music separately.

Measured:

- Eight clean recordings made bad on purpose (noise, a phone's tone, quiet), with the first version of the noise step: distance to the clean one 3.56 dB before, 2.71 after. Clean ones are hardly touched (0.2–1.4).
- Piano alone is never taken for a singer (8 renders and two real recordings); all mixes with a singer are found.
- A song of 5½ minutes needs at most 1.0 GB of memory (1.4 before the noise step worked in place). So at most 6 minutes on a phone, 12 on a computer.

Tried and dropped:

- Measuring where only noise sounds two or three times over, or counting more places as such: pieces without a rest lose up to 4.8 dB of music.
- **Taking away echo**: worse on every recording.
- The network for the whole "rest" and the four networks together: bass and low piano were taken for the voice, and four take 4–5 times as long.

