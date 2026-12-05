import type { ReplayConflict } from './cloud/merge';

/**
 * A first connection's replay conflicts shown to the player: true to go on. (The page comes with
 * the cloud save's screens; until then the Drive's replays are taken.)
 */
export async function confirmCloudConflicts(_c: ReplayConflict[]): Promise<boolean> {
  return true;
}
