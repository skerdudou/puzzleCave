import { expect, test } from 'vitest';
import { BumpGate } from './bumpGate';

test('a fresh gate lets every direction be tried', () => {
  const g = new BumpGate();
  expect(['up', 'down', 'left', 'right'].every((d) => g.allows(d as 'up'))).toBe(true);
});

test('a refused direction is not tried again; the others are', () => {
  const g = new BumpGate();
  g.settle('left', false);
  expect(g.allows('left')).toBe(false);
  expect(g.allows('up')).toBe(true);
});

test('a new press, an undo or a restart (reset) lets it be tried again', () => {
  const g = new BumpGate();
  g.settle('left', false);
  g.reset();
  expect(g.allows('left')).toBe(true);
});

test('a move in another direction lets the refused one be tried again', () => {
  const g = new BumpGate();
  g.settle('left', false);
  g.settle('up', true);
  expect(g.allows('left')).toBe(true);
});
