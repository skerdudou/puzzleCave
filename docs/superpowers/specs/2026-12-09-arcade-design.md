# Arcade mode: design

Date: 2026-12-09. Status: the prototype (branch `worktree-arcade-proto`, up to 9380458) was
validated by the user; the decisions under "Proposed" still need the user's go.

## Intent

A second way to play: an endless cave scrolling right, a wall of fire coming from the left,
faster and faster. The player survives as long as they can, solving small push puzzles under
pressure; the score is the time survived. A run is checked on the server by replaying it from its
seed and its moves, and ranked.

## Decisions made with the user (prototype)

- **The run** (`packages/core/src/arcade`, pure and deterministic): ticks of 25 ms; a move at
  most every 4 ticks (so two moves never share a tick); a run is its seed and its moves
  `(tick, dir)`, and `replayArcade` plays it again exactly.
- **The fire**: comes from the left at 1.5 columns a second, 2 after 5 s (in a straight line), then 0.15 more each minute, smoothly, up to 3 from 6 min 45 s (the user, 2026-12-15; before: 1.8, rising to 2.2 between 2 and 4 minutes, steady after, 2026-12-13);
  the player dies when it reaches the middle of their cell. Drawn as a wall of fire (breathing
  gradient, waving flames, embers).
- **The reach**: the player may go no further than `reachAt(redX)` columns ahead of the fire,
  40 at first, growing to 60 by column 170, barred like a wall (the user, 2026-12-15: twice the
  first reach of 20 to 30, to stop the lull at 30–45 s). The view keeps its size (half the reach plus the glimpse) and scrolls in
  that zone with the player: still in its first and last fifth, a smooth curve between, eased
  (0.4 s), and a ratchet since 2026-12-18: it never goes back left but to keep the player one column in
  from its left edge (going back and forth made one sick); a darkened glimpse past the reach growing from 0 to 5 columns, and a red glow on the
  view's left edge while the fire is out of sight.
- **The cave**: hand-drawn pieces of 7, 9, 11 or 13 rows, upside-down flips allowed, no left-right
  mirror; the open band grows with the distance (7 rows, 9 from column 36, 11 from 110, 13 from
  180, inside a 15-row strip); a piece goes in a band 0 to 2 rows higher than itself, the rest of
  the band rock, at a height where one of its left doors meets the strip's end (walls meet with
  no empty column). Some pieces wind back left. Each piece is checked passable from any left door
  to every right door (barrels pushed), as drawn and upside down.
- **Phases** (`phaseAt`, the steps of `BANDS`: `[[0, 7], [36, 9], [110, 11], [180, 13]]`): walls
  first; water (deadly), barrels (sink into water as a bridge) and gravel (a barrel may leave it,
  never come back) from column 36; keys and doors, in harder pieces, from column 110; the band of
  13 rows from 180.
- **Rocks**: from 60 s, in waves of 5 s every 16 s, from 5 minutes growing to 8 s every 10 s at 8 minutes, each announced by a quake; a rock's shadow
  grows for about a second (1.1 s, shortening to 0.7 s as the run goes), drawn over the player; under it at the impact, the player dies; a
  fallen rock bars its cell 1 s (2 s until 2026-12-18), then breaks.
