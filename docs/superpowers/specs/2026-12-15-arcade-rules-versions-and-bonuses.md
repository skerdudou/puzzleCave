# Arcade: rules versions in the Worker, keys and clocks on the way

Date: 2026-12-15. Status: implemented (rules 2), the switch off until the release.

Two changes, in this order: the rules versions first (Part A), because the bonuses (Part B) are
the first rules change they serve.

## Part A — the rules versions

### Why

The records Worker replays each run with its own copy of the core. A rules change (the fire, the
reach, the pieces, anything that changes what a list of moves does) makes the runs of a game not
yet updated replay differently: they are refused (`bad-run`) and the game drops them without a
word. The user (2026-12-15): keep whole copies of the engine and replay each run with the one of
its version, for a while (a week); ready now, turned on once the arcade is in the release.

### Decisions

1. **A rules number in the core**: `arcade.RULES` (an integer). The run's text carries it:
   `arcade/<rules> <seed> <end> <moves>`. A text without it (`arcade <seed> …`, every run sent up
   to now and every row on the board) is rules 1: the rules live since 71f0db0 (reach 40 to 60).
   Part B is rules 2.
2. **Frozen copies in the Worker**: `packages/records/src/arcadeRules/v<N>/` holds the arcade
   engine of rules N exactly as it was (world, chunks, rng, and the bits of the core they import:
   the directions table, the `Dir` type), made by a script (`npm run arcade:freeze`) that copies
   `packages/core/src/arcade/` and rewrites its imports to the copy. Frozen copies are never edited
   (a test checks each against a fingerprint recorded at the freeze). About 50 kB a version.
3. **The registry**: `arcadeRules/index.ts` maps each rules number to its replay and parser: the
   live core for the current one, the frozen copies for the older ones, each with the date it is
   accepted until (`acceptUntil`, written by the freeze script: the freeze's day + 7 days, editable
   by hand).
4. **The switch**: the Worker variable `ARCADE_GRACE`. Off (the default, until the release): only
   the current rules are accepted, as now. On: an older version is replayed with its copy until its
   date.
5. **A clear refusal**: a run of an unknown or expired version is refused as `outdated` (not
   `bad-run`). The game says it ("Game updated: this run can't be ranked") on the end screen and
   drops it from its queue; a queued run refused so is dropped too.
6. **The board** keeps every run as its text, version included: an old run stays valid where it
   is (the board is kept across rules changes, the user's choice of 2026-12-13).
7. **The safeguard**: a test replays a few fixed runs (seeds and moves of the test bot) and checks
   their outcome against a recorded table tagged with `RULES`. A change to the rules without a new
   `RULES` fails it; a new `RULES` without a frozen copy of the previous one fails another test.
   DEVELOPMENT.md gets the procedure: freeze, bump `RULES`, record the table, deploy the Worker
   with the preview.

### Out of scope

The game never replays runs itself (only the Worker does): it needs no old copies.

## Part B — keys and clocks (rules 2)

### Decisions

1. **Where**: every 100 columns, on the entry cell of the first piece laid from column 100·k
   (k = 1, 2, …): its first column, on the left door that meets the way (the first one from the
   top when several do). The player walks over it anyway: the bonus is free. A cell that cannot
   take it (a thing on it already, not floor) passes the bonus to the next piece.
2. **Which**: k odd a key, k even a clock: a key at 100, a clock at 200, a key at 300, a clock
   at 400… The first key comes before the first doors (column 110); keys are already carried from
   piece to piece (`run.keys`).
3. **The clock**: picked, it stops the fire for 5 s (200 ticks): the red front stands still. The time goes on (the score,
   the fire's speed ramp, which goes by time). A clock picked while the fire stands still adds its
   5 s to what is left. Changed 2026-12-18 (rules 2 in place, preview only): the reach's edge no
   longer stands still with the fire; it goes on at the fire's pace, and what it gains on the fire
   is kept for the rest of the run (`ArcadeRun.gained`): the first clock above all helps the player
   ahead, who gained nothing before. No rock comes while the fire stands still either: the waves' calendar goes by the
   rocks' own time, which stands still with the fire (the rocks already warned fall, the fallen
   ones break, as ever).
4. **On screen**:
   - the clock: a new 16 px sprite (a small round clock) on its cell; a sound on pickup;
   - while the fire stands still: a clock icon and the seconds left beside the time; the fire's
     flames keep moving but its front no longer comes on;
   - **the keys as icons**: one key icon per key carried, beside the time (in place of
     "Keys 2"); when they do not fit in the room left on the heading's line, one icon and "×N".
5. **Dead-end clocks** (placed by hand in chosen pieces, a detour to choose): later, after
   playing with the junction bonuses (the user, 2026-12-15).
6. **The Worker** is deployed with rules 2 and the preview together (the switch still off).

### Out of scope

No new statistics for the bonuses for now.
