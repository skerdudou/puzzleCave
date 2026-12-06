# Anonymous play statistics: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The game sends anonymous per-player statistics (launches, play time, per-level progress and attempts) to the records Worker, which stores them in D1. A page that only the preview build contains shows aggregates from them.

**Architecture:**
- The save holds only `stats: {id, since, changed}`.
- Each device counts deltas in its own localStorage key and sends them in numbered batches (idempotent by `seq`). The Worker adds them up into two `WITHOUT ROWID` tables, under a daily write budget.
- `GET /stats` serves aggregates and histograms, behind a key, to `stats.html`, an extra Vite entry built only with `VITE_PREVIEW=1`.

**Tech stack:** TypeScript, Vitest, Cloudflare Workers with D1 (wrangler 4), Phaser 4 with Vite, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-analytics-design.md`. Read it first: the plan argues from it.

## Global constraints

- Free tiers only.
- One Worker (`puzzlecave-records`) and one D1 for the release and the preview. Release and preview players are not separated.
- No IP, user agent, trigram or Google data is ever stored or sent with the stats. The stats id and the trigram never go in the same request.
- Values the spec fixes:

  | Value | Setting |
  |---|---|
  | `STATS_DAILY_ROWS` | 60,000 |
  | stats body cap | 32 KB |
  | caps per batch | launches ≤ 50, playMs ≤ 86,400,000, attempts ≤ 500 per level |
  | send throttle when the page is hidden | 15 min |
  | one visible stretch counts at most | 30 min |
  | `/stats` cache | 600 s |
  | retention | 25 months (760 days) after `last_seen` |
  | `stats_budget` rows kept | 7 days |
  | page warning | gold share < 15 % |
  | "few data" | fewer than 10 finishers |

- The id is 16 random bytes in base64url (22 characters, `/^[A-Za-z0-9_-]{22}$/`). It is **never renewed** on a timer.
- Storage keys: `puzzlecave.stats.v1` in the release, `puzzlecave.preview.stats.v1` in the preview.
- Chat with the user in French. Code, comments, commits and docs in English, in the style of the files around (full-sentence comments).
- Never edit a `package.json` while Playwright runs. Full suites only after the user's visual OK of the page.
- Secrets never pass through the conversation. The user sets `STATS_KEY` with `wrangler secret put` and the GitHub secret `VITE_STATS_KEY` himself.

## Review focus

1. **A batch sent at `pagehide` whose answer is lost** is resent with the same `seq` at the next boot. The Worker must not add it twice.
2. **Two devices on one Drive save with different ids**: after the merge, both use the id of the newer `changed`. An opt-out on one device is not undone by the other's older id.
3. **A level on main that the deployed Worker does not know**: that level is skipped and the rest of the batch is stored.
4. **The budget is reached**: the reply is `busy`, the client keeps the batch, and the rankings still work.
5. **The release build contains no `stats.html` and no stats key.** `build-site.sh` checks both.

Each item has a test in the task that owns it (marked **RF1** to **RF5**).

---

## File map

**Worker (`packages/records`)**

| File | Role |
|---|---|
| `migrations/0002_stats.sql` | the three tables (spec › Worker) |
| `src/statsBatch.ts` | the wire types, and `parseBatch` (validation) |
| `src/statsStore.ts` | the `StatsStore` interface and `D1StatsStore` (all the SQL) |
| `src/sqliteD1.ts` | **test only**: a D1-like adapter over `node:sqlite`, so the tests run the real SQL |
| `src/stats.ts` | the route handlers: `postStats`, `postForget`, `getStats`, `scheduledPurge` |
| `src/router.ts` (modify) | `Env.STATS_KEY?`; the routes; the preflight allows `authorization`; `Deps.stats?` |
| `src/worker.ts` (modify) | `scheduled` handler |
| `src/levels.ts`, `scripts/buildLevels.ts`, `src/testing.ts`, `src/levelsData.ts` (modify) | `LevelsFile.chapters: string[][]` (level ids per chapter, in order) |
| `wrangler.toml` (modify) | `[triggers] crons = ["17 3 * * *"]` |

**Game (`packages/game`)**

| File | Role |
|---|---|
| `src/stats/identity.ts` | `newStatsId`, `ensureStats`, `optOut`, `optIn`, `mergeStats` |
| `src/stats/tracker.ts` | the local key and the counting: launches, play time, attempts, wins, freezing a batch, acknowledgements |
| `src/stats/api.ts` | `postBatch`, `postForget`, `fetchStats`, the e2e gate |
| `src/stats/index.ts` | the wiring: start, visibility, send policy; the hooks `statsAttempt` and `statsFinished` |
| `src/save.ts`, `src/cloud/merge.ts`, `src/app.ts`, `src/scenes/GameScene.ts`, `src/scenes/OptionsScene.ts`, `src/i18n.ts` (modify) | the hooks |
| `stats.html`, `src/statsPage/main.ts`, `src/statsPage/compute.ts`, `src/statsPage/style.css` | the page |
| `vite.config.ts` (modify) | input `stats.html` only when preview; `globIgnores` |
| `public/privacy.html` (modify) | the statistics section, English and French |
| `e2e/stats.spec.ts` | the end-to-end test |

**Repository**

- `.github/workflows/pages.yml`: `VITE_STATS_KEY` from secrets.
- `.github/scripts/build-site.sh`: passed to the preview build only, plus the checks.
- `DEVELOPMENT.md`: a "Play statistics" section.

---

### Task 1: Worker storage — migration, batch parsing, D1 store

**Files:**
- Create: `packages/records/migrations/0002_stats.sql`, `src/statsBatch.ts`, `src/statsStore.ts`, `src/sqliteD1.ts`
- Test: `src/statsBatch.test.ts`, `src/statsStore.test.ts`

**Interfaces:**
- Produces, in `statsBatch.ts`:
  ```ts
  export type Medal = 'gold' | 'silver' | 'bronze'; export type MasterMedal = 'master' | 'grandMaster';
  export interface LevelDelta { level: string; completed: boolean; bestMoves?: number; bestTimeMs?: number;
    masterBestMoves?: number; masterBestTimeMs?: number;
    medals: { moves?: Medal; time?: Medal; master?: MasterMedal }; attempts: number; winAt?: number }
  export interface Batch { id: string; seq: number; version: string; launches: number; playMs: number; levels: LevelDelta[] }
  export const ID_RE = /^[A-Za-z0-9_-]{22}$/;
  export function parseBatch(raw: unknown, known: (level: string) => boolean): Batch | null
  ```
  `parseBatch` returns null on a bad shape (id, seq ≥ 1, version a string of at most 32 characters, caps, enums, the same level twice). It **drops** the unknown levels and keeps the rest (RF3).
- Produces, in `statsStore.ts`:
  ```ts
  export type ApplyResult = 'ok' | 'duplicate' | 'busy';
  export interface StatsAggregates {
    players: { active7: number; active30: number; total: number };
    medianLaunches: number | null; medianPlayMs: number | null;   // over the players active in 30 days
    levels: Record<string, { players: number; completed: number; firstWinMedian: number | null;
      grandMasters: number; moves: [number, number][]; timeS: [number, number][];
      masterMoves: [number, number][]; firstWin: [number, number][] }>;  // [value, count], value ascending
    chapters: { first: string; any: number; all: number }[];
  }
  export interface StatsStore {
    apply(b: Batch, now: number, dailyRows: number): Promise<ApplyResult>;
    forget(id: string): Promise<void>;
    purge(now: number): Promise<void>;
    aggregates(now: number, chapters: readonly (readonly string[])[]): Promise<StatsAggregates>;
  }
  export class D1StatsStore implements StatsStore { constructor(db: D1Database) }
  export const STATS_DAILY_ROWS = 60_000;
  ```
- Produces, in `sqliteD1.ts` (test only): `export function sqliteD1(): D1Database`. It covers `prepare().bind().run()/all()/first()` and `batch()` over `DatabaseSync(':memory:')`, and runs every `migrations/*.sql` file at creation.

**Notes:**
- `apply` checks `last_seq` first, then the budget: the rows of this batch are `1 + levels.length + 1`. If `today + rows > dailyRows`, it returns `busy` and writes nothing. Otherwise one `db.batch([...])` holds:
  - the player upsert (`launches += `, `play_ms += `, `version`, `last_seen`, `last_seq`, `first_seen` only on insert);
  - the level upserts (progress as sent; `attempts += n`; `first_win_attempts = COALESCE(first_win_attempts, <old attempts> + winAt)` when `winAt` is given);
  - the budget upsert. The day is the UTC date `YYYY-MM-DD`.
- `aggregates` medians: launches and play time with `ORDER BY … LIMIT 1 OFFSET count/2`; `firstWinMedian` from the `firstWin` histogram.
- Time histograms are in whole seconds: `best_time_ms / 1000`, integer division.
- `chapters`: for each list, the players with at least one level of it completed (`any`) and those with all of them completed (`all`). `first` is the list's first id.

- [ ] **Step 1: Write the failing tests.**
  - `statsBatch.test.ts`:
    - `accepts a well-formed batch`;
    - `drops unknown levels and keeps the rest` (**RF3**);
    - `refuses a bad id, a seq of 0, a negative number, launches 51, playMs above a day, attempts 501, an unknown medal, a level twice` (one `it.each` row each, expecting `null`).
  - `statsStore.test.ts`, over `new D1StatsStore(sqliteD1())`:
    - `adds launches, play time and attempts across batches`;
    - `ignores a batch whose seq is not above last_seq` (**RF1**): apply seq 1 twice, and the totals equal one application, the second returning `'duplicate'`;
    - `sets first_win_attempts once: earlier attempts plus winAt`: batch 1 with attempts 3 and no win, batch 2 with attempts 2 and `winAt` 1, so 4. Batch 3 with `winAt` 1 leaves 4;
    - `returns busy past the daily budget and writes nothing` (**RF4**): `dailyRows` 3 and a batch of 2 levels give `'busy'`, with the totals unchanged;
    - `forget deletes the player and its levels`;
    - `purge deletes players unseen for 760 days and budget days older than 7`;
    - `aggregates: active counts, medians, histograms, grand masters, chapter any/all` (3 players with hand-picked values; assert the exact object).
- [ ] **Step 2:** Run `npx vitest run packages/records/src/stats` and expect failures (modules missing).
- [ ] **Step 3:** Write the migration (the spec's SQL without the `channel` column), `sqliteD1`, `parseBatch` and `D1StatsStore`.
- [ ] **Step 4:** Run `npx vitest run packages/records` and expect everything to pass.
- [ ] **Step 5:** Commit: "Records Worker: stats storage (migration, batch parsing, D1 store)".

### Task 2: Worker routes, chapters in the bundle, cron

**Files:**
- Create: `packages/records/src/stats.ts`
- Modify:
  - `src/router.ts`, `src/worker.ts`, `wrangler.toml`;
  - `src/levels.ts` (`LevelsFile`), `scripts/buildLevels.ts`, `src/testing.ts` (`packEntries` also returns `chapters`), `src/levelsData.ts` (`export const chapters: string[][]`);
  - `.dev.vars.example` (`STATS_KEY=`).
- Test: `src/stats.test.ts`; extend `src/worker.test.ts` for the preflight.

**Interfaces:**
- Consumes: Task 1 (`parseBatch`, `StatsStore`, `D1StatsStore`, `STATS_DAILY_ROWS`).
- Produces: `Env.STATS_KEY?: string` and `Deps.stats?: StatsStore`. The routes:

  | Route | Answers |
  |---|---|
  | `POST /stats` | body text/plain JSON ≤ 32 KB → `{ok:true}`; `{ok:false, reason:'bad-request'}` with status 400; `{ok:false, reason:'busy'}` with status 503 |
  | `POST /stats/forget` | `{id}` → `{ok:true}` |
  | `GET /stats` | `Authorization: Bearer <STATS_KEY>` → `StatsAggregates`, with `Cache-Control: no-store`, cached server side through `caches.default` for 600 s under a fixed internal key; 401 with a wrong or missing key; 503 when `STATS_KEY` is unset |
  | `scheduled` | calls `store.purge(Date.now())` |

  A duplicate batch also answers `{ok:true}`. The preflight allows `content-type, authorization`.

- [ ] **Step 1: Write the failing tests** in `stats.test.ts`, through `handle(request, env, { stats: new D1StatsStore(sqliteD1()) })`:
  - `stores a batch and answers ok`;
  - `answers ok to a resent batch without counting it twice` (**RF1**, end to end);
  - `answers 400 to a malformed body and to a body over 32 KB`;
  - `answers 503 busy past the budget`;
  - `GET /stats needs the key` (401 without, 401 wrong, 200 right, 503 unset);
  - `GET /stats chapters come from the bundled chapters`: the first chapter's `first` is `chapters[0][0]`;
  - `refuses an origin that is not allowed` (no CORS header, as for `/submit`);
  - in `worker.test.ts`: `preflight allows the authorization header`.

  `caches` is absent under Node: `getStats` skips the cache when `typeof caches === 'undefined'`.
- [ ] **Step 2:** Run `npx vitest run packages/records` and expect the new tests to fail.
- [ ] **Step 3:** Implement `stats.ts` and the router wiring, add `scheduled` to `worker.ts`'s default export, add the cron and the chapters.
- [ ] **Step 4:** Run `npx vitest run packages/records` and `npx tsc -p packages/records --noEmit` (or the repo's `npm run typecheck`); both must pass.
- [ ] **Step 5:** Run `npx wrangler deploy --dry-run` in `packages/records` (after `npm run build:levels`). It must bundle without an error. Deploy nothing.
- [ ] **Step 6:** Commit: "Records Worker: /stats routes, chapters bundled, daily purge".

### Task 3: The id in the save — parse, merge, erase, import

**Files:**
- Create: `packages/game/src/stats/identity.ts`
- Modify: `src/save.ts` (`SaveData.stats?`, `parseSave`), `src/cloud/merge.ts`, `src/scenes/OptionsScene.ts` (`eraseProgress`)
- Test: `src/stats/identity.test.ts`; add cases to `src/save.test.ts` and `src/cloud/merge.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface StatsIdentity { id: string | null; since: number; changed: number }
  export function newStatsId(random?: (n: number) => Uint8Array): string        // 22 chars base64url
  export function ensureStats(data: SaveData, now: number): StatsIdentity       // creates {id, since: now, changed: now} when absent
  export function optOut(data: SaveData, now: number): string | null            // id → null, changed = now; returns the old id
  export function optIn(data: SaveData, now: number): void                      // new id, since = changed = now
  export function renewOnErase(data: SaveData, now: number): void               // new id unless opted out
  export function mergeStats(a?: StatsIdentity, b?: StatsIdentity): StatsIdentity | undefined  // newer `changed` wins; equal: a
  ```

- [ ] **Step 1: Write the failing tests.**
  - `identity.test.ts`:
    - `newStatsId gives 22 base64url chars`;
    - `ensureStats creates once and keeps it`;
    - `optOut nulls the id and returns the old one`;
    - `optIn draws a new id`;
    - `renewOnErase keeps an opt-out`;
    - `mergeStats: the newer changed wins, an opt-out included` (**RF2**).
  - `save.test.ts`: `parseSave keeps a well-formed stats field and drops a malformed one`.
  - `merge.test.ts`:
    - `mergeSaves takes the stats field with the newer changed` (**RF2**);
    - `a reset merge carries the newer save's stats field`.
- [ ] **Step 2:** Run `npx vitest run packages/game/src/stats packages/game/src/save.test.ts packages/game/src/cloud/merge.test.ts` and expect failures.
- [ ] **Step 3:** Implement. `exportCloud` already carries every non-settings field, so check that `stats` survives `exportCloud` → `importSave`. `eraseProgress` calls `renewOnErase(app.data, Date.now())`.
- [ ] **Step 4:** Run the same command; all pass.
- [ ] **Step 5:** Commit: "Save: the anonymous stats id (merge: the latest change wins; erase draws a new one)".

### Task 4: Counting and sending

**Files:**
- Create: `packages/game/src/stats/tracker.ts`, `src/stats/api.ts`, `src/stats/index.ts`
- Modify:
  - `src/app.ts` (start after `app.init`'s load);
  - `src/scenes/GameScene.ts`: in `move()`, when `!this.clock.started` just before `clock.begin`, call `statsAttempt(id)`; in `finish()`, call `statsFinished(id, previous, record)` after `recordRun`.
  - `packages/game/.env.development` unchanged (records URL already local).
- Test: `src/stats/tracker.test.ts`, `src/stats/index.test.ts`

**Interfaces:**
- Consumes: Task 3 (`ensureStats`, `StatsIdentity`); `Batch` and `LevelDelta`, mirrored in `api.ts` as the records types are mirrored in `records/api.ts` (the game does not import `packages/records`).
- Produces:
  ```ts
  // tracker.ts — pure state over a KV (save.ts's KV), no timers, no fetch
  export const STATS_KEYS = { release: 'puzzlecave.stats.v1', preview: 'puzzlecave.preview.stats.v1' };
  export class StatsTracker {
    constructor(kv: KV, key: string)
    launch(): void
    visible(now: number): void;  hidden(now: number): void          // play time, stretch capped at 30 min
    attempt(level: string): void
    finished(level: string, wasCompleted: boolean, changed: boolean): void  // winAt on a first win; `touched` when changed
    next(data: SaveData, version: string, now: number): Batch | null  // outgoing if any, else freezes pending (seq+1); full send when sentFor ≠ data.stats.id
    acknowledged(seq: number, id: string): void                     // clears outgoing, sentFor = id
    refused(seq: number): void                                      // bad-request: drops outgoing
    clear(): void                                                   // opt-out: drops pending and outgoing
    forgetSlot: string | null; setForget(id: string | null): void
  }
  // api.ts
  export type SendResult = 'ok' | 'busy' | 'refused' | 'offline';
  export function postBatch(b: Batch, opts?: { keepalive?: boolean }): Promise<SendResult>
  export function postForget(id: string): Promise<boolean>
  export function fetchStats(key: string): Promise<unknown | null>
  // index.ts
  export function startStats(): void        // after app.init: launch(), flush forget slot, send(), listen to visibilitychange
  export function statsAttempt(level: string): void
  export function statsFinished(level: string, wasCompleted: boolean, changed: boolean): void
  export function setStatsEnabled(on: boolean): void   // Options: optOut/optIn + persist + postForget / new id
  ```
- **The e2e gate**: in `api.ts`, `disabled()` follows `records/api.ts`. It is off in e2e unless `localStorage['puzzlecave.e2e.stats'] === '1'`.
- **The send policy** (`index.ts`):
  - at start: `send()`;
  - when the page is hidden: `send({keepalive:true})` if the last acknowledgement is older than 15 min or there is none yet;
  - `'busy'` and `'offline'` keep the batch, and `'refused'` drops it;
  - nothing is counted or sent while `data.stats.id === null`.
- The game version is imported from `../../package.json` as in `MenuScene.ts`.

- [ ] **Step 1: Write the failing tests** (`tracker.test.ts`, with an in-memory KV):
  - `counts a launch, attempts, and play time between visible and hidden`;
  - `caps one visible stretch at 30 minutes`;
  - `sets winAt on the first win only, with the attempts so far` (2 attempts then a win gives `winAt` 2; a later win on a completed level sets nothing);
  - `freezes pending into a batch with seq+1, resends the same batch until acknowledged` (**RF1**, client side);
  - `full send: every level of the save when sentFor differs from the save's id`;
  - `only touched levels and levels with attempts otherwise`;
  - `busy keeps the batch; refused drops it`;
  - `survives a reload: state read back from the KV`.

  In `index.test.ts`, with `fetch` stubbed:
  - `sends at start and on hidden, at most once per 15 minutes`;
  - `sends nothing when opted out`;
  - `setStatsEnabled(false) posts forget, retried at next start until it succeeds`.
- [ ] **Step 2:** Run `npx vitest run packages/game/src/stats` and expect failures.
- [ ] **Step 3:** Implement, then wire `app.ts` and `GameScene.ts`. An attempt is counted once per run: a normal-mode restart undone by Undo must not leave an extra attempt. Check how `clock.restart(keep)` and `undoRestart` set `started`, and add a unit test in `tracker.test.ts` or a `GameScene` debug assertion in the e2e test (Task 7).
- [ ] **Step 4:** Run `npx vitest run packages/game` and `npm run typecheck`; both must pass.
- [ ] **Step 5:** Commit: "Game: count launches, play time and attempts; send them to the records Worker".

### Task 5: The Options switch and the privacy page

**Files:**
- Modify: `src/scenes/OptionsScene.ts` (a switch next to the existing `SWITCHES`; it reads `app.data.stats?.id !== null` and calls `setStatsEnabled`), `src/i18n.ts` (`options.stats`: "Anonymous statistics" / "Statistiques anonymes"), `public/privacy.html`.
- Test: `src/i18n.test.ts` (if keys are checked for both languages), `e2e/options.spec.ts` (the switch toggles and persists `stats.id` null, then a new id).

The switch is not a `Settings` boolean: it is a derived value. Follow the `graphic(key)` pattern but with its own getter and setter. Read `OptionsScene.ts:328-353` and `446-458`.

The privacy text is the spec's › Privacy page list, in English and in French. Edit "Nowhere else" / "Nulle part ailleurs" to read "except the rankings and the anonymous statistics below" / "sauf pour les classements et les statistiques anonymes ci-dessous".

- [ ] **Step 1:** Write the failing e2e test `e2e/options.spec.ts › the anonymous statistics switch`:
  - off sets the save's `stats.id` to null;
  - on gives a new 22-character id, different from the first.
- [ ] **Step 2:** Run `npx playwright test e2e/options.spec.ts -g statistics` (in `packages/game`) and expect it to fail.
- [ ] **Step 3:** Implement the switch, the i18n entries and the privacy sections.
- [ ] **Step 4:** Run the same command, then `npx playwright test e2e/fit.spec.ts` (the Options screen still fits at 320×568); both pass.
- [ ] **Step 5:** Commit: "Options: the anonymous statistics switch; privacy page: the statistics".

### Task 6: The Stats page (preview build only)

**Files:**
- Create: `packages/game/stats.html`, `src/statsPage/main.ts`, `src/statsPage/compute.ts`, `src/statsPage/style.css`
- Modify:
  - `vite.config.ts`: `build.rollupOptions.input = { main: 'index.html', ...(preview && { stats: 'stats.html' }) }`, and add `'**/stats.html'` to `globIgnores` and `/\/stats\.html$/` to `navigateFallbackDenylist`;
  - `.github/workflows/pages.yml`: `VITE_STATS_KEY: ${{ secrets.VITE_STATS_KEY }}` in the build step's env;
  - `.github/scripts/build-site.sh`:
    - the release build blanks `VITE_STATS_KEY=` as it does for the cloud variables;
    - the preview build passes it;
    - checks: the release has no `stats.html` and no stats key (`grep -rqF "$VITE_STATS_KEY"` over `$site/assets`, only when the variable is set) (**RF5**); the preview has `stats.html` when the key is set (a warning otherwise).
