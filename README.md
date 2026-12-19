# Jazz Chord Lab

A static website for jazz pianists. It listens to a piano recording (a shared browser tab or an uploaded file), shows chord names and voicings, writes a clean two-hand piano arrangement as sheet music, and includes chord ear training.

Best results come from solo or jazz piano recordings. Full band songs work, but less accurately.

Plain ES modules, no build step, no backend.

## Develop

    npm test                 # unit tests (Node 20+)
    npm run e2e              # browser smoke test (Playwright Chromium)
    python3 -m http.server   # then open http://localhost:8000

## Deploy

Pushing to `main` runs the tests and deploys the repo root to GitHub Pages (`.github/workflows/pages.yml`).

Design notes: `docs/superpowers/specs/2026-12-19-piano-chord-transcriber-design.md`.
