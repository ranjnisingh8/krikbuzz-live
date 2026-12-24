// Repeatable randomness. The same seed and position always give the same numbers, so a
// restarted server continues the same match.

/** FNV-style mixing of whole numbers (up to 2^53) into 32 bits. */
function mix(numbers: number[]): number {
  let h = 0x811c9dc5;
  for (const n of numbers) {
    for (const part of [n >>> 0, Math.floor(n / 2 ** 32) >>> 0]) {
      h = Math.imul(h ^ part, 0x9e3779b1);
      h ^= h >>> 15;
      h = Math.imul(h, 0x85ebca6b);
      h ^= h >>> 13;
    }
  }
  return h >>> 0;
}

/** A generator of numbers from 0 up to 1 (mulberry32). */
export function random(...key: number[]): () => number {
  let a = mix(key);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Picks an index in proportion to its weight. */
export function pick(weights: ArrayLike<number>, next: () => number): number {
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += weights[i]!;
  let left = next() * total;
  let last = -1;
  for (let i = 0; i < weights.length; i++) {
    if (weights[i]! <= 0) continue;
    last = i;
    left -= weights[i]!;
    if (left < 0) return i;
  }
  if (last < 0) throw new Error('Nothing to pick from');
  return last;
}
