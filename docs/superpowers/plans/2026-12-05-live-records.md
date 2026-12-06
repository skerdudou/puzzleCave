# Live Records Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players' solutions that beat the best known go to a Cloudflare Worker. The Worker replays them, keeps the record in D1 and opens a GitHub issue. The game shows the live record ("doable in N by ABC") without a new release.

**Architecture:** The shared, pure pieces go in `@puzzlecave/core`: the trigram rules, the level fingerprint and the `.sol` author line. A new workspace, `packages/records`, holds the Worker. Its submission logic is pure and tested with an in-memory store; a thin router binds it to D1 and the GitHub REST API. The game gets a `records/` module (API client, cache, pending submissions, effective record), and the result screen gets an offer with an arcade trigram entry.

**Tech Stack:** TypeScript, vitest, Cloudflare Workers + D1 (wrangler 4), Phaser 4 (game), Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-12-05-live-records-design.md`

## Global Constraints

- Free tiers only: Workers Free (~10 ms CPU per request) and D1. No mail. Nothing stored about senders: no IP, no hash, no rate limit.
- GitHub token: fine-grained, `skerdudou/puzzleCave` only, **Issues: write**, held as the Worker secret `GITHUB_TOKEN`.
- Trigram: exactly three letters `A–Z`, uppercase, no digits. Blocklist by exact match (FR + EN).
- Built-in records without a `# by` line are signed `PFO`.
- Thresholds, medals and achievements never depend on live records. Live records only change what is displayed and what is offered.
- An offer needs a winning run, a level not proven optimal, and moves strictly below the **effective record** = min(built-in, live), whether shown or not, in either mode. The offer shows both numbers: "You beat the best known solution (37 → 35)! Send it?"
- The dev server and the tests never reach the real Worker. The preview talks to the real one.
- Game copy in 5 languages: en, fr, de, es, it.
- Code, comments and commits in English; commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Do not run the full test suites before the user has validated the visual parts (offer, trigram entry). Run the targeted tests per task.

## Review Focus

1. **Offline, or the Worker down or slow at launch:** the game starts and plays as today. The `/best` fetch never blocks boot (timeout 4 s, errors swallowed); the cached records are used. Test in Task 4.
2. **A live record for an older layout** (fingerprint changed by a release): it is never shown or used. The Worker leaves it out of `/best`, and the game ignores a cached entry whose fingerprint differs from its level. Tests in Tasks 3 and 4.
3. **A run equal to the record:** no offer, and the Worker refuses it (`not-better`). Tests in Tasks 3 and 5.
4. **A master-mode run whose letters would win in normal mode but drown in master:** it is checked in its own mode and refused (`not-won`). Test in Task 3.
5. **Storage unavailable** (private mode, `browserStorage()` null): the offer and the send still work, and nothing is kept pending. Test in Task 4.

---

### Task 1: Core: trigram, level fingerprint, solution author

**Files:**
- Create: `packages/core/src/trigram.ts`, `packages/core/src/fingerprint.ts`
- Modify: `packages/core/src/solutionFile.ts` (author helpers), `packages/core/src/index.ts` (exports)
- Test: `packages/core/src/trigram.test.ts`, `packages/core/src/fingerprint.test.ts`, `packages/core/src/solutionFile.test.ts` (add cases)

**Interfaces:**
- Produces:
  - `TRIGRAM_RE = /^[A-Z]{3}$/`
  - `isTrigramAllowed(s: string): boolean`: true when `s` matches `TRIGRAM_RE` and is not in `BLOCKED_TRIGRAMS: ReadonlySet<string>`.
  - `levelFingerprint(level: LevelData): string`: 8 lowercase hex chars, FNV-1a 32-bit over `JSON.stringify([width, height, terrain, objects, start, initialKeys])`. Name, author and thresholds are excluded.
  - `solutionAuthor(text: string): string | undefined`: the trigram of a `# by ABC` line, or undefined.
  - `carryAuthor(previous: string | undefined, next: string): string`: when `previous` has a `# by` line and `parseSolution(previous)` equals `parseSolution(next)` move for move, returns `next` with that line inserted after its first line. Otherwise returns `next` unchanged.

- [ ] **Step 1: Write failing tests**
  - `isTrigramAllowed('ABC')` is true; `'abc'`, `'AB'`, `'ABCD'`, `'A1C'` and `'ÉTÉ'` are false. Every entry of `BLOCKED_TRIGRAMS` is refused. The set includes at least `FDP NTM KKK SEX FUK NIK ASS PUT CUL PDS SS1`. Entries that are not `[A-Z]{3}` are dropped by the test filter, so write only valid ones.
  - `levelFingerprint(l)` equals `levelFingerprint({...l, name: 'x', thresholds: {}})`. It differs when one terrain cell changes, and it matches `/^[0-9a-f]{8}$/`.
  - `solutionAuthor('# optimal (proven)\n# by ABC\nv1:...')` is `'ABC'`, and undefined without the line.
  - `carryAuthor`:
    - same moves, different header: the `# by` line moves to the new text, just after its first line;
    - different moves: `next` is returned unchanged;
    - `previous` undefined: `next` is returned unchanged.
