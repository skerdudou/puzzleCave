-- The ranking identity (design: docs/superpowers/specs/2026-12-07-ranking-id-design.md). The
-- entries so far had no owner: they are wiped, as agreed with the user. Each entry now belongs to
-- an owner, the hex SHA-256 of the player's ranking id (the id itself is never stored), and an
-- owner holds one place per level.
DELETE FROM entries;
ALTER TABLE entries ADD COLUMN owner TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX entries_owner_level ON entries(owner, level);
-- The best record sent without an id per level (never listed): a later id-less run opens a GitHub
-- issue only when strictly below it, so a resent record opens no second issue.
CREATE TABLE anon_records (level TEXT PRIMARY KEY, moves INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
