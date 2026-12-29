// The way through one part of a piece, as a teacher would go: each hand by itself, both slowly, both faster, and then together
// with the part before, so that the seams are learned as well.

/** @typedef {{id:'right'|'left'|'slowly'|'faster'|'join', hands:import('./parts.js').Hands, speed:number, top:number, join?:boolean}} Stage
 *   speed: where it begins, top: where "faster each round" ends, both in percent */

/** @param {{left:boolean, right:boolean}} hands which have something to play in this part @param {boolean} before whether there is a part before it @returns {Stage[]} */
export function pathOf({ left, right }, before) {
  const alone = left && right ? [{ id: 'right', hands: 'right', speed: 60, top: 80 }, { id: 'left', hands: 'left', speed: 60, top: 80 }] : [];
  return [
    ...alone,
    { id: 'slowly', hands: 'both', speed: 50, top: 70 },
    { id: 'faster', hands: 'both', speed: 75, top: 100 },
    ...(before ? [{ id: 'join', hands: 'both', speed: 70, top: 100, join: true }] : []),
  ];
}

/** Two parts next to each other as one. @param {import('./parts.js').Part} a @param {import('./parts.js').Part} b */
export const joined = (a, b) => ({ from: a.from, to: b.to, start: a.start, end: b.end });
