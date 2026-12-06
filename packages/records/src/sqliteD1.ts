// Test support (Node only, never imported by the Worker): a D1Database over an in-memory SQLite,
// with the repository's migrations applied, covering what the stores use.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { D1Database } from '@cloudflare/workers-types';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

type Row = Record<string, unknown>;

class Statement {
  private params: SQLInputValue[] = [];

  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
  ) {}

  bind(...values: unknown[]): this {
    // D1 takes undefined as null
    this.params = values.map((v) => (v === undefined ? null : v)) as SQLInputValue[];
    return this;
  }

  async run() {
    const r = this.db.prepare(this.sql).run(...this.params);
    return {
      success: true,
      results: [],
      meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) },
    };
  }

  async all<T = Row>() {
    const results = this.db.prepare(this.sql).all(...this.params) as T[];
    return { success: true, results, meta: {} };
  }

  async first<T = Row>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...this.params) as T | undefined) ?? null;
  }
}

/** A fresh in-memory D1 with every `migrations/*.sql` applied. */
export function sqliteD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS_DIR)
    .filter((n) => n.endsWith('.sql'))
    .sort()) {
    db.exec(readFileSync(`${MIGRATIONS_DIR}/${f}`, 'utf8'));
  }
  const d1 = {
    prepare: (sql: string) => new Statement(db, sql),
    // atomic, like D1's batch
    async batch(statements: Statement[]) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return d1 as unknown as D1Database;
}
