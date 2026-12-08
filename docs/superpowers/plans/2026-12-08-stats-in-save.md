# Stats in the save, device split on disconnect, Google access — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the play counters in the save (one compartment per device), send stamped totals the Worker replaces, split a device off on an explicit Drive disconnect, disconnect every device on "Delete my Drive save", ask Google for the Drive scope only — released as v1.1.3.

**Architecture:** A pure `stats/play.ts` holds the compartment data and its merge; the stats module counts into the save and sends totals with a freshness stamp; `CloudSync` gains `leave()` (an online-only leaving write, else no split) and a deletion mark; the records Worker parses totals and replaces rows unless older (migration 0004 empties the stats tables).

**Tech Stack:** TypeScript, Phaser 4 + Vite PWA (packages/game), Cloudflare Worker + D1 (packages/records), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-stats-in-save-design.md` — its section "Revision after the player and stats reviews" wins over anything above it. For what it does not change: `docs/superpowers/specs/2026-12-06-analytics-design.md`.

## Global Constraints

- Windows worktree `C:\Users\Steven\IdeaProjects\puzzleCave\.claude\worktrees\ranking-id`, branch `stats-in-save`; run commands from it; never `git stash`; never touch the main checkout; never edit package.json files; node (not python) for scripts.
- Code, comments, commits in English, in the repo's style; commits end with a blank line then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; stage only your own files, never `.claude/` or `.superpowers/`.
- 5 UI languages (fr, en, de, es, it) for any new or changed i18n key; screens fit 320×568 and 568×320.
- `SAVE_VERSION` 4 → 5, identity migration (a v1.1.2 device must get 'updateNeeded', not write the save back without `play`).
- Worker caps on totals: launches ≤ 100 000, playMs ≤ 36 000 000 000 (10 000 h), attempts ≤ 100 000 per level, firstWin ≤ 100 000. A body carrying `seq` (a v1.1.2 delta batch) is refused with 400.
- The Google grant is revoked **only** by Options › Delete my Drive save. Every other disconnect forgets this device's tokens only.
- The stats must hold for a public release (many players): no shortcut that only works for two.
- Tests: `npx vitest run <paths>` from the repo root; `npm run typecheck`; Playwright from `packages/game`: `npx playwright test <specs>`.

## Review Focus

1. A device updating from v1.1.2 with an old stats localStorage state (`seq`, `outgoing`, `pending`): its device id and `forget` slot are kept, the rest dropped, nothing thrown (Task 3 test `old v1.1.2 state keeps its device id`).
2. A disconnect while offline: tokens forgotten at once, no split, no Drive write later (Task 4 test `leave offline forgets the tokens and keeps the shared id`).
3. A device still syncing finds the deletion mark: it disconnects without writing anything and shows the notice once (Task 5 test `a sync that reads the deletion mark writes nothing and leaves`).
4. An opted-out save (stats id null): no compartment changes, nothing sent (Task 3 test `opted out: nothing counted, nothing sent`).
5. A stale device sending older totals after a fresher one: the Worker keeps the fresher row (Task 2 test `an older stamp writes nothing`).

---

### Task 1: Google access — the Drive scope only

**Files:**
- Modify: `packages/game/src/cloud/googleAuth.ts` (SCOPES, USERINFO, `userEmail`), `packages/game/e2e/cloudStandIns.ts` (route the about URL instead of userinfo, if routed)
- Test: `packages/game/src/cloud/googleAuth.test.ts`
- Modify: `DEVELOPMENT.md` (Cloud save section: scope `…/auth/drive.appdata` only), `packages/game/public/privacy.html` (EN + FR: Google access asked = the game's hidden Drive folder only; the address read from Drive to show the account)

**Interfaces:** Produces `SCOPES = DRIVE_SCOPE` (`'https://www.googleapis.com/auth/drive.appdata'`); email from `GET https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)` → `user.emailAddress`.

- [ ] **Step 1: Failing tests**: `the code client asks the Drive scope only` (`initCodeClient` receives `scope: 'https://www.googleapis.com/auth/drive.appdata'`); `the account address comes from Drive's about` (fake fetch answers the about URL with `{user:{emailAddress:'a@b.c'}}` → `auth.email === 'a@b.c'`); `an about failure leaves the address empty and still connects`.
- [ ] **Step 2:** Run `npx vitest run packages/game/src/cloud/googleAuth.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the unit file and `npx playwright test e2e/cloud.spec.ts` → PASS.
- [ ] **Step 5:** Commit "Drive: only the Drive's access asked (no checkbox at Google); the account's address from Drive".

### Task 2: Worker — stamped totals replace the stats rows

**Files:**
- Create: `packages/records/migrations/0004_stats_totals.sql`
- Modify: `packages/records/src/statsBatch.ts`, `packages/records/src/statsStore.ts` (apply, forget, cleanup), `packages/records/src/stats.ts` (uses `parseTotals`)
- Test: `packages/records/src/statsBatch.test.ts`, `packages/records/src/statsStore.test.ts`, `packages/records/src/stats.test.ts`

**Interfaces:**
- Produces (mirrored by the game in Task 3, same names):
```ts
export interface LevelTotals {
  level: string; completed: boolean;
  bestMoves?: number; bestTimeMs?: number; masterBestMoves?: number; masterBestTimeMs?: number;
  medals: { moves?: Medal; time?: Medal; master?: MasterMedal };
  attempts: number;          // total attempts of this id's save on the level
  firstWin?: number;         // attempts up to and including the first win (needs completed)
}
export interface Totals { id: string; version: string; stamp: number; launches: number; playMs: number; levels: LevelTotals[] }
export function parseTotals(raw: unknown, known: (level: string) => boolean): Totals | null
```
- `StatsStore.apply(t: Totals, now: number, dailyRows: number): Promise<'ok' | 'busy' | 'stale'>` ('stale': the stored stamp is newer; the route answers `{ok:true}`).

- [ ] **Step 1: Migration** `0004_stats_totals.sql`: `DELETE FROM player_levels; DELETE FROM players; DELETE FROM stats_cache; DROP TABLE stats_devices; ALTER TABLE players ADD COLUMN stamp INTEGER NOT NULL DEFAULT 0;` (stats_budget kept).
- [ ] **Step 2: Failing tests** — statsBatch: `a body with seq is refused`; `totals over the caps are refused` (launches 100 001, playMs 36 000 000 001, attempts 100 001); `firstWin may exceed attempts` (attempts 2, firstWin 5, completed → accepted); `firstWin needs completed`; `stamp is a non-negative integer`; unknown levels still skipped. statsStore (sqliteD1 over migrations 0001–0004): `apply replaces the player's totals` (launches 10 at stamp 5, then 4 at stamp 6 → 4); `an older stamp writes nothing` (stamp 6 stored, stamp 5 sent → 'stale', row unchanged); `an equal stamp is applied`; `apply replaces a level's attempts and first_win_attempts`; `forget deletes the player and its levels`; budget rows = 1 + levels + 1, counted only when written.
- [ ] **Step 3:** Run `npx vitest run packages/records` → FAIL.
- [ ] **Step 4:** Implement `parseTotals` (replacing `parseBatch`), the stamp check (read the stored stamp with the budget read), replace-upserts (`= excluded.…`, `last_seen = now`, `first_seen` kept), drop every `stats_devices` statement.
- [ ] **Step 5:** Run `npx vitest run packages/records` → PASS (if `statsContract.test.ts` no longer compiles, `it.skip` it with a comment naming Task 3, which rewrites it).
- [ ] **Step 6:** Commit "Records: stamped stats totals replace the rows (migration 0004 empties the stats tables)".

### Task 3: Game — counting into the save, sending totals

**Files:**
- Create: `packages/game/src/stats/play.ts`, `packages/game/src/stats/play.test.ts`
- Modify: `packages/game/src/save.ts` (SaveData `play?: PlayData`, `parseSave` via `sanitisePlay`, SAVE_VERSION 5 + `MIGRATIONS[4]` identity, `version: 5` literals), `packages/game/src/cloud/merge.ts` (`withIdentity`: `play` merged in the normal branch; in the reset branch the winning save's `play` as is), `packages/game/src/stats/identity.ts` (`StatsIdentity.split?: true`), `packages/game/src/stats/api.ts` (Totals mirrored from Task 2, `postTotals`), `packages/game/src/stats/tracker.ts`, `packages/game/src/stats/index.ts`, `packages/game/src/app.ts`, `packages/records/src/statsContract.test.ts`
- Test: `play.test.ts`, `merge.test.ts`, `save.test.ts`, `identity.test.ts`, `tracker.test.ts`, `index.test.ts`, e2e `packages/game/e2e/stats.spec.ts` (adapt)

**Interfaces:**
- Produces in `stats/play.ts`:
```ts
export interface DeviceCounts { launches: number; playMs: number; attempts: Record<string, number>; changed: number }
export interface PlayData { devices: Record<string, DeviceCounts>; gone: Record<string, number>; firstWin: Record<string, number> }
export const ORPHAN_MS = 60 * 24 * 3600 * 1000;
export function sanitisePlay(raw: unknown): PlayData | undefined
export function mergePlay(a?: PlayData, b?: PlayData): PlayData | undefined
export function playTotals(p?: PlayData): { launches: number; playMs: number; attempts: Record<string, number> }
export function playStamp(p?: PlayData): number                                       // latest compartment `changed` or `gone` date; 0 when none
export function hasOtherDevices(p: PlayData | undefined, device: string, now: number): boolean // another device's compartment, not gone, changed within ORPHAN_MS
export function keepOnly(p: PlayData | undefined, device: string): PlayData | undefined     // own compartment only; gone {}; firstWin {}
export function markGone(p: PlayData | undefined, device: string, at: number): PlayData      // compartment removed, gone[device] = at
export function countLaunch(d: SaveData, device: string, now: number): void
export function countPlay(d: SaveData, device: string, ms: number, now: number): void
export function countAttempt(d: SaveData, device: string, level: string, now: number): void
export function countFirstWin(d: SaveData, level: string): void // firstWin[level] ??= total attempts on level (if > 0)
```
- Produces in `stats/index.ts`: `statsDevice(): string`; `splitStatsOff(): void` (Task 4); `leaveStatsAll(): void` (Task 5); `startStats(data, persist, cloudInSync: () => boolean)`.
- Merge rules: per device the newer `changed` (equal: the per-field max); a compartment X with `changed > gone[X]` returns and the mark drops, else the compartment drops and the mark stays (two marks: the later); `firstWin[level]` the lower.
- What a send carries: `stamp = playStamp(play)`; totals of `playTotals`; levels: as today (full send for an id not acked, else only changed fingerprints), **except when the identity has `split: true`: only levels with attempts > 0 in some compartment of the save**, and no `firstWin` for a level whose `firstWin` is absent.
- Counting only while `stats.id !== null` (opt-out counts nothing).

- [ ] **Step 1: play.ts failing tests**: `merge keeps both devices' compartments` (A{launches 3} + B{launches 2} → totals 5); `merge takes the newer copy of a compartment`; `a gone mark removes an older compartment and is dropped by a newer one`; `firstWin keeps the lower`; `hasOtherDevices ignores own, gone and orphaned (older than ORPHAN_MS) devices`; `an orphan still counts in the totals`; `keepOnly keeps the own compartment, clears gone and firstWin`; `markGone removes the compartment and dates the mark`; `playStamp is the latest changed or gone date`; `sanitisePlay drops a malformed field`.
- [ ] **Step 2:** Run → FAIL; implement play.ts; run → PASS.
- [ ] **Step 3: save/merge failing tests**: `version 4 migrates to 5 unchanged`, `version 6 refused`; `cloud merge merges play`; `a reset takes the winning save's play as is`. Implement; run `npx vitest run packages/game/src/save.test.ts packages/game/src/cloud/merge.test.ts` → PASS.
- [ ] **Step 4: tracker/index failing tests** (index.test.ts with injected deps): `a launch is counted in this device's compartment`; `play time is flushed into the compartment on hide`; `a first win sets firstWin to the total attempts`; `the send carries the stamp, totals and every level for a new id`; `a second send carries only the changed levels and the totals`; `nothing changed: no send`; `opted out: nothing counted, nothing sent`; `not in sync: nothing sent` (cloudInSync false); `a split identity sends only the levels played in a compartment`; `old v1.1.2 state keeps its device id`; `an id change forgets the held id` (unchanged); a refused send (400) is not retried until something changes.
- [ ] **Step 5:** Implement: tracker state `{ device: string; acked: { id: string; stamp: number; launches: number; playMs: number; levels: Record<string, string> } | null; forget: string | null }`; counting via play.ts on `deps.data()` then `deps.persist()`; `cloudInSync` wired in app.ts (`!cloud || !cloud.connected || cloud.status === 'synced'`). Remove the open-run hold-back, seq and outgoing.
- [ ] **Step 6:** Rewrite `statsContract.test.ts`: totals built by the game pass `parseTotals` unchanged.
- [ ] **Step 7:** Run `npx vitest run packages/game/src packages/records`, `npm run typecheck`, `npx playwright test e2e/stats.spec.ts` → PASS.
- [ ] **Step 8:** Commit(s) "Stats: counters kept in the save, one compartment per device; stamped totals sent".

