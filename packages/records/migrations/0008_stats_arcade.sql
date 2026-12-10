-- The arcade runs of a stats id (the arcade design, decision 11), sent with its totals: the runs,
-- the best (ms), and JSON columns: the runs per UTC day (30 days at most), per 15 s duration
-- bucket (40), the deaths per cause and phase ("rock:2"), the deaths per piece id. Replaced by a
-- newer stamp like the player's row, written only when they changed; deleted with the player.
CREATE TABLE player_arcade (
  player TEXT PRIMARY KEY,
  runs INTEGER NOT NULL,
  best_ms INTEGER NOT NULL,
  by_day TEXT NOT NULL,
  durations TEXT NOT NULL,
  deaths TEXT NOT NULL,
  pieces TEXT NOT NULL
) WITHOUT ROWID;
-- the cached aggregates lack the arcade block: empty them so the page shows it at once
DELETE FROM stats_cache;
