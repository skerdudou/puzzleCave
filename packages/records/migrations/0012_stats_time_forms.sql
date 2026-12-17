-- The form ('touch' or 'desktop') of the device each best time was set on, and the arcade runs' durations
-- per device form (JSON: {"touch": [...], "desktop": [...]}, the 15 s buckets of `durations`).
-- Null when not told: an older client, or a time from before the game noted it.
ALTER TABLE player_levels ADD COLUMN best_time_form TEXT;
ALTER TABLE player_arcade ADD COLUMN durations_forms TEXT;
-- the cached aggregates lack the new blocks: empty them so the page shows them at once
DELETE FROM stats_cache;
