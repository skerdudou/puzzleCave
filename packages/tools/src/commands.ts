import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import {
  carryAuthor,
  formatSolution,
  normalizeMoves,
  parseSolution,
  replay,
  solutionAuthor,
  solve,
  type Dir,
  type LevelData,
  type ThresholdOverrides,
  type ExactEngine,
  type SolveResult,
} from '@puzzlecave/core';
import { loadPack, setMapProperty } from '@puzzlecave/tiled';
import { inProcessMemoryMb } from './memory';
import { goldTimeFor, marginFor, readChapters, solutionFeatures } from './times';

/** first line (a comment, ignored by parseSolution) of a saved solution */
export function solutionHeader(proven: boolean, lowerBound: number): string {
  return proven
    ? '# optimal (proven)'
    : `# best known — not proven optimal (proven lower bound ≥ ${lowerBound})`;
}

/** lower bound written in a saved solution's header (0 if none): it stays proven for any later
 * solution of the same level, so a shorter or weaker run must not lower it */
export function savedLowerBound(file: string): number {
  if (!existsSync(file)) return 0;
  const m = /proven lower bound ≥ (\d+)/.exec(readFileSync(file, 'utf8').split('\n', 1)[0]!);
  return m ? Number(m[1]) : 0;
}

/** the platinum move limit of a level and the property that sets it (undefined: no goldMoves) */
export function platinumLimit(
  t: ThresholdOverrides,
): { name: 'platinumMoves' | 'goldMoves'; value: number } | undefined {
  if (t.platinumMoves !== undefined) return { name: 'platinumMoves', value: t.platinumMoves };
  if (t.goldMoves !== undefined) return { name: 'goldMoves', value: t.goldMoves };
  return undefined;
}

export type ThresholdChanges = Partial<Record<'goldMoves' | 'platinumMoves', number>>;

/**
 * Thresholds a new best solution of `n` moves sets. goldMoves is a "good honest" solution chosen
 * by the designer: it is only written for a level that has none. platinumMoves too, once set: it
 * may keep a margin above the best known solution. Otherwise the best length goes to
 * platinumMoves, when strictly shorter than goldMoves — or always with `force` (a
 * goldMoves below a forced length is raised to it, so that platinumMoves ≤ goldMoves holds).
 */
export function thresholdChanges(
  t: ThresholdOverrides,
  n: number,
  force = false,
): ThresholdChanges {
  const gold = t.goldMoves;
  if (gold === undefined) return { goldMoves: n };
  const limit = t.platinumMoves ?? gold;
  if (force) {
    if (n > gold) return { goldMoves: n, platinumMoves: n };
    return n === limit ? {} : { platinumMoves: n };
  }
  // an existing platinumMoves is the designer's: it may leave a margin above the best known
  // solution (Big Brain is beating it), so only a level without one gets it
  return t.platinumMoves === undefined && n < limit ? { platinumMoves: n } : {};
}

/** moves of the saved solution of a level (without refused moves), if it is readable and wins */
export function savedWinningMoves(dir: string, level: LevelData): Dir[] | undefined {
  const file = join(dir, 'solutions', `${level.id}.sol`);
  if (!existsSync(file)) return undefined;
  try {
    const r = normalizeMoves(level, parseSolution(readFileSync(file, 'utf8')));
    return r.status === 'won' ? r.moves : undefined;
  } catch {
    return undefined;
  }
}

/** goldTime of a solution (undefined if it does not win) */
function goldTimeOf(level: LevelData, moves: readonly Dir[], margin: number): number | undefined {
  try {
    return goldTimeFor(solutionFeatures(level, moves), undefined, margin);
  } catch {
    return undefined;
  }
}

/** goldTime to write and the length of the solution it comes from; {} when it is not guessed */
export interface GoldTimeChoice {
  goldTime?: number;
  from?: number;
}

/**
 * goldTime that goes with the threshold changes `changes` of a written solution `moves`, for a
 * level without goldTime (undefined when it has one: an existing goldTime is only replaced by
 * `times --force`). It comes from the gold reference solution: the written one when the write
 * sets goldMoves; otherwise the solution saved before the write (`previous`) if its length is
 * goldMoves, else the written one if its length is goldMoves; else it is not guessed ({}). With
 * the level's chapter `margin` (CHAPTER_MARGINS).
 */