- [ ] **Step 2:** Run `npx vitest run packages/core/src/trigram.test.ts packages/core/src/fingerprint.test.ts packages/core/src/solutionFile.test.ts`. Expected: FAIL (missing exports).
- [ ] **Step 3:** Implement as specified. Export the new modules from `index.ts`. `provenOptima` reads only the first `#` line, so the `# by` line must never come first.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `Core: trigram rules, level fingerprint, a solution's author line`.

### Task 2: Keep the author through the tools; the build ships built-in authors

**Files:**
- Modify:
  - `packages/tools/src/commands.ts:362`, `packages/tools/src/improve.ts:157-161`, `packages/tools/src/longrun/command.ts:204,217,226`: pass the written text through `carryAuthor(existingText, text)`, where `existingText` is the current `.sol` file if it exists.
  - `packages/game/src/server/authorApi.ts:267`: same.
  - `packages/game/src/server/solutions.ts`: add `bestAuthors(levelsDir): Record<string, string>` (id → `solutionAuthor` of the saved solution, only where present).
  - `packages/game/vite-plugin-levels.ts`: also emit `export const bestBy = {...}`.
  - `packages/game/src/virtual-levels.d.ts`: declare `bestBy: Record<string, string>`.
- Test: `packages/game/src/server/solutions.test.ts` (create or extend), `packages/tools/src/improve.test.ts` (one case)

**Interfaces:**
- Consumes: `carryAuthor`, `solutionAuthor` (Task 1).
- Produces: `virtual:levels` export `bestBy`, read by Task 4.

- [ ] **Step 1: Failing tests**
  - `bestAuthors` on a temp levels dir with `pc-x.sol` holding `# best known…\n# by ABC\n<v1>` and `pc-y.sol` without the line returns `{ 'pc-x': 'ABC' }`.
  - `provenOptima` still finds a proven file that has a `# by` line.
  - improve with `--apply` writing a **shorter** solution over a file with `# by ABC`: the line is gone.
- [ ] **Step 2:** Run `npx vitest run packages/game/src/server packages/tools/src/improve.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Each write site reads the old file only when it exists. Do not change any other header logic.
- [ ] **Step 4:** Same run. Expected: PASS. Then run `npm run validate`. Expected: no new error.
- [ ] **Step 5:** Commit: `Solutions keep their # by author when rewritten with the same moves; the build ships it`.

### Task 3: The Worker, `packages/records`

**Files:**
- Create:
  - `packages/records/package.json`: name `@puzzlecave/records`; scripts `build:levels` (`tsx scripts/buildLevels.ts`), `dev` (`npm run build:levels && wrangler dev`), `deploy` (`npm run build:levels && wrangler deploy`); devDeps `wrangler`, `@cloudflare/workers-types`.
  - `packages/records/wrangler.toml`: name `puzzlecave-records`, main `src/worker.ts`, `[[d1_databases]] binding = "DB"`, database_name `puzzlecave-records`, database_id placeholder `REPLACE_ME`, vars `ALLOWED_ORIGINS = "https://skerdudou.github.io"`, `REPO = "skerdudou/puzzleCave"`.
  - `packages/records/migrations/0001_records.sql`
  - `packages/records/scripts/buildLevels.ts`: writes `src/levels.gen.json` (gitignored).
  - `packages/records/src/levelsData.ts`: typed import of the JSON.
  - `packages/records/src/submit.ts`: pure logic.
  - `packages/records/src/issue.ts`: issue title and body.
  - `packages/records/src/store.ts`: the `RecordStore` interface, `D1Store`, `MemoryStore`.
  - `packages/records/src/worker.ts`: the router.
  - Tests: `packages/records/src/submit.test.ts`, `packages/records/src/issue.test.ts`, `packages/records/src/worker.test.ts`.
- Modify: `.gitignore` (`packages/records/src/levels.gen.json`, `.wrangler/`).

**Interfaces:**
- Consumes: `replay`, `normalizeMoves`, `parseMoves`, `formatSolution`, `levelFingerprint`, `isTrigramAllowed`, `LevelData`, `Mode` from core; `loadPack` from `@puzzlecave/tiled`; `readSolutions`, `provenOptima`, `bestKnownMoves`, `bestAuthors` (Task 2; import the file `packages/game/src/server/solutions.ts` by relative path).
- Produces (HTTP, used by Task 4):
  - `GET /best` → `200 { [levelId]: { moves: number, by: string, at: number, fp: string } }`, with `Cache-Control: public, max-age=300`.
  - `POST /submit` with body `{ level: string, mode: 'normal'|'master', moves: string /*UDLR*/, by: string, fp: string }` → `200 { ok: true, moves: number }`, or `200 { ok: false, reason: Reason, record?: number }`.
  - `type Reason = 'bad-request' | 'unknown-level' | 'version' | 'proven' | 'bad-trigram' | 'not-better' | 'not-won'`
  - CORS: `Access-Control-Allow-Origin` echoes the request origin when it is in `ALLOWED_ORIGINS` or matches `http://localhost:<port>`. `OPTIONS` → 204 with `Allow-Methods: GET, POST` and `Allow-Headers: content-type`.
