// Test support (Node only, never imported by the Worker): the level entries built in memory from
// the repository's levels, as scripts/buildLevels.ts writes them, so the tests need no build step.
import { fileURLToPath } from 'node:url';
import { loadPack } from '@puzzlecave/tiled';
import {
  bestKnownMoves,
  provenOptima,
  readArchives,
  readSolutions,
} from '../../game/src/server/solutions';
import { levelEntries, type LevelEntry } from './levels';

export const LEVELS_DIR = fileURLToPath(new URL('../../../levels', import.meta.url));

/** The entries of the repository's levels, and their saved solutions' text by level id. */
export function packEntries(): {
  entries: Record<string, LevelEntry>;
  solutions: Record<string, string>;
  chapters: string[][];
} {
  const pack = loadPack(LEVELS_DIR);
  if (pack.errors.length) throw new Error(pack.errors.join('\n'));
  const solutions = readSolutions(LEVELS_DIR);
  const entries = levelEntries(
    pack.levels,
    {
      best: bestKnownMoves(LEVELS_DIR),
      archives: readArchives(LEVELS_DIR),
      proven: provenOptima(LEVELS_DIR),
      solutions,
    },
    pack.chapters,
  );
  return { entries, solutions, chapters: pack.chapters.map((c) => [...c.levels]) };
}
