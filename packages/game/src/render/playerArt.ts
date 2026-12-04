// The player's art after the way they face: from the front (player.png), from the back
// (player_up.png), in profile facing right (player_side.png), flipped facing left.
import type { Dir } from '@puzzlecave/core';

/** The player's textures (16×18, sticking out 2 px upward). */
export const PLAYER_TEXTURES = ['player', 'player_up', 'player_side'] as const;

/** The player's texture facing `dir`, and whether it is flipped. */
export function playerArt(dir: Dir): { key: (typeof PLAYER_TEXTURES)[number]; flip: boolean } {
  if (dir === 'up') return { key: 'player_up', flip: false };
  if (dir === 'down') return { key: 'player', flip: false };
  return { key: 'player_side', flip: dir === 'left' };
}