- Internal:
  - `levels.gen.json` holds `{ levels: Record<id, { level: LevelData, fp: string, best?: number, by?: string, proven: boolean }> }`. `best` comes from `bestKnownMoves`; `by` is `bestAuthors[id] ?? 'PFO'`, set only when `best` is set.
  - `checkSubmission(input: unknown, entry: LevelEntry | undefined, current: StoredRecord | undefined): { ok: true, moves: number, previous: { moves: number, by: string } | undefined } | { ok: false, reason: Reason, record?: number }`
  - `interface StoredRecord { level: string; moves: number; mode: Mode; by: string; at: number; solution: string; fp: string }`
  - `interface RecordStore { get(level: string): Promise<StoredRecord | undefined>; put(r: StoredRecord): Promise<void>; all(): Promise<StoredRecord[]> }`
  - `issueFor(r: StoredRecord, previous: { moves: number; by: string } | undefined, levelName: string): { title: string; body: string; labels: string[] }`

Migration SQL:

```sql
CREATE TABLE records (
  level TEXT PRIMARY KEY, moves INTEGER NOT NULL, mode TEXT NOT NULL, by TEXT NOT NULL,
  at INTEGER NOT NULL, solution TEXT NOT NULL, fp TEXT NOT NULL
);
```

The order of checks in `checkSubmission` is fixed, and each check gives its reason:

1. Body shape wrong, `mode` not one of the two, or `moves` not `/^[UDLR]+$/` → `bad-request`.
2. No entry → `unknown-level`.
3. `fp` differs from the entry's → `version`.
4. Entry `proven` → `proven`.
5. `!isTrigramAllowed(by)` → `bad-trigram`.
6. The record is min(entry.best, current?.moves, the latter only when `current.fp === entry.fp`). If `moves.length >= record` → `not-better`, with `record`. This happens **before** any replay.
7. `replay(level, parseMoves(moves), mode)` not `won` → `not-won`.
8. Its `.moves >= record` → `not-better`, with `record`.

On success the router stores the record, then creates the issue: `POST https://api.github.com/repos/${REPO}/issues` with headers `Authorization: Bearer ${GITHUB_TOKEN}`, `Accept: application/vnd.github+json`, `User-Agent: puzzlecave-records`, `X-GitHub-Api-Version: 2022-11-28`. An issue failure is caught and logged with `console.error`, and the response stays `{ ok: true }`.

`issueFor`:
- Title: `${level}: ${moves} moves by ${by} (record was ${previous.moves})`, or `(first record)` when there is no previous one.
- Labels: `['record']`, plus `'check-solver'` when `moves` is below the proven lower bound parsed from the `.sol` header. The entry carries `lowerBound?: number`, taken from the header `≥ N`.
- Body: the level id and name, the mode, the moves, the previous record and its author, the date in ISO format, a fenced block holding `formatSolution(dirs, '# best known — submitted by ' + by + '\n# by ' + by)`, and a fenced block holding the letters.

- [ ] **Step 1: Failing tests (`submit.test.ts`), using a real level from `loadPack('levels')` and its saved solution**
  - Each reason 1–8 with a minimal case. For case 6, a string as long as the record is refused **without replay**: spy on `replay` via a wrapper, or check timing.
  - Master trap: take a level where some winning normal-mode string steps on water. Build a run with a refused water step plus a win (or use a constructed small `LevelData`). In `master` it returns `not-won`; in `normal` it returns ok.
  - A stale `current` (different `fp`) is ignored: the baseline applies.
  - Equal to the record → `not-better`.
  - CPU: replaying the longest saved solution of the pack takes under 5 ms in Node (`performance.now`). Log the number.
- [ ] **Step 2: Failing tests (`issue.test.ts`):** the exact title for both cases, the labels, and a body containing `v1:` and the letters.
- [ ] **Step 3: Failing tests (`worker.test.ts`):** call the default export's `fetch` with `MemoryStore` injected (the router takes `env` plus an optional `deps: { store, fetchImpl }`), and a stubbed `fetchImpl` for GitHub:
  - `/best` leaves out stale-fp rows;
  - a successful POST calls GitHub once and stores the record;
  - a GitHub failure still returns ok and stores the record;
  - CORS headers are present for an allowed origin and absent for another;
  - `OPTIONS` returns 204.
- [ ] **Step 4:** Run `npx vitest run packages/records`. Expected: FAIL.
- [ ] **Step 5:** Implement. `buildLevels.ts` runs `loadPack(resolve('../../levels'))`; it exits non-zero on pack errors. `D1Store` uses prepared statements: `INSERT … ON CONFLICT(level) DO UPDATE`.
- [ ] **Step 6:** Run `npm install`, `npm run build:levels -w @puzzlecave/records`, then `npx vitest run packages/records`. Expected: PASS. Then run `npx wrangler deploy --dry-run` from `packages/records`. Expected: the bundle builds; note its size.
- [ ] **Step 7:** Commit: `Records Worker: checks a submitted solution, keeps the record in D1, opens an issue`.

