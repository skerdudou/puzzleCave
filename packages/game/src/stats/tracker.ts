import type { LevelRecord } from '@puzzlecave/core';
import type { KV, SaveData } from '../save';
import { MAX_ATTEMPTS, MAX_LAUNCHES, MAX_PLAY_MS, type Batch, type LevelDelta } from './api';
import { ID_SHAPE, newStatsId } from './identity';

/** Where the counts not yet acknowledged are kept (per device, never synced). */
export const STATS_KEYS = {
  release: 'puzzlecave.stats.v1',
  preview: 'puzzlecave.preview.stats.v1',
};

/** One visible stretch counts at most this long: a tab left open while the player is away. */
export const MAX_STRETCH_MS = 30 * 60 * 1000;

/** What was counted since the last batch was frozen. */
interface Deltas {
  launches: number;
  playMs: number;
  /** winAt: the attempt (among these) that was the level's first win */
  levels: Record<string, { attempts: number; winAt: number | null }>;
  /** the levels whose record changed (wins, better scores) */
  touched: string[];
}

interface State {
  /**
   * this device's random id (22 base64url chars, never in the save): the Worker numbers batches
   * per device, so that devices sharing an id through the cloud save do not take each other's
   * batches for resends. A state started afresh draws a new one, and its numbering starts again.
   */
  device: string;
  /** the last batch number used (this device's) */
  seq: number;
  /** the id the last acknowledged batch was for */
  sentFor: string | null;
  /** frozen, sent, not yet acknowledged: sent again as it is */
  outgoing: Batch | null;
  pending: Deltas;
  /** an id whose rows the Worker has still to delete (the player opted out) */
  forget: string | null;
}

const emptyDeltas = (): Deltas => ({ launches: 0, playMs: 0, levels: {}, touched: [] });
const fresh = (): State => ({
  device: newStatsId(),
  seq: 0,
  sentFor: null,
  outgoing: null,
  pending: emptyDeltas(),
  forget: null,
});

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** The state read from its stored text; a malformed one starts afresh (they are statistics). */
function parseState(raw: string | null): State {
  if (raw === null) return fresh();
  try {
    const s = JSON.parse(raw) as unknown;
    if (!isObj(s) || !isCount(s.seq) || !isObj(s.pending)) return fresh();
    if (typeof s.device !== 'string' || !ID_SHAPE.test(s.device)) return fresh();
    const p = s.pending;
    if (!isCount(p.launches) || !isCount(p.playMs) || !isObj(p.levels)) return fresh();
    if (!Array.isArray(p.touched) || !p.touched.every((l) => typeof l === 'string')) return fresh();
    const levels: Deltas['levels'] = {};
    for (const [id, l] of Object.entries(p.levels)) {
      if (!isObj(l) || !isCount(l.attempts)) return fresh();
      levels[id] = { attempts: l.attempts, winAt: isCount(l.winAt) ? l.winAt : null };
    }
    return {
      device: s.device,
      seq: s.seq,
      sentFor: typeof s.sentFor === 'string' ? s.sentFor : null,
      // the batch was built by this code: sent again as it is (the Worker checks it anyway)
      outgoing: isObj(s.outgoing) ? (s.outgoing as unknown as Batch) : null,
      pending: { launches: p.launches, playMs: p.playMs, levels, touched: p.touched as string[] },
      forget: typeof s.forget === 'string' ? s.forget : null,
    };
  } catch {
    return fresh();
  }
}

/** Whether a won run changed the level's record (`touched`): completion, a best score, a medal. */
export function recordChanged(prev: LevelRecord | undefined, next: LevelRecord): boolean {
  if (!prev) return true;
  return (
    prev.completed !== next.completed ||
    prev.bestMoves !== next.bestMoves ||
    prev.bestTimeMs !== next.bestTimeMs ||
    prev.masterBestMoves !== next.masterBestMoves ||
    prev.masterBestTimeMs !== next.masterBestTimeMs ||
    prev.medals.moves !== next.medals.moves ||
    prev.medals.time !== next.medals.time ||
    prev.medals.master !== next.medals.master
  );
}

