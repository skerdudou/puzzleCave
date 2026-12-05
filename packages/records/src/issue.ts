import { formatMoves, formatSolution, parseMoves } from '@puzzlecave/core';
import type { Previous } from './submit';
import type { StoredRecord } from './store';

export interface Issue {
  title: string;
  body: string;
  labels: string[];
}

/**
 * The GitHub issue announcing a new record. `lowerBound` is the proven lower bound of the level's
 * saved solution: a record below it means the solver was wrong, so the issue asks to check it.
 */
export function issueFor(
  r: StoredRecord,
  previous: Previous,
  levelName: string,
  lowerBound?: number,
): Issue {
  const was = previous ? `record was ${previous.moves}` : 'first record';
  const dirs = parseMoves(r.solution);
  // the header of packages/tools' solutionHeader (not imported: the Worker bundles core only), so
  // the committed file keeps the level's proven lower bound; `# by` comes right after it
  const header =
    lowerBound !== undefined
      ? `# best known — not proven optimal (proven lower bound ≥ ${lowerBound})`
      : '# best known — not proven optimal';
  const sol = formatSolution(dirs, `${header}\n# by ${r.by}`);
  const body = [
    `Level: ${r.level} (${levelName})`,
    `Mode: ${r.mode}`,
    `Moves: ${r.moves}`,
    `Previous record: ${previous ? `${previous.moves} by ${previous.by}` : 'none'}`,
    `Date: ${new Date(r.at).toISOString()}`,
    '',
    `levels/solutions/${r.level}.sol:`,
    '```',
    sol.trimEnd(),
    '```',
    '',
    'Letters:',
    '```',
    formatMoves(dirs).trimEnd(),
    '```',
    '',
  ].join('\n');
  const labels = ['record'];
  if (lowerBound !== undefined && r.moves < lowerBound) labels.push('check-solver');
  return { title: `${r.level}: ${r.moves} moves by ${r.by} (${was})`, body, labels };
}