### Task 4: Game: records client, live display with author

**Files:**
- Create:
  - `packages/game/src/records/api.ts`
  - `packages/game/src/records/liveRecords.ts`
  - `packages/game/src/records/pending.ts`
  - `packages/game/.env.development` (`VITE_RECORDS_URL=http://localhost:8787`)
- Modify:
  - `packages/game/src/levels.ts:42-44` (`bestKnownFor`)
  - `packages/game/src/medalInfo.ts:55-81` (`bestKnown` becomes `{ moves: number; by: string }`)
  - `packages/game/src/i18n.ts` (the 5 `grandMasterBeaten` strings)
  - `packages/game/src/app.ts` (`init` starts the refresh)
  - `packages/game/src/scenes/ResultScene.ts:111`, `packages/game/src/scenes/SelectScene.ts:431`
- Test: `packages/game/src/records/liveRecords.test.ts`, `packages/game/src/records/pending.test.ts`, `packages/game/src/medalInfo.test.ts` (adjust)

**Interfaces:**
- Consumes: `/best` and `/submit` (Task 3), `bestBy` (Task 2), `levelFingerprint` (Task 1).
- Produces (used by Task 5):
  - `RECORDS_URL: string`: `import.meta.env.VITE_RECORDS_URL ?? 'https://puzzlecave-records.cf-mail-test.workers.dev'`.
  - `fetchBest(timeoutMs = 4000): Promise<LiveTable | null>`, where `LiveTable = Record<string, { moves: number; by: string; at: number; fp: string }>`.
  - `submitRecord(s: Submission, timeoutMs = 8000): Promise<SubmitAnswer | 'network'>`, where `Submission = { level: string; mode: Mode; moves: string; by: string; fp: string }` and `SubmitAnswer` mirrors the Worker's response.
  - `effectiveRecord(levelId: string): { moves: number; by: string } | undefined`: the lower of the built-in record (`best[id]`, by `bestBy[id] ?? 'PFO'`) and the cached live one. A live entry counts only when its `fp` equals `levelFingerprint(levelById(id))`. On equal moves, the live entry wins.
  - `refreshLiveRecords(): Promise<void>`: calls `fetchBest`, and on success replaces the cache.
  - `setLiveRecord(levelId, entry)`: used after an accepted submission.
  - Cache storage key: `puzzlecave.records.live` (preview: `puzzlecave.preview.records.live`). Pending key: `puzzlecave.records.pending` (preview: `puzzlecave.preview.records.pending`). Both are JSON, outside the save, and both degrade to memory when storage is null.
  - `pending.ts` exposes:
    - `addPending(s: Submission): void`: keeps the shortest per level.
    - `takePending(): Submission[]`
    - `flushPending(send = submitRecord): Promise<void>`: at launch, drops entries whose `fp` no longer matches the game's level, without a message. It sends the others: `ok` or a final refusal removes the entry; `'network'` or `version` keeps it.
  - `bestKnownFor(id, rec): { moves: number; by: string } | undefined`: unchanged gating (grand master held), with the value from `effectiveRecord`.
  - i18n `grandMasterBeaten` takes `{moves}`, `{best}` and `{who}`:
    - en `'≤ {moves} moves (doable in {best} by {who})'`
    - fr `'≤ {moves} coups (faisable en {best} par {who})'`
    - de `'≤ {moves} Züge (machbar in {best} von {who})'`
    - es `'≤ {moves} movimientos (factible en {best} por {who})'`
    - it `'≤ {moves} mosse (fattibile in {best} da {who})'`

- [ ] **Step 1: Failing tests**
  - `effectiveRecord`:
    - the built-in record only gives `{ moves: best, by: 'PFO' }`;
    - with `bestBy` the author is used;
    - a lower live entry wins;
    - a live entry with a wrong `fp` is ignored;
    - an equal live entry gives the live author.
    Stub `virtual:levels` through the existing test setup, or inject tables via a factory `makeEffectiveRecord(best, bestBy, fpOf, live)`, and test the factory.
  - `refreshLiveRecords` with `fetch` rejecting or hanging past the timeout: it resolves, and the cache is unchanged (Review Focus 1).
  - `pending`:
    - two adds for one level keep the shorter;
    - `flushPending` with a send returning `version` keeps the entry; with `not-better` it removes it; with `'network'` it keeps it;
    - an entry whose `fp` no longer matches is dropped without calling send;
    - with storage null, nothing persists across instances (Review Focus 5).
  - `thresholdRows` with `bestKnown = { moves: 170, by: 'ABC' }` renders the new text.
- [ ] **Step 2:** Run `npx vitest run packages/game/src/records packages/game/src/medalInfo.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. In `app.init`, call `void refreshLiveRecords().then(flushPending)`, without awaiting it. `fetch` uses `AbortController` for the timeouts. No `fetch` happens when `import.meta.env.VITE_E2E === '1'` unless `VITE_RECORDS_URL` is set; the Playwright config sets it to `http://records.test` and mocks it with `page.route`.
- [ ] **Step 4:** Same run. Expected: PASS. Then run `npm run typecheck`. Expected: clean.
- [ ] **Step 5:** Commit: `Game: live records fetched at launch, shown with their author; pending submissions`.

