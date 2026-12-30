# Noctave

A website that turns piano recordings into sheet music with chord names, and helps to learn the piece. Static, vanilla ES modules, no build step. The notes in `docs/notes` are an Obsidian vault; read a note only when the task needs it.

| Task | Note |
|---|---|
| anything visible, or what to do next | `docs/notes/Wishes.md`, `docs/notes/Open.md` |
| notes, singers, chords, beat | `docs/notes/Hearing.md` |
| where something is in the code | `docs/notes/How it works.md`, or `scripts/code-map.sh NAME` |
| before a pull request or publishing | `docs/notes/Testing and publishing.md` |

## Always

- Answer the owner in plain English, short, without jargon. Say what is live and what is not.
- Merging to `main` publishes the site at once. Only merge what has passed `scripts/check-all.sh login`.
- Every visible text needs its Vietnamese line in `src/i18n-vi.js` (whole sentence, once). No words in CSS `content`.
- Never commit private things: addresses, keys, bank details, recordings of the owner.
- After adding an import run `node scripts/preload.mjs`. Commit before `npm test`: one test reads `git ls-files`.
- Measure before and after a change to the hearing, on recordings that nothing was learned from.

## Design

- Noctave's own style in `docs/notes/Wishes.md` comes first. Skills only help to carry it out: `ui-ux-pro-max` to check a page (`--domain ux`, one question at a time, not `--design-system`), `gsap-*` when a movement has several steps.
- GSAP (28 KB packed) is not in the site yet. Take it in through `scripts/vendor.mjs` with the first movement that CSS and `src/ui/motion.js` cannot do well. Movement to the music keeps running on the sound's own clock.
- `hallmark` is for new pages that must not look generated. Its Floor and `references/craft.md` hold for Noctave too, its themes and its questions do not: Noctave has its look. Check a page with `node .claude/skills/hallmark/scripts/sloplint.mjs FILE`.
- `react-bits` offers React components, and Noctave has no React: take one idea at a time and write it again in plain JS and CSS, small, in Noctave's colours. React Bits can be read without its site: the list is `public/llms.txt` and the code `public/r/NAME-JS-CSS.json` in https://raw.githubusercontent.com/DavidHDev/react-bits/main/. Its licence allows use as part of a site, not passing the components on as a collection.
- Lenis (smooth wheel scrolling on computers) would get in the way of the pages that scroll along with the music; try it only on a page without a player.

## Notes

The owner wants everything that Noctave needs kept in the notes and the code map, not in the conversation:

- Before a job: `docs/notes/Open.md` and the note from the table above; `scripts/code-map.sh NAME` instead of reading whole files.
- After a job, in the same update: what was decided and why, what was measured, what was tried and dropped, and what is left (`Open.md`). Short, one fact once, links between notes (`[[Hearing]]`), old facts replaced instead of added to.
- The project is public: accounts, addresses, keys and weak spots never go into these notes.

## Saving tokens

- `scripts/code-map.sh settleTwice` shows where a function is, what it calls and who calls it (Graphify, about 150 tokens). Give it exact names: plain questions find the wrong files.
- Read parts of files (`sed -n`), and cut long output.
- One update with several changes is better than several updates. Do not subscribe to pull requests: the checks can be read once at the end.
- Start a new session for a new job: the notes hold what it needs. In a long one, right after a cleanup, about 190,000 tokens are read again with every step; a fresh one starts far smaller.
