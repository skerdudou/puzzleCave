-- Stats move into the game's save (v1.1.3): the game sends the totals of its stats id with a
-- freshness stamp, and the Worker replaces the stored values instead of adding deltas. The rows
-- added up from v1.1.2 delta batches cannot be told from totals, so they are emptied; stats_budget
-- is kept (it counts the day's writes).
DELETE FROM player_levels;
DELETE FROM players;
DELETE FROM stats_cache;
DROP TABLE stats_devices;
-- the stamp of the last totals written: an older send does not overwrite a newer one
ALTER TABLE players ADD COLUMN stamp INTEGER NOT NULL DEFAULT 0;
