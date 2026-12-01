import { expect, test } from 'vitest';
import { fromAscii } from './ascii';
import { bumpOf } from './bump';
import { idx, initialState } from './state';
import { step } from './step';
import type { Mode } from './types';

const at = (rows: string[], mode: Mode = 'normal') => initialState(fromAscii(rows), mode);

test('a move that moves is no bump', () => {
  expect(bumpOf(at(['@.E']), 'right')).toBeNull();
});

test('hero against a wall, the edge, a locked door: hero', () => {
  expect(bumpOf(at(['@#E']), 'right')).toBe('hero');
  expect(bumpOf(at(['@.E']), 'left')).toBe('hero');
  expect(bumpOf(at(['@DE']), 'right')).toBe('hero');
});

test('hero against water: nothing in normal mode; master mode drowns (a move)', () => {
  expect(bumpOf(at(['@~E']), 'right')).toBeNull();
  expect(bumpOf(at(['@~E'], 'master'), 'right')).toBeNull();
});

test('barrel against gravel: gravel', () => {
  expect(bumpOf(at(['@B,E']), 'right')).toBe('gravel');
});

test('barrel against a wall, a barrel, the exit, the edge: barrel', () => {
  expect(bumpOf(at(['@B#E']), 'right')).toBe('barrel');
  expect(bumpOf(at(['@BB.E']), 'right')).toBe('barrel');
  expect(bumpOf(at(['@BE']), 'right')).toBe('barrel');
  expect(bumpOf(at(['.@B']), 'right')).toBe('barrel');
});

test('barrel against gravel with a key on it: barrel, not gravel', () => {
  const s = at(['@B,E']);
  const objects = s.objects.slice();
  objects[idx(s, { x: 2, y: 0 })] = 'key';
  expect(bumpOf({ ...s, objects }, 'right')).toBe('barrel');
});

test('turning against a wall is a bump too', () => {
  expect(bumpOf(at(['@', '#', 'E']), 'up')).toBe('hero');
});

test('a won game: no bump', () => {
  const won = step(at(['@E']), 'right').state;
  expect(bumpOf(won, 'left')).toBeNull();
});
