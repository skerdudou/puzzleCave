import type { D1Database } from '@cloudflare/workers-types';
import type { Mode } from '@puzzlecave/core';

/** A player's record, one per level (a row of the D1 `records` table). */
export interface StoredRecord {
  level: string;
  moves: number;
  mode: Mode;
  /** the player's trigram */
  by: string;
  /** when it was submitted (ms since the epoch) */
  at: number;
  /** the submitted moves, U/D/L/R letters */
  solution: string;
  /** the fingerprint of the layout it was played on */
  fp: string;
}

export interface RecordStore {
  get(level: string): Promise<StoredRecord | undefined>;
  /**
   * Inserts the level's record, or replaces it when `r` is better or the stored one belongs to
   * another layout (fingerprint). False when nothing was written: a better record is stored.
   */
  put(r: StoredRecord): Promise<boolean>;
  all(): Promise<StoredRecord[]>;
}

const COLUMNS = 'level, moves, mode, by, at, solution, fp';

/** The records in D1 (see migrations/0001_records.sql). */
export class D1Store implements RecordStore {
  constructor(private readonly db: D1Database) {}

  async get(level: string): Promise<StoredRecord | undefined> {
    const row = await this.db
      .prepare(`SELECT ${COLUMNS} FROM records WHERE level = ?`)
      .bind(level)
      .first<StoredRecord>();
    return row ?? undefined;
  }

  async put(r: StoredRecord): Promise<boolean> {
    const { meta } = await this.db
      .prepare(
        `INSERT INTO records (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(level) DO UPDATE SET moves = excluded.moves, mode = excluded.mode,
           by = excluded.by, at = excluded.at, solution = excluded.solution, fp = excluded.fp
         WHERE excluded.moves < records.moves OR records.fp <> excluded.fp`,
      )
      .bind(r.level, r.moves, r.mode, r.by, r.at, r.solution, r.fp)
      .run();
    return meta.changes > 0;
  }

  async all(): Promise<StoredRecord[]> {
    const { results } = await this.db.prepare(`SELECT ${COLUMNS} FROM records`).all<StoredRecord>();
    return results;
  }
}

/** The records in memory (tests). */
export class MemoryStore implements RecordStore {
  private readonly rows = new Map<string, StoredRecord>();

  async get(level: string): Promise<StoredRecord | undefined> {
    const r = this.rows.get(level);
    return r && { ...r };
  }

  async put(r: StoredRecord): Promise<boolean> {
    const old = this.rows.get(r.level);
    if (old && old.fp === r.fp && r.moves >= old.moves) return false;
    this.rows.set(r.level, { ...r });
    return true;
  }

  async all(): Promise<StoredRecord[]> {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
}
