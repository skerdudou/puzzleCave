-- The arcade top 100 (design: the arcade plan, Task 2). One row per owner (the hex SHA-256 of the
-- player's ranking id): their best run, kept as its text so that it can be replayed again. A seed
-- appears once on the board; the routes check that, and the replay's ticks are the score.
CREATE TABLE arcade_entries (
  owner TEXT PRIMARY KEY,
  seed INTEGER NOT NULL,
  by TEXT NOT NULL,
  ticks INTEGER NOT NULL,
  at INTEGER NOT NULL,
  run TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX arcade_entries_rank ON arcade_entries(ticks DESC, at);
