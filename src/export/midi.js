// Minimal Standard MIDI File writer: type 1, 480 ticks per quarter.
// Track 0 = tempo and time signature, then one track per part.
import { DIVISIONS, engrave } from './engrave.js';
import { graceStrikes } from './hand-voices.js';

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
function noteTrack(name, events, ch, { swing, compound }, program) {
  const perDiv = compound ? 1.5 * TICKS_PER_DIV : TICKS_PER_DIV; // then 12 divisions are a dotted quarter
  const evs = [];
  // Swung eighths are written straight but played long-short.
  const tick = (div) => (swing && div % DIVISIONS === DIVISIONS / 2 ? div + 2 : div) * perDiv;
  const notes = events
    .flatMap((e) => {
      const at = tick(e.startDiv);
      const grace = graceStrikes(e.grace); // quick notes just before; at the very start there is no room for them
      return [
        ...(at ? grace : []).flatMap((notes, i) => notes.map((n) => ({ midi: n.midi, amp: n.amp, on: at - (grace.length - i) * perDiv, off: at }))),
        ...e.notes.map((n) => ({ midi: n.midi, amp: n.amp, on: at, off: tick(e.startDiv + e.durDiv) })),
      ];
    })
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
  const sound = program === undefined ? [] : [{ tick: 0, bytes: [0xc0 | ch, program] }];
  return track([{ tick: 0, bytes: [0xff, 0x03, meta.length, ...meta] }, ...sound, ...evs]);
}

/**
 * A type-1 MIDI file.
 * @param {{bpm:number, perBar:number, swing:boolean, compound?:boolean}} song perBar = beats in a bar; compound = they are dotted quarters
 * @param {{name:string, events:import('./engrave.js').Event[], channel:number, program?:number}[]} parts
 * @returns {Uint8Array}
 */
export function writeMidi({ bpm, perBar, swing, compound = false }, parts) {
  const usPerQuarter = Math.round(60_000_000 / ((bpm || 120) * (compound ? 1.5 : 1)));
  const conductor = track([
    { tick: 0, bytes: [0xff, 0x51, 0x03, (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff] },
    { tick: 0, bytes: [0xff, 0x58, 0x04, ...(compound ? [3 * perBar, 3, 36] : [perBar, 2, 24]), 8] },
  ]);
  const bytes = [
    ...chunk('MThd', [0, 1, 0, parts.length + 1, (TICKS >> 8) & 0xff, TICKS & 0xff]),
    ...conductor,
  ];
  for (const p of parts) for (const b of noteTrack(p.name, p.events, p.channel, { swing, compound }, p.program)) bytes.push(b);
  return new Uint8Array(bytes);
}

const PEDAL = 64;
/**
 * What was heard as a MIDI file: every note at its own time and as hard as it was struck, with the pedal. A quarter is
 * half a second, so nothing is moved to a beat. Where no pedal was heard, notes last as long as their strings rang.
 * @param {{start:number, end:number, midi:number, amp:number, rings?:number}[]} notes @param {{start:number, end:number}[]} [pedal]
 * @param {{name?:string, program?:number}} [who] plays it, a piano when nothing is said
 * @returns {Uint8Array}
 */
export function playedMidi(notes, pedal = [], { name: player = 'Piano', program = 0 } = {}) {
  const tick = (s) => Math.max(0, Math.round(s * 2 * TICKS));
  const events = [];
  const sounding = new Map(); // key -> {on, off} of its last note: a key goes up before it is struck again
  for (const x of [...notes].sort((a, b) => a.start - b.start)) {
    const on = tick(x.start);
    const before = sounding.get(x.midi);
    if (before?.on === on) continue; // the same strike, heard twice
    if (before && before.off.tick > on) before.off.tick = on;
    const off = { tick: Math.max(on + 1, tick(pedal.length ? x.end : Math.max(x.end, x.rings ?? 0))), order: 0, bytes: [0x80, x.midi, 0] };
    sounding.set(x.midi, { on, off });
    events.push({ tick: on, order: 2, bytes: [0x90, x.midi, Math.max(1, Math.min(127, Math.round(127 * x.amp)))] }, off);
  }
  for (const { start, end } of pedal) {
    events.push({ tick: tick(start), order: 1, bytes: [0xb0, PEDAL, 127] }, { tick: Math.max(tick(start) + 1, tick(end)), order: 0, bytes: [0xb0, PEDAL, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const conductor = track([{ tick: 0, bytes: [0xff, 0x51, 0x03, 0x07, 0xa1, 0x20] }]); // 120 quarters a minute
  const name = text(player);
  const piano = track([{ tick: 0, bytes: [0xff, 0x03, name.length, ...name] }, { tick: 0, bytes: [0xc0, program] }, ...events]);
  return new Uint8Array([...chunk('MThd', [0, 1, 0, 2, (TICKS >> 8) & 0xff, TICKS & 0xff]), ...conductor, ...piano]);
}

/**
 * Write the arrangement as a type-1 MIDI file.
 * @param {Arrangement} arr
 * @returns {Uint8Array}
 */
export function toMidi(arr) {
  const { voices, measure, swing, compound } = engrave(arr);
  return writeMidi({ bpm: arr.bpm, perBar: measure / DIVISIONS, swing, compound }, [
    { name: 'Right hand', events: [...voices[1], ...voices[2]], channel: 0 },
    { name: 'Left hand', events: [...voices[5], ...voices[6]], channel: 0 },
  ]);
}
