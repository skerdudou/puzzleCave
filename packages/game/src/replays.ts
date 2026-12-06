import { app } from './app';
import type { SavedReplay } from './save';

// the pure functions live apart: importing `app` needs a browser, the tests do not
export { movesOf, parseReplayText, replayText, toSaved } from './replayText';

export const getReplay = (levelId: string): SavedReplay | undefined => app.data.replays[levelId];

/**
 * Keeps `r` as the level's replay; false when the save could not be written (too big for the
 * storage): the previous replay is then put back, so that the next saves do not fail too.
 */
export function setReplay(levelId: string, r: SavedReplay): boolean {
  const previous = app.data.replays[levelId];
  const deleted = app.data.replayDeletions[levelId];
  // dated now: the cloud sync keeps the latest action on a level's replay
  app.data.replays[levelId] = { ...r, savedAt: Date.now() };
  delete app.data.replayDeletions[levelId];
  if (app.persist()) return true;
  if (previous) app.data.replays[levelId] = previous;
  else delete app.data.replays[levelId];
  if (deleted !== undefined) app.data.replayDeletions[levelId] = deleted;
  return false;
}

export function deleteReplay(levelId: string): void {
  delete app.data.replays[levelId];
  // kept as a dated deletion: the cloud sync carries it to the other devices
  app.data.replayDeletions[levelId] = Date.now();
  app.persist();
}
