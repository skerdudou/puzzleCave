# Ranking identity, automatic submission, welcome screen — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Ranked runs are sent automatically under a random per-player ranking id (server keeps its SHA-256), one place per player per level, renaming/leaving/adopting by id, chosen on a one-time welcome screen; released as v1.1.2.

**Architecture:** Worker: migration 0003 (wipe entries, `owner` column + unique (owner, level), `anon_records`), `/submit` with or without id, `/rename`, `/forget-ranking`, `/adopt-ranking`. Game: `save.ranking` + `save.welcomed`, a `rankingSync` queue for rename/forget/adopt, automatic sending from the result screen (no RecordOffer), a Welcome scene, an Options "Classement" section.

**Tech Stack:** TypeScript, Vitest, Phaser 4 + Vite, Playwright, Cloudflare Workers + D1 (wrangler 4).

**Spec:** `docs/superpowers/specs/2026-12-07-ranking-id-design.md` (its final "Calls made after the builder check" section is binding).

## Global Constraints

- Free tiers only; one Worker and D1 for release and preview.
- Ranking id: 16 random bytes base64url, 22 chars `/^[A-Za-z0-9_-]{22}$/`, generated like the stats id (`packages/game/src/stats/identity.ts` `newStatsId`, reused, not duplicated). Never sent with the stats id; the stats batch never carries it.
- Server stores only lowercase hex SHA-256 of the ranking id (`crypto.subtle.digest`), column `owner`; `/board` and `/best` never expose it.
- `by` is `???` or an allowed trigram (`isTrigramAllowed`).
- Top 10 rules unchanged apart from one place per owner per level.
- Origin must be allowed (`originAllowed`) for POST `/submit`, `/rename`, `/forget-ranking`, `/adopt-ranking`; missing/foreign → 403 `{ok:false, reason:'origin'}`.
- 5 languages (fr, en, de, es, it): every new i18n key in all five. All screens fit 320×568.
- Comments in full English sentences like the surrounding code; chat with the user in French.
- Never edit a package.json during a Playwright run; full suites at the end.
- e2e: every existing spec starts from a fresh save; the welcome screen must not break them — the e2e helpers/storage seed `welcomed` by default (one place: whatever all specs use to open the game), and only a dedicated welcome spec starts without it.

## Review Focus

1. A v1.1.1-shaped request (`by`, no `id`) → treated as no-id: record-only, never stored, no crash (RF1).
2. Same owner sends a worse or equal run → `not-better`, its entry unchanged; a better run replaces it in one batch, the unique index never violated (RF2).
3. A merge that changes the ranking id under a device with sent entries → one `/adopt-ranking` call, retried until acknowledged; no orphan (RF3).
4. Existing e2e specs still pass with the welcome screen added (RF4).
5. The welcome screen never disconnects Drive nor turns stats on for a player who had them off (RF5).

---

## File map

**Worker (`packages/records`)**: `migrations/0003_owner.sql`; `src/owner.ts` (hash, id regex); `src/submit.ts`, `src/router.ts`, `src/store.ts` (+ `MemoryStore`), `src/ranking.ts` (unchanged rules; check owner-aware prune); `src/rankingRoutes.ts` (rename/forget/adopt handlers); tests beside them.

**Game (`packages/game/src`)**: `save.ts` (`ranking`, `welcomed`, parse), `cloud/merge.ts`, `records/identity.ts` (ranking id helpers, merge rule), `records/rankingSync.ts` (pending rename/forget/adopt, flushed at launch and after changes), `records/api.ts` (`Submission.id?`, new calls), `records/pending.ts` (carries id), `records/autoSend.ts` (decide + send after a win), `scenes/ResultScene.ts` (outcome line, RecordOffer removed), `render/RecordOffer.ts` (deleted), `scenes/WelcomeScene.ts`, `pwa.ts`/`main.ts` (scene order), `scenes/OptionsScene.ts` (Classement section), `i18n.ts`, `public/privacy.html`; e2e: `e2e/records.spec.ts` (updated), `e2e/welcome.spec.ts` (new), shared e2e storage helper.

---

### Task 1: Worker — owner, one place per player, rename/forget/adopt, id-less records

**Files:** Create `packages/records/migrations/0003_owner.sql`, `src/owner.ts`, `src/rankingRoutes.ts`, tests `src/owner.test.ts`, `src/rankingRoutes.test.ts`; modify `src/submit.ts`, `src/store.ts`, `src/router.ts`, `src/submit.test.ts`, `src/worker.test.ts`, `src/store.test.ts`.