export function goldTimeChoice(
  level: LevelData,
  changes: ThresholdChanges,
  moves: readonly Dir[],
  previous: readonly Dir[] | undefined,
  margin = 1,
): GoldTimeChoice | undefined {
  if (level.thresholds.goldTime !== undefined) return undefined;
  const gold = changes.goldMoves ?? level.thresholds.goldMoves;
  const written = normalizeMoves(level, moves).moves;
  const candidates =
    changes.goldMoves !== undefined
      ? [written]
      : [previous && normalizeMoves(level, previous).moves, written];
  for (const c of candidates) {
    if (c === undefined || c.length !== gold) continue;
    const goldTime = goldTimeOf(level, c, margin);
    if (goldTime !== undefined) return { goldTime, from: c.length };
  }
  return {};
}

/**
 * Writes into the level's .tmx the threshold changes of a new best solution `moves` (the one
 * written to solutions/<id>.sol), and goldTime when the level has none (goldTimeChoice;
 * `previous`: the winning solution saved before this write, if any). Returns the report lines
 * about goldTime (written, or missing).
 */
export function applyThresholds(
  dir: string,
  level: LevelData,
  moves: readonly Dir[],
  o: { force?: boolean | undefined; previous?: readonly Dir[] | undefined } = {},
): string[] {
  const changes = thresholdChanges(level.thresholds, moves.length, o.force);
  const margin = marginFor(readChapters(dir), level.id);
  const time = goldTimeChoice(level, changes, moves, o.previous, margin);
  const props: [string, number][] = Object.entries(changes);
  const lines: string[] = [];
  if (time?.goldTime !== undefined) {
    props.push(['goldTime', time.goldTime]);
    lines.push(
      `${level.id}: goldTime = ${time.goldTime} s written (from the ${time.from}-move gold solution)`,
    );
  } else if (time !== undefined) lines.push(goldTimeMissing(level));
  if (!props.length) return lines;
  const tmx = join(dir, `${level.id}.tmx`);
  let xml = readFileSync(tmx, 'utf8');
  for (const [name, value] of props) xml = setMapProperty(xml, name, value);
  writeFileSync(tmx, xml);
  return lines;
}

/** warning for a level without goldTime whose gold reference solution is not at hand */
export function goldTimeMissing(level: LevelData): string {
  const gold = level.thresholds.goldMoves;
  return `${level.id}: warning — goldTime missing: run npm run times -- ${level.id} --apply [--from <folder of the ${gold ?? 'gold'}-move gold solution>]`;
}

/** "<id>: platinumMoves (x) < proven optimum (n) — impossible threshold", if so */
export function impossibleThreshold(
  level: LevelData,
  bound: number,
  what: 'proven optimum' | 'proven lower bound',
): string | undefined {
  const p = platinumLimit(level.thresholds);
  if (p === undefined || p.value >= bound) return undefined;
  return `${level.id}: ${p.name} (${p.value}) < ${what} (${bound}) — impossible threshold`;
}

export interface CommandResult {
  ok: boolean;
  lines: string[];
}

/**
 * The errors for the lines of a solution file that start with `# by ` but are no author line
 * (`solutionAuthor` rejects them: a typo, an impossible date): such a credit would be silently
 * lost (no name, the solution left out of the live ranking).
 */
function badAuthorLines(text: string, where: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.startsWith('# by ') && solutionAuthor(l) === undefined)
    .map((l) => `${where}: "${l.trimEnd()}" (# by ABC [optimized] [YYYY-MM-DD], a real day)`);
}

