# Stats histograms, settings statistics, Drive hint, small fixes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Launch and play-time histograms and settings statistics on the Stats page; the game sends its settings and platform; a Drive merge hint; the menu's cloud icon opens Options at the Drive section; the chart tooltip works with a long press on mobile.

**Architecture:** The stats totals carry a `settings` object and a `platform`; the Worker stores them on the player row (migration 0005) and returns histograms and value counts in `GET /stats`; the Stats page draws them with its existing chart dialog.

**Tech Stack:** TypeScript, Phaser 4 PWA (packages/game), Cloudflare Worker + D1 (packages/records), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-stats-settings-design.md`.

## Global Constraints

- Worktree `C:\Users\Steven\IdeaProjects\puzzleCave\.claude\worktrees\ranking-id`, branch `stats-settings`; never `git stash`; never touch the main checkout; never edit package.json files; node for scripts; no push, merge, deploy or remote wrangler.
- English code/comments/commits in the repo's style; commits end with a blank line then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; stage only your files, never `.claude/` or `.superpowers/`.
- 5 UI languages for any new in-game i18n key; screens fit 320×568 and 568×320. The Stats page is French only (as today).
- Buckets — launches: 1, 2, 3–5, 6–10, 11–20, 21–50, 51+; play time: < 5 min, 5–15 min, 15–30 min, 30 min–1 h, 1–2 h, 2–5 h, 5 h+ (over players active in 30 days).
- Settings keys (exact): `lang, repeatRate, cloud, ranking, music, musicVolume, sfx, sfxVolume, vibration, touchControl, dragMode, dragStep, torchlight, dust, vignette, smoothing, floatingBlocks`; `ranking` ∈ `initials | anonymous | off | none`; `platform` from `VITE_PLATFORM`, default `'web'`. Never the initials.
- Older clients (no `settings`/`platform`) stay accepted.
- Tests: `npx vitest run <paths>` from the root; `npm run typecheck`; Playwright from `packages/game`.

## Review Focus

1. A v1.1.3 client without `settings` still gets `{ok:true}` and its row is stored with null settings (Task 1 test `totals without settings are accepted`).
2. A malformed or oversized settings object is dropped, not the whole send (Task 1 test `bad settings are dropped, the totals kept`).
3. Players with null settings are left out of the settings counts, not counted as a value (Task 1 test).
4. A settings change alone makes the next send go (Task 2 test `a settings change alone sends`).
5. The Drive hint fits 320×568 on the Welcome step 1 and in Options (Task 2 e2e via fit.spec).

---

### Task 1: Worker — settings, platform, histograms

**Files:** Create `packages/records/migrations/0005_stats_settings.sql`; modify `packages/records/src/statsBatch.ts`, `statsStore.ts` (apply, aggregates), `stats.ts`; tests `statsBatch.test.ts`, `statsStore.test.ts`, `stats.test.ts`.

**Interfaces (produced, mirrored by Task 2/3):**
```ts
export interface StatsSettings { lang?: string; repeatRate?: number; cloud?: boolean; ranking?: 'initials'|'anonymous'|'off'|'none'; music?: boolean; musicVolume?: number; sfx?: boolean; sfxVolume?: number; vibration?: boolean; touchControl?: string; dragMode?: string; dragStep?: number; torchlight?: boolean; dust?: boolean; vignette?: boolean; smoothing?: boolean; floatingBlocks?: boolean }
// Totals gains: settings?: StatsSettings; platform?: string
// StatsAggregates gains:
//   launchesHist: number[]  // 7 counts, the launch buckets in order
//   playHist: number[]      // 7 counts, the play-time buckets in order
//   settings: Record<string, Record<string, number>>  // key → value (as string) → players; includes 'platform'
```
- [ ] Step 1: migration `ALTER TABLE players ADD COLUMN settings TEXT; ALTER TABLE players ADD COLUMN platform TEXT;`.
- [ ] Step 2: failing tests — `totals without settings are accepted`; `bad settings are dropped, the totals kept` (unknown key dropped; a string > 16 chars, a number > 1000 or negative, a wrong type → that key dropped; `ranking` outside the enum dropped); `platform must match [a-z0-9-]{1,16}` (else null); `apply stores settings and platform`; `aggregates give the launch and play-time histograms over players active in 30 days` (bucket edges: 2→"2", 3→"3–5", 51→"51+", 5 min exactly → "5–15 min"); `aggregates count settings values, platform included, skipping null settings`.
- [ ] Step 3: implement; Step 4: `npx vitest run packages/records`, `npm run typecheck` green; Step 5: commit "Records: stats carry the settings and platform; launch and play-time histograms".

### Task 2: Game — send settings and platform; Drive hint; cloud icon; privacy

**Files:** `packages/game/src/stats/api.ts` (mirror types), `stats/tracker.ts` or `stats/index.ts` (build settings, fingerprint), `src/app.ts` (cloud state into the settings), `src/vite-env.d.ts` if typed env (VITE_PLATFORM), `src/i18n.ts` (key `cloudMergeHint`), `scenes/WelcomeScene.ts` (step 1 hint under the two buttons), `scenes/OptionsScene.ts` (hint in the Drive section), `scenes/MenuScene.ts` (connected icon → `this.scene.start('Options', { focus: <the Drive section's first item id> })`, check what `init({focus})` expects and that it scrolls it into view), `public/privacy.html` (EN+FR: settings and platform sent, never the initials), `DEVELOPMENT.md` (VITE_PLATFORM), `packages/records/src/statsContract.test.ts`; tests `index.test.ts`/`tracker.test.ts`, e2e `fit.spec.ts` (hint fits), `cloud.spec.ts` or `options.spec.ts` (`the menu's cloud icon opens Options at the Drive section`).
**Interfaces:** consumes Task 1's `StatsSettings`, `Totals.settings`, `Totals.platform`.
- `cloudMergeHint` fr: "Rien n'est perdu : en cas de conflit, on garde le meilleur de chaque niveau." (en/de/es/it: write them, short).
- [ ] Steps: failing tests (`the send carries the settings and platform`, `ranking is the save's choice or none, never initials`, `a settings change alone sends`, contract test passes `parseTotals` with settings), implement, unit + typecheck + `npx playwright test e2e/fit.spec.ts e2e/options.spec.ts e2e/cloud.spec.ts e2e/welcome.spec.ts e2e/stats.spec.ts` green, commit(s).

### Task 3: Stats page — histograms, settings block, tooltip fix

**Files:** `packages/game/src/statsPage/{main,charts,compute}.ts`, `style.css`; tests `compute.test.ts`, `charts.test.ts`, e2e for the stats page if one exists (`grep -l stats.html packages/game/e2e`).
**Interfaces:** consumes `launchesHist`, `playHist`, `settings` from `GET /stats` (Task 1); the page's aggregate guard (main.ts ~240) accepts their absence (older Worker) without breaking.
- [ ] Steps: failing tests (`the launch and play-time histograms use the bucket labels`, `settings shares are computed over the counted players`, `a missing histogram or settings block is hidden`), implement:
  - a 📊 button beside each of the two medians opens the chart dialog with that histogram;
  - a compact "Réglages" block: Langue, Répétition, Drive, Classement (labels: initiales / anonyme / ne participe pas / sans réponse); a "Détails" button opens a dialog with every other setting and the platform;
  - tooltip bug: charts get `user-select: none; -webkit-user-select: none; -webkit-touch-callout: none`, `contextmenu` prevented on bars, `pointerdown` shows the bar's tooltip (touch), a pointerdown outside hides it; desktop hover unchanged;
- unit + typecheck green; check the page renders (vite build or the existing stats e2e); commit.
