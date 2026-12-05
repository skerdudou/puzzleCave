import type { D1Database } from '@cloudflare/workers-types';
import type { Mode } from '@puzzlecave/core';

/** A player's entry in a level's ranking (a row of the D1 `entries` table). */
export interface StoredEntry {
  id: number;
  level: string;
  moves: number;
  mode: Mode;
  /** the player's trigram, or `???` for an anonymous entry */
  by: string;
  /** when it was submitted (ms since the epoch) */
  at: number;
  /** the submitted moves, U/D/L/R letters */
  solution: string;
  /** the fingerprint of the layout it was played on */
  fp: string;
}

/** An entry before the store gives it an id. */
export type NewEntry = Omit<StoredEntry, 'id'>;

export interface RecordStore {
  /** Stores an entry; its id. */
  insert(e: NewEntry): Promise<number>;
  /** The level's entries, any layout. */
  list(level: string): Promise<StoredEntry[]>;
  /** Every level's entries. */
  all(): Promise<StoredEntry[]>;
  /**
   * Deletes the level's entries but those of `keepIds`, up to id `upTo` (the last one of the
   * ranking read): an entry inserted since is left to its own submission's prune.
   */
  prune(level: string, keepIds: readonly number[], upTo: number): Promise<void>;
}

const COLUMNS = 'level, moves, mode, by, at, solution, fp';

/** The entries in D1 (see migrations/0002_entries.sql). */
export class D1Store implements RecordStore {
  constructor(private readonly db: D1Database) {}

  async insert(e: NewEntry): Promise<number> {
    const { meta } = await this.db
      .prepare(`INSERT INTO entries (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(e.level, e.moves, e.mode, e.by, e.at, e.solution, e.fp)
      .run();
    return meta.last_row_id;
  }

  async list(level: string): Promise<StoredEntry[]> {
    const { results } = await this.db
      .prepare(`SELECT id, ${COLUMNS} FROM entries WHERE level = ?`)
      .bind(level)
      .all<StoredEntry>();
    return results;
  }

  async all(): Promise<StoredEntry[]> {
    const { results } = await this.db
      .prepare(`SELECT id, ${COLUMNS} FROM entries`)
      .all<StoredEntry>();
    return results;
  }

  async prune(level: string, keepIds: readonly number[], upTo: number): Promise<void> {
    // the kept ids as one JSON array parameter: no statement built from a variable count
    await this.db
      .prepare(
        `DELETE FROM entries WHERE level = ? AND id <= ?
           AND id NOT IN (SELECT value FROM json_each(?))`,
      )
      .bind(level, upTo, JSON.stringify(keepIds))
      .run();
  }
}

/** The entries in memory (tests). */
export class MemoryStore implements RecordStore {
  private rows: StoredEntry[] = [];
  private nextId = 1;

  async insert(e: NewEntry): Promise<number> {
    const id = this.nextId++;
    this.rows.push({ id, ...e });
    return id;
  }

  async list(level: string): Promise<StoredEntry[]> {
    return this.rows.filter((r) => r.level === level).map((r) => ({ ...r }));
  }

  async all(): Promise<StoredEntry[]> {
    return this.rows.map((r) => ({ ...r }));
  }

  async prune(level: string, keepIds: readonly number[], upTo: number): Promise<void> {
    this.rows = this.rows.filter((r) => r.level !== level || r.id > upTo || keepIds.includes(r.id));
  }
}
