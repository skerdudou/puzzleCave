# Anonymous play statistics: design

Date: 2026-12-06. Status: draft, waiting for the user's review.

## Intent

The user wants to know three things:
- whether the game is played (players, launches, play time);
- how far players get (progress through the chapters);
- whether the medal thresholds are tuned right: moves and time, gold and platinum, per level.

The effort a level takes matters as well as the best score: how many attempts until the first win, and where players give up.

The numbers are read on a "Stats" page that only exists in the preview build.

## Goals

- One anonymous, random player id. It follows the player through the Drive sync and an export or import.
- Per player: launches, play time, game version. Release and preview players are counted together, with no separation (the user's choice).
- Per player and level:
  - the level's progress as the save holds it (completed, best moves and time, medals, master bests);
  - the total attempts;
  - the attempts it took to win the level the first time.
- A Stats page in the preview only, with aggregates and never a single player's row:
  - active players over 7 and 30 days, and the total;
  - median launches and play time;
  - progress per chapter;
  - per level:
    - how many players finished it;
    - the median attempts to the first win;
    - the median best moves and best time, next to the gold thresholds;
    - the share of players with gold (moves), gold (time) and platinum;
    - a warning when gold looks too hard.

## Non-goals

- No event log of single runs, no paths, no replays.
- No page-view or traffic analytics (Cloudflare Web Analytics could come later, separately).
- No real-time numbers: a delay of minutes to a session is fine.
- No stats screen inside the game.

## Anti-goals (failure even if it works)

- Anything that ties the id to a person: no IP, no Google account, no e-mail, no trigram, no user agent. The stats id and the ranking initials are never sent together.
- The stats using up the shared D1 write quota, so that ranking submissions fail.
- Any public endpoint that serves one player's row.
- Leaving the scope of the French CNIL exemption for audience measurement, which would then require a consent banner (see Constraints).

## Constraints

- **Free tiers only**, with the existing Worker `puzzlecave-records` and its D1 database (see the live-records design). One Worker and one D1 serve both the release and the preview.
- **D1 free plan** (since 2026-09-01, queries fail once a daily limit is exceeded):
  - 100,000 rows written per day, and an index adds one write per indexed row;
  - 5 million rows read per day.

  Workers allow 100,000 requests per day and about 10 ms of CPU per request.
- **CNIL exemption from consent**: audience-measurement tracers are exempt only under these conditions:
  - the purpose is measuring the app's audience, for the publisher alone;
  - only anonymous statistics come out;
  - nothing is cross-checked with other processing or shared;
  - users are informed (the privacy page);
  - they can object (an opt-out);
  - the id lives **at most 13 months and is not extended on each visit** (a CNIL recommendation, which the user chose not to follow: see "No renewal");
  - the data is kept **at most 25 months**.

  Sources: cnil.fr "Cookies : solutions pour les outils de mesure d'audience" (2025-07) and the FAQ on the 2026 guidelines.
- Expected size: tens to hundreds of active players a day. The design must stay well inside the quotas up to about 4,000 daily active players (see Budget).

## Approaches considered

1. **The existing Worker and D1, with one row per player and one row per player and level** (chosen by the user).
   - The client sends only what changed.
   - D1 computes the aggregates in SQL.
   - The rows stay detailed, so new questions can be asked later.
2. **The existing Worker, with one JSON blob per player.** It is simpler to write, but every statistic must unpack the JSON, and each send rewrites everything. It gets slow and expensive at a few hundred players. Rejected.
3. **A third-party tool or Workers Analytics Engine.** It is built for events and visits, not for "each player's current state":
   - medal shares and progress do not fit it;
   - Analytics Engine keeps 3 months only;
   - reading it needs an account token.

   Rejected.

The page is a separate `stats.html` that only the preview build contains (the user's choice), rather than a scene in the game.

## Decisions made with the user

- The id is in the save, so it follows the Drive sync and an export or import.
- "Erase progress" draws a new id: the player starts over as a new player.
- The page is in the preview only and serves aggregates only. The preview URL is secret, and the preview build also carries a key that the Worker checks before serving `/stats` (proposed, and not refused).
- Stats are on by default, with a switch in Options and a section in the privacy page.
- Content of the page as sketched in the conversation ("ok pour un premier jet"):

```
Joueurs  actifs 7 j : 42   30 j : 118   total : 305
Lancements / joueur (médiane) : 6     Temps de jeu médian : 1 h 20

Avancement   Ch.1 ████████ 100%   Ch.2 █████ 61%   Ch.3 ██ 22% ...

Niveau  Finis  Essais→1re vict.  Coups méd.  Or coups  Temps méd.  Or temps  Plat.
pc-01    305        1               14         92%        0:21       71%      40%
pc-17     88        9               63         31%        2:40       12% ⚠    3%
```

## Design

### Client: what is kept and where

**In the save**, a new optional top-level field:

```ts
stats?: {
  id: string | null;   // 22 chars base64url from 16 random bytes; null: the player opted out
  since: number;       // ms: when this id was drawn
  changed: number;     // ms: the last change of this field (new id, opt-out, opt-in)
}
```

- `parseSave` reads it and checks its shape. Without the field, the game creates it at boot with `changed: 0`, so that any explicit decision from another device (opt-out, opt-in, erase) wins the merge over it (revision after the Task 4 review).
- **The opt-out is per player, not per device** (my call). It lives in this field, which is synced, and not in `Settings`, which stays on each device. Turning it off on one device stops every connected device, so another device cannot bring the deleted rows back.
- **Cloud merge** (`cloud/merge.ts`): the side with the newer `changed` wins the whole field. The latest decision wins:
  - a new id (erase, opt-in) or an opt-out is never undone by an older id from another device;
  - two devices that each drew an id before being connected keep the later one;
  - the other id's server rows simply go stale;
  - a `resetAt` merge, where the newer save wins wholesale, carries that save's field as it is;
  - the field travels in `exportCloud` like `trigram`.
- **Erase progress** (`OptionsScene.eraseProgress`): a new id with `since = changed = now`, unless the player opted out.
- **Import**: the imported save's field. Two people sharing one save share an id; that case is rare and accepted.
- **No renewal (the user's choice).** The id lives as long as the save, until an erase or an opt-out. CNIL *recommends* a tracer lifetime of 13 months, not extended on visits. That is a recommendation, not one of the stated conditions. The user accepts the small risk in exchange for unbroken stats: no player counted twice, and no attempt history lost. `since` is kept, so a lifetime can still be added later.

**Outside the save**, a separate localStorage key (`puzzlecave.stats.v1`, with a preview variant like the other preview keys) holds what is not yet acknowledged by the Worker. It is per device and never synced.

```ts
{
  device: string;              // random, 22 chars, per device: batch numbers are per device
  seq: number;                 // last batch number used on this device
  sentFor: string | null;      // the id the last acknowledged batch was for
  outgoing: Batch | null;      // frozen, sent, not yet acknowledged
  pending: Deltas;             // accumulating since outgoing was frozen
}
Deltas = {
  launches: number;
  playMs: number;
  levels: Record<string, { attempts: number; winAt: number | null }>; // see attempts below
  touched: string[];           // levels whose progress changed (wins, better scores)
}
```

**Why deltas and not counters in the save.** This is a call I made, and it differs from "attempts could be in the save".
- Counters in the save would need a cross-device merge. Two devices that sync would add each other's counts twice.
- With deltas, each device sends what it counted itself, and the Worker adds them up. Nothing needs merging, and the save stays as it is apart from the id.
- The cost: deltas not yet sent are lost if the device's storage is wiped. That is acceptable for statistics.

**What is counted:**
- **Launch**: once per page load (`app.init`), not on returning from the background.
- **Play time**: the time the page is visible, measured from `visibilitychange`, with no idle detection. It is added to `pending.playMs` when the page is hidden and before each send. One stretch counts at most 30 minutes, which guards against a tab left open while asleep. That cap is the builder's to tune.
- **Attempt**: a run of a level in which a first move was played (`GameScene.move`, at the `clock.begin` point, normal and master modes alike). A restart followed by a move is a new attempt. Opening a level and leaving without moving counts nothing. A normal-mode restart undone with Undo is not a new attempt: count only at the first move after the restart, and decrement if the restart is undone. The builder decides how.
- **First win**: when `finish()` records a win on a level whose record was not yet `completed`, `winAt` is set to the number of attempts on that level in this delta, the winning one included, if `winAt` is still null.
- **touched**: the level, on any `finish()` that changes its record.

**When it sends:**
- At boot, after `app.init`, the client sends `outgoing` if there is one; otherwise it freezes `pending` into a new batch if it has anything.
- When the page is hidden, it sends with `fetch(..., { keepalive: true })` if no batch was acknowledged in the last 15 minutes, so in practice once per session.
- Freezing a batch gives it `seq + 1`. A batch is resent with the same `seq` until it is acknowledged, then cleared. New deltas meanwhile go to `pending`.
- **Full send**: when `sentFor !== save.stats.id`, the batch carries every level of the save, not only `touched`. That covers a new id, a merge that changed the id, an import, an erase and the first send after the feature ships. Existing players' progress therefore appears at once.

**Off switch** (the label "Anonymous statistics" / "Statistiques anonymes", in Options with the other switches; on by default). It shows `save.stats.id !== null`.
- Off: `id = null`, `changed = now`. Nothing is counted or sent, and the pending deltas are dropped. One `POST /stats/forget` with the old id deletes its rows on the server (best effort). The local key keeps that id in a `forget` slot until the Worker acknowledges the delete, so the request is retried at the next boot.
- Turning it back on draws a new id.

**Gates:**
- The e2e tests send nothing unless they opt in (same pattern as records: `VITE_RECORDS_URL=http://records.test` and a localStorage opt-in).
- Dev uses `.env.development`, which points at the local Worker.
- The URL is the records Worker URL.

### Worker

**Migration `0002_stats.sql`:**

```sql
CREATE TABLE players (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,          -- the game version of the last batch
  first_seen INTEGER NOT NULL,    -- ms
  last_seen INTEGER NOT NULL,     -- ms
  launches INTEGER NOT NULL DEFAULT 0,
  play_ms INTEGER NOT NULL DEFAULT 0,
) WITHOUT ROWID;

CREATE TABLE player_levels (
  player TEXT NOT NULL,
  level TEXT NOT NULL,
  completed INTEGER NOT NULL,
  best_moves INTEGER, best_time_ms INTEGER,
  master_best_moves INTEGER, master_best_time_ms INTEGER,
  medal_moves TEXT, medal_time TEXT, medal_master TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  first_win_attempts INTEGER,     -- set once, never changed
  PRIMARY KEY (player, level)
) WITHOUT ROWID;

CREATE TABLE stats_budget (day TEXT PRIMARY KEY, rows INTEGER NOT NULL) WITHOUT ROWID;
```

`WITHOUT ROWID` with the natural primary key means no secondary index, so one write per row.

**`POST /stats`** (body capped at 64 KB, `content-type: text/plain` so that no preflight is needed). The body is JSON:

```
{ id, seq, version, launches, playMs,
  levels: [{ level, completed, bestMoves?, bestTimeMs?, masterBestMoves?, masterBestTimeMs?,
             medals: { moves?, time?, master? }, attempts, winAt? }] }
```

**Checks** (the reply is `{ok:false, reason}`, and the client drops a batch the Worker refuses for its content):
- the origin must be allowed (as for records);
- the id has the right format;
- each level appears at most once. **A level the Worker does not know is skipped and the rest of the batch is kept.** A new level on main reaches the preview before the Worker is redeployed, and its batches must not be dropped for that;
- the numbers are non-negative integers, with caps per batch: launches ≤ 50, playMs ≤ 24 h, attempts ≤ 500 per level;
- the medals are in the enum.

No replay and no proof: a forged batch can distort the numbers, which is accepted for statistics.

**Idempotence**: batches are numbered per device, and two devices share an id through the Drive. The Worker therefore keeps `stats_devices(player, device, last_seq)` (`WITHOUT ROWID`, primary key `(player, device)`). If `seq <= last_seq` for that pair, it answers `{ok:true}` and writes nothing.

**Writes**, in one `batch()`:
- an upsert of the player: adds launches and play time, sets version and `last_seen`; the `stats_devices` row is upserted in the same batch;
- an upsert per level:
  - progress fields as sent;
  - `attempts += n`;
  - when `winAt` is given, `first_win_attempts = COALESCE(first_win_attempts, old attempts + winAt)`.

**Budget**: before writing, the Worker reads today's `stats_budget` (UTC day). If adding this batch would pass **STATS_DAILY_ROWS = 60,000**, it answers `{ok:false, reason:'busy'}` and the client keeps the batch for later. Otherwise it adds the number of rows to the budget in the same batch. This leaves at least 40,000 writes a day to the rankings.

**`GET /stats`**, for the page:
- `Authorization: Bearer <key>` checked against the secret **`STATS_KEY`**; the wrong key gets a 401, and a missing secret a 503;
- CORS allows the `authorization` header in the preflight;
- the result goes through the Cache API for 10 minutes, so that the page does not scan the tables on every load.

It returns aggregates only:
- players active over 7 and 30 days and total (by `last_seen`);
- median launches and play time over the players active in 30 days;
- per level:
  - players with a row, players who completed it;
  - the median `first_win_attempts`;
  - **histograms**, not stored medals:
    - best moves: one count per number of moves;
    - best time: one count per whole second;
    - master best moves;
    - `first_win_attempts`;
  - the count of grand master medals (`medal_master`);
- per chapter: the players who completed at least one level of it, and all of them.

**Why histograms and not the stored medals.**
- A stored medal was earned under the thresholds of its day.
- The release players' medals come from the release thresholds, while the page shows main's.
- With histograms, the page counts the best scores **against the current thresholds** of the bundle that serves it. It can then show the medians, the share with gold, silver or bronze for moves and time, and the share within the platinum bound (`platinumMoves`, grand master in master mode). It is also a base for a later "what if gold were X" view.

The histograms are `GROUP BY level, value` in SQL, so there are few rows per level. Medians come from them, in the page. The Worker does no per-player computing (CPU limit).

**`POST /stats/forget`** `{id}` deletes the player's rows.

**Retention**: a daily cron trigger (`[triggers] crons`, with a `scheduled` handler in `worker.ts`) deletes the players with `last_seen` older than 25 months, with their levels, and the `stats_budget` days older than 7 days.

### The Stats page

- `packages/game/stats.html` plus `src/stats/` is an extra Vite entry, added to `rollupOptions.input` **only when `VITE_PREVIEW=1`**. It is left out of the service worker precache.
- `build-site.sh` checks that the release has no `stats.html`.
- The key comes from `VITE_STATS_KEY`, set from a GitHub secret for the preview build only. The page uses the bundled level and chapter data, which holds the thresholds and the chapter order.
- The design is plain HTML and CSS, like `privacy.html`:
  - the player counts;
  - chapter bars;
  - one sortable table per chapter, with the columns of the sketch. "Plat." is the share of finishers whose best moves are within `platinumMoves`, in any mode. A "GM" column adds the share holding the grand master medal. Gold shares are computed from the histograms against the current thresholds.
- A **⚠ warning** shows when fewer than 15 % of the players who finished a level have gold. There is one warning for moves and one for time, and the 15 % threshold is a constant to tune. Hard levels and low counts are flagged as "few data" below 10 players.

### Privacy page

New section "Anonymous statistics / Statistiques anonymes", in English and French. It says:
- what is sent: a random id, launches, play time, version, and per level progress, medals and attempts;
- that nothing ties it to the player: no IP, no account, no initials;
- why it is collected: tuning the levels;
- how long: the id as long as the save (until an erase or the switch), the data 25 months after the last send;
- the Options switch, which also deletes the data on the server.

The "Nowhere else" line is updated.

### Budget

The estimates for about 4,000 active players a day:
- **writes**: one send, with a player row, a few levels and the budget row, writes about 6 to 10 rows. With 1 to 2 sends a day per player, that is about 8 × 1.5 × 4,000 ≈ 48,000. It stays under the 60,000 cap, which protects the rankings beyond that.
- **reads**: a `/stats` load reads every row, for example 4,000 × 30 = 120,000. Cached 10 minutes, that is far below 5 million.

Full sends after an id change, at most one per player, are bigger: up to the 100+ levels of the save. They count against the same cap.

## Left to the builder

- Exact names, the module layout (for example `packages/game/src/stats/`), the CSS of the page, and the SQL of the aggregates.
- How an undone restart avoids counting an attempt.
- The play-time stretch cap, and the per-batch caps, within reason.
- Unit tests in the style of the records Worker (`Deps`, in-memory store) and of `save.test.ts` and `merge` tests. One e2e test that a won level reaches a mocked `/stats` with its attempts.
- The DEVELOPMENT.md section:
  - setting `STATS_KEY` (`wrangler secret put`, in a real terminal) and the matching GitHub secret `VITE_STATS_KEY` for the preview build;
  - applying the migration remotely;
  - the cron.

## Calls made after the builder check (for the user to check)

- The opt-out is per player and synced (in `save.stats`), not a per-device setting.
- The merge rule is "the latest change of the stats field wins".
- An unknown level in a batch is skipped and the rest kept.
- The page computes medal shares from score histograms against the current thresholds, not from the stored medals.
- "Plat." is the share within `platinumMoves`, and "GM" is the share holding grand master.

## Revision after the Task 4 review (controller's rulings)

- **Per-device batch numbers.** Each batch carries a random `device` from the local key, and the Worker deduplicates on `(player, device)`. Without it, two devices sharing an id through the Drive would drop each other's batches as duplicates.
- **A field created at boot has `changed: 0`.** A fresh device then never undoes an opt-out made on another device.
- **An opt-out that arrives by a merge makes the device forget its old id** (the forget slot) and drop its pending counts, as a local opt-out does.
- **The winning run's attempt stays in the same batch as its `winAt`.** When a batch is frozen mid-run, one attempt of the open run is held back.
- The stats body cap is 64 KB, to leave room for a full send of a large save.

## Revision after the final review

- **The aggregates are cached in D1, not in the Cache API** (which does nothing on
  `*.workers.dev`). `GET /stats` serves the row `stats_cache` while it is less than 600 s old, else
  computes the aggregates again, stores them and counts that write in the day's `stats_budget`
  (one write per 10 minutes at most). The `masterMoves` histogram stays, for later per-level charts.
- **Chapter "any" and "all" count the players active in 30 days** (by `players.last_seen`), as the
  page divides them by the active30 count.
- **Any change of the save's id makes the device forget the previous one**: when the save's id is
  not the one this device last sent for (the cloud merge took the other device's id, an erase, an
  import or an opt-in drew a new one), that id goes to the forget slot, what was counted under it
  is dropped, and the new id gets a full send. An erased player is a new player; the old rows are
  deleted, not left stale.
- **A save without the `stats` field has not drawn an id yet**: it gets one (`ensureStats`, also
  after an import), and is never taken for an opt-out.
- **The hidden-page throttle counts from the last send attempt**, not the last acknowledgement: a
  Worker down or busy is asked again at most every 15 minutes.
