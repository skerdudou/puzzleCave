// FROZEN: the arcade rules 1, copied from packages/core/src/arcade/rng.ts by
// `npm run arcade:freeze`. Never edit: the records Worker replays the runs of rules 1 with it.
/**
 * A small seeded generator (mulberry32): the same seed gives the same numbers on every machine,
 * so an arcade run is replayed exactly from its seed and its moves.
 */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  /** A number in [0, 1). */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** An integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(list: readonly T[]): T {
    return list[this.int(list.length)]!;
  }
}
