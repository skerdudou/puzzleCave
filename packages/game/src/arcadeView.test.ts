import { describe, expect, test } from 'vitest';
import { fitWindow } from './arcadeView';

describe('fitWindow', () => {
  test('a wide space: the window as tall as the space, centred across it', () => {
    const v = fitWindow({ x: 0, y: 40, w: 900, h: 480 }, 12, 8);
    expect(v.scale).toBe(60);
    expect(v.h).toBe(480);
    expect(v.w).toBe(720);
    expect(v.x).toBe(90);
    expect(v.y).toBe(40);
  });

  test('a tall space: the window as wide as the space, centred down it', () => {
    const v = fitWindow({ x: 0, y: 40, w: 320, h: 400 }, 8, 5);
    expect(v.scale).toBe(40);
    expect(v.w).toBe(320);
    expect(v.h).toBe(200);
    expect(v.x).toBe(0);
    expect(v.y).toBe(140);
  });

  test('a square space and a square window: it fills the space', () => {
    const v = fitWindow({ x: 10, y: 20, w: 300, h: 300 }, 6, 6);
    expect(v).toEqual({ scale: 50, x: 10, y: 20, w: 300, h: 300 });
  });

  test('fractional cells: the aspect kept, never larger than the space', () => {
    for (const [w, h] of [
      [740, 320],
      [480, 568],
      [333, 333],
      [1, 900],
    ] as const) {
      const free = { x: 7, y: 41, w, h };
      const v = fitWindow(free, 9.73, 7.4);
      expect(v.w / v.h).toBeCloseTo(9.73 / 7.4, 9);
      expect(v.w).toBeCloseTo(9.73 * v.scale, 9);
      expect(v.w).toBeLessThanOrEqual(w + 1e-9);
      expect(v.h).toBeLessThanOrEqual(h + 1e-9);
      // one side touches the space's
      expect(Math.max(v.w / w, v.h / h)).toBeCloseTo(1, 9);
      expect(v.x).toBeGreaterThanOrEqual(free.x);
      expect(v.y).toBeGreaterThanOrEqual(free.y);
      expect(v.x + v.w / 2).toBeCloseTo(free.x + w / 2, 9);
      expect(v.y + v.h / 2).toBeCloseTo(free.y + h / 2, 9);
    }
  });
});
