# Arcade Achievements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five arcade achievements: Highway to Hell (4 minutes), Let it burn, Rolling Stones,
Smoke on the Water (the three deaths), and the secret I Want It All (the 5 keys of a
`bomberman13b`).

**Architecture:** The achievements stay pure in `packages/game/src/achievements.ts`: five more
entries without `progress` (earned by an action, as Deep Thought), a function deciding what a run
earns, and a small tracker counting the keys picked per piece laid. `ArcadeScene` feeds the
tracker and earns at the run's end; `app.checkRecords` also earns Highway to Hell from the
saved best.

**Tech Stack:** TypeScript, Phaser 3, Vitest; `@puzzlecave/core` (`arcade`, `ARCADE_CHUNKS`).

**Spec:** `docs/superpowers/specs/2026-12-18-arcade-achievements-design.md`

## Global Constraints

- Names, the same in fr, en, de, es, it: "Highway to Hell", "Let it burn", "Rolling Stones",
  "Smoke on the Water", "I Want It All". Descriptions translated, in the style of the existing
  `achDesc*` (imperative, "tu" in French).
- Ids: `arcade4min`, `arcadeBurn`, `arcadeRock`, `arcadeWater`, `arcadeKeys`.
- 4 minutes = 240 000 ms (`RED_RAMP_TO_S`, the fire's top speed).
- Only `arcadeKeys` is hidden; the other four are visible. Shown to everyone (no arcade switch).
- Local only: nothing sent, nothing in the Worker.
- Code, comments, commits in English.

## Decisions taken in this plan (refining the spec)

- **Earned at the run's end, not mid-run.** A run that dies earns its achievements in
  `gameOver`, with the toasts there (the spec: no notice during the run). An abandoned run
  (Escape, `abandon`) counts nowhere, as for the best and the statistics: it earns nothing, its
  4 minutes or keys included.
- **One piece laid** = the contiguous columns whose `pieceAt(x)` is `bomberman13b` (the world
  never lays two of one family in a row). The number of keys to pick is counted from
  `ARCADE_CHUNKS`' `bomberman13b` rows (5), not written by hand.
- **Feasibility, checked 2026-12-18** (a search over the piece's states, entering with no key):
  the 5 keys and the way out are reachable from both left doors, as drawn and upside down.
  Task 3 keeps that check as a test.

## Review Focus

- A player who reached 4 minutes before the update gets Highway to Hell at launch, without a
  toast (quiet, as the records' check) — test in Task 1 (`arcadeBestEarned`).
- Keys picked in two different `bomberman13b` of one run (3 + 2) do not earn I Want It All —
  test in Task 1 (`KeyHunt`).
- Keys of other pieces carried in, or picked in the start's columns, count for nothing — test
  in Task 1.
- R pressed (a new run) after picking 4 keys: the next run starts from zero — `KeyHunt.reset()`
  in `start()`, test in Task 1.
- Dying by water after 4 minutes earns both Highway to Hell and Smoke on the Water, two toasts —
  test in Task 1 (`arcadeEarned`).

---

### Task 1: The achievements, pure

**Files:**
- Modify: `packages/game/src/achievements.ts`
- Modify: `packages/game/src/i18n.ts` (5 languages)
- Test: `packages/game/src/achievements.test.ts`

**Interfaces:**
- Produces:
  - `export const ARCADE_4MIN = 'arcade4min'`, `ARCADE_BURN = 'arcadeBurn'`,
    `ARCADE_ROCK = 'arcadeRock'`, `ARCADE_WATER = 'arcadeWater'`, `ARCADE_KEYS = 'arcadeKeys'`
  - `export const ARCADE_4MIN_MS = 240_000`
  - `export function arcadeEarned(end: { cause: arcade.DeathCause | null; ms: number; allKeys: boolean }): string[]`
    — cause `red` → `ARCADE_BURN`, `rock` → `ARCADE_ROCK`, `water` → `ARCADE_WATER`;
    `ms >= ARCADE_4MIN_MS` → `ARCADE_4MIN`; `allKeys` → `ARCADE_KEYS`.
  - `export function arcadeBestEarned(best: number | undefined): string[]` — `[ARCADE_4MIN]`
    when `best >= ARCADE_4MIN_MS`, else `[]`.
  - `export class KeyHunt { reset(): void; picked(x: number, pieceAt: (x: number) => string): boolean }`
    — `picked` returns true when this key completes the keys of one `bomberman13b` laid.
  - i18n keys: `achArcade4min`, `achArcadeBurn`, `achArcadeRock`, `achArcadeWater`,
    `achArcadeKeys` and `achDescArcade4min`, `achDescArcadeBurn`, `achDescArcadeRock`,
    `achDescArcadeWater`, `achDescArcadeKeys`.

- [ ] **Step 1: Write the failing tests** in `achievements.test.ts`:
  - `achievementList` contains the five ids; `arcadeKeys` alone is `hidden`; none has
    `progress`; the order is `completionist`, `arcade4min`, `arcadeBurn`, `arcadeRock`,
    `arcadeWater`, `deepThought`, `konami`, `bigBrain`, `arcadeKeys` (the tail of the list).
  - `arcadeEarned({ cause: 'red', ms: 1000, allKeys: false })` → `['arcadeBurn']`;
    `({ cause: 'water', ms: 240_000, allKeys: false })` → contains `arcade4min` and
    `arcadeWater`; `({ cause: 'rock', ms: 239_999, allKeys: true })` → `arcadeRock` and
    `arcadeKeys`, not `arcade4min`.
  - `arcadeBestEarned(undefined)` → `[]`; `(239_999)` → `[]`; `(240_000)` → `['arcade4min']`.
  - `KeyHunt`, with a fake `pieceAt` (columns 0–9 `'start'`, 10–22 `'bomberman13b'`,
    23–30 `'cellars9'`, 31–43 `'bomberman13b'`): five picks at x 10–22 → the fifth returns true,
    the first four false; 3 picks in 10–22 and 2 in 31–43 → never true; picks at x 5 and 25 →
    false and do not count; 4 picks, `reset()`, 1 pick → false.
- [ ] **Step 2: Run them, see them fail**: `npx vitest run src/achievements.test.ts` from
  `packages/game` — FAIL (missing exports).
- [ ] **Step 3: Implement** in `achievements.ts`: the five entries in `achievementList` at the
  order above (no `progress`), `arcadeEarned`, `arcadeBestEarned`, `KeyHunt` (a map from the
  piece's first column — found by stepping left while `pieceAt(x - 1)` is the same id — to the
  keys picked there; the goal is the count of `k` in `ARCADE_CHUNKS`' `bomberman13b` rows).
  i18n, names as in Global Constraints in all 5 languages; descriptions:
  - fr: « Survis 4 minutes en arcade », « Péris dans le feu en arcade », « Fais-toi écraser par
    un rocher en arcade », « Noie-toi en arcade », « Ramasse les 5 clés d'une même salle en
    arcade »
  - en: "Survive 4 minutes in arcade", "Burn in the fire in arcade", "Get crushed by a rock in
    arcade", "Drown in arcade", "Pick up all 5 keys of one room in arcade"
  - de, es, it: the same meaning, naming the mode as each language's `arcade` key does.
- [ ] **Step 4: Run them, see them pass**: the same command — PASS; then
  `npx vitest run src/i18n.test.ts` — PASS (every key in every language).
- [ ] **Step 5: Commit** — `git add` those three files; "Arcade achievements: the five, what a
  run earns, the keys of bomberman13b counted per piece".

### Task 2: Earned in the game

**Files:**
- Modify: `packages/game/src/app.ts` (`checkRecords`)
- Modify: `packages/game/src/scenes/ArcadeScene.ts` (`start`, `handle`'s `keyPicked`, `gameOver`)

**Interfaces:**
- Consumes: `arcadeEarned`, `arcadeBestEarned`, `KeyHunt` (Task 1); `this.run.pieceAt(x)`
  (core `ArcadeRun`); `app.earn(ids, quiet)`.

- [ ] **Step 1: `app.checkRecords`** earns `newlyEarned(...)` plus
  `arcadeBestEarned(this.data.arcade?.best)`, in one `earn` call (same `quiet`).
- [ ] **Step 2: `ArcadeScene`**: a `KeyHunt` field and an `allKeys` flag, both reset in
  `start()` (each new run, "Rejouer" and R included); on `keyPicked`,
  `if (this.keyHunt.picked(e.at.x, (x) => this.run.pieceAt(x))) this.allKeys = true`; in
  `gameOver`, after `app.persist()`,
  `app.earn(arcadeEarned({ cause: r.cause, ms, allKeys: this.allKeys }))` (not quiet: the
  toasts over the end screen). `abandon` earns nothing.
- [ ] **Step 3: Check it builds**: `npx tsc --noEmit -p packages/game` and `npm run lint` from
  the root — no error.
- [ ] **Step 4: See it in the game** (the dev server, `npx vite --port <port>` from
  `packages/game`): die in the fire → toast "Let it burn" on the end screen; the achievements
  screen lists the four visible ones and a "???" last. The user checks; full test suites only
  after their OK.
- [ ] **Step 5: Commit** — "Arcade achievements earned at the run's end and from the saved
  best".

### Task 3: The keys stay reachable

**Files:**
- Test: `packages/core/src/arcade/chunks.test.ts`

- [ ] **Step 1: Write the test** `'bomberman13b: its 5 keys can all be picked, then the way
  out'`: for the rows as drawn and `flipped`, from each left door, entering with no key, a
  breadth-first search over (barrels, water filled, keys picked, doors opened, keys held, the
  player's region — the cells reachable without a push, a key or a door) finds a state with
  every key picked whose region holds a right door. The rules as `withoutIt`'s comment and
  `step.ts`: a barrel onto floor or into water (it sinks, the cell walkable), never onto
  gravel, a wall, a barrel, a key or a closed door; a door takes a key held. (The check run on
  2026-12-18 visited 270 000 to 860 000 states per door: give the test a timeout of 120 s.)
- [ ] **Step 2: Run it**: `npx vitest run src/arcade/chunks.test.ts -t bomberman13b` from
  `packages/core` — PASS (it passes at once: it guards against a later edit of the piece).
- [ ] **Step 3: Commit** — "Arcade: a test that bomberman13b's 5 keys stay reachable".
