// Minimal Standard MIDI File writer: type 1, 480 ticks per quarter.
// Track 0 = tempo and time signature, track 1 = right hand, track 2 = left hand.
import { DIVISIONS, engrave } from './engrave.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const TICKS = 480; // per quarter
const TICKS_PER_DIV = TICKS / DIVISIONS; // 40

const u32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

/** Variable-length quantity. */
function vlq(n) {
  const out = [n & 0x7f];
  for (let v = n >>> 7; v > 0; v >>>= 7) out.unshift((v & 0x7f) | 0x80);
  return out;
}

const text = (s) => [...new TextEncoder().encode(s)];

function chunk(id, data) {
  return [...text(id), ...u32(data.length), ...data];
}

/** Track bytes from absolute-tick events [{tick, bytes}], ended by End of Track. */
function track(events) {
  const data = [];
  let now = 0;
  for (const e of events) {
    data.push(...vlq(e.tick - now), ...e.bytes);
    now = e.tick;
  }
  data.push(0x00, 0xff, 0x2f, 0x00);
  return chunk('MTrk', data);
}

const velocity = (amp) => Math.max(1, Math.min(127, Math.round(40 + 80 * (amp ?? 1))));

/** Note events of one hand, on MIDI channel `ch`, note-offs first at equal ticks. */
function noteTrack(name, events, ch, swing) {
  const evs = [];
  // Swung eighths are written straight but played long-short.
  const tick = (div) => (swing && div % DIVISIONS === DIVISIONS / 2 ? div + 2 : div) * TICKS_PER_DIV;
  const notes = events
    .flatMap((e) => e.notes.map((n) => ({ midi: n.midi, amp: n.amp, on: tick(e.startDiv), off: tick(e.startDiv + e.durDiv) })))
    .sort((a, b) => a.on - b.on);
  // One hand plays a key once at a time, even when it is written in two voices.
  const last = new Map();
  const played = [];
  for (const x of notes) {
    const prev = last.get(x.midi);
    if (prev?.on === x.on) {
      prev.off = Math.max(prev.off, x.off);
      continue;
    }
    if (prev) prev.off = Math.min(prev.off, x.on);
    last.set(x.midi, x);
    played.push(x);
  }
  for (const { on, off, ...x } of played) {
    evs.push({ tick: on, order: 1, bytes: [0x90 | ch, x.midi, velocity(x.amp)] });
    evs.push({ tick: off, order: 0, bytes: [0x80 | ch, x.midi, 0] });
  }
  evs.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const meta = text(name);
  return track([{ tick: 0, bytes: [0xff, 0x03, meta.length, ...meta] }, ...evs]);
}

/**
 * Write the arrangement as a type-1 MIDI file.
 * @param {Arrangement} arr
 * @returns {Uint8Array}
 */
export function toMidi(arr) {
  const { voices, measure, swing } = engrave(arr);
  const usPerQuarter = Math.round(60_000_000 / (arr.bpm || 120));
  const conductor = track([
    { tick: 0, bytes: [0xff, 0x51, 0x03, (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff] },
    { tick: 0, bytes: [0xff, 0x58, 0x04, measure / DIVISIONS, 2, 24, 8] },
  ]);
  const header = chunk('MThd', [0, 1, 0, 3, (TICKS >> 8) & 0xff, TICKS & 0xff]);
  return new Uint8Array([
    ...header,
    ...conductor,
    ...noteTrack('Right hand', [...voices[1], ...voices[2]], 0, swing),
    ...noteTrack('Left hand', [...voices[5], ...voices[6]], 0, swing),
  ]);
}