- Test: `src/statsPage/compute.test.ts`

**Interfaces:**
- Consumes: `fetchStats(key)` (Task 4), `StatsAggregates` (mirrored type), and the game's `chapters`, `levels` and `resolveThresholds`.
- Produces, in `compute.ts`:
  ```ts
  export interface LevelRow { id: string; title: string; finished: number; firstWinMedian: number | null;
    movesMedian: number | null; goldMovesShare: number | null; timeMedianS: number | null;
    goldTimeShare: number | null; platinumShare: number | null; grandMasterShare: number | null;
    warnMoves: boolean; warnTime: boolean; fewData: boolean }
  export function median(h: [number, number][]): number | null
  export function shareAtMost(h: [number, number][], limit: number): number | null   // of the histogram's total
  export function levelRows(agg: StatsAggregates, chapter: Chapter): LevelRow[]
  export const WARN_SHARE = 0.15; export const FEW_DATA = 10;
  ```
  The time thresholds are in seconds as the level data has them; check `resolveThresholds(...).time` units and convert.
- The page:
  - the key comes from `import.meta.env.VITE_STATS_KEY`;
  - without a key, the page says so;
  - with a 401, it says the key is wrong;
  - offline, it says so;
  - the layout is the spec's sketch: the counts, chapter bars (`any` and `all` over `active30`, or `total` when there are no active players), then one table per chapter, sortable by clicking a header;
  - the style is `privacy.html`'s colours;
  - plain DOM, no framework.

