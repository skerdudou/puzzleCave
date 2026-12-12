import { expect, test } from 'vitest';
import { ArcadeInput } from './arcadeInput';

test('a press while live walks once, then the direction held', () => {
  const input = new ArcadeInput();
  input.down('ArrowRight', 'right', true);
  expect(input.take()).toEqual({ dir: 'right', pressed: true });
  expect(input.take()).toEqual({ dir: 'right', pressed: false });
  input.up('ArrowRight');
  expect(input.take()).toBeNull();
});

test('before "GO !": a press made and released does nothing', () => {
  const input = new ArcadeInput();
  input.down('ArrowRight', 'right', false);
  input.up('ArrowRight');
  expect(input.take()).toBeNull();
});

test('before "GO !": a direction still held walks once the run is live (held, not pressed)', () => {
  const input = new ArcadeInput();
  input.down('dpad', 'up', false);
  input.down('dpad', 'right', false);
  expect(input.take()).toEqual({ dir: 'right', pressed: false });
});

test('the last direction held leads; letting all go (blur, hidden) keeps nothing held', () => {
  const input = new ArcadeInput();
  input.down('ArrowUp', 'up', false);
  input.down('ArrowLeft', 'left', false);
  expect(input.take()?.dir).toBe('left');
  input.up('ArrowLeft');
  expect(input.take()?.dir).toBe('up');
  input.releaseAll();
  expect(input.take()).toBeNull();
});

test('reset: neither the press nor the held directions are kept (a new run)', () => {
  const input = new ArcadeInput();
  input.down('ArrowDown', 'down', true);
  input.reset();
  expect(input.take()).toBeNull();
});