### Task 5: Game: the offer on the result screen, trigram entry

**Files:**
- Create:
  - `packages/game/src/records/offer.ts`: the pure decision.
  - `packages/game/src/render/TrigramEntry.ts`: the UI.
  - `packages/game/src/render/RecordOffer.ts`: the overlay.
- Modify:
  - `packages/game/src/save.ts`: `SaveData.trigram?: string`. Sanitise with `isTrigramAllowed` (drop it otherwise); `parseSave` carries it; no version change.
  - `packages/game/src/scenes/ResultScene.ts`: show the offer after the medal reveal.
  - `packages/game/src/i18n.ts`: new keys in 5 languages.
- Test: `packages/game/src/records/offer.test.ts`, `packages/game/src/save.test.ts` (trigram cases), `packages/game/e2e/records.spec.ts`

**Interfaces:**
- Consumes: `effectiveRecord`, `submitRecord`, `addPending`, `setLiveRecord`, `RECORDS_URL` (Task 4); `provenOptimum` (levels.ts); `normalizeMoves`, `levelFingerprint` (core); `toSaved` (replayText.ts), to turn `Dir[]` into letters.
- Produces:
  - `recordOffer(levelId: string, mode: Mode, moveLog: Dir[], won: boolean): { from: number; to: number; submission: Omit<Submission, 'by'> } | undefined`. Here `to = normalizeMoves(level, moveLog, mode).moves.length`, and `moves` is the letters of those normalized moves. The result is undefined when `!won`, when the level is proven optimal, when there is no effective record, or when `to >= from`.
- i18n keys:

| key | en | fr |
|---|---|---|
| `recordOffer` | `You beat the best known solution ({from} → {to})! Send it?` | `Tu bats la meilleure solution connue ({from} → {to}) ! L'envoyer ?` |
| `recordSend` | `Send` | `Envoyer` |
| `recordNoThanks` | `No thanks` | `Non merci` |
| `trigramTitle` | `Your initials` | `Tes initiales` |
| `trigramBlocked` | `Choose other letters` | `Choisis d'autres lettres` |
| `recordSent` | `Record sent!` | `Record envoyé !` |
| `recordPending` | `No connection: it will be sent later` | `Pas de connexion : il sera envoyé plus tard` |
| `recordBeaten` | `Someone beat it meanwhile ({record})` | `Quelqu'un a fait mieux entre-temps ({record})` |
| `recordRefused` | `Record refused` | `Record refusé` |

  de, es and it are translated in the same tone.

Behaviour:
- **Send:**
  - With no `app.data.trigram`, open TrigramEntry first. It shows three letters, starting at `AAA` or the saved trigram. Up/down cycle A–Z, left/right move between letters, Enter or the OK button confirms, Escape cancels. Touch uses ▲▼ buttons above and below each letter. A blocked trigram shows `trigramBlocked` and stays open. On confirm, save the trigram (`app.persist()`).
  - Then `submitRecord`:
    - `ok` → `setLiveRecord`, then `recordSent`;
    - `'network'` or `version` → `addPending`, then `recordPending`;
    - `not-better` → `recordBeaten` with `record`;
    - any other refusal → `recordRefused`.
  - Messages use the existing `showToast`.
- **No thanks:** closes the overlay, and nothing is kept.
- Use the existing button helpers and `textStyle`. Keyboard focus follows the existing focus handling in ResultScene. The overlay must not hide the buttons on a low (landscape phone) screen: place it as master mode's box is placed.
- **Visual check before the e2e step:** run the dev server (see the memory note dev-server-in-worktree), take screenshots in portrait and landscape, and show them to the user. Wait for their OK before Step 4.

- [ ] **Step 1: Failing unit tests**
  - `recordOffer`: none when not won; none when proven; none when equal; offered with `from`/`to` when below. Refused moves in `moveLog` do not count in `to`. Master mode is passed through.
  - The save keeps a valid trigram, and drops `'A1C'` and blocked ones.
- [ ] **Step 2:** Run `npx vitest run packages/game/src/records/offer.test.ts packages/game/src/save.test.ts`. Expected: FAIL, then implement until PASS.
- [ ] **Step 3:** Implement the UI. Do the visual check with the user, as above.
- [ ] **Step 4: e2e (`records.spec.ts`), with `page.route('http://records.test/**')` mocking the Worker**
  - Finish a not-proven level with fewer moves than its record. The offer shows `(N → M)`. Send, then type initials (one blocked attempt first, then a valid one). The mock receives `{level, mode, moves, by, fp}`, and the toast `recordSent` appears.
  - Mock `not-better` → the `recordBeaten` text.
  - Mock aborted (network) → the `recordPending` text. A reload with the mock now ok → the mock receives the pending submission.
  - A run equal to the record → no offer (Review Focus 3).
  Drive the moves the way existing specs do (`e2e/select.ts`, `storedSave.ts`).
