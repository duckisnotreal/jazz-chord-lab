// What several tests share.
import assert from 'node:assert/strict';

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

/** Measures' voice sums, ties, beams and tuplets of a score. */
const WRITTEN = { whole: 4, half: 2, quarter: 1, eighth: 1 / 2, '16th': 1 / 4, '32nd': 1 / 8 }; // quarters
export function checkScore(xml) {
  const quarter = Number(/<divisions>(\d+)<\/divisions>/.exec(xml)[1]);
  const [, beats, type] = /<beats>(\d+)<\/beats><beat-type>(\d)</.exec(xml);
  const bar = (quarter * beats * 4) / type;
  for (const [, m] of xml.matchAll(/<measure [^>]*>([\s\S]*?)<\/measure>/g)) {
    const sums = {};
    const group = {};
    for (const [, x] of m.matchAll(/<note[^>]*>([\s\S]*?)<\/note>/g)) {
      const v = /<voice>(\d)/.exec(x)[1];
      if (/<grace[ \/]/.test(x)) continue;
      const lasts = Number(/<duration>(\d+)</.exec(x)[1]);
      // It lasts as long as it looks.
      const looks = WRITTEN[/<type>(\w+)</.exec(x)[1]] * (x.includes('<dot/>') ? 1.5 : 1) * (x.includes('<time-modification>') ? 2 / 3 : 1);
      if (!x.includes('measure="yes"')) assert.ok(Math.abs(lasts - looks * quarter) < 1e-9, x);
      if (x.includes('<chord/>')) continue;
      sums[v] = (sums[v] ?? 0) + lasts;
      // A triplet is three of something: a beat, half of it or a quarter.
      if (x.includes('<tuplet type="start"')) group[v] = 0;
      if (x.includes('<time-modification>')) group[v] += lasts;
      if (x.includes('<tuplet type="stop"')) assert.ok([1, 1 / 2, 1 / 4].includes(group[v] / quarter), m);
    }
    for (const s of Object.values(sums)) assert.equal(s, bar);
    const count = (re) => (m.match(re) ?? []).length;
    assert.equal(count(/<beam number="1">begin/g), count(/<beam number="1">end/g));
    assert.equal(count(/<tuplet type="start"/g), count(/<tuplet type="stop"/g));
  }
  assert.equal((xml.match(/<tie type="start"/g) ?? []).length, (xml.match(/<tie type="stop"/g) ?? []).length);
}
