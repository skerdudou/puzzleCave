import { formatSolution, parseMoves } from '@puzzlecave/core';
import type { NewEntry } from './store';
import { ANONYMOUS, type Previous } from './submit';

export interface Issue {
  title: string;
  body: string;
  labels: string[];
}

/**
 * The GitHub issue announcing a new record: `r` is strictly below `previous`, the level's first
 * until then. `lowerBound` is the proven lower bound of the level's saved solution: a record below
 * it means the solver was wrong, so the issue asks to check it.
 */
export function issueFor(
  r: NewEntry,
  previous: Previous,
  levelName: string,
  lowerBound?: number,
): Issue {
  const was = previous ? `record was ${previous.moves}` : 'first record';
  const anonymous = r.by === ANONYMOUS;
  const dirs = parseMoves(r.solution);
  // the header of packages/tools' solutionHeader (not imported: the Worker bundles core only), so
  // the committed file keeps the level's proven lower bound; `# by` comes right after it (none for
  // an anonymous record: the saved solution then has no author), dated with the submission's
  // UTC day, the date the ranking shows for the saved solution
  const header =
    lowerBound !== undefined
      ? `# best known — not proven optimal (proven lower bound ≥ ${lowerBound})`
      : '# best known — not proven optimal';
  const day = new Date(r.at).toISOString().slice(0, 10);
  const sol = formatSolution(dirs, anonymous ? header : `${header}\n# by ${r.by} ${day}`);
  const before = previous
    ? `${previous.moves}${previous.by !== null ? ` by ${previous.by}` : ''}`
    : 'none';
  const body = [
    `Level: ${r.level} (${levelName})`,
    `Mode: ${r.mode}`,
    `Moves: ${r.moves}`,
    `Previous record: ${before}`,
    `Date: ${new Date(r.at).toISOString()}`,
    '',
    `levels/solutions/${r.level}.sol:`,
    '```',
    sol.trimEnd(),
    '```',
    '',
  ].join('\n');
  const labels = ['record'];
  if (lowerBound !== undefined && r.moves < lowerBound) labels.push('check-solver');
  const who = anonymous ? ', anonymous' : ` by ${r.by}`;
  return { title: `${r.level}: ${r.moves} moves${who} (${was})`, body, labels };
}