### Task 4: Explicit disconnect — split off when online

**Files:**
- Modify: `packages/game/src/cloud/cloudSync.ts` (`leave()`), `packages/game/src/cloud/index.ts` (CloudHost: `device(): string`, `onSplit(): void`), `packages/game/src/stats/identity.ts` (`splitStats`), `packages/game/src/stats/index.ts` (`splitStatsOff`), `packages/game/src/app.ts`, `packages/game/src/scenes/OptionsScene.ts` (~542 Disconnect, ~821 the erase/import "disconnect first" choice → `leave()`)
- Test: `cloudSync.test.ts`, `identity.test.ts`, stats `index.test.ts`, e2e `cloud.spec.ts`
- Docs: DEVELOPMENT.md Cloud save (disconnect and split rules; revoke only on deletion), privacy.html (EN + FR: disconnecting a device that shares its save makes it a separate anonymous player)

**Interfaces:**
- Consumes Task 3: `hasOtherDevices`, `keepOnly`, `markGone`, `splitStatsOff`, `statsDevice`.
- Produces: `CloudSync.leave(): Promise<'split' | 'kept'>`: waits for the running sync; if `hasOtherDevices(play, device, now)`: read the Drive file, `importSave`, `mergeSaves(local, remote, 'sync')`, apply `markGone(device, now)` to the merged `play`, write; **only if that write succeeds**: `host.onSplit()` → `'split'`. Any failure (offline, error, a deletion mark): no split → `'kept'`. In every case the tokens are forgotten (`auth.disconnect()`, no revoke) and status 'off'.
- `splitStats(data: SaveData, now: number): void` in stats/identity.ts: id non-null → `{ id: newStatsId(), since: now, changed: -1, split: true }`; null stays null. `splitStatsOff()`: `splitStats`, `play = keepOnly(play, device)`, persist, and the old shared id is **not** forgotten on the server (the tracker drops its ack without queueing a forget). `mergeStats` unchanged: `changed: -1` always loses against a shared id; a reconnect then forgets the temporary id through the existing id-change path.
- The Welcome's undo paths keep the plain `disconnect()` (no split).