export function validateCommand(dir: string): CommandResult {
  const pack = loadPack(dir);
  const lines = [...pack.errors];
  const warnings: string[] = [];
  let checked = 0;
  for (const level of pack.levels) {
    const file = join(dir, 'solutions', `${level.id}.sol`);
    if (!existsSync(file)) continue;
    checked++;
    try {
      const text = readFileSync(file, 'utf8');
      lines.push(...badAuthorLines(text, `${level.id}: unreadable "# by" line in the solution`));
      const end = replay(level, parseSolution(text));
      if (end.status !== 'won')
        lines.push(`${level.id}: the solution does not win (status ${end.status})`);
      const p = platinumLimit(level.thresholds);
      if (end.status === 'won' && p !== undefined) {
        // the header proves that nothing shorter than the optimum / the lower bound exists
        const head = text.split('\n', 1)[0]!;
        const optimum = /^#\s*optimal \(proven\)/.test(head) ? end.moves : undefined;
        const bound = optimum ?? savedLowerBound(file);
        if (p.value < bound)
          lines.push(
            `${level.id}: ${p.name} (${p.value}) < ${optimum !== undefined ? 'proven optimum' : 'proven lower bound'} (${bound}) — impossible threshold`,
          );
        else if (p.value < end.moves)
          warnings.push(
            `${level.id}: warning — the saved solution (${end.moves} moves) is longer than ${p.name} (${p.value})`,
          );
        // a platinumMoves above the saved solution is a deliberate margin (Big Brain beats it);
        // without one, a goldMoves above it means the grand master limit was never set
        else if (p.name === 'goldMoves' && p.value > end.moves)
          warnings.push(
            `${level.id}: warning — ${p.name} (${p.value}) is longer than the saved solution (${end.moves} moves)`,
          );
      }
    } catch (err) {
      lines.push(`${level.id}: unreadable solution — ${(err as Error).message}`);
    }
  }
  // gold reference solutions (solutions/gold/<id>.sol, for levels whose goldMoves is longer
  // than the saved platinum solution): must win in exactly goldMoves moves
  let golds = 0;
  for (const level of pack.levels) {
    const file = join(dir, 'solutions', 'gold', `${level.id}.sol`);
    if (!existsSync(file)) continue;
    golds++;
    try {
      const end = replay(level, parseSolution(readFileSync(file, 'utf8')));
      const gold = level.thresholds.goldMoves;
      if (end.status !== 'won')
        lines.push(`${level.id}: the gold reference solution does not win (status ${end.status})`);
      else if (end.moves !== gold)
        lines.push(
          `${level.id}: the gold reference solution (${end.moves} moves) differs from goldMoves (${gold ?? '—'})`,
        );
    } catch (err) {
      lines.push(`${level.id}: unreadable gold reference solution — ${(err as Error).message}`);
    }
  }
  const archived = validateArchive(dir, pack.levels, lines);
  const ok = lines.length === 0;
  lines.push(...warnings);
  // no time medals without goldTime: allowed (e.g. a level in progress), but flagged
  for (const level of pack.levels) {
    if (level.thresholds.goldTime === undefined)
      lines.push(
        `${level.id}: warning — no goldTime (npm run times -- ${level.id} --apply [--from <folder>])`,
      );
  }
  // starting on water: allowed, but flagged so that it is a deliberate choice
  for (const level of pack.levels) {
    if (level.terrain[level.start.y * level.width + level.start.x] === 'water') {
      lines.push(`${level.id}: warning — starts on water`);
    }
  }
  lines.push(
    `${pack.levels.length} level(s) loaded, ${checked} solution(s) replayed${golds ? ` (+ ${golds} gold reference(s))` : ''}${archived ? ` (+ ${archived} archived)` : ''}${ok ? ' — OK' : ''}`,
  );
  return { ok, lines };
}

/**
 * Archived solutions (solutions/archive/<id>/<moves>-<name>.sol): other noteworthy routes of a
 * level, kept for the record (a genuinely different strategy, not a worse variant of the best
 * known one). Each must win in the number of moves its file name starts with; a folder must be
 * a level of the pack. Errors go to `lines`; returns how many were replayed.
 */
function validateArchive(dir: string, levels: readonly LevelData[], lines: string[]): number {
  const root = join(dir, 'solutions', 'archive');
  if (!existsSync(root)) return 0;
  const byId = new Map(levels.map((l) => [l.id, l]));
  let count = 0;
  for (const id of readdirSync(root).sort()) {
    const level = byId.get(id);
    if (!level) {
      lines.push(`archive/${id}: no such level`);
      continue;
    }
    for (const name of readdirSync(join(root, id)).sort()) {
      if (!name.endsWith('.sol')) continue;
      count++;
      const where = `${id}: archived solution ${name}`;
      const stated = /^(\d+)-/.exec(name)?.[1];
      try {
        const text = readFileSync(join(root, id, name), 'utf8');
        lines.push(
          ...badAuthorLines(text, `${id}: unreadable "# by" line in archived solution ${name}`),
        );
        const end = replay(level, parseSolution(text));
        if (end.status !== 'won') lines.push(`${where} does not win (status ${end.status})`);
        else if (stated === undefined)
          lines.push(`${where}: the name must start with its moves ("${end.moves}-…")`);
        else if (Number(stated) !== end.moves)
          lines.push(`${where} wins in ${end.moves} moves, not ${stated}`);
      } catch (err) {
        lines.push(`${where} unreadable — ${(err as Error).message}`);
      }
    }
  }
  return count;
}

