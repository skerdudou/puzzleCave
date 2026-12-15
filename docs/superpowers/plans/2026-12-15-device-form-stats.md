# Play time by device form: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Count the play time per device form (touch / desktop) in the save, send the two sums with the stats totals, and show them on the Stats page (a ratio line, a stacked play-time histogram).

**Architecture:** Each device compartment of the save (`play.devices`) records its own `form`; the tracker sends `forms: { touch, desktop }` (sums of `playMs`); the Worker stores two columns and aggregates them; the Stats page shows the ratio and stacks the play-time bars.

**Tech Stack:** TypeScript, vitest, Cloudflare Worker + D1 (tests over `sqliteD1`), SVG charts.

**Spec:** `docs/superpowers/specs/2026-12-15-device-form-stats-design.md`

## Global Constraints

- Form values: exactly `'touch' | 'desktop'`; detection `matchMedia('(pointer: coarse)').matches` → `'touch'`, else `'desktop'`; no matchMedia (tests, node) → no form written.
- Wire field: `forms: { touch: number; desktop: number }` (ms, safe non-negative integers, `touch + desktop ≤ playMs`).
- D1 columns: `players.touch_ms INTEGER`, `players.desktop_ms INTEGER`, migration `packages/records/migrations/0009_stats_forms.sql`, which also runs `DELETE FROM stats_cache;`.
- Aggregate fields: `playHistForms: { touch: number[]; desktop: number[]; unknown: number[] }` (7 counts each, the `playHist` buckets), `formsMs: { touch: number; desktop: number }`; `playHist` unchanged.
- Majority rule: touch when `touch_ms > desktop_ms`, desktop when `desktop_ms > touch_ms`, unknown when both are null or 0, a non-zero tie is touch.
- French UI copy: "tactile", "desktop", "inconnu"; ratio line "62 % tactile · 38 % desktop".
- Colours: touch `#338ced`, desktop `#e76624` (the validated arcade pair), unknown `#6b6778`.
- Chat with the user in French; code, comments, commits in English. Full test suites only after the user's visual OK on the Stats page; during the work run the targeted test files.

## Review Focus