- [ ] **Step 1: Failing tests**: `leave with another device writes the gone mark, then splits`; `leave offline forgets the tokens and keeps the shared id`; `leave as the only device does not split and does not revoke`; `leave never revokes`; identity `splitStats draws a temporary split id that loses the merge`, `split keeps an opt-out`; stats `a split does not forget the shared id on the server`, `a reconnect forgets the temporary id`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Options Disconnect and the erase/import "disconnect first" call `leave()`.
- [ ] **Step 4:** Run `npx vitest run packages/game/src`, `npm run typecheck`, `npx playwright test e2e/cloud.spec.ts e2e/options.spec.ts e2e/welcome.spec.ts` → PASS (extend `cloud.spec.ts`: Disconnect with a second device's compartment in the Drive file → the stand-in file gets `gone`).
- [ ] **Step 5:** Commit "Drive: disconnecting a shared save splits this device off (online only)".

### Task 5: Delete my Drive save disconnects every device

**Files:**
- Modify: `packages/game/src/cloud/googleAuth.ts` (`revoke()`), `packages/game/src/cloud/cloudSync.ts` (`deleteRemote`, `once()` reading the mark, access lost), `packages/game/src/cloud/index.ts` (CloudHost `onLeftAll(reason: 'deleted' | 'lost'): void`), `packages/game/src/stats/index.ts` (`leaveStatsAll`), `packages/game/src/app.ts` (wiring + the notice), `packages/game/src/scenes/OptionsScene.ts` (confirm page before deleting, like `confirmCloudOverwrite`), `packages/game/src/i18n.ts`
- Test: `googleAuth.test.ts`, `cloudSync.test.ts`, stats `index.test.ts`, e2e `cloud.spec.ts`
- Docs: privacy.html (Delete disconnects every device and removes the game's access), DEVELOPMENT.md

**Interfaces:**
- Produces: `deletionMark(now: number): string` → `JSON.stringify({ deleted: now })`; `isDeletionMark(text: string): boolean`; `GoogleAuth.revoke(): Promise<void>` (POST `https://oauth2.googleapis.com/revoke?token=<refresh or access>`, best effort, then tokens forgotten); `leaveStatsAll()`: id non-null → `{ id: newStatsId(), since: now, changed: now, split: true }`, `play = keepOnly(play, device)`, the old id forgotten on the server (the existing id-change path).
- `deleteRemote()`: write `deletionMark(now)` over the Drive file (not `remove()`), `auth.revoke()`, `host.onLeftAll('deleted')` on this device, status off.
- `once()`: a deletion mark in mode 'first' (a deliberate connection) → as no file (write this device's save); in mode 'sync' → forget tokens, `host.onLeftAll('deleted')`, status off, write nothing.
- Access lost (`invalid_grant` on renewal): `host.onLeftAll('lost')` once.
- Notice (once, on a device that left through the mark or a lost access): new key `cloudLeftAll` — fr "Google Drive déconnecté : la sauvegarde Drive a été supprimée ou l'accès retiré".
- Confirm page text, new key `cloudDeleteConfirm` — fr "Supprime la sauvegarde Drive et déconnecte tous tes appareils. Ta progression reste sur chaque appareil."

- [ ] **Step 1: Failing tests**: `delete writes the deletion mark, revokes and leaves`; `a sync that reads the deletion mark writes nothing and leaves`; `a first connection over the deletion mark writes this device's save`; `access lost leaves once`; stats `leaveStatsAll draws a new split id, keeps only this device's compartment and forgets the old id`; googleAuth `revoke posts the refresh token and forgets`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run `npx vitest run packages/game/src`, `npm run typecheck`, `npx playwright test e2e/cloud.spec.ts e2e/options.spec.ts` → PASS (the confirm page fits 320×568).
- [ ] **Step 5:** Commit "Drive: deleting the Drive save disconnects every device (a deletion mark, the grant revoked)".

### Task 6: Ranking choice on a first connection, texts, privacy page

**Files:**
- Modify: `packages/game/src/cloud/merge.ts` (`withIdentity` in mode 'first'), `packages/game/src/records/identity.ts` if `mergeRanking` needs a variant, `packages/game/src/i18n.ts`, `packages/game/src/scenes/OptionsScene.ts`, `packages/game/src/scenes/MenuScene.ts`, `packages/game/src/scenes/WelcomeScene.ts`, `packages/game/public/privacy.html`
- Test: `merge.test.ts`, e2e `welcome.spec.ts`, `options.spec.ts`, `fit.spec.ts`

**Interfaces:** `mergeSaves(local, remote, 'first')`: when `remote.welcomed !== undefined`, the merged `ranking` is `remote.ranking` (else `mergeRanking` as today).

- [ ] **Step 1: Failing test** `a first connection keeps the Drive save's ranking choice when it was welcomed` (local `{choice:'anonymous', changed: 200}`, remote `{choice:'initials', changed: 100}` + `welcomed` → initials); and the 'sync' mode unchanged.
- [ ] **Step 2:** Implement; run `npx vitest run packages/game/src/cloud/merge.test.ts` → PASS.
- [ ] **Step 3: Texts** (5 languages): `cloudScopeMissing` fr "Autorise l'accès à Google Drive dans la fenêtre de Google"; the reconnection button "Reconnecter" in Options (~537) and the menu; one name "sauvegarde Drive" in every Drive text; `welcomeDriveGame` fr "Jouer avec ma sauvegarde Google Drive"; the Options stats switch shows the Welcome's help line under it; the "Ne pas participer" confirm says "Tes places seront supprimées" (keep the two-press pattern, the armed label).
- [ ] **Step 4: Privacy page** (EN + FR), per the spec's revision item 10: no device id sent; the stats id also changes when a device leaves a shared save; counters in the save and its Drive copy; nothing counted while opted out; the "delete everything" recipe in order.
- [ ] **Step 5:** Run `npx playwright test e2e/welcome.spec.ts e2e/options.spec.ts e2e/fit.spec.ts` → PASS (labels fit 320×568 and 568×320).
- [ ] **Step 6:** Commit(s) "Ranking: a first connection keeps the Drive save's choice"; "Texts: Drive wording; privacy page for v1.1.3".

### Task 7 (controller): release v1.1.3

- [ ] Full suites: `npm test`, `npm run typecheck`, `npm run validate`, full Playwright (`npx playwright test` in packages/game).
- [ ] Final whole-branch review; one fix wave if needed.
- [ ] Rebase on origin/main if it moved; squash; push to main.
- [ ] `cd packages/records && npx wrangler d1 migrations apply puzzlecave-records --remote`, then at once `npm run deploy`; check `/health` and that `players` is empty.
- [ ] Version 1.1.3 (root + 7 packages, lock: 9 files, 17 lines), commit "Version 1.1.3: …", tag, `git push --atomic origin HEAD:main v1.1.3`; watch Pages; check the live bundle (1.1.3, `drive.appdata` alone in SCOPES).
