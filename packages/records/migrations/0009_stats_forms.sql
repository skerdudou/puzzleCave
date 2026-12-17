-- The play time (ms) of a stats id's touch devices and of its desktop ones, sent with its totals; the
-- rest of play_ms is from devices that did not tell. Null for ids last seen by an older client.
ALTER TABLE players ADD COLUMN touch_ms INTEGER;
ALTER TABLE players ADD COLUMN desktop_ms INTEGER;
-- the cached aggregates lack the new blocks: empty them so the page shows them at once
DELETE FROM stats_cache;
