// The arcade top 100 (see migrations/0007_arcade.sql): the best run of each owner, the best ones
// kept, ranked by ticks survived (more first), the earlier first on equal ticks.
import type { D1Database } from '@cloudflare/workers-types';

/** How many runs the arcade board keeps. */
export const ARCADE_TOP = 100;

/** A row of the board (the run's text stays in the store). */
export interface ArcadeRow {
  /** the hex SHA-256 of the player's ranking id (owner.ts), never published */
  owner: string;
  /** the seed of the run's cave: at most once on the board */
  seed: number;
  /** the player's trigram, or `???` */
  by: string;
  /** the ticks survived, as the replay counts them */
  ticks: number;
  /** when the run was accepted (ms since the epoch, the server's clock) */
  at: number;
}

export interface ArcadeStore {
  /** The rows, best first (at most ARCADE_TOP). */
  board(): Promise<ArcadeRow[]>;
  /** Replaces the owner's row with `row`, then keeps the best ARCADE_TOP rows. */
  put(row: ArcadeRow & { run: string }): Promise<void>;
  /** Deletes the owner's row. */
  forget(owner: string): Promise<void>;
  /** Signs the owner's row anew. */
  rename(owner: string, by: string): Promise<void>;
  /**
   * Moves the row of `from` to `to`: when both have one, the better is kept (more ticks, then the
   * earlier date; `to`'s on a full tie), as one row under `to`.
   */
  adopt(from: string, to: string): Promise<void>;
}

const COLUMNS = 'owner, seed, by, ticks, at';
// the owner makes the order total, so that two stores list the same
const ORDER = 'ORDER BY ticks DESC, at ASC, owner ASC';

/** The rows in D1. */
export class D1ArcadeStore implements ArcadeStore {
  constructor(private readonly db: D1Database) {}

  async board(): Promise<ArcadeRow[]> {
    const { results } = await this.db
      .prepare(`SELECT ${COLUMNS} FROM arcade_entries ${ORDER} LIMIT ?`)
      .bind(ARCADE_TOP)
      .all<ArcadeRow>();
    return results;
  }

  async put(row: ArcadeRow & { run: string }): Promise<void> {
    // one batch: the owner never holds two rows, nor none
    await this.db.batch([
      this.db.prepare('DELETE FROM arcade_entries WHERE owner = ?').bind(row.owner),
      this.db
        .prepare(`INSERT INTO arcade_entries (${COLUMNS}, run) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(row.owner, row.seed, row.by, row.ticks, row.at, row.run),
      this.db
        .prepare(
          `DELETE FROM arcade_entries WHERE owner NOT IN
             (SELECT owner FROM arcade_entries ${ORDER} LIMIT ?)`,
        )
        .bind(ARCADE_TOP),
    ]);
  }

  async forget(owner: string): Promise<void> {
    await this.db.prepare('DELETE FROM arcade_entries WHERE owner = ?').bind(owner).run();
  }

  async rename(owner: string, by: string): Promise<void> {
    await this.db.prepare('UPDATE arcade_entries SET by = ? WHERE owner = ?').bind(by, owner).run();
  }

  async adopt(from: string, to: string): Promise<void> {
    // one batch: the row of `from` goes when `to`'s equals or beats it; else `to`'s goes (if any);
    // what is left of `from` moves to `to`
    await this.db.batch([
      this.db
        .prepare(
          `DELETE FROM arcade_entries WHERE owner = ? AND EXISTS
             (SELECT 1 FROM arcade_entries t WHERE t.owner = ?
                AND (t.ticks > arcade_entries.ticks
                  OR (t.ticks = arcade_entries.ticks AND t.at <= arcade_entries.at)))`,
        )
        .bind(from, to),
      this.db
        .prepare(
          `DELETE FROM arcade_entries WHERE owner = ?
             AND EXISTS (SELECT 1 FROM arcade_entries f WHERE f.owner = ?)`,
        )
        .bind(to, from),
      this.db.prepare('UPDATE arcade_entries SET owner = ? WHERE owner = ?').bind(to, from),
    ]);
  }
}

/** The rows in memory, for the tests (the same behavior as the D1 store). */
export class MemoryArcadeStore implements ArcadeStore {
  private rows: (ArcadeRow & { run: string })[] = [];

  private sorted(): (ArcadeRow & { run: string })[] {
    return [...this.rows].sort(
      (a, b) =>
        b.ticks - a.ticks || a.at - b.at || (a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0),
    );
  }

  async board(): Promise<ArcadeRow[]> {
    return this.sorted()
      .slice(0, ARCADE_TOP)
      .map(({ owner, seed, by, ticks, at }) => ({ owner, seed, by, ticks, at }));
  }

  async put(row: ArcadeRow & { run: string }): Promise<void> {
    this.rows = this.rows.filter((r) => r.owner !== row.owner);
    this.rows.push({ ...row });
    this.rows = this.sorted().slice(0, ARCADE_TOP);
  }

  async forget(owner: string): Promise<void> {
    this.rows = this.rows.filter((r) => r.owner !== owner);
  }

  async rename(owner: string, by: string): Promise<void> {
    for (const r of this.rows) if (r.owner === owner) r.by = by;
  }

  async adopt(from: string, to: string): Promise<void> {
    const source = this.rows.find((r) => r.owner === from);
    if (!source) return;
    const target = this.rows.find((r) => r.owner === to);
    const fromWins =
      !target ||
      source.ticks > target.ticks ||
      (source.ticks === target.ticks && source.at < target.at);
    this.rows = this.rows.filter((r) => r.owner !== from && (!fromWins || r.owner !== to));
    if (fromWins) this.rows.push({ ...source, owner: to });
  }
}
