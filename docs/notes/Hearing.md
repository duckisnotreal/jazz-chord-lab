---
tags: [noctave, hearing]
---

# Hearing

- **Exact version:** Transkun, on the graphics chip or, slower, on the processor (`hear.js`, `network.js`, `decode.js`).
- **Good version:** Basic Pitch, corrected by a small piano model and a judge (`pocket.js`, `judge.js`), where the exact one cannot run.
- **With a singer:** the voice, bass and drums are taken out (`parts.js`), the exact model listens a second time, and both rounds decide together (`settleTwice`). Then what follows the pitch of the singer goes (`withoutTune`).

## How good it is

100 is perfect. Tested only, never learned from.

| Recordings | Exact |
|---|---|
| piano alone, clean, or by phone or in a room | 97 to 99 |
| ten pop songs with a singer | 95.3 (63 missed, 76 wrong of 1460) |
| five concert recordings with real singers | 93.3 (204 missed, 35 wrong) |

Weakest: very fast piano with a singer, 122 notes missed in the fastest piece (20 notes a second).

## Tried, and what came of it

- **Both rounds must hear a note**, up to 10 notes a second: 44 wrong notes fewer in pop, kept. In faster passages it lost 30 real ones, so not there.
- **A rule against ghosts an octave above a note:** looked good, but the ghosts came from one sampled piano. On a Steinway it removed more real notes than ghosts. Dropped. On concert grands there was no ghost in 224 octaves.
- **The good version listening twice:** nothing for a piano alone, a little with a singer, for twice the time. Dropped.
- **A second judge for the good version, taught with singers taken out:** kept, a little better. It deleted bass notes and hurt fast passages, so it has no say there.
- **A sliver of sound before the first beat** got a chord name of its own. Fixed in `readChords`.

> [!warning] Licences
> ASAP and MAESTRO are for testing only, never for training, and nothing of them goes into the project. Free to learn from: POP909 (MIT), OpenScore Lieder and VCSL (CC0), Salamander (CC BY), vocadito and LibriSpeech (CC BY).
