-- The game's settings (a JSON object of whitelisted keys, never the initials) and the platform
-- ('web', ...) of a stats id, sent with its totals. Null for ids last seen by an older client.
ALTER TABLE players ADD COLUMN settings TEXT;
ALTER TABLE players ADD COLUMN platform TEXT;
-- the cached aggregates lack the new blocks: empty them so the page shows them at once
DELETE FROM stats_cache;
