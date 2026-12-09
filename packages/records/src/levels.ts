// The levels the Worker knows, as scripts/buildLevels.ts writes them to levels.gen.json. Pure: the
// build script (Node) and the tests share it, the Worker only reads its types.
import {
  authorLabel,
  levelFingerprint,
  parseSolution,
  replay,
  solutionAuthor,
  type Chapter,
  type LevelData,
} from '@puzzlecave/core';

/** A credited solution of the repository listed in the ranking as it is (an archived one). */
export interface FixedRow {
  moves: number;
  /** its `# by` line as a label: ABC or ABC+ */
  by: string;
  /** the line's date (UTC midnight, ms since the epoch), null when undated */
  at: number | null;
}

export interface LevelEntry {
  level: LevelData;
  /**
   * levelFingerprint(level): stored with each entry and sent by /best (v1.1.x games show a live
   * record only when it matches theirs); nothing is refused or hidden on it
   */
  fp: string;
  /**
   * the saved solution's moves (bestKnownMoves): the record reference, which a new record must
   * beat, listed in the ranking or not
   */
  best?: number;
  /**
   * who found the saved solution (its `# by` line, as a label: ABC or ABC+), set only with `best`.
   * Only a credited saved solution is a row of the ranking; an uncredited one is not listed.
   */
  by?: string;
  /** the date of the saved solution's `# by` line (UTC midnight ms), set only with `by` */
  bestAt?: number;
  /**
   * the archived solutions (levels/solutions/archive/<id>/) with a `# by` line that win on this
   * layout, each a fixed row of the ranking; absent: none
   */
  archived?: FixedRow[];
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
  /** the level ids of each chapter, in order */
  chapters: string[][];
}

/** What the saved solutions say, by level id (from packages/game/src/server/solutions.ts). */
export interface SolutionFacts {
  best: Record<string, number>;
  proven: Record<string, number>;
  /** the saved solutions' text */
  solutions: Record<string, string>;
  /** the archived solutions' text */
  archives?: Record<string, string[]>;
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

/** A `# by` line's date (YYYY-MM-DD) as its UTC midnight in ms, undefined without a valid one. */
function dayMs(date: string | undefined): number | undefined {
  if (date === undefined) return undefined;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(ms) ? undefined : ms;
}

/**
 * The credited archived solutions that win on `level` (replayed in normal mode, like the saved
 * ones), in their files' order; an uncredited, losing or unreadable one is left out.
 */
function archivedRows(level: LevelData, texts: readonly string[]): FixedRow[] {
  const out: FixedRow[] = [];
  for (const text of texts) {
    const author = solutionAuthor(text);
    if (!author) continue;
    let end;
    try {
      end = replay(level, parseSolution(text), 'normal');
    } catch {
      continue;
    }
    if (end.status !== 'won') continue;
    out.push({ moves: end.moves, by: authorLabel(author), at: dayMs(author.date) ?? null });
  }
  return out;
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
    const author = best !== undefined && text !== undefined ? solutionAuthor(text) : undefined;
    const bestAt = dayMs(author?.date);
    const archived = archivedRows(level, facts.archives?.[level.id] ?? []);
    out[level.id] = {
      level,
      fp: levelFingerprint(level),
      ...(best !== undefined ? { best } : {}),
      ...(author ? { by: authorLabel(author) } : {}),
      ...(author && bestAt !== undefined ? { bestAt } : {}),
      ...(archived.length ? { archived } : {}),
      proven: facts.proven[level.id] !== undefined,
      ranked: ranked.has(level.id),
      ...(lowerBound !== undefined ? { lowerBound } : {}),
    };
  }
  return out;
}
