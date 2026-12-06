-- Anonymous play statistics (design: docs/superpowers/specs/2026-12-06-analytics-design.md).
-- WITHOUT ROWID with the natural primary key means no secondary index: one write per row.
CREATE TABLE players (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,          -- the game version of the last batch
  first_seen INTEGER NOT NULL,    -- ms
  last_seen INTEGER NOT NULL,     -- ms
  launches INTEGER NOT NULL DEFAULT 0,
  play_ms INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

-- The last batch number of each device of a player: each device numbers its own batches, and
-- devices sharing an id (the cloud save) must not take each other's batches for resends.
CREATE TABLE stats_devices (
  player TEXT NOT NULL,
  device TEXT NOT NULL,
  last_seq INTEGER NOT NULL,
  PRIMARY KEY (player, device)
) WITHOUT ROWID;

CREATE TABLE player_levels (
  player TEXT NOT NULL,
  level TEXT NOT NULL,
  completed INTEGER NOT NULL,
  best_moves INTEGER, best_time_ms INTEGER,
  master_best_moves INTEGER, master_best_time_ms INTEGER,
  medal_moves TEXT, medal_time TEXT, medal_master TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  first_win_attempts INTEGER,     -- set once, never changed
  PRIMARY KEY (player, level)
) WITHOUT ROWID;

CREATE TABLE stats_budget (day TEXT PRIMARY KEY, rows INTEGER NOT NULL) WITHOUT ROWID;

-- The aggregates of GET /stats, kept ten minutes so that the page does not scan the tables on
-- every load (one row, k = 'aggregates'; its write is counted in stats_budget).
CREATE TABLE stats_cache (k TEXT PRIMARY KEY, at INTEGER NOT NULL, json TEXT NOT NULL) WITHOUT ROWID;