export interface SolveCommandOptions {
  timeoutMs: number;
  /** state limit; undefined = unlimited */
  maxStates?: number | undefined;
  /**
   * solver memory cap per process (MB); undefined = computed: the whole budget under 70% of
   * RAM when sequential, its share when parallel (see planJobs)
   */
  maxMemoryMb?: number | undefined;
  apply: boolean;
  force: boolean;
  /** exact engine (solve: each level; improve: final windows); `solve` by default */
  exact?: ExactEngine | undefined;
}

/**
 * Report lines for a solver result and, with --apply, writing of the solution and thresholds
 * (thresholdChanges: goldMoves for a level without one, otherwise platinumMoves lowered to a
 * strictly shorter proven optimum, or always with --force); the solution is only written if it
 * is missing or a threshold changes.
 */
export function reportSolve(
  dir: string,
  level: LevelData,
  r: SolveResult,
  o: Pick<SolveCommandOptions, 'apply' | 'force'>,
): CommandResult {
  const id = level.id;
  if (r.status === 'unsolvable')
    return { ok: false, lines: [`${id}: unsolvable (${r.explored} states)`] };
  if (r.status === 'timeout') {
    const lines = [
      `${id}: limit reached without a solution (${r.explored} states) — proven lower bound: ≥ ${r.lowerBound} moves`,
    ];
    const impossible = impossibleThreshold(level, r.lowerBound, 'proven lower bound');
    if (impossible) lines.push(impossible);
    return { ok: false, lines };
  }
  // safeguard: the solution is replayed before any report or write
  const end = replay(level, r.moves).status;
  if (end !== 'won')
    return {
      ok: false,
      lines: [
        `${id}: engine solution rejected — it does not win (status ${end}), nothing is written`,
      ],
    };
  const n = r.moves.length;
  const proposed = level.thresholds.goldMoves === undefined ? 'goldMoves' : 'platinumMoves';
  const lines = [`${id}: ${n} moves (${r.explored} states) — proposed ${proposed} = ${n}`];
  let ok = true;
  const impossible = impossibleThreshold(level, n, 'proven optimum');
  if (impossible) {
    ok = false;
    lines.push(impossible);
  }
  if (o.apply) {
    try {
      const solution = join(dir, 'solutions', `${id}.sol`);
      const previous = savedWinningMoves(dir, level);
      // shorter than the saved solution (or none saved, or it does not win)
      const better = previous === undefined || n < previous.length;
      if (o.force || better || !existsSync(solution)) {
        mkdirSync(join(dir, 'solutions'), { recursive: true });
        writeFileSync(
          solution,
          carryAuthor(
            existsSync(solution) ? readFileSync(solution, 'utf8') : undefined,
            formatSolution(r.moves, solutionHeader(true, n)),
          ),
        );
      }
      lines.push(...applyThresholds(dir, level, r.moves, { force: o.force, previous }));
    } catch (err) {
      ok = false;
      lines.push(`${id}: write error — ${(err as Error).message}`);
    }
  }
  return { ok, lines };
}

/** Sequential solving in the current process. */
export function solveCommand(
  dir: string,
  ids: string[] | 'all',
  o: SolveCommandOptions,
): CommandResult {
  const pack = loadPack(dir);
  const lines = [...pack.errors];
  let ok = pack.errors.length === 0;
  const byId = new Map(pack.levels.map((l) => [l.id, l]));
  const wanted = ids === 'all' ? pack.levels.map((l) => l.id) : ids;
  const maxMemoryMb = o.maxMemoryMb ?? inProcessMemoryMb(totalmem(), freemem());
  for (const id of wanted) {
    const level = byId.get(id);
    if (!level) {
      lines.push(`${id}: unknown level`);
      ok = false;
      continue;
    }
    const r = reportSolve(
      dir,
      level,
      (o.exact ?? solve)(level, {
        timeoutMs: o.timeoutMs,
        maxStates: o.maxStates,
        maxMemoryMb,
        partialExpansion: 'auto',
      }),
      o,
    );
    lines.push(...r.lines);
    ok &&= r.ok;
  }
  return { ok, lines };
}
