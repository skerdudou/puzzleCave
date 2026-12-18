import { describe, expect, test } from 'vitest';
import {
  CAMERA_EDGE,
  FIRE_GLOW_FADE,
  cameraOffset,
  fireGlow,
  fitWindow,
  followOffset,
  ratchetLeft,
  RATCHET_ROOM,
  approach,
} from './arcadeView';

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

describe('cameraOffset', () => {
  // a zone of 40 columns from column 10, a view of 30: the view slides over 10 columns
  const at = (f: number) => cameraOffset(10 + f * 40, 10, 40, 30);

  test('at the ends of the zone: the view at its left (the fire in sight), at its right (the limit)', () => {
    for (const f of [-0.1, 0, 0.1, CAMERA_EDGE]) expect(at(f)).toBe(0);
    for (const f of [1 - CAMERA_EDGE, 0.9, 1, 1.2]) expect(at(f)).toBeCloseTo(10, 9);
  });

  test('in the middle: half way; its sides symmetric', () => {
    expect(at(0.5)).toBeCloseTo(5, 9);
    for (const f of [0.1, 0.25, 0.4]) expect(at(f) + at(1 - f)).toBeCloseTo(10, 9);
  });

  test('a gentle curve between the edges: rising, no kink', () => {
    for (let f = CAMERA_EDGE; f < 1 - CAMERA_EDGE - 0.01; f += 0.01)
      expect(at(f + 0.01)).toBeGreaterThan(at(f));
    // it leaves and reaches its ends softly
    expect(at(CAMERA_EDGE + 0.001)).toBeLessThan(0.001);
    expect(10 - at(1 - CAMERA_EDGE - 0.001)).toBeLessThan(0.001);
    // no jump, and no step steeper than the curve's middle
    const steepest = (1.5 / (1 - 2 * CAMERA_EDGE)) * 0.001 * 10 + 1e-9;
    for (let f = 0; f < 1; f += 0.01) expect(at(f + 0.001) - at(f)).toBeLessThanOrEqual(steepest);
  });

  test('the player always inside the view', () => {
    for (let f = 0; f <= 1; f += 0.01) {
      const left = 10 + at(f);
      const p = 10 + f * 40;
      expect(p).toBeGreaterThanOrEqual(left - 1e-9);
      expect(p).toBeLessThanOrEqual(left + 30 + 1e-9);
    }
  });

  test('a view as wide as the zone (or wider): it never moves', () => {
    expect(cameraOffset(50, 10, 40, 40)).toBe(0);
    expect(cameraOffset(50, 10, 40, 45)).toBe(0);
  });
});

describe('followOffset', () => {
  test('eases toward its target, a time constant of 0.4 s, whatever the frame rate', () => {
    expect(followOffset(0, 10, 400, 10, 0, 10)).toBeCloseTo(10 * (1 - Math.exp(-1)), 9);
    // one frame of 32 ms, or two of 16 ms: the same place
    const once = followOffset(0, 10, 32, 10, 0, 10);
    const twice = followOffset(followOffset(0, 10, 16, 10, 0, 10), 10, 16, 10, 0, 10);
    expect(twice).toBeCloseTo(once, 9);
    expect(followOffset(3, 3, 16, 10, 0, 10)).toBe(3);
  });

  test('kept in the zone, and the player kept in sight', () => {
    // the zone narrower now: the offset within it
    expect(followOffset(12, 12, 16, 10, 0, 10)).toBe(10);
    // far behind its target: never lagging past what keeps the player in view
    expect(followOffset(0, 10, 16, 10, 6, 10)).toBe(6);
    expect(followOffset(10, 0, 16, 10, 0, 3)).toBe(3);
  });
});

describe('fireGlow', () => {
  test('nothing while the fire is in view', () => {
    for (const d of [-20, -1, -0.01, 0]) expect(fireGlow(d)).toBe(0);
  });

  test('strongest just out of sight, fading to nothing further off', () => {
    expect(fireGlow(1)).toBeGreaterThan(0.85);
    expect(fireGlow(3)).toBeLessThan(fireGlow(1));
    expect(fireGlow(6)).toBeLessThan(fireGlow(3));
    expect(fireGlow(FIRE_GLOW_FADE)).toBe(0);
    expect(fireGlow(FIRE_GLOW_FADE + 5)).toBe(0);
    for (let d = -2; d < 12; d += 0.1) {
      expect(fireGlow(d)).toBeGreaterThanOrEqual(0);
      expect(fireGlow(d)).toBeLessThanOrEqual(1);
    }
  });

  test('it comes on smoothly as the front leaves the view (no flash)', () => {
    expect(fireGlow(0.05)).toBeLessThan(0.15);
    for (let d = 0; d < 2; d += 0.01)
      expect(Math.abs(fireGlow(d + 0.01) - fireGlow(d))).toBeLessThan(0.03);
  });
});

describe('ratchetLeft', () => {
  test('goes right with the glide', () => {
    expect(ratchetLeft(10, 12, 20)).toBe(12);
  });
  test('stays put when the glide would take it back left, the player well in view', () => {
    expect(ratchetLeft(10, 8, 20)).toBe(10);
  });
  test('goes back only as far as keeps the player RATCHET_ROOM in from its left edge', () => {
    expect(ratchetLeft(10, 5, 9.5)).toBe(9.5 - RATCHET_ROOM);
    expect(ratchetLeft(10, 9, 9.5)).toBe(9);
  });
});

describe('approach', () => {
  test('moves towards the target by the step, never past it', () => {
    expect(approach(0, 1, 0.25)).toBe(0.25);
    expect(approach(0.9, 1, 0.25)).toBe(1);
    expect(approach(1, 0, 0.25)).toBe(0.75);
    expect(approach(0.1, 0, 0.25)).toBe(0);
    expect(approach(0.5, 0.5, 0.25)).toBe(0.5);
  });
});