**Interfaces (produces):**
```ts
// owner.ts
export const RANKING_ID_RE = /^[A-Za-z0-9_-]{22}$/;
export async function ownerOf(id: string): Promise<string>; // hex sha-256
// store.ts additions
interface StoredEntry { ...; owner: string }           // '' never stored for new rows
interface RecordStore {
  ...;
  ownEntry(level: string, owner: string): Promise<StoredEntry | null>;
  replace(e: NewEntry, oldId: number | null): Promise<number>; // delete old + insert, one batch
  rename(owner: string, by: string): Promise<number>;
  forget(owner: string): Promise<void>;
  adopt(from: string, to: string): Promise<void>;          // keep the better per level (moves, then earlier at)
  anonBest(level: string): Promise<number | null>;
  setAnonBest(level: string, moves: number, at: number): Promise<void>;
}
// Submission: { level, mode, moves, fp, id?: string, by?: string }  (by required with id)
// new Reason: 'not-better'
```
Migration 0003: `DELETE FROM entries; ALTER TABLE entries ADD COLUMN owner TEXT NOT NULL DEFAULT ''; CREATE UNIQUE INDEX entries_owner_level ON entries(owner, level); CREATE TABLE anon_records (level TEXT PRIMARY KEY, moves INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;`

Routes: `/submit` (spec › Worker), `POST /rename {id, by}` → `{ok:true, count}`, `POST /forget-ranking {id}` → `{ok:true}`, `POST /adopt-ranking {from, to}` → `{ok:true}` (both ids valid, different). Bad shape → 400 bad-request; origin → 403.

- [ ] **Step 1: failing tests** — `submit.test.ts`/`worker.test.ts`: `with id: enters and stores owner=sha256(id)`; `same owner, equal or worse → not-better, entry unchanged` (RF2); `same owner, better → replaces, one row for the owner` (RF2); `without id: record → ok, rank null, issue opened, nothing stored`; `without id: not a record → not-ranked`; `v1.1.1 shape (by, no id) → treated as without id` (RF1); `id-less record twice → second opens no issue (anon_records)`; `origin missing → 403 on all four POSTs`; `board never contains owner`. `rankingRoutes.test.ts`: rename count + board shows new by; forget removes; adopt keeps the better per level and moves the rest; adopt same ids → 400. `store.test.ts`: MemoryStore mirrors replace/rename/forget/adopt/anon.
- [ ] **Step 2:** `npx vitest run packages/records` → fail.
- [ ] **Step 3:** implement (D1 store via one `batch()` for replace/adopt; MemoryStore mirrors).
- [ ] **Step 4:** `npx vitest run packages/records`, `npm run typecheck`, `npm run build:levels -w @puzzlecave/records`, `npx wrangler deploy --dry-run` in packages/records → pass. Deploy nothing.
- [ ] **Step 5:** commit "Records Worker: ranking owner (sha-256 of the player's id), one place per player, rename/forget/adopt, id-less records".

### Task 2: Game — ranking identity in the save, sync queue, automatic sending, result screen

**Files:** create `records/identity.ts`, `records/rankingSync.ts`, `records/autoSend.ts` (+ tests); modify `save.ts`, `cloud/merge.ts`, `records/api.ts`, `records/pending.ts`, `scenes/ResultScene.ts`, `app.ts`, `i18n.ts`, tests `save.test.ts`, `cloud/merge.test.ts`, `records/pending.test.ts`; delete `render/RecordOffer.ts` (and `records/offer.ts` if nothing else uses it; keep `entersRanking`/`effectiveRecord`).

**Interfaces (produces):**
```ts
// save.ts
ranking?: { choice: 'initials' | 'anonymous' | 'off'; id: string | null; changed: number };
welcomed?: number;
// records/identity.ts
export type RankingChoice = 'initials' | 'anonymous' | 'off';
export function setRankingChoice(data: SaveData, choice: RankingChoice, now: number): { oldId: string | null };
export function rankingBy(data: SaveData): string | null;   // trigram, '???', or null when off/absent
export function mergeRanking(a?, b?): typeof a;              // newer changed; tie: off, else smaller id
// records/rankingSync.ts  (localStorage key 'puzzlecave.records.sync', preview variant like pending)
export function queueRename(id: string, by: string): void;
export function queueForget(id: string): void;
export function queueAdopt(from: string, to: string): void;
export async function flushRankingSync(): Promise<void>;     // at launch and after each queue
export function followRankingId(data: SaveData): void;       // id changed since last seen → queueAdopt(last, current)
// records/autoSend.ts
export type SendOutcome = { kind: 'ranked'; rank: number; record: boolean } | { kind: 'record' }
  | { kind: 'not-better' } | { kind: 'not-ranked' } | { kind: 'pending' } | { kind: 'refused' } | { kind: 'none' };
export async function autoSend(levelId: string, mode: Mode, moveLog: readonly Dir[]): Promise<SendOutcome>;
```
- ResultScene: after the medal reveal, call `autoSend` once per result (guard against re-layouts as `offerState` does today) and show the outcome as a short line (i18n, 5 languages); no panel.
- Pending entries carry `id` (or none); a pending entry whose id differs from the save's current id (or participation off with an id) is dropped at flush.
- `welcomed` merge: earliest present value. `ranking` merge via `mergeRanking`.

