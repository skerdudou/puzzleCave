import { bestMasterMedal, bestMedal, type LevelRecord } from '@puzzlecave/core';
import { SENT_MAX, type SaveData, type SavedReplay, type SentEntry } from '../save';
import { mergeRanking } from '../records/identity';
import { mergeStats } from '../stats/identity';
import { mergePlay } from '../stats/play';

/**
 * How two saves are merged (docs/superpowers/specs/2026-12-05-drive-cloud-save-design.md › Merge):
 * `first` on a device's first connection (the Drive's replays win a conflict), `sync` afterwards
 * (the latest action on a replay wins, deletions included).
 */
export type SyncMode = 'first' | 'sync';
/** A level whose local replay loses to the Drive's on a first connection. */
export interface ReplayConflict {
  levelId: string;
  local: SavedReplay;
}
export interface MergeResult {
  merged: SaveData;
  conflicts: ReplayConflict[];
}

/** The lower of two optional numbers (undefined when both are). */
function lower(a?: number, b?: number): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

/** Drops the keys whose value is undefined (a record keeps the shape the save writes). */
function defined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** The device of the faster best time; two devices at the same time: the same one whatever side. */
function bestTimeForm(a: LevelRecord, b: LevelRecord): LevelRecord['bestTimeForm'] {
  if (a.bestTimeMs !== b.bestTimeMs)
    return (a.bestTimeMs ?? Infinity) < (b.bestTimeMs ?? Infinity)
      ? a.bestTimeForm
      : b.bestTimeForm;
  return [a.bestTimeForm, b.bestTimeForm].filter((f) => f !== undefined).sort()[0];
}

function mergeLevel(a: LevelRecord, b: LevelRecord): LevelRecord {
  return defined({
    completed: a.completed || b.completed,
    bestMoves: lower(a.bestMoves, b.bestMoves),
    bestTimeMs: lower(a.bestTimeMs, b.bestTimeMs),
    bestTimeForm: bestTimeForm(a, b),
    masterBestMoves: lower(a.masterBestMoves, b.masterBestMoves),
    masterBestTimeMs: lower(a.masterBestTimeMs, b.masterBestTimeMs),
    medals: defined({
      moves: bestMedal(a.medals.moves, b.medals.moves),
      time: bestMedal(a.medals.time, b.medals.time),
      master: bestMasterMedal(a.medals.master, b.medals.master),
    }),
  });
}

function mergeLevels(
  a: Record<string, LevelRecord>,
  b: Record<string, LevelRecord>,
): Record<string, LevelRecord> {
  const out: Record<string, LevelRecord> = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[id];
    const y = b[id];
    out[id] = x && y ? mergeLevel(x, y) : (x ?? y)!;
  }
  return out;
}

/** Union of two id → date maps, the earlier date when both have one. */
function earliest(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out = { ...b };
  for (const [id, when] of Object.entries(a)) out[id] = lower(when, out[id])!;
  return out;
}

const sameReplay = (a: SavedReplay, b: SavedReplay) => a.mode === b.mode && a.moves === b.moves;

/**
 * The replays and deletions merged. `sync`: per level, the latest of the two replays and the two
 * deletions wins (a deletion winning means no replay, the deletion kept). `first`: the same, except
 * that when both sides have a replay and they differ, the remote one wins and the local one is
 * reported.
 */
function mergeReplays(
  local: SaveData,
  remote: SaveData,
  mode: SyncMode,
): Pick<SaveData, 'replays' | 'replayDeletions'> & { conflicts: ReplayConflict[] } {
  const replays: Record<string, SavedReplay> = {};
  const replayDeletions: Record<string, number> = {};
  const conflicts: ReplayConflict[] = [];
  const ids = new Set([
    ...Object.keys(local.replays),
    ...Object.keys(remote.replays),
    ...Object.keys(local.replayDeletions),
    ...Object.keys(remote.replayDeletions),
  ]);
  for (const id of ids) {
    const lr = local.replays[id];
    const rr = remote.replays[id];
    const deletedAt = Math.max(local.replayDeletions[id] ?? -1, remote.replayDeletions[id] ?? -1);
    let winner: SavedReplay | undefined;
    if (mode === 'first' && lr && rr) {
      winner = rr;
      if (!sameReplay(lr, rr)) conflicts.push({ levelId: id, local: lr });
    } else if (lr && rr) winner = rr.savedAt > lr.savedAt ? rr : lr;
    else winner = lr ?? rr;
    if (winner && winner.savedAt >= deletedAt) replays[id] = winner;
    else if (deletedAt >= 0) replayDeletions[id] = deletedAt;
  }
  return { replays, replayDeletions, conflicts };
}

