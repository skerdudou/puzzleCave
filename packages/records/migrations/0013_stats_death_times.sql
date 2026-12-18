-- The arcade deaths per cause and 15 s duration bucket (JSON: {"rock:3": 2, ...}, the buckets of
-- `durations`), counted by the game since it knows them. Null when not told: an older client.
ALTER TABLE player_arcade ADD COLUMN death_times TEXT;
-- the cached aggregates lack the new block: empty them so the page shows it at once
DELETE FROM stats_cache;