- **The view**: the art smoothed through xBR (terrain by pages of 8 columns), the zoom easing out
  continuously along the run (at the reach's edge: each band shown from the column it starts),
  deep rock dark with a grain.
- **Debug**: the run as text `arcade <seed> <end tick> <moves>` (`formatArcadeRun` /
  `parseArcadeRun`), copied with C; `?seed=` forces a cave.

## Proposed (to confirm with the user)

1. **Access**: a menu button "Arcade" under "Jouer", for everyone, behind a release switch like
   the cloud's: the preview gets it at once; the release once the repository variable
   `ARCADE_IN_RELEASE` is `1`.
2. **Ranking**: one all-time **top 100** of arcade runs (the user), by time survived (ticks,
   higher is better; equal: the earlier run first), one place per player (the ranking id's
   SHA-256, as the levels' rankings), shown as `???` or the player's initials. Players taking no
   part send nothing.
3. **Seeds are the game's own** (the user: a server-signed seed is not worth it). A seed only
   lets a player pick an easy cave and learn it; a bot beats any human on any seed within seconds
   anyway, as the solver does on the levels. The Worker replays every run sent, so a ranked run
   is a legal one (no impossible move), and **a seed appears at most once in the top 100**.
4. **Offline**: a run played offline is ranked all the same: kept in the retry queue and sent at
   a later launch, like the levels' records.
5. **No rules versions** (the user: YAGNI). The pinned reference run in the core's tests still
   catches an unintended change. Accepted risk: after a change to the pieces or the rules, a game
   still cached on a phone sends runs the Worker replays otherwise (`bad-run`) until it updates.
6. **Save**: `arcade?: { best: number; at: number }` (ms survived, when), the Drive merge keeping
   the larger best; no save version change (an optional field, as `ranking`).
7. **The end screen**: cause, time, "record !" (the player's own), the place when ranked
   ("Classé 3e"), buttons Rejouer / Classement / Menu; the debug copy only in the dev server and
   the preview's author mode.
8. **Music of its own**: "Chasing Villains" by Eric Matyas (soundimage.org, already credited),
   `public/music/Chasing-Villains.mp3` (converted from the user's OGG to 128 kbit/s MP3 like the
   other tracks), key `music-arcade`, at its own pace (no speeding up: the user).
9. **A countdown** (the user's idea): "3", "2", "1", then "GO !" in the middle, a beep each,
   about 0.7 s a step, over the still cave and fire; the run (ticks, fire) starts at "GO !", keys
   pressed before are ignored; again at each "Rejouer". The game's side only: the run and its
   replay are unchanged. During the countdown the flames (already burning: their simulation run
   ahead) slide in from the screen's left edge, in place at "GO !" (the user's idea, display only:
   the fire's front in the run does not move before "GO !").
10. **Out of scope for now**: achievements, a daily seed, a replay viewer of arcade runs.
11. **Statistics of arcade runs** (the user: all four), on the author's stats page, over the
    players active in 30 days, through the anonymous stats as they are (same switch, no new
    route): the players' best time (histogram, 15 s buckets); deaths by cause (fire, water, rock)
    and phase (walls, water, keys and doors, 13 rows); runs per day and the median run; the
    deadliest pieces (the piece under the player at death).

## Later (noted with the user, not in this plan)

- **A ranking of the month** beside the all-time top 100 (an all-time board sets; a monthly one
  gives everyone a chance again). The game would then also send the month's personal bests, not
  only all-time ones. To weigh once the mode is seen to be played.

## Constraints

- Free tiers only: the existing records Worker and D1 (one Worker for release and preview).
- **The Worker's CPU**: the free plan announces about 10 ms of CPU a request. After the core's
  optimisation (2026-12-09), 15 minutes of play cost 3.2 ms warm and 14 ms cold in Node. On a
  real Worker (a temporary one, deleted since; 130 requests read through `wrangler tail`):
  median 7 ms for 2.5 min of play, 16 ms for 5 min, 20 ms for 15 min, from 2 to 61 ms for the
  same work depending on the machine; and **no request was cut, even at 602 ms of CPU**. The
  limit is not enforced on this account today, but it is documented: a run is checked in one
  request, and replaying in signed slices (plan, Task 1b) stays ready should runs start failing
  with error 1102.
- Privacy: the arcade ranking is the same service as the levels' (the same ranking id and
  initials, chosen on the welcome screen); the privacy page names the arcade too.
- 5 languages (fr, en, de, es, it); screens fit 320×568; keyboard and touch.
- The core stays deterministic across engines: no `Math.random`, no `Date`, no locale-dependent
  call in `packages/core/src/arcade`; floats only from `+`, `*`, `/` (IEEE, the same everywhere).

## Revision 2026-12-12 (the user, after the first release in the preview)

1. **A menu of its own.** The main menu's "Arcade" opens an arcade menu: the title, the
   player's best (and their place when ranked), **Jouer** (the countdown, then the run),
   **Classement** (the top 100), **Retour** (the main menu). No "how to play" screen. The arcade
   music plays from this menu. The end screen's "Menu" and Escape during a run go back to it;
   the ranking screen opened from it returns to it.
2. **Controls: the keyboard or a d-pad, nothing else.** On a touch screen the arcade shows the
   levels' d-pad (at the bottom in portrait, at the right side in landscape, as in a level); a
   button held walks on at 10 steps a second. The drag joystick goes: no swipe, no tap zones in
   the arcade.
3. **The same view for everyone.** The view is a fixed window counted in cells: the fire's
   BEHIND columns, the reach and the preview past it, over the band's rows (as today's
   `zoomTo` computes them), scaled as large as fits the free space (beside or above the d-pad),
   centred, and everything outside it opaque (deep rock). Whatever the screen (portrait,
   landscape, desktop), a player sees exactly the same cells; only their size changes. The
   rules and the replay are unchanged: runs already ranked stay valid.