- [ ] **Step 5:** Run `npx playwright test e2e/records.spec.ts` from `packages/game`. Expected: PASS.
- [ ] **Step 6:** Commit: `Result screen: offer to send a run that beats the best known, with arcade initials`.

### Task 6: Setup and release docs

**Files:**
- Modify: `DEVELOPMENT.md`: a "Live records (Cloudflare Worker)" section, and the release procedure section.

- [ ] **Step 1:** Document:
  - the one-time setup:
    - `npx wrangler d1 create puzzlecave-records`, then put the id in `wrangler.toml`;
    - `npx wrangler d1 migrations apply puzzlecave-records --remote`;
    - the fine-grained token (repo only, Issues: write, with an expiry; note the date), then `npx wrangler secret put GITHUB_TOKEN`;
    - the `record` and `check-solver` labels;
  - local development: `npm run dev -w @puzzlecave/records` with `--local` migrations, and the game's `.env.development`;
  - the release step: `npm run deploy -w @puzzlecave/records`, run with each release (its levels must match the published game; a pending submission rides out the gap);
  - bringing a record in: write the `.sol` with its `# by ABC` line, then `npm run validate`.
- [ ] **Step 2:** Commit: `Docs: live records setup, local development and release step`.
- [ ] **Step 3:** Run the full suites, only after the user's OK on the visuals: `npm test`, `npm run typecheck`, `npx playwright test` in `packages/game`. Expected: all pass.

---

# Part 2: spec revision 2 (always sent, top 10, optimized credit)

Tasks 1–4 and 6 are done (commits up to 05d99d1). Task 5's first pass (c2cd79a: offer panel and
arcade entry, without e2e) is reworked by Task 10. Spec: "Revision 2" section of the design.
Added global constraints:

- No author is ever hard-coded (PFO is a person; credit only through a `.sol` `# by` line).
- Anonymous signature `???`; optimized credit shown `ABC+` (`# by ABC optimized` in a `.sol`).
- Top 10 per level, order (moves, date), baseline first among ties; a tie with the 10th does not
  enter; an issue only for a strictly better first place.

### Task 7: Author lines with optimized credit; PFO credited in data, no default

**Files:** `packages/core/src/solutionFile.ts` (+ test), `packages/tools/src/improve.ts`
(+ test), `packages/game/src/server/solutions.ts` (`bestAuthors` returns labels),
`packages/game/src/records/liveRecords.ts` (+ test), `packages/records/src/levels.ts`
(+ tests that used PFO), `DEVELOPMENT.md`, and `levels/solutions/{pc-04,pc-13,pc-18,pc-44}.sol`.

**Interfaces (produced):**
- `solutionAuthor(text): { by: string; optimized: boolean } | undefined`: reads `# by ABC` and
  `# by ABC optimized`.
- `authorLabel(a: { by; optimized }): string`: returns `ABC` or `ABC+`.
- `withOptimizedAuthor(previous: string | undefined, next: string): string`: used by `improve` when
  it writes a **shorter** solution. If `previous` has an author line, it inserts
  `# by <by> optimized` after `next`'s first line. Otherwise it returns `next`.
- `carryAuthor` is unchanged: same moves, keep the line as it is.
- `bestAuthors(dir)` returns labels (`'PFO'`, `'ABC+'`). The `virtual:levels` `bestBy` therefore
  carries labels.
- Game `effectiveRecord`: a built-in record without an author has `by: undefined`. The type becomes
  `{ moves: number; by?: string }`. The `grandMasterBeaten` line without an author keeps today's
  text: add the key `grandMasterBeatenAnon` with the old 5 strings.
- Worker `levels.ts`: remove `DEFAULT_AUTHOR`; `by` is optional.

Steps (TDD):
1. Tests:
   - parsing both forms;
   - `authorLabel`;
   - `withOptimizedAuthor`: from `# by ABC`, from `# by ABC optimized`, and with no line;
   - improve writes a shorter solution from a credited file → `# by ABC optimized`;
   - a built-in record without an author shows the anonymous text;
   - no `'PFO'` literal is left in `packages/*/src` outside tests and data (`grep` check in the
     report).
2. Implement. Add `# by PFO` as the second line of the 4 `.sol` files.
3. Targeted tests, then `npm run validate`, then typecheck. Commit:
   `Optimized credit (ABC+), no default author; PFO credited in the four solutions`.

### Task 8: Worker ranking (top 10), anonymous `???`, `/board`

**Files:** `packages/records/migrations/0002_entries.sql` (drop `records`, create `entries` as in
the spec), `src/store.ts`, `src/submit.ts`, `src/worker.ts`, `src/issue.ts`, `src/levels.ts`,
and their tests.

**Interfaces (produced, used by Task 9):**
- `RankedEntry = { rank: number; moves: number; by: string | null; at: number | null; mode: Mode }`.
  `by` null = unknown author (baseline without `# by`); `at` null = the baseline.
- `rankingFor(entry: LevelEntry, stored: StoredEntry[]): RankedEntry[]` (pure). It drops stale
  `fp`, inserts the baseline (dropped when a stored entry has the same author label and moves),
  sorts by (moves, at with the baseline first), and keeps 10.
