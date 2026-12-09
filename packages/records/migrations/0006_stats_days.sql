-- The players active each UTC day: a player counts on a day with the first send of theirs applied
-- that day (a new player, or one last seen on an earlier day). Counted from this migration on.
CREATE TABLE stats_days (day TEXT PRIMARY KEY, players INTEGER NOT NULL) WITHOUT ROWID;
-- the cached aggregates lack activeDays: empty them so the page shows it at once
DELETE FROM stats_cache;
