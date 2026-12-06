-- The top 10 per level (spec, Revision 2): the players' entries, of the level's current layout
-- (fp) while they are in the ranking.
CREATE TABLE entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL, moves INTEGER NOT NULL,
  mode TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, solution TEXT NOT NULL,
  fp TEXT NOT NULL
);
CREATE INDEX entries_level ON entries (level);
