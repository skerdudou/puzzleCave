import { describe, expect, it } from 'vitest';
import { clockArt } from './clockArt';

describe('clockArt', () => {
  it('is a tile, its round outline symmetric, its face opaque, its corners clear', () => {
    const { w, h, data } = clockArt();
    expect([w, h]).toEqual([16, 16]);
    const alpha = (x: number, y: number) => data[(y * w + x) * 4 + 3]!;
    for (const [x, y] of [
      [0, 0],
      [15, 0],
      [0, 15],
      [15, 15],
    ] as const)
      expect(alpha(x, y)).toBe(0);
    // what is drawn is symmetric left to right (the hands are on the face, opaque either way)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w / 2; x++) expect(alpha(x, y), `${x},${y}`).toBe(alpha(w - 1 - x, y));
    expect(alpha(8, 8)).toBe(255);
  });
});
