import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { authorLabel, parseSolution, solutionAuthor } from '@puzzlecave/core';

/** A saved solution: levels/solutions/<id>.sol (not the <id>.prev.sol kept during an optimization). */
const SOLUTION_FILE = /^([a-z0-9][a-z0-9-]*)\.sol$/;

/** The saved solutions of the levels folder, as their text by level id (empty: none saved). */
export function readSolutions(levelsDir: string): Record<string, string> {
  const dir = join(levelsDir, 'solutions');
  if (!existsSync(dir)) return {};
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir).sort()) {
    const m = SOLUTION_FILE.exec(f);
    if (m && !f.endsWith('.prev.sol')) out[m[1]!] = readFileSync(join(dir, f), 'utf8');
  }
  return out;
}

/**
 * The archived solutions (levels/solutions/archive/<id>/*.sol: other noteworthy routes, checked by
 * `validate`), as their text by level id, each folder's files in name order.
 */
export function readArchives(levelsDir: string): Record<string, string[]> {
  const root = join(levelsDir, 'solutions', 'archive');
  if (!existsSync(root)) return {};
  const out: Record<string, string[]> = {};
  for (const id of readdirSync(root).sort()) {
    const dir = join(root, id);
    if (!statSync(dir).isDirectory()) continue;
    const texts = readdirSync(dir)
      .filter((f) => f.endsWith('.sol'))
      .sort()
      .map((f) => readFileSync(join(dir, f), 'utf8'));
    if (texts.length) out[id] = texts;
  }
  return out;
}

/** A solution's header that marks it proven optimal (as packages/tools writes it). */
const PROVEN = '# optimal (proven)';

/**
 * The proven optimum, in moves, of each level whose saved solution is marked "# optimal (proven)":
 * nobody can finish such a level in fewer moves (the release gets it, not the solutions).
 */
export function provenOptima(levelsDir: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, text] of Object.entries(readSolutions(levelsDir))) {
    const header = text.split(/\r?\n/).find((l) => l.startsWith('#'));
    if (header?.trim() === PROVEN) out[id] = parseSolution(text).length;
  }
  return out;
}

/**
 * The moves of each level's saved solution, proven optimal or not: the best known solution, which
 * the game names to a grand master when it beats the grand master limit (the release gets the
 * number, not the solution).
 */
export function bestKnownMoves(levelsDir: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, text] of Object.entries(readSolutions(levelsDir)))
    out[id] = parseSolution(text).length;
  return out;
}

/**
 * The credit label (`ABC`, `ABC+`) of each saved solution that has a `# by` line (the release gets
 * it, as `bestBy`).
 */
export function bestAuthors(levelsDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, text] of Object.entries(readSolutions(levelsDir))) {
    const author = solutionAuthor(text);
    if (author) out[id] = authorLabel(author);
  }
  return out;
}
