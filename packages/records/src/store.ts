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
  /** the fingerprint of the layout when it was stored (information only) */
  fp: string;
  /**
   * The hex SHA-256 of the player's ranking id (owner.ts): one entry per owner and level, never
   * published. '' only for rows older than migration 0003, which wiped them.
   */
  owner: string;
}

/** An entry before the store gives it an id. */
export type NewEntry = Omit<StoredEntry, 'id'>;

export interface RecordStore {
  /** Stores an entry; its id. Throws when the owner already has one on the level. */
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
  /** The owner's entry on the level (any layout), or null. */
  ownEntry(level: string, owner: string): Promise<StoredEntry | null>;
  /** Deletes the entry `oldId` (none: null) and stores `e`, all at once; the new entry's id. */
  replace(e: NewEntry, oldId: number | null): Promise<number>;
  /** Signs every entry of the owner `by`; how many there are. */
  rename(owner: string, by: string): Promise<number>;
  /** Deletes every entry of the owner. */
  forget(owner: string): Promise<void>;
  /**
   * Moves the entries of `from` to `to`, all at once: on a level where both have one, the better
   * is kept (fewer moves, then the earlier date; `to`'s on a full tie).
   */
  adopt(from: string, to: string): Promise<void>;
  /** The moves of the best record sent without an id on the level, or null. */
  anonBest(level: string): Promise<number | null>;
  /** Keeps `moves` as the level's best id-less record when below the one kept (or when none). */
  setAnonBest(level: string, moves: number, at: number): Promise<void>;
}

const COLUMNS = 'level, moves, mode, by, at, solution, fp, owner';

/** The entries in D1 (see migrations/0001_entries.sql and 0003_owner.sql). */
export class D1Store implements RecordStore {
  constructor(private readonly db: D1Database) {}

  private insertStatement(e: NewEntry) {
    return this.db
      .prepare(`INSERT INTO entries (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(e.level, e.moves, e.mode, e.by, e.at, e.solution, e.fp, e.owner);
  }

  async insert(e: NewEntry): Promise<number> {
    const { meta } = await this.insertStatement(e).run();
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

  async ownEntry(level: string, owner: string): Promise<StoredEntry | null> {
    return this.db
      .prepare(`SELECT id, ${COLUMNS} FROM entries WHERE owner = ? AND level = ?`)
      .bind(owner, level)
      .first<StoredEntry>();
  }

  async replace(e: NewEntry, oldId: number | null): Promise<number> {
    if (oldId === null) return this.insert(e);
    // one batch: the owner never holds two entries on the level (the unique index), nor none
    const [, inserted] = await this.db.batch([
      this.db.prepare('DELETE FROM entries WHERE id = ?').bind(oldId),
      this.insertStatement(e),
    ]);
    return inserted!.meta.last_row_id;
  }

  async rename(owner: string, by: string): Promise<number> {
    const { meta } = await this.db
      .prepare('UPDATE entries SET by = ? WHERE owner = ?')
      .bind(by, owner)
      .run();
    return meta.changes;
  }

  async forget(owner: string): Promise<void> {
    await this.db.prepare('DELETE FROM entries WHERE owner = ?').bind(owner).run();
  }

  async adopt(from: string, to: string): Promise<void> {
    // one batch: first the entries of `from` that `to` equals or beats on their level go, then
    // those of `to` that the remaining ones of `from` beat, and what is left of `from` moves to `to`
    await this.db.batch([
      this.db
        .prepare(
          `DELETE FROM entries WHERE owner = ?1 AND EXISTS (
             SELECT 1 FROM entries t WHERE t.owner = ?2 AND t.level = entries.level
               AND (t.moves < entries.moves OR (t.moves = entries.moves AND t.at <= entries.at)))`,
        )
        .bind(from, to),
      this.db
        .prepare(
          `DELETE FROM entries WHERE owner = ?2 AND EXISTS (
             SELECT 1 FROM entries f WHERE f.owner = ?1 AND f.level = entries.level)`,
        )
        .bind(from, to),
      this.db.prepare('UPDATE entries SET owner = ?2 WHERE owner = ?1').bind(from, to),
    ]);
  }

  async anonBest(level: string): Promise<number | null> {
    const row = await this.db
      .prepare('SELECT moves FROM anon_records WHERE level = ?')
      .bind(level)
      .first<{ moves: number }>();
    return row?.moves ?? null;
  }

  async setAnonBest(level: string, moves: number, at: number): Promise<void> {
    // only ever lowered, also when two id-less records of the level race
    await this.db
      .prepare(
        `INSERT INTO anon_records (level, moves, at) VALUES (?, ?, ?)
           ON CONFLICT (level) DO UPDATE SET moves = excluded.moves, at = excluded.at
           WHERE excluded.moves < anon_records.moves`,
      )
      .bind(level, moves, at)
      .run();
  }
}

/** The entries in memory (tests). */
export class MemoryStore implements RecordStore {
  private rows: StoredEntry[] = [];
  private anon = new Map<string, number>();
  private nextId = 1;

  async insert(e: NewEntry): Promise<number> {
    // the unique index (owner, level) of the D1 table
    if (this.rows.some((r) => r.owner === e.owner && r.level === e.level))
      throw new Error('UNIQUE constraint failed: entries.owner, entries.level');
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

  async ownEntry(level: string, owner: string): Promise<StoredEntry | null> {
    const r = this.rows.find((r) => r.owner === owner && r.level === level);
    return r ? { ...r } : null;
  }

  async replace(e: NewEntry, oldId: number | null): Promise<number> {
    const before = this.rows;
    this.rows = this.rows.filter((r) => r.id !== oldId);
    try {
      return await this.insert(e);
    } catch (err) {
      // all or nothing, like D1's batch
      this.rows = before;
      throw err;
    }
  }

  async rename(owner: string, by: string): Promise<number> {
    const mine = this.rows.filter((r) => r.owner === owner);
    for (const r of mine) r.by = by;
    return mine.length;
  }

  async forget(owner: string): Promise<void> {
    this.rows = this.rows.filter((r) => r.owner !== owner);
  }

  async adopt(from: string, to: string): Promise<void> {
    const beats = (a: StoredEntry, b: StoredEntry) =>
      a.moves < b.moves || (a.moves === b.moves && a.at <= b.at);
    const lost = new Set<StoredEntry>();
    for (const f of this.rows.filter((r) => r.owner === from)) {
      const t = this.rows.find((r) => r.owner === to && r.level === f.level);
      if (t) lost.add(beats(t, f) ? f : t);
    }
    this.rows = this.rows.filter((r) => !lost.has(r));
    for (const r of this.rows) if (r.owner === from) r.owner = to;
  }

  async anonBest(level: string): Promise<number | null> {
    return this.anon.get(level) ?? null;
  }

  async setAnonBest(level: string, moves: number, _at: number): Promise<void> {
    const kept = this.anon.get(level);
    if (kept === undefined || moves < kept) this.anon.set(level, moves);
  }
}