- `GET /best` → `{ [level]: { top: { moves, by: string | null }, cutoff: number | null, count, fp } }`.
- `GET /board?level=<id>` → `{ entries: RankedEntry[] }`; unknown level → 404 `{ ok:false, reason:'unknown-level' }`.
- `POST /submit`:
  - success: `{ ok: true, moves, rank, record: boolean }`;
  - refusals: as before, with `not-better` renamed `not-ranked`;
  - `by` may be `'???'`.
- Store: `insert(e)`, `list(level)`, `prune(level, keepIds)`. The router prunes after an insert so
  that at most 10 entries per level (current `fp`) remain, and deletes stale-`fp` rows of that
  level.
- Issue only when `record` is true (strictly below the previous first). The previous first is
  passed to `issueFor`.
- Check 6 (length before replay) compares with the **cutoff** when the ranking is full; otherwise
  there is no length check beyond `MAX_MOVES`.

Steps (TDD):
1. Tests for `rankingFor`:
   - ties keep the baseline first;
   - a tie with the 10th does not enter;
   - stale `fp` entries are dropped;
   - a baseline already present as a player entry is not listed twice.
2. Tests for submit:
   - entering at rank 4 → no issue;
   - a strict first → issue;
   - `???` accepted, `A1C` refused;
   - `not-ranked` when full and not below the cutoff.
3. Tests for routes: `/best` shape, `/board` shape and 404, pruning keeps 10.
4. Implement, then targeted tests, typecheck and dry-run. Commit:
   `Records Worker: top 10 per level, anonymous entries, /board; an issue only for a new record`.

### Task 9: Game client for the ranking

**Files:** `packages/game/src/records/api.ts`, `liveRecords.ts`, `pending.ts`,
`packages/game/src/save.ts` (`SaveData.sent?: { level: string; at: number }[]`, sanitised, at most
200 kept), with their tests.

**Interfaces (produced, used by Task 10):**
- `fetchBoard(level, timeoutMs = 6000): Promise<RankedEntry[] | null>`.
- `LiveTable` entries become `{ top: { moves; by: string | null }, cutoff, count, fp }`, validated
  like before.
- `effectiveRecord(id)`: the lower of the built-in record and the live `top`. On equal moves the
  live one wins; `by` is optional.
- `entersRanking(id, moves): { record: boolean } | undefined`. It uses the live table when present
  for the level, else the built-in record only (a ranking of 1 entry, never full). It returns
  undefined when `cutoff` is set and `moves >= cutoff`; `record` is `moves < top.moves`. The rank
  itself is not estimated: the Worker's answer gives it.
- `submitRecord` answer type updated (`rank`, `record`, `not-ranked`).
- `markSent(level, at)` and `sentByMe(level, at): boolean`, which use the save.

Steps (TDD): tests for each, then implement. Targeted tests and typecheck. Commit:
`Game: ranking data (top, cutoff), the board fetch, the player's own entries`.

### Task 10: Result screen and the ranking screen

**Files:** `packages/game/src/records/offer.ts` (+ test), `render/RecordOffer.ts`,
`render/TrigramEntry.ts`, new `scenes/RankingScene.ts` (registered with the other scenes),
`scenes/ResultScene.ts`, `scenes/SelectScene.ts` (a Ranking button on the level info),
`i18n.ts` (5 languages), `e2e/records.spec.ts`.

Behaviour, per the spec's Revision 2:
- `recordOffer` returns an offer when the run enters (`entersRanking`), whatever the medal.
- The panel shows `[Sign ABC]` / `[Anonymous]` (the first time: `[Sign]`). Sign opens the
  prefilled entry, OK sends signed, Back returns to the panel.
- Leaving the screen any way sends `???`. Sending happens once per run.
- Answers:
  - ok → `markSent`, `setLiveRecord` when `record`, toast `recordSentRank` (`Sent: {rank}th!`) or
    `recordSent` for rank 1;
  - pending cases as before;
  - `not-ranked` → `recordNotRanked` (`The top 10 moved on meanwhile`);
  - other refusals → `recordRefused`.
- RankingScene: title (level name), up to 10 rows (rank, moves, label, short date), own entries
  highlighted, the legend `+ : …` when an optimized label is shown, a loading state, and an offline
  message. Back or Escape returns to the scene that opened it.
- New i18n keys, in 5 languages:
  - `recordOfferNew` = `New record ({from} → {to})! Sign it?`
  - `recordOfferTop` = `You enter the top 10 ({to} moves)! Sign it?`
  - `recordSign` = `Sign`, `recordSignAs` = `Sign {by}`, `recordAnonymous` = `Anonymous`
  - `recordSentRank`, `recordNotRanked`
  - `ranking` = `Ranking`, `rankingOffline` = `Ranking unavailable offline`, `rankingEmpty`,
    `rankingLegendOptimized` = `+: optimized solution`
  - Remove `recordNoThanks`, `recordBeaten`.
