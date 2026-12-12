import { expect, test } from 'vitest';
import { ARCADE_REPEAT_DELAY, ArcadeInput } from './arcadeInput';

test('a press while live walks once, then the direction held', () => {
  const input = new ArcadeInput();
  input.down('ArrowRight', 'right', true, 0);
  expect(input.take(0)).toEqual({ dir: 'right', pressed: true });
  expect(input.take(ARCADE_REPEAT_DELAY)).toEqual({ dir: 'right', pressed: false });
  input.up('ArrowRight');
  expect(input.take(ARCADE_REPEAT_DELAY + 100)).toBeNull();
});

test('a direction held repeats only after a short delay, as in a level', () => {
  expect(ARCADE_REPEAT_DELAY).toBe(200);
  const input = new ArcadeInput();
  input.down('ArrowRight', 'right', true, 1000);
  expect(input.take(1000)).toEqual({ dir: 'right', pressed: true });
  expect(input.take(1100)).toBeNull();
  expect(input.take(1175)).toBeNull();
  expect(input.take(1200)).toEqual({ dir: 'right', pressed: false });
  expect(input.take(1300)).toEqual({ dir: 'right', pressed: false });
  // another direction pressed: its own delay before it repeats
  input.down('ArrowUp', 'up', true, 1400);
  expect(input.take(1400)).toEqual({ dir: 'up', pressed: true });
  expect(input.take(1500)).toBeNull();
  expect(input.take(1600)).toEqual({ dir: 'up', pressed: false });
});

test('before "GO !": a press made and released does nothing', () => {
  const input = new ArcadeInput();
  input.down('ArrowRight', 'right', false, 0);
  input.up('ArrowRight');
  expect(input.take(0)).toBeNull();
});

test('before "GO !": a direction still held walks at GO (held, not pressed), then repeats after the delay', () => {
  const input = new ArcadeInput();
  input.down('dpad', 'up', false, 0);
  input.down('dpad', 'right', false, 0);
  expect(input.take(2800)).toEqual({ dir: 'right', pressed: false });
  expect(input.take(2900)).toBeNull();
  expect(input.take(3000)).toEqual({ dir: 'right', pressed: false });
});

test('the last direction held leads; letting all go (blur, hidden) keeps nothing held', () => {
  const input = new ArcadeInput();
  input.down('ArrowUp', 'up', false, 0);
  input.down('ArrowLeft', 'left', false, 0);
  expect(input.take(0)?.dir).toBe('left');
  input.up('ArrowLeft');
  expect(input.take(0)?.dir).toBe('up');
  input.releaseAll();
  expect(input.take(0)).toBeNull();
});

test('reset: neither the press nor the held directions are kept (a new run)', () => {
  const input = new ArcadeInput();
  input.down('ArrowDown', 'down', true, 0);
  input.reset();
  expect(input.take(0)).toBeNull();
});