/** A level's progress as the save has it, with the attempts counted on this device. */
function levelDelta(
  level: string,
  rec: LevelRecord | undefined,
  counted: Deltas['levels'][string] | undefined,
): LevelDelta {
  const attempts = Math.min(counted?.attempts ?? 0, MAX_ATTEMPTS);
  const d: LevelDelta = { level, completed: rec?.completed === true, medals: {}, attempts };
  if (rec) {
    if (rec.bestMoves !== undefined) d.bestMoves = rec.bestMoves;
    if (rec.bestTimeMs !== undefined) d.bestTimeMs = rec.bestTimeMs;
    if (rec.masterBestMoves !== undefined) d.masterBestMoves = rec.masterBestMoves;
    if (rec.masterBestTimeMs !== undefined) d.masterBestTimeMs = rec.masterBestTimeMs;
    if (rec.medals.moves !== undefined) d.medals.moves = rec.medals.moves;
    if (rec.medals.time !== undefined) d.medals.time = rec.medals.time;
    if (rec.medals.master !== undefined) d.medals.master = rec.medals.master;
  }
  // the Worker wants a first win among the batch's attempts, on a completed level (a save
  // replaced since the win, by an import or an erase, may no longer have it)
  const winAt = counted?.winAt ?? null;
  if (winAt !== null && winAt >= 1 && d.completed) d.winAt = Math.min(winAt, attempts);
  return d;
}

/**
 * The play statistics counted on this device and not yet acknowledged by the Worker, kept in a
 * KV (every change is written at once). Pure state: no timers, no fetch (src/stats/index.ts
 * sends). Design: docs/superpowers/specs/2026-12-06-analytics-design.md.
 */
export class StatsTracker {
  private state: State;
  /** when the current visible stretch began (not stored: a reload starts a new stretch) */
  private visibleSince: number | null = null;
  /**
   * the level of the run in progress, whose attempt is held back from a batch frozen meanwhile:
   * if the run is a first win, its attempt and its winAt go in the same batch (not stored: a
   * reload ends the run)
   */
  private openRun: string | null = null;

  constructor(
    private readonly kv: KV | null,
    private readonly key: string,
  ) {
    let raw: string | null = null;
    try {
      raw = kv?.getItem(key) ?? null;
    } catch {
      // storage blocked: counted for this page only
    }
    this.state = parseState(raw);
  }

  private write(): void {
    try {
      this.kv?.setItem(this.key, JSON.stringify(this.state));
    } catch {
      // storage full or blocked: kept in memory for this page
    }
  }

  /** A page load. */
  launch(): void {
    this.state.pending.launches++;
    this.write();
  }

  /** The page is visible: a stretch of play time begins (a stretch already open goes on). */
  visible(now: number): void {
    this.visibleSince ??= now;
  }

  /** The page is hidden: the stretch is counted, at most MAX_STRETCH_MS. */
  hidden(now: number): void {
    this.closeStretch(now);
    this.visibleSince = null;
  }

  /** Adds the open stretch so far to the play time (a stretch still open goes on from now). */
  private closeStretch(now: number): void {
    if (this.visibleSince === null) return;
    const ms = Math.min(Math.max(0, now - this.visibleSince), MAX_STRETCH_MS);
    this.visibleSince = now;
    if (ms === 0) return;
    this.state.pending.playMs += Math.round(ms);
    this.write();
  }

  /** A run of `level` began (its first move); it is the open run until it ends. */
  attempt(level: string): void {
    const l = (this.state.pending.levels[level] ??= { attempts: 0, winAt: null });
    l.attempts++;
    this.openRun = level;
    this.write();
  }

  /** The open run ended without a win (the player left the level). */
  endRun(): void {
    this.openRun = null;
  }

