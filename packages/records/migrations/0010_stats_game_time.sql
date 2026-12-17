-- play_ms, touch_ms and desktop_ms now count the time in levels and arcade runs only: the times
-- stored before had the menus in them, so they start again from 0.
UPDATE players SET play_ms = 0, touch_ms = NULL, desktop_ms = NULL;
-- a player is someone who played: the ids that only opened the page go (none is stored any more)
DELETE FROM players
WHERE NOT EXISTS (SELECT 1 FROM player_levels l WHERE l.player = players.id)
  AND NOT EXISTS (SELECT 1 FROM player_arcade a WHERE a.player = players.id);
-- the cached aggregates are of the old figures: empty them so the page shows the new ones at once
DELETE FROM stats_cache;
