---
tags: [noctave, design]
---

# Design

The style itself stands in [[Wishes#The look]] and comes first. This note says which tools help, and what was tried.

## Tools

They lie in `.claude/skills`; nothing of them is part of the site.

| Tool | Use it for | Mind |
|---|---|---|
| `hallmark` | new pages that must not look generated ("anti algorithm" was the owner's word for it) | its Floor and `references/craft.md` hold, its themes and questions do not: Noctave has its look |
| `ui-ux-pro-max` | checking a page, `--domain ux`, one question at a time | not `--design-system` |
| `gsap-*` | a movement with several steps | not in the site yet; take it in through `scripts/vendor.mjs` (28 KB packed) with the first movement that CSS and `src/ui/motion.js` cannot do well |
| `react-bits` | one idea at a time, written again small in plain JS and CSS | Noctave has no React; its licence forbids passing the parts on. The list is `public/llms.txt`, the code `public/r/NAME-JS-CSS.json` in its repository |

- Check a finished page: `node .claude/skills/hallmark/scripts/sloplint.mjs FILE --render`. For the pictures it needs `puppeteer-core` in a folder of its own (`HALLMARK_PUPPETEER`) and `CHROME_PATH`; it found an invisible focus ring that no eye had seen.
- Movement to the music runs on the sound's own clock, never on a timeline of its own.

## Dropped

- **21st.dev**: needs a key and builds React; the owner said to discard it.
- **Lenis** (smooth wheel scrolling): gets in the way of pages that scroll along with the music. Only for a page without a player.

## The demo page

December 2026, a page of its own among the owner's artifacts on claude.ai. It was the draft of the look that the site has since 31 December 2026; [[#Four materials]] is now the rule for both.

- One idea carries it: a brass string divides the engraved sheet from the wave of the recording, moves with the music, can be dragged and swings with every note. Everything else is quiet.
- The other parts can be tried, not only read: key and easy version, richer chords, a tune that waits for the finger, a chord to recognise.
- Measured on a phone slowed down four times: 60 pictures a second while the music plays. The recording must be unpacked before the first press (doing it at the press held the page for 0.4 seconds), and in small bites with a pause after each: in one piece it stopped whatever was moving for 90 ms.
- Notes in an engraved sheet can light up one by one when the drawing keeps the key of each note (bar, beat, staff, voice) on its element.

### Four materials

The second version, after "improve the colour and design language". The first one had six bands in six colours, and two whites that fought each other.

| What it is | What it is made of |
|---|---|
| the page | one black lacquer, `#08070b`, from top to bottom |
| what is pressed | a key: ebony for buttons, ivory for the chosen one, a front edge that goes away under the finger; gold for the one main button |
| what is written | a sheet of paper that stands on a ledge |
| the inside | felt, `#671029`: behind the menu, as the cloth over the keys at the end, as the thin line over every keyboard. Nowhere else |

- On the site the tokens stand at the top of `styles.css` (`--lacquer` and the others), for both themes: the light one is a white grand, where ebony marks what is chosen. A `.ledge` lies under every sheet.
- Answers to choose from are keys as well: the right one goes down and turns blue.
- Text on every material is at least 7 to 1 in contrast.

### The menu as a lid

On the site it opens from the name at the top left (`src/ui/lid.js`); on a computer the names stay in sight at the top, on phones and tablets the menu is the way around. Only Transcribe and Clear sound stand side by side under the header there (`.pair`, since 2 January 2027; the owner: "make it its own tab"): two keys, the open page is the ivory one. They go away when a song is open. It makes no sound there: only the strings are seen to ring.

- A lacquer edge is drawn over the page. What lies behind it moves the other way by four fifths, so it seems to have been there all along; each string begins to ring when the edge passes it.
- ==Only `transform` and `opacity`, given to the browser as finished movements (`element.animate`).== Then the movement goes on whatever the page is busy with. A timeline in script had to wait for the page.
- Start two pictures after `showModal()`, start the sound when the lid is down, and never lock the page with `overflow: hidden`: that lays the whole page out again. Hold back `wheel` and `touchmove` instead.
- A second press turns it round from where it is: read the place, begin the new movement there, cancel the old one.
- A link jumps the page while it is still covered, then the lid goes up.
- Measured on a phone slowed down four times. Longest wait between two pictures, from the press to the end: opening 83 to 100 ms before, 50 to 67 ms now; closing 67 to 117 ms before, 50 ms now. What is left lies before the lid starts; while it moves no picture is lost (17 ms). On the site, same slow phone: 50 ms the first time, then 17 ms. Not tried on a real phone yet.
- The name in the lid stands exactly where the name on the page stands, so it seems to stay while the lid comes down. A small pin sits on the string of the page one is on.
- ==The button must look like a button.== At first the name only had a small arrow; the user saw a picture of the open menu and could not find it on the site. Now the name is a key of the same felt with three strings on it, and in the lid it melts into the felt.
- The header has little room on phones: measured on one line from 320 px, in both languages. Vietnamese needs more room, so the logo goes first (under 460 px, English under 410 px), at the very smallest also the strings.

## The keys below

On phones and tablets the lower edge is a row of real keys. The user asked for it on 31 December: "if everything is in menu then you should remove these section and replace with something you think is cool". Before, the five names of the pages lay there.

- **It is played:** two octaves from C3 on a phone, three or four on a tablet, every white key at least 21 px wide. A finger that slides plays a run.
- **It says the chord:** three or more different keys, together or within 1.5 s of each other, and only if every key belongs to the chord (`chordOf` in `src/music/chords.js`; only the 5th may be missing). No name is better than a wrong one. A run is no chord.
- **It shows what sounds:** the song while it plays, and everything that goes through `piano` (`piano.onStrike`). If a note lies outside, the row steps back until all 88 keys are in sight, and comes near again 3.5 s after the last one. That is one `transform` on one element, nothing is built anew.
- **It must not tell** in ear training: `initKeysBelow` gets a function that says when what sounds is a question.
- While a song plays, the big piano no longer comes up over the player on phones: the keys below show the same, and the sheet has 3.4rem more room.
- In learning and tapping it is gone, as the names were.
- On a phone held sideways with a song open it is gone too, and the player is one row: before, the sheet had no room at all.

## The Band page

In the same order as the Chords page since 31 December 2026: what it is about, then what one does, then the rest.

- **Seen at once on a phone:** song, style, Play, tempo, the six players and the first eight bars. Before, Play was 467 px down and the page 1640 px long; now 249 and 1217 (430 px wide).
- **Chords come from a list of songs**, the open one and My sheets, as on the Chords page. Typing is behind *Change chords*, because most people come with a song. It opens by itself when a chord cannot be read.
- **The six players are six keys:** ivory plays, ebony is silent. A key goes down with the notes of its player and its lamp lights, blue for the winds and strings, violet for piano, bass and drums. So one sees who plays, and which one to switch off to play along.
- The switch in a key is as large as the key, only unseen: a finger, a screen reader and a test all meet the real checkbox.
- **Play and the players stay in sight** in a long song (sticky, only if the window is at least 34rem high); the bar that sounds is brought between them and the keys below.
- Tempo goes in steps of 5, to round numbers; the number itself can still be typed.
- Loudness and the score are folded away. The files are not: "wheres my download midi" was asked once already.
- A sheet that is kept in another key is played in that key here and on the Chords page (`by` beside `arr` in the library). Before 31 December both took the key of the recording.

## The Jazzier page

The last page with the old order (typing first, the result far below); since 31 December 2026 like Chords and Band.

- **Seen at once on a phone:** song, how jazzy, both Play buttons, the chosen chord on the keys, its other choices and the first chords. Before, Play was 525 px down and the page 1598 px long; now 301 and 983 (430 px wide).
- **One keyboard instead of a pair of cards.** *From* and *to* are in the list; the original is the first of the choices, so one tap compares them. New notes are gold.
- **A chord is always chosen,** and while the row plays the choice follows it. After *Stop* one can change the chord that was just heard. After the end the choice is back where it was.
- More than 8 chords play from the chosen one on; a short loop always from the start.
- The list is never split: details used to open inside it and pushed the rest away.
- **The chords of a song go with its tune.** Until then nobody looked at it. Measured on 152 pop songs (POP909, 17,909 chords): a new note lay a half step beside a note the tune holds in 8, 16 and 21 of 100 chords (Smooth, Jazzy, Spicy), and so did 18 of 100 passing chords. Now 0; 97 of 100 chords still get jazzier at Jazzy (before 98). "Holds" = at least a fifth of the time of the chord. A choice that rubs can still be taken: it stands last and says so.
- The list of songs of all three pages is one piece of code: `src/ui/songs.js`.
- **The chords are heard with the tune** (since January 2027, `src/music/with-tune.js`). Only with both together can one judge a new chord. The switch *With the tune* stands beside the name of the chord, and its felt-red ball is the same that goes over the keys; the chord keeps its colours, so chord and tune are never mixed up. Typed chords have no tune and no switch.
- **The hands stay under the tune.** Measured on 152 pop songs (14,515 chords, Jazzy, with passing chords): a note of the right hand lay on or over the tune in 76.9 of 100 chords and a half step beside it in 18.4; now 9.7 and 1.7. The price: in 7.6 of 100 a colour note is left out, in 6.4 the right hand has fewer than three notes. A low tune is played an octave higher (73 of the 152 songs), all of it, never a part. Lifting more songs (103) gained only 0.9 of 100: not worth hearing the song in another octave.
- A tapped chord plays its own stretch of the song, at most 4 seconds. The whole song begins with its upbeat.
- **The band gets the song, not only the chords:** the new chords at their places, the melody and the bars. Edited chords are a new row and lose the tune.

## Learning: notes that fall

- The owner's report (31 December 2026): "wrong key placement". The notes were 15 px for each white key, the keyboard as wide as the screen: from 27 white keys on they went apart, up to 126 px in a piece of five octaves.
- Now both lie in one column (`.tx-learn-keys`, a grid), so they cannot differ. Never give one of them a width of its own.
- `keysFor` (`src/practice/fall.js`) chooses the keys: whole octaves where a key gets 24 px, on a phone only from the C or F below to the E or B above. A part from A2 to C5 has 21 white keys instead of 29. It scrolls only below 11 px for each key.
- Lanes above the black keys, and names on the notes wherever they fit.
- A pressed button is ivory (ebony in light mode): never give its words a colour of their own. "Listening" was light blue on ivory.
- Test: `falling`.

## The Clear sound page

- One button first, then one picture, *Play* beside *Before / After*, and the gold download: all in sight on a phone without scrolling. What was done is said in words under it; the sliders come after that.
- The picture is the sound itself: the piano above the line in blue, a singer below it in red (`--voice`). *Before* is grey and as loud as it was, and each column grows out of it into *After*.
- Before a file is chosen, the empty space under the button shows what the page does: *Hear the difference*, a piano next to a fan, for one tap. It begins with *Before* and turns to *After* by itself after 5 s; a hand on the switch keeps it. Both sides of `vendor/example/clear.mp3` are real: the right one is what this page made of the left one. The drawing is in the page already (`src/ui/clear-example.js`), the sound loads with the tap. Picture and turning are shared with the result (`src/ui/wave.js`).
- Six names do not fit beside the header's buttons under 72rem: there the menu has them all.

