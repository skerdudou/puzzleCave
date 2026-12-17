-- The players active each day who were on a touch device, and on a desktop one; the rest of
-- `players` did not tell (an older client, or a day before this migration).
ALTER TABLE stats_days ADD COLUMN touch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stats_days ADD COLUMN desktop INTEGER NOT NULL DEFAULT 0;
-- the cached aggregates lack the new blocks: empty them so the page shows them at once
DELETE FROM stats_cache;
