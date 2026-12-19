// Test helpers shared by later tasks.
/** @returns {{start:number,end:number,midi:number,amp:number}} */
export function n(midi, start = 0, dur = 1, amp = 1) {
  return { start, end: start + dur, midi, amp };
}

/** Several notes sounding together. */
export function chord(midis, start = 0, dur = 1, amp = 1) {
  return midis.map((m) => n(m, start, dur, amp));
}
