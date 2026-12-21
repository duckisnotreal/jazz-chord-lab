// Test helpers shared by later tasks.
/** @returns {{start:number,end:number,midi:number,amp:number}} */
export function n(midi, start = 0, dur = 1, amp = 1) {
  return { start, end: start + dur, midi, amp };
}

/** Several notes sounding together. */
export function chord(midis, start = 0, dur = 1, amp = 1) {
  return midis.map((m) => n(m, start, dur, amp));
}

/**
 * ii-V-I in C, 2 s per chord: bass in the left hand, chord tones in the
 * middle, and a top melody line E5 D5 E5 that changes on each chord.
 * @returns {{start:number,end:number,midi:number,amp:number}[]}
 */
export function iiVI() {
  return [
    ...chord([38, 53, 57, 60], 0, 2), // Dm9: D2 F3 A3 C4 (+ E5 on top)
    n(76, 0, 2), // E5
    ...chord([43, 53, 57, 59, 64], 2, 2), // G13: G2 F3 A3 B3 E4
    n(74, 2, 2), // D5
    ...chord([36, 48, 52, 55, 59, 62], 4, 2), // Cmaj9: C2 C3 E3 G3 B3 D4
    n(76, 4, 2), // E5
  ];
}

/** Small seeded random source (mulberry32): same seed, same sequence in [0,1). */
export function seededRng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
