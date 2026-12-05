-- The top 10 per level (spec, Revision 2) replaces the single record per level. Nothing was
-- deployed with `records`: no data to carry over.
DROP TABLE IF EXISTS records;
CREATE TABLE entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL, moves INTEGER NOT NULL,
  mode TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, solution TEXT NOT NULL,
  fp TEXT NOT NULL
);
CREATE INDEX entries_level ON entries (level);
