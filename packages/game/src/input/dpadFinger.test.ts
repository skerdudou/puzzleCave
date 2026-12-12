import { beforeEach, expect, test } from 'vitest';
import type { Dir } from '@puzzlecave/core';
import { DpadFinger, type DpadPointer } from './dpadFinger';

/** A d-pad 300 px wide from x 0: left third left, middle centre, right third right; off past 300. */
const at = (x: number): Dir | null | undefined =>
  x < 0 || x >= 300 ? undefined : x < 100 ? 'left' : x < 200 ? null : 'right';

let calls: [Dir | null, number][];
let shown: (Dir | null)[];
let f: DpadFinger;
const finger = (id: number, x: number): DpadPointer => ({ id, x, y: 0, isDown: true });

beforeEach(() => {
  calls = [];
  shown = [];
  f = new DpadFinger(
    at,
    (dir, p) => calls.push([dir, p.id]),
    (dir) => shown.push(dir),
  );
});

test('a finger down on a direction holds it and lights it', () => {
  const p = finger(1, 250);
  f.press(p);
  expect(calls).toEqual([['right', 1]]);
  expect(shown).toEqual(['right']);
  expect(f.pointer).toBe(1);
  expect(f.dir).toBe('right');
  expect(f.holding(p, 'right')).toBe(true);
  expect(f.holding(p, 'left')).toBe(false);
});

test('a finger slid to another direction changes it at once; on the same one, nothing', () => {
  const p = finger(1, 250);
  f.press(p);
  p.x = 260;
  f.follow(p);
  expect(calls).toEqual([['right', 1]]);
  p.x = 50;
  f.follow(p);
  expect(calls).toEqual([
    ['right', 1],
    ['left', 1],
  ]);
  expect(f.holding(p, 'right')).toBe(false);
  expect(f.holding(p, 'left')).toBe(true);
});

test('at the centre no direction is held, but the finger stays on the d-pad', () => {
  const p = finger(1, 250);
  f.press(p);
  p.x = 150;
  f.follow(p);
  expect(calls.at(-1)).toEqual([null, 1]);
  expect(shown.at(-1)).toBe(null);
  expect(f.pointer).toBe(1);
  p.x = 50;
  f.follow(p);
  expect(calls.at(-1)).toEqual(['left', 1]);
});

test('slid off the d-pad, or lifted, the finger stops', () => {
  const p = finger(1, 250);
  f.press(p);
  p.x = 400;
  f.follow(p);
  expect(calls.at(-1)).toEqual([null, 1]);
  expect(f.pointer).toBe(null);
  expect(f.dir).toBe(null);
  const q = finger(2, 50);
  f.press(q);
  q.isDown = false;
  f.follow(q);
  expect(calls.at(-1)).toEqual([null, 2]);
  expect(f.pointer).toBe(null);
  expect(f.holding(q, 'left')).toBe(false);
});

test('another finger moving is no business of the d-pad', () => {
  f.press(finger(1, 250));
  f.follow(finger(2, 50));
  expect(calls).toEqual([['right', 1]]);
});

test("a second thumb's tap presses again even the direction already held", () => {
  f.press(finger(1, 250));
  f.press(finger(2, 260));
  expect(calls).toEqual([
    ['right', 1],
    ['right', 2],
  ]);
  expect(f.pointer).toBe(2);
});

test('end: the finger held lets go once; with none, only the frames are repainted', () => {
  f.press(finger(1, 250));
  f.end();
  expect(calls.at(-1)).toEqual([null, 1]);
  const n = calls.length;
  f.end();
  expect(calls).toHaveLength(n);
  expect(shown.at(-1)).toBe(null);
});
