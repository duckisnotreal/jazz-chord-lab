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

December 2026, a page of its own among the owner's artifacts on claude.ai. ==The site has not changed.== The question to the owner is open: should the real site look like this? See [[Open]].

- One idea carries it: a brass string divides the engraved sheet from the wave of the recording, moves with the music, can be dragged and swings with every note. Everything else is quiet.
- The menu opens like a piano lid, six strings that sound. The other parts can be tried, not only read: key and easy version, richer chords, a tune that waits for the finger, a chord to recognise.
- Measured on a phone slowed down four times: 60 pictures a second while the music plays; the lid drops one or two pictures when it opens. The recording must be unpacked before the first press: doing it at the press held the page for 0.4 seconds.
- Notes in an engraved sheet can light up one by one when the drawing keeps the key of each note (bar, beat, staff, voice) on its element.