- [ ] **Step 1: Write the failing tests** in `compute.test.ts`:
  - `median of a histogram`;
  - `shareAtMost counts values ≤ limit`;
  - `levelRows flags warnMoves under 15 % gold and fewData under 10 finishers`;
  - `levelRows uses the current thresholds, not stored medals`.
- [ ] **Step 2:** Run `npx vitest run packages/game/src/statsPage` and expect failures.
- [ ] **Step 3:** Implement `compute.ts`, then `main.ts`, `stats.html`, `style.css` and the build changes.
- [ ] **Step 4:** Run the build checks:
  - `npm run build -w packages/game` produces no `dist/stats.html`;
  - `VITE_PREVIEW=1 npm run build -w packages/game` produces `dist/stats.html`;
  - `npx vitest run packages/game/src/statsPage` passes.
- [ ] **Step 5: Visual check with the user.**
  1. Run the local Worker (`npm run dev` in `packages/records`, with `STATS_KEY` in `.dev.vars` and the migration applied locally: `npx wrangler d1 migrations apply puzzlecave-records --local`).
  2. Seed it with a few batches, for example with a small script under `$CLAUDE_JOB_DIR/tmp`.
  3. Open the preview dev server's `stats.html` (`VITE_PREVIEW=1`, with `VITE_STATS_KEY` in `packages/game/.env.development.local`. It is **not** gitignored yet: add `*.local` to the root `.gitignore` in this task, before creating the file).
  4. Send the user a screenshot and wait for their OK.
  5. Clean the local D1 and the seed afterwards.