  /**
   * A run of `level` was won. `wasCompleted`: the level was completed before it (else this is the
   * first win, at the attempts counted so far); `changed`: the run changed the level's record.
   */
  finished(level: string, wasCompleted: boolean, changed: boolean): void {
    const p = this.state.pending;
    if (!wasCompleted) {
      const l = (p.levels[level] ??= { attempts: 0, winAt: null });
      // a win without a counted attempt (none since the deltas were dropped) gives no first win
      if (l.winAt === null && l.attempts > 0) l.winAt = l.attempts;
    }
    if ((changed || !wasCompleted) && !p.touched.includes(level)) p.touched.push(level);
    this.openRun = null;
    this.write();
  }

  /**
   * The batch to send: the outgoing one if any (the same until acknowledged), else the pending
   * deltas frozen into a new one (seq + 1), or null when there is nothing to send. When the last
   * acknowledged batch was for another id (a new id, an import, the first send), the batch carries
   * every level of the save. An opted-out save sends nothing, and what was kept is dropped.
   */
  next(data: SaveData, version: string, now: number): Batch | null {
    const id = data.stats?.id ?? null;
    if (id === null) {
      this.clear();
      return null;
    }
    if (this.state.outgoing) return this.state.outgoing;
    this.closeStretch(now);
    const p = this.state.pending;
    // the open run's attempt stays pending (see openRun)
    const held = this.openRun === null ? undefined : p.levels[this.openRun];
    const keep = emptyDeltas();
    if (held && held.attempts > 0 && held.winAt === null) {
      held.attempts--;
      keep.levels[this.openRun!] = { attempts: 1, winAt: null };
    }
    const full = this.state.sentFor !== id;
    const ids = new Set<string>(full ? Object.keys(data.levels) : p.touched);
    for (const [level, l] of Object.entries(p.levels)) if (l.attempts > 0) ids.add(level);
    if (!full && ids.size === 0 && p.launches === 0 && p.playMs === 0) {
      if (held && keep.levels[this.openRun!]) held.attempts++;
      return null;
    }
    const batch: Batch = {
      id,
      device: this.state.device,
      seq: this.state.seq + 1,
      version,
      launches: Math.min(p.launches, MAX_LAUNCHES),
      playMs: Math.min(p.playMs, MAX_PLAY_MS),
      levels: [...ids]
        .sort()
        .map((level) => levelDelta(level, data.levels[level], p.levels[level])),
    };
    this.state.seq = batch.seq;
    this.state.outgoing = batch;
    this.state.pending = keep;
    this.write();
    return batch;
  }

  /** The Worker acknowledged batch `seq`, sent for `id`. */
  acknowledged(seq: number, id: string): void {
    if (this.state.outgoing?.seq !== seq) return;
    this.state.outgoing = null;
    this.state.sentFor = id;
    this.write();
  }

  /** The Worker refused batch `seq` for its content: sending it again would not help. */
  refused(seq: number): void {
    if (this.state.outgoing?.seq !== seq) return;
    this.state.outgoing = null;
    this.write();
  }

  /** The player opted out: what was counted and not acknowledged is dropped. */
  clear(): void {
    this.state.pending = emptyDeltas();
    this.state.outgoing = null;
    this.visibleSince = null;
    this.openRun = null;
    this.write();
  }

  /**
   * The id this device last sent for (the outgoing batch's, else the last acknowledged one's), or
   * null: the one the Worker may hold rows for.
   */
  get heldId(): string | null {
    return this.state.outgoing?.id ?? this.state.sentFor;
  }

  /**
   * The save opted out (here or, through the cloud merge, on another device): drops what was
   * counted and forgets the id it was sent for. Returns that id, for the Worker to delete its rows.
   */
  abandon(): string | null {
    const held = this.heldId;
    this.state.sentFor = null;
    this.clear();
    return held;
  }

  /** An id whose rows the Worker has still to delete, or null. */
  get forgetSlot(): string | null {
    return this.state.forget;
  }

  setForget(id: string | null): void {
    this.state.forget = id;
    this.write();
  }
}