- **Visual check:** screenshots in French, portrait and landscape:
  - the panel, new record;
  - the panel, entering the top 10 without a record;
  - the entry;
  - the ranking screen, with ???, —, ABC+ and an own entry.
  The user's OK comes before the e2e.
- E2E with the mocked Worker:
  - a signed send;
  - an anonymous send through "Next";
  - a `not-ranked` answer;
  - offline then the pending flush;
  - the ranking screen from the select screen, with a mocked board;
  - no offer when the run does not enter.

Commits: `Result screen: always send a ranked run, signed or anonymous; ranking screen`, then
`E2E: ranking and submissions`.

### Task 11: Docs

`DEVELOPMENT.md`:
- the ranking;
- `???` and `ABC+`;
- `# by ABC optimized` and what `improve` does with it;
- how to delete a ranking entry by hand:
  `npx wrangler d1 execute puzzlecave-records --remote --command "DELETE FROM entries WHERE id = N"`;
- migration `0002`.

Then the full suites, after the user's OK on the visuals.

### Task 8b: Ranked chapters (spec Revision 3)

**Files:**
- `levels/chapters.json`: `"ranking": true` on hard and expert.
- `packages/core/src/progress.ts` (or wherever `Chapter` and its validation live) and its test.
- `packages/records/src/levels.ts`: `LevelEntry.ranked: boolean`.
- `packages/records/src/submit.ts`: the `proven` check becomes `no-ranking`, checked on `!ranked`.
- `packages/records/src/worker.ts`: `/best` and `/board` cover only ranked levels; `/board` on an
  unranked level returns 404 `no-ranking`.
- The tests of all these.

**Interfaces:**
- `Chapter.ranking?: boolean`.
- `LevelEntry.ranked`.
- `Reason`: `proven` is removed and `no-ranking` is added.

Steps (TDD):
1. Tests:
   - chapter validation accepts a boolean `ranking` and rejects a non-boolean;
   - a proven ranked level accepts a run equal to the optimum (`record: false`, no issue);
   - an unranked level is refused with `no-ranking`;
   - `/best` leaves out unranked levels.
2. Implement.
3. Run the targeted tests (core, records), `npm run validate`, the typecheck and the dry-run.
4. Commit: `Ranking on the hard and expert chapters only, proven levels included`.

### Task 12: Spec Revision 4, the solution credits, the Worker URL

**Files:**
- `packages/core/src/trigram.ts` (+ test)
- `packages/records/src/ranking.ts`, `submit.ts` (+ tests)
- `packages/game/src/render/RecordOffer.ts`, `render/TrigramEntry.ts`, `scenes/RankingScene.ts`,
  `records/` (row labels), `i18n.ts`
- `packages/game/src/records/api.ts` (`RECORDS_URL` default)
- `DEVELOPMENT.md` (the URL)
- `levels/solutions/{pc-04,pc-13,pc-18,pc-44}.sol`

**Changes:**
- **Initials.** Accepted forms are `[A-Z]{3}`, `[A-Z][.-][A-Z]` and `[A-Z]{2}[.-]`, exactly one
  separator at most. `isTrigramAllowed` uses the new regex. The blocklist adds the separated forms of
  its entries where they read the same: for each blocked `XYZ`, `X.Z`, `X-Z`, `XY.` and `XY-` are
  blocked when they still read as the word, for example `S.S`. Keep the list explicit and reviewed,
  not generated blindly.
- **TrigramEntry.** The first letter cycles A–Z only. The second and third cycle A–Z, `.`, `-`. If the
  middle character is a separator, the last one cannot be a separator.
- **Sign button.** It is always labelled `recordSign`. Remove `recordSignAs`.
- **`rankingFor`** (Worker): an optimized baseline (its label ends with `+`) is not listed when a
  stored entry for the current fp has moves ≤ the baseline's.
- **Unknown author.** A baseline with `by: null` is shown `???` on the ranking screen.
- **`RECORDS_URL`** default: `https://puzzlecave-records.puzzlecave.workers.dev` (the user renamed
  the workers.dev subdomain). Update DEVELOPMENT.md to match.
- **Credits** (verified in transcripts and git):
  - `pc-04.sol`: `# by PFO`;
  - `pc-44.sol`: `# by PFO optimized`;
  - `pc-13.sol` and `pc-18.sol`: `# by SKE optimized`;
  - always the second line.

**Tests (TDD):**
- trigram forms accepted and refused (`J.P`, `JP-`, `.JP`, `J..`, `J.-`, `S.S`);
- the TrigramEntry cycle rules, if it has a pure helper;
- `rankingFor` hides `PFO+` at 253 when a stored entry has 253 or fewer, and keeps it otherwise;
- a plain `PFO` baseline is kept;
- `npm run validate` still passes with the new `.sol` lines.

**Screenshots, French, portrait and landscape**, the same way as `shots2`, into `tmp/shots3/`:
- the offer with the `Signer` label;
- the entry with `J.P`;
- the ranking showing `???` for an unknown baseline and a `PFO+` row.

Commit: `Revision 4: separators in initials, optimized entries make way, ??? for unknown authors; credits; Worker URL`.