- [ ] **Step 1: failing tests** — identity: choice transitions draw/null the id, `rankingBy`; merge both orders + tie (RF3 groundwork); rankingSync: queue + flush order, retry on network, cleared on ok, `followRankingId` queues one adopt when the id changes (RF3); autoSend with mocked fetch: participating & enters → sends id+by; off & beats best → sends neither; off & not a record → `none`; network → pending with id; save parse/merge tests.
- [ ] **Step 2:** run `npx vitest run packages/game` → fail.
- [ ] **Step 3:** implement; wire `app.ts` launch: `refreshLiveRecords().then(flushPending)` plus `followRankingId` + `flushRankingSync`; also call `followRankingId` after a cloud merge sets data (where `cloud` setData already re-runs `checkRecords`).
- [ ] **Step 4:** `npx vitest run packages/game`, `npm run typecheck` → pass. Update `e2e/records.spec.ts` to the automatic flow (seed `welcomed` and a participating `ranking`), run `npx playwright test e2e/records.spec.ts` from packages/game → pass.
- [ ] **Step 5:** commit "Rankings: automatic sending under a ranking id; rename, leave and adopt queue; result screen outcome line".

### Task 3: Welcome screen, Options "Classement", privacy page

**Files:** create `scenes/WelcomeScene.ts`, `e2e/welcome.spec.ts`; modify `main.ts` (register scene), `pwa.ts` `startScreen()` (Welcome when `!app.data.welcomed`), `scenes/OptionsScene.ts`, `i18n.ts`, `public/privacy.html`, the shared e2e helper that prepares storage (seed `welcomed` by default — find it via the specs' common setup; RF4).

- Welcome per spec layout; ranking block fresh (anonymous selected), save and stats blocks show current state (RF5); "C'est parti": `setRankingChoice`, trigram if initials, stats via `setStatsEnabled` only if changed, Drive `cloud.connect()` from the tap only if chosen and not already connected; `welcomed = now`; persist; Menu.
- Options: "Classement" section with the three choices and the initials (TrigramEntry) when initials; changes call `setRankingChoice` / queue rename / forget as in the spec.
- Privacy EN+FR per spec › Privacy page and call 3.

- [ ] **Step 1: failing e2e** `welcome.spec.ts`: fresh save shows the welcome; choosing initials ABC + "C'est parti" lands on the menu with `ranking.choice='initials'`, a 22-char id, trigram ABC; a save with stats off keeps stats off after "C'est parti" (RF5); second launch goes straight to the menu. `options.spec.ts`: switching to "ne pas participer" nulls the id.
- [ ] **Step 2:** run them → fail.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run the new specs, `e2e/fit.spec.ts` (add the Welcome scene to the screens checked if the spec lists scenes), `npx vitest run packages/game`, `npm run typecheck` → pass.
- [ ] **Step 5:** screenshots of Welcome and Options (320×568 and 1280×720, fr) into the SDD workspace for the controller.
- [ ] **Step 6:** commit "Welcome screen (ranking, save, stats), Options ranking section, privacy page: rankings by id".

### Task 4 (controller): full suites, docs, deploy, release

- [ ] Full `npx vitest run`, `npm run typecheck`, `npm run validate`, full Playwright → pass.
- [ ] DEVELOPMENT.md › Live records: the ranking id, the new routes, migration 0003 wipes entries.
- [ ] Merge to main (squash), `npx wrangler d1 migrations apply puzzlecave-records --remote`, `npm run deploy` (packages/records), check `/health` and a `/board`.
- [ ] Version 1.1.2 (root + 7 packages, lock), commit "Version 1.1.2: …", tag, `git push --atomic origin HEAD:main v1.1.2`, watch Pages, check the live bundle.
