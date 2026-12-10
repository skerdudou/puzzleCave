// A bot that plays runs, for the tests (here and on the records Worker): not part of the package's
// public index, imported by its path.
import type { Dir } from '../types';
import { Rng } from './rng';
import { ArcadeRun } from './world';

/** A run played by a simple bot (seeded): right most often, now and then another way. */
export function botRun(seed: number, ticks: number): ArcadeRun {
  const run = new ArcadeRun(seed);
  const rng = new Rng(seed ^ 0x5bd1e995);
  const dirs: Dir[] = ['right', 'right', 'right', 'up', 'down', 'left'];
  while (run.status === 'playing' && run.tick < ticks) {
    if (run.canMove() && rng.next() < 0.6) run.move(rng.pick(dirs));
    run.advance();
  }
  return run;
}
