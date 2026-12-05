// The levels the Worker knows, as scripts/buildLevels.ts writes them to levels.gen.json. Pure: the
// build script (Node) and the tests share it, the Worker only reads its types.
import { levelFingerprint, parseSolution, type Chapter, type LevelData } from '@puzzlecave/core';

export interface LevelEntry {
  level: LevelData;
  /** levelFingerprint(level): a submission or stored record of another layout does not count */
  fp: string;
  /** the saved solution's moves (bestKnownMoves), the baseline a record must beat */
  best?: number;
  /** who found the saved solution (its `# by` line, as a label: ABC or ABC+), set only with `best` */
  by?: string;
  /** the saved solution is proven optimal: nothing to beat */
  proven: boolean;
  /** the level's chapter has a ranking: only these levels have a top 10 */
  ranked: boolean;
  /** the proven lower bound of the saved solution's header: below it, the solver needs a look */
  lowerBound?: number;
}

/** The content of levels.gen.json. */
export interface LevelsFile {
  levels: Record<string, LevelEntry>;
}

/** What the saved solutions say, by level id (from packages/game/src/server/solutions.ts). */
export interface SolutionFacts {
  best: Record<string, number>;
  authors: Record<string, string>;
  proven: Record<string, number>;
  solutions: Record<string, string>;
}

/**
 * The proven lower bound in a solution's first header line: its own length for
 * `# optimal (proven)`, N for `# best known — not proven optimal (proven lower bound ≥ N)`.
 */
export function lowerBoundOf(text: string): number | undefined {
  const header = text
    .split(/\r?\n/)
    .find((l) => l.startsWith('#'))
    ?.trim();
  if (header === undefined) return undefined;
  if (header === '# optimal (proven)') return parseSolution(text).length;
  const m = /≥\s*(\d+)/.exec(header);
  return m ? Number(m[1]) : undefined;
}

/** The entries of the levels, by id. */
export function levelEntries(
  levels: readonly LevelData[],
  facts: SolutionFacts,
  chapters: readonly Chapter[],
): Record<string, LevelEntry> {
  const out: Record<string, LevelEntry> = {};
  const ranked = new Set(chapters.filter((c) => c.ranking === true).flatMap((c) => c.levels));
  for (const level of levels) {
    const best = facts.best[level.id];
    const text = facts.solutions[level.id];
    const lowerBound = text === undefined ? undefined : lowerBoundOf(text);
    // the author only with a baseline: no credit without a saved solution
    const by = best !== undefined ? facts.authors[level.id] : undefined;
    out[level.id] = {
      level,
      fp: levelFingerprint(level),
      ...(best !== undefined ? { best } : {}),
      ...(by ? { by } : {}),
      proven: facts.proven[level.id] !== undefined,
      ranked: ranked.has(level.id),
      ...(lowerBound !== undefined ? { lowerBound } : {}),
    };
  }
  return out;
}
