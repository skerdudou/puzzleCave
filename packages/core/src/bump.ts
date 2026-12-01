import { DELTA, idx, inBounds } from './state';
import { step } from './step';
import type { Dir, GameState } from './types';

/**
 * What refused a move attempt: the hero alone (a wall, a locked door, the board's edge), a barrel
 * he pushed (anything behind it but empty floor or water), or a barrel pushed onto gravel.
 */
export type BumpKind = 'hero' | 'barrel' | 'gravel';

/**
 * What refused the attempt to move `dir` from `s`, or null: the attempt moves (or the game is
 * over), or the hero is refused by water in normal mode (nothing to show there). Whether it moves
 * is asked of `step` itself, so the rules live in one place.
 */
export function bumpOf(s: GameState, dir: Dir): BumpKind | null {
  if (s.status !== 'playing' || step(s, dir).state.moves !== s.moves) return null;
  const d = DELTA[dir];
  const dest = { x: s.player.x + d.x, y: s.player.y + d.y };
  if (!inBounds(s, dest)) return 'hero';
  const di = idx(s, dest);
  if (s.terrain[di] === 'water') return null;
  if (s.objects[di] !== 'block') return 'hero';
  const behind = { x: dest.x + d.x, y: dest.y + d.y };
  if (!inBounds(s, behind)) return 'barrel';
  const bi = idx(s, behind);
  return s.terrain[bi] === 'gravel' && s.objects[bi] === null ? 'gravel' : 'barrel';
}