- [ ] **Step 6:** Commit: "Stats page: preview-only aggregates of the anonymous statistics".

### Task 7: End-to-end test and docs

**Files:**
- Create: `packages/game/e2e/stats.spec.ts`
- Modify: `DEVELOPMENT.md` (a "Play statistics" section beside Live records)

- [ ] **Step 1:** Write `e2e/stats.spec.ts › a won level reaches the Worker with its attempts`:
  - opt in with `puzzlecave.e2e.stats`;
  - mock `http://records.test/stats`;
  - play pc-01, restart once after a move, then win;
  - hide the page (`document.dispatchEvent` after overriding `visibilityState`, or reload);
  - assert the batch:
    - `launches ≥ 1`;
    - pc-01 with `attempts` 2, `winAt` 2 and `completed` true;
    - a 22-character id;
    - no `trigram` or `by` anywhere in the body.

  Copy the pc-01 moves helper from `level1.spec.ts`.
- [ ] **Step 2:** Run `npx playwright test e2e/stats.spec.ts`; it passes.
- [ ] **Step 3:** Write the DEVELOPMENT.md section:
  - what is sent, and the spec link;
  - the secrets: `STATS_KEY` with `wrangler secret put STATS_KEY` in a real terminal, and the GitHub secret `VITE_STATS_KEY` with the same value;
  - for local dev, `.dev.vars` and `packages/game/.env.development.local`;
  - the remote migration `npx wrangler d1 migrations apply puzzlecave-records --remote` **before** `npm run deploy`;
  - the cron;
  - the budget;
  - how to delete one player's rows by hand.
- [ ] **Step 4:** After the user's visual OK (Task 6), run the full suites: `npm test`, `npm run typecheck`, then `npx playwright test` in `packages/game`. All pass.
- [ ] **Step 5:** Commit: "Stats: end-to-end test; DEVELOPMENT.md › Play statistics".

## The order of going live (for the user, after the merge)

1. Secrets (can be done now): `STATS_KEY` on the Worker, `VITE_STATS_KEY` on GitHub.
2. `npx wrangler d1 migrations apply puzzlecave-records --remote` (in `packages/records`).
3. `npm run deploy` (in `packages/records`): the routes and the cron.
4. Push to main: the preview gets `stats.html`. The release sends stats from its next version.