/** Two saves merged (see SyncMode); the settings are always the local ones. */
export function mergeSaves(local: SaveData, remote: SaveData, mode: SyncMode): MergeResult {
  if (mode === 'sync' && remote.resetAt !== local.resetAt) {
    // a reset (Erase or Import while connected) wins over any merge: the newer save as it is
    const merged = remote.resetAt > local.resetAt ? { ...remote, settings: local.settings } : local;
    return { merged: withIdentity(merged, local, remote, mode), conflicts: [] };
  }
  const { replays, replayDeletions, conflicts } = mergeReplays(local, remote, mode);
  const merged: SaveData = {
    version: local.version,
    settings: local.settings,
    levels: mergeLevels(local.levels, remote.levels),
    achievements: earliest(local.achievements, remote.achievements),
    replays,
    replayDeletions,
    resetAt: Math.max(local.resetAt, remote.resetAt),
  };
  // the player's initials (the local ones when set) and their accepted ranking entries
  const trigram = local.trigram ?? remote.trigram;
  if (trigram !== undefined) merged.trigram = trigram;
  const sent = mergeSent(local.sent ?? [], remote.sent ?? []);
  if (sent.length > 0) merged.sent = sent;
  // the anonymous stats id: the latest change wins (an opt-out included)
  const stats = mergeStats(local.stats, remote.stats);
  if (stats !== undefined) merged.stats = stats;
  // the play counters: each device's newer compartment (a reset above takes the winner's as is)
  const play = mergePlay(local.play, remote.play);
  if (play !== undefined) merged.play = play;
  // the arcade best: the larger one (an equal one, the earlier)
  const arcade = mergeArcade(local.arcade, remote.arcade);
  if (arcade !== undefined) merged.arcade = arcade;
  return { merged: withIdentity(merged, local, remote, mode), conflicts };
}

/**
 * `merged` with the ranking identity of both sides merged (the latest change wins, leaving
 * included) and the earliest welcome date (done once on any device is done). A reset too carries
 * them: a save reset from a file without them never leaves the ranking. On a first connection to a
 * Drive save that was welcomed, its ranking wins over this device's welcome answer (or no choice):
 * the choice made on the other devices stands, not the one this device made alone at its welcome.
 * A choice changed later here (in Options, e.g. while disconnected) goes by the latest change.
 */
function withIdentity(
  merged: SaveData,
  local: SaveData,
  remote: SaveData,
  mode: SyncMode,
): SaveData {
  const out = { ...merged };
  delete out.ranking;
  delete out.welcomed;
  // the local choice is the welcome's own answer (or none): not a change the player made later,
  // such as one while disconnected, which goes through the usual order
  const localWelcomeChoice =
    local.ranking === undefined || local.ranking.changed <= (local.welcomed ?? 0);
  const ranking =
    mode === 'first' &&
    remote.welcomed !== undefined &&
    remote.ranking !== undefined &&
    localWelcomeChoice
      ? remote.ranking
      : mergeRanking(local.ranking, remote.ranking);
  if (ranking !== undefined) out.ranking = ranking;
  const welcomed = lower(local.welcomed, remote.welcomed);
  if (welcomed !== undefined) out.welcomed = welcomed;
  return out;
}

/** The arcade best of two saves: the larger ms survived; when equal, the earlier date. */
function mergeArcade(a: SaveData['arcade'], b: SaveData['arcade']): SaveData['arcade'] {
  if (a === undefined || b === undefined) return a ?? b;
  if (a.best !== b.best) return a.best > b.best ? a : b;
  return a.at <= b.at ? a : b;
}

/** Union of two sent lists, deduplicated on (level, at); the newest SENT_MAX, oldest first. */
function mergeSent(a: SentEntry[], b: SentEntry[]): SentEntry[] {
  const seen = new Set<string>();
  const all: SentEntry[] = [];
  for (const e of [...a, ...b]) {
    const k = `${e.at}|${e.level}`;
    if (seen.has(k)) continue;
    seen.add(k);
    all.push(e);
  }
  return all.sort((x, y) => x.at - y.at).slice(-SENT_MAX);
}

/** The JSON of a value with every object's keys sorted: equal content, equal text. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object')
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

/** The two saves hold the same thing for the Drive (the settings, which stay local, aside). */
export function sameCloudContent(a: SaveData, b: SaveData): boolean {
  const { settings: _a, ...x } = a;
  const { settings: _b, ...y } = b;
  return canonical(x) === canonical(y);
}
