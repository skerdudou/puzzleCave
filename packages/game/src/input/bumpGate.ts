import type { Dir } from '@puzzlecave/core';

/**
 * One bump per press: a held key, d-pad button or tap zone that meets an obstacle stops trying.
 * Nothing on the board moves by itself, so the same attempt would only be refused again; a new
 * press, another direction, an undo or a restart tries again. One refused attempt is then one
 * sound, one vibration and one animation.
 */
export class BumpGate {
  private refused: Dir | null = null;

  /** An attempt to move `dir` may go to the game. */
  allows(dir: Dir): boolean {
    return this.refused !== dir;
  }

  /** The attempt to move `dir` moved the player, or was refused. */
  settle(dir: Dir, moved: boolean): void {
    this.refused = moved ? null : dir;
  }

  /** A new press, an undo, a restart: every direction may be tried again. */
  reset(): void {
    this.refused = null;
  }
}
