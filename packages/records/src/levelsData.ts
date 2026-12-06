// The levels bundled in the Worker. levels.gen.json is generated (`npm run build:levels -w
// @puzzlecave/records`, run by `dev` and `deploy`) and not committed: the directive below keeps the
// typecheck of a fresh clone working without it. The tests mock this module (src/testing.ts).
// @ts-ignore -- levels.gen.json is missing until the build step has run
import data from './levels.gen.json';
import type { LevelEntry, LevelsFile } from './levels';

/** The bundled levels, by id. */
export const levels: Record<string, LevelEntry> = (data as LevelsFile).levels;

/** The level ids of each chapter, in order. */
export const chapters: string[][] = (data as LevelsFile).chapters;