- A save from before this change (compartments without `form`): sums are 0/0, the body still passes `parseTotals`, the page shows "inconnu" bars, no ratio line.
- A player with `playMs` capped at `MAX_PLAY_MS` on the client: `forms` must be capped too so `touch + desktop ≤ playMs` still holds (else the Worker refuses the whole body forever).
- An older client sending no `forms` after a newer one did: the stored columns stay (`COALESCE`), the player keeps their form.
- A cached aggregate from the previous Worker (no `playHistForms` / `formsMs`): the page falls back to the single-colour chart and no ratio line.
- Cloud merge of two copies of one compartment with equal `changed`: the merged copy keeps a `form` (either one's).

---

### Task 1: The device's form in its save compartment

**Files:**
- Modify: `packages/game/src/stats/play.ts` (`DeviceCounts`, `sanitiseCounts`, `mergeCounts`, `keepOnly` copies it already via spread, `countLaunch`, `playTotals`)
- Modify: `packages/game/src/stats/index.ts` (the `start()` launch count, `StatsDeps`)
- Test: `packages/game/src/stats/play.test.ts`, `packages/game/src/stats/index.test.ts`

**Interfaces:**
- Produces: `export type DeviceForm = 'touch' | 'desktop'`; `DeviceCounts.form?: DeviceForm`; `countLaunch(d: SaveData, device: string, now: number, form?: DeviceForm): void` (sets `form` when given); `playTotals(p)` gains `forms: { touch: number; desktop: number }`; `StatsDeps.form?: () => DeviceForm | undefined` (default: `detectForm()` from `index.ts`, `matchMedia`-based, undefined without `matchMedia`).

- [ ] **Step 1: Write the failing tests** in `play.test.ts`:
  - `countLaunch with a form writes it in the compartment` → `data.play.devices[DEV].form === 'touch'`; a later `countLaunch(..., 'desktop')` overwrites it.
  - `sanitisePlay keeps a valid form and drops another value` → `{ form: 'phone' }` comes back without `form`, the compartment kept.
  - `mergeCounts of equal dates keeps a form` → merging `{changed: 5, form: 'touch'}` with `{changed: 5}` (no form) yields `form: 'touch'`.
  - `playTotals sums play time per form` → devices A touch 60 000, B desktop 30 000, C no form 10 000 → `forms: { touch: 60_000, desktop: 30_000 }`, `playMs: 100_000`.
  And in `index.test.ts`: `start() records the form deps.form gives` → with `form: () => 'touch'`, the compartment has `form: 'touch'`.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/stats/play.test.ts packages/game/src/stats/index.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the interfaces above. `mergeCounts` with equal dates: `form: a.form ?? b.form`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `Stats: each device records its form (touch / desktop) in its save compartment`.

### Task 2: The form sums in the sent totals

**Files:**
- Modify: `packages/game/src/stats/api.ts` (`Totals.forms?`), `packages/game/src/stats/tracker.ts` (`next`, `Acked`, `acknowledged`)
- Modify: `packages/records/src/statsBatch.ts` (`Totals.forms?`, `parseTotals`)
- Test: `packages/game/src/stats/tracker.test.ts`, `packages/records/src/statsBatch.test.ts`, `packages/records/src/statsContract.test.ts`

**Interfaces:**
- Consumes: `playTotals(p).forms` (Task 1).
- Produces: `Totals.forms?: { touch: number; desktop: number }` on both sides; always present in the game's sends (even 0/0).

- [ ] **Step 1: Write the failing tests:**
  - tracker: `next() carries the form sums` → `body.forms` equals `playTotals(...).forms`.
  - tracker: `forms are capped with playMs` → a save whose summed `playMs` exceeds `MAX_PLAY_MS`: `body.forms.touch + body.forms.desktop <= body.playMs`. Cap: scale nothing, just `touch = min(touch, playMs)`, `desktop = min(desktop, playMs - touch)`.
  - tracker: `a change of forms alone is something new to send` → after `acknowledged(t)`, a save whose only change is a compartment's form gives a non-null `next()` (the `Acked` record keeps `forms` as `touch`/`desktop` numbers, compared like `playMs`).
  - statsBatch: `parseTotals keeps valid forms`; `refuses forms over playMs` (`{touch: 600, desktop: 500}` with `playMs: 1000` → null); `refuses negative or non-integer forms` → null; `accepts a body without forms` (older clients).
  - contract: extend the first test with forms (DEV_1 launched with `'touch'`) — the totals still pass `parseTotals` unchanged.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/stats/tracker.test.ts packages/records/src/statsBatch.test.ts packages/records/src/statsContract.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** `parseTotals`: forms are counts like the rest: a bad shape refuses the body.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `Stats: the totals carry the play time of the touch and desktop devices`.

### Task 3: Worker storage and aggregates

**Files:**
- Create: `packages/records/migrations/0009_stats_forms.sql`
- Modify: `packages/records/src/statsStore.ts` (`apply`, `StatsAggregates`, `aggregates`)
- Modify: `packages/game/src/statsPage/compute.ts` (mirror `StatsAggregates`: `playHistForms?`, `formsMs?`, documented as missing from an older cached result)
- Test: `packages/records/src/statsStore.test.ts`

**Interfaces:**
- Consumes: `Totals.forms` (Task 2).
- Produces: the aggregate fields of the Global Constraints.

- [ ] **Step 1: Write the failing tests:**
  - `apply stores forms; a send without forms keeps them` → after `batch({ forms: {touch: 700, desktop: 300} })` the row has `touch_ms 700, desktop_ms 300`; a newer `batch({ stamp: 2 })` without forms keeps them.
  - `aggregates split the play-time histogram by majority form` → players active in 30 days: A (play 2 min, touch 100 000 / desktop 20 000) touch in bucket 0; B (play 10 min, desktop only) desktop in bucket 1; C (no forms) unknown in bucket 0; D (tie 1000/1000) touch; E inactive (last seen 31 days ago) excluded. Expect each array, and `touch[i] + desktop[i] + unknown[i] === playHist[i]` for every i.
  - `aggregates sum formsMs over players active in 30 days` → the sums of A–D.
  - `aggregates an empty database` (existing test) gains `playHistForms` of three 7-zero arrays and `formsMs: { touch: 0, desktop: 0 }`.
- [ ] **Step 2: Run** `npx vitest run packages/records/src/statsStore.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Migration: two `ALTER TABLE players ADD COLUMN`, then `DELETE FROM stats_cache;`. `apply`: insert `forms?.touch ?? null`, `forms?.desktop ?? null`, update with `COALESCE(excluded.x, players.x)`. Aggregates: one query `SELECT <bucket index of play_ms> AS b, <form CASE> AS f, COUNT(*) AS n FROM players WHERE last_seen >= ? GROUP BY b, f` reusing the `bucketed` edges, and one `SELECT COALESCE(SUM(touch_ms),0), COALESCE(SUM(desktop_ms),0)` over the same players.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `Stats Worker: store the form sums; aggregate the play-time histogram by form and the form totals`.

### Task 4: Stacked bars in the chart engine

**Files:**
- Modify: `packages/game/src/statsPage/charts.ts` (`ChartSpec`, `chart`, `histogramSpec`)
- Modify: `packages/game/src/statsPage/style.css` (`.chart .seg-touch`, `.seg-desktop`, `.seg-unknown` fills and their `.hot` lighter fills; legend swatches `.form-touch` etc.)
- Test: `packages/game/src/statsPage/charts.test.ts`

**Interfaces:**
- Consumes: `StatsAggregates.playHistForms` (Task 3).
- Produces: `ChartSpec.series?: { name: string; cls: string; h: Histogram }[]` — when present the bars are stacked, bottom first in array order, each bin's segment = the sum of that series over the bin; the legend lists the series names with swatches; the tooltip of a segment reads `${bar.label}, ${name} : ${unit(count)}`; the hit target of a segment is its own rect, the column above the stack shows the total as today; the "Valeurs" table gives each bar's total then the series counts (`12 joueurs (tactile 8 · desktop 3 · inconnu 1)`), series with 0 left out.
- `histogramSpec(agg, 'play')` sets `series` = touch, desktop, unknown (names "tactile", "desktop", "inconnu"; classes `seg-touch`, `seg-desktop`, `seg-unknown`) when `playHistForms` has three arrays of the right length; `h` stays the totals (`playHist`). Unknown is left out of `series` when all its counts are 0.

- [ ] **Step 1: Write the failing tests** in `charts.test.ts`:
  - `the play-time histogram is stacked by form` → spec `series` names `['tactile', 'desktop', 'inconnu']`, each `h` the right `[i, count]` pairs.
  - `without unknown players the series are touch and desktop only`.
  - `an older aggregate without playHistForms gives no series` (single-colour chart).
- [ ] **Step 2: Run** `npx vitest run packages/game/src/statsPage/charts.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `series` in `histogramSpec` and the stacked drawing in `chart()` (only the top segment rounded; a 1 px gap is not needed).
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `Stats page: the play-time histogram stacked by device form`.

### Task 5: The ratio line, the privacy page, the visual check

**Files:**
- Modify: `packages/game/src/statsPage/compute.ts` (`formShares`)
- Modify: `packages/game/src/statsPage/main.ts` (`counts`)
- Modify: `packages/game/public/privacy.html` (EN line 105 area, FR line 246 area)
- Test: `packages/game/src/statsPage/compute.test.ts`

**Interfaces:**
- Consumes: `StatsAggregates.formsMs` (Task 3).
- Produces: `formShares(f: StatsAggregates['formsMs']): string | null` → `"62 % tactile · 38 % desktop"` (rounded so the two add up to 100), null when absent or both 0.

- [ ] **Step 1: Write the failing tests:** `formShares({touch: 620, desktop: 380})` → `'62 % tactile · 38 % desktop'`; `{touch: 1, desktop: 2}` → `'33 % tactile · 67 % desktop'`; `{0, 0}` and `undefined` → null.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/statsPage/compute.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `formShares`; in `counts()`, after the play-time median, `add(shares, 'du temps de jeu (actifs 30 j)')` when not null. Privacy: EN "…and the platform the game runs on…, and whether each device is a touch screen, to split the play time"; FR "…et si chaque appareil est tactile ou non, pour répartir le temps de jeu".
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Visual check:** start the dev server in the worktree (`npx vite --port 5191` from `packages/game`), open `stats.html` with an aggregate fixture holding `playHistForms` and `formsMs` (the stats e2e's mocked Worker), screenshot the counts block and the play-time chart; hand the screenshots to the user and wait for their OK. Then run `npm test` and the stats e2e.
- [ ] **Step 6: Commit** `Stats page: the share of play time on touch and desktop; privacy page`.
