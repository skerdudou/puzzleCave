import { expect, test } from 'vitest';
import { PLAYER_TEXTURES, playerArt } from './playerArt';

test('the player faces the way they go: front, back, profile flipped to the left', () => {
  expect(playerArt('down')).toEqual({ key: 'player', flip: false });
  expect(playerArt('up')).toEqual({ key: 'player_up', flip: false });
  expect(playerArt('right')).toEqual({ key: 'player_side', flip: false });
  expect(playerArt('left')).toEqual({ key: 'player_side', flip: true });
});

test('every player texture is a file of the art', async () => {
  const { existsSync } = await import('node:fs');
  for (const n of PLAYER_TEXTURES)
    expect(existsSync(new URL(`../../public/textures/${n}.png`, import.meta.url)), n).toBe(true);
});
