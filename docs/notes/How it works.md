---
tags: [noctave, code]
---

# How it works

Everything runs in the browser; the sound never leaves the device. `index.html`, `styles.css` and `src/` are the site, `vendor/` holds models and libraries.

| Folder | What it does |
|---|---|
| `src/hear` | from sound to notes, and removing singers: see [[Hearing]] |
| `src/analysis` | tempo, beats, bars, rhythm |
| `src/arrange` | hands, clean and easy versions, other keys |
| `src/music` | chords (`read-chords.js`), keys, voicings, ideas for chords |
| `src/audio` | the recorded grand, playing sheet and recording |
| `src/clear`, `src/ui/clear.js` | **Clear sound**: a recording or a video comes back clearer, see [[Hearing#Clear sound]]. `quiet.js` takes the noise away for the quick ear of Transcribe |
| `src/practice`, `src/ui/practice.js` | learning mode: parts, falling notes, key by key with a digital piano or the microphone |
| `src/band` | arranging chords for a band |
| `src/library`, `src/account` | My sheets, login (Firebase), songs left; the admin's pages are `src/ui/shop.js`, `gift.js` and `admin.js` |
| `src/ui` | the pages; `transcribe.js` is the main one |
| `server/` | Cloudflare: hands out the site and tells the database about payments |
| `firebase/` | rules of the database, `setup.sh` for the owner |

- **Themes:** both sets of colours stand at the top of `styles.css`. A canvas asks `colour()` in `src/ui/theme.js` and draws again after `onTheme`. The switch is an eclipse (`src/ui/eclipse.js`).
- **Movement:** `calm()` in `src/ui/motion.js` decides in one place.
- **Phones up to 600 px:** a finished song shows its name and then the sheet; the player stands on the keys below. Up to 62rem the lower edge is a piano to play on (`src/ui/keys-below.js`, see [[Design#The keys below]]) and the pages are only in the menu.
- **Two addresses:** Cloudflare (where people buy) and GitHub Pages; both follow `main`.
