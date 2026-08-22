/**
 * Seeded, labelled random streams.
 *
 * Nothing in the physics pipeline is random — conjunctions, probabilities and
 * access windows are all deterministic functions of the committed elements.
 * This exists for the few places that need a stable arbitrary choice (jitter in
 * a visual, a tie broken without bias) and it exists so that those choices are
 * still identical on every run. Math.random is banned by ESLint.
 */

/** mulberry32 — small, fast, good enough for presentation-layer choices. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over the label, so `rngFor("x")` is the same stream everywhere. */
function hashLabel(label: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function rngFor(label: string): () => number {
  return mulberry32(hashLabel(label));
}
