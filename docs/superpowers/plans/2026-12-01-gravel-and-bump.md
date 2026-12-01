# Gravel Art and Bump Feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New gravel tile (variant B), a 1 px recoil with a contact effect on refused moves that never blocks play, one bump per press, imported replays cleaned of refused moves.

**Architecture:** The cause of a refused move is a pure function in core (derived from `step`). `GameScene.move` asks a small input gate whether to try at all (one bump per press), then tells `BoardView` about the bump. `BoardView` draws the recoil as a pending animation (finished by the next `apply`/`bump`, so it never blocks) and the effects with its existing `effect()` helper; the effect geometry is pure and tested. Replays normalize their moves on load.

**Tech Stack:** TypeScript, Phaser 4.2, Vitest, Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-12-01-gravel-and-bump-design.md` (mock-up: `2026-12-01-gravel-mockup.html`, the exact effect drawing code is in its script: `spawnFx`/`drawFx`, kinds `pebbles` and `impact`).

## Global Constraints

- Recoil: **1 art px** toward the obstacle, **70 ms out (ease-out quad), 130 ms back (ease-in-out quad)**, hero and the pushed barrel together.
- Effect starts at the end of the 70 ms. Barrel refused by gravel: **pebbles** (~600 ms). Barrel refused by anything else: **choc** (150 ms). Hero alone refused: recoil, **no effect**. Water: **nothing**.
- Never blocks: a move during a bump goes through at once; the recoil snaps to rest.
- Refused moves are not moves: not counted, not recorded, unseen by undo (unchanged behaviour).
- Code, comments, commits in English. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage only this branch's files.
- Per Steven's rule: during this visual work run the targeted tests of each task; the full `npm test` + `npm run e2e` only after Steven has seen it in the game and said OK.

## Review Focus

1. **A move pressed during the recoil** must move at once and the sprites must end exactly on their cells (no 1 px drift) — e2e test in Task 4.
2. **Undo or restart after a bump**, then the same direction: must be tried again (the gate must reset) — unit test in Task 3.
3. **Turning against a wall** (facing changes, no move) is a bump: recoil once, then the held key stops — covered by `bumpOf` tests (Task 1) and the gate (Task 3).
4. **Smoothing on and off** (Options › Graphics): the recoil must move the smoothed sprites by 1 art px, not 1 texture px — check in Task 4's manual step with smoothing on.
5. **A barrel refused by gravel that has an object on it** (key on gravel) is `barrel` (choc), not `gravel` — unit test in Task 1.

---

### Task 1: Core — the cause of a refused move; `normalizeMoves` with a mode

**Files:**
- Create: `packages/core/src/bump.ts`, `packages/core/src/bump.test.ts`
- Modify: `packages/core/src/index.ts` (export `./bump`), `packages/core/src/improve/macro.ts:12` (`normalizeMoves` mode), `packages/core/src/improve/macro.test.ts`

**Interfaces:**
- Produces: `export type BumpKind = 'hero' | 'barrel' | 'gravel';` and `export function bumpOf(s: GameState, dir: Dir): BumpKind | null` — null when the attempt moves the player, when the game is over, or when the hero is refused by water (normal mode).
- Produces: `normalizeMoves(level: LevelData, moves: readonly Dir[], mode: Mode = 'normal')`, same return type.

- [ ] **Step 1: Write the failing tests** in `bump.test.ts` (helpers as in `step.test.ts`: `fromAscii`, `initialState`):

```ts
const at = (rows: string[], mode: Mode = 'normal') => initialState(fromAscii(rows), mode);
test('a move that moves is no bump', () => expect(bumpOf(at(['@.E']), 'right')).toBeNull());
test('hero against a wall, the edge, a locked door: hero', () => {
  expect(bumpOf(at(['@#E']), 'right')).toBe('hero');
  expect(bumpOf(at(['@.E']), 'left')).toBe('hero');
  expect(bumpOf(at(['@DE']), 'right')).toBe('hero');
});
test('hero against water: nothing in normal mode; master mode drowns (a move)', () => {
  expect(bumpOf(at(['@~E']), 'right')).toBeNull();
  expect(bumpOf(at(['@~E'], 'master'), 'right')).toBeNull();
});
test('barrel against gravel: gravel', () => expect(bumpOf(at(['@B,E']), 'right')).toBe('gravel'));
test('barrel against a wall, a barrel, the exit, the edge, gravel with a key on it: barrel', () => {
  expect(bumpOf(at(['@B#E']), 'right')).toBe('barrel');
  expect(bumpOf(at(['@BB.E']), 'right')).toBe('barrel');
  expect(bumpOf(at(['@BE']), 'right')).toBe('barrel');
  expect(bumpOf(at(['.@B']), 'right')).toBe('barrel');
});
test('turning against a wall is a bump too', () =>
  expect(bumpOf(at(['@', '#', 'E']), 'up')).toBe('hero'));
test('a won game: no bump', () => {
  const won = step(at(['@E']), 'right').state;
  expect(bumpOf(won, 'left')).toBeNull();
});
```
For the key-on-gravel case the ASCII legend has no gravel-with-object: build the state by hand (`{ ...s, objects: … }` with `'key'` on a gravel cell) and expect `'barrel'`.

In `macro.test.ts` add: `normalizeMoves(fromAscii(['@~E']), ['right'], 'master')` → `{ moves: ['right'], status: 'drowned' }` (in normal mode the same move is dropped: `{ moves: [], status: 'playing' }`).

- [ ] **Step 2: Run** `npx vitest run packages/core/src/bump.test.ts packages/core/src/improve/macro.test.ts` — Expected: FAIL (`bumpOf` not defined; mode ignored).
- [ ] **Step 3: Implement** `bumpOf` from `step` itself (no rule copied): `step(s, dir).state.moves !== s.moves` or `s.status !== 'playing'` → null; then classify from the destination: water (normal mode) → null; a block there → `'gravel'` when the cell behind is in bounds, gravel and empty, else `'barrel'`; otherwise `'hero'`. Add the `mode` parameter to `normalizeMoves` (passed to `initialState`).
- [ ] **Step 4: Run** the same command — Expected: PASS. Run `npm run typecheck` — Expected: no error.
- [ ] **Step 5: Commit** `git add packages/core/src/bump.ts packages/core/src/bump.test.ts packages/core/src/index.ts packages/core/src/improve/macro.ts packages/core/src/improve/macro.test.ts` — message: `Core: bumpOf (what refused a move) and normalizeMoves with a mode`.

### Task 2: The new gravel tile (variant B)

**Files:**
- Modify: `packages/game/public/textures/GRAVEL.png` (16×16 RGBA), `levels/tileset.png` (tile 1: x 16–31 of the 144×16 atlas, used by Tiled)

**Interfaces:** none (art only).

- [ ] **Step 1: Write the pixels** with a one-off Node script kept outside the repo (`$CLAUDE_JOB_DIR/tmp`, PNG encode/decode with `zlib`, no dependency): palette `a=#3e414e d=#312e3d b=#4e5964 c=#5c7678`, all opaque, rows top to bottom:

```
aaaacbaaaaaaaaaa
aaacbbbaaaacbaaa
aaaadddaaaaadaaa
aaaaaaaaaaaaaaba
aaaabaaaaccbaada
aaaadaaacbbbbaaa
acbaaaaabbbbdaaa
abbdaaaaaddddaaa
aaddaaaaaaaaaaaa
aaaaaaaaaaaaaaba
aaaaacbaaaaaaada
aaaacbbbaaaacbaa
aaaabbbdaaaabbda
aaaaadddaaaaadda
abdaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
```
Write it to `GRAVEL.png`, and paste the same 16×16 into `levels/tileset.png` at x = 16, keeping its other 8 tiles byte-identical in pixels.
- [ ] **Step 2: Verify** by decoding both files again: `GRAVEL.png` equals the grid; `tileset.png` tile 1 equals the grid and tiles 0, 2–8 equal the originals (`git show HEAD:levels/tileset.png`). Expected: the script prints `ok`.
- [ ] **Step 3: Commit** `git add packages/game/public/textures/GRAVEL.png levels/tileset.png` — message: `Gravel: loose pebbles instead of a slab (variant B)`.

### Task 3: One bump per press (input gate, replacing the sound and haptic filters)

The gate handles the repeat at its source, so the "once per series" filters `HapticFeed`
(`haptics.ts:32`) and `SfxFeed` (`sfx.ts:51`) have nothing left to filter: they are removed.

**Files:**
- Create: `packages/game/src/input/bumpGate.ts`, `packages/game/src/input/bumpGate.test.ts`
- Modify: `packages/game/src/scenes/GameScene.ts` (`move`, the four places that call `this.haptics.reset()`/`this.sounds.reset()` — ~159, ~204, ~241, ~1064 —, `handle` cases `undo`/`restart`), `packages/game/src/haptics.ts` (remove `HapticFeed`), `packages/game/src/sfx.ts` (remove `SfxFeed`), `packages/game/src/sfx.test.ts` and `packages/game/src/haptics.test.ts` (drop the feed tests, keep `sfxFor`/`hapticFor`'s), `packages/game/e2e/touch.spec.ts` (~163–190 and ~270–290)

**Interfaces:**
- Produces: `class BumpGate { allows(dir: Dir): boolean; settle(dir: Dir, moved: boolean): void; reset(): void }` — after `settle(d, false)`, `allows(d)` is false until `reset()` or a `settle(x, true)`; other directions stay allowed.

- [ ] **Step 1: Write the failing tests** (`bumpGate.test.ts`): fresh gate allows all; after `settle('left', false)`: `allows('left')` false, `allows('up')` true; after `reset()` (a new press, an undo, a restart): `allows('left')` true; after `settle('left', false)` then `settle('up', true)`: `allows('left')` true.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/input/bumpGate.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `BumpGate`, and wire it in `GameScene`: in `move(dir)`, return before `this.attempts++` when `!this.gate.allows(dir)`; after `session.move`, `this.gate.settle(dir, moved)` where `moved = after.moves > before.moves` (compute before the `events.length === 0` early return). Replace each `this.haptics.reset(); this.sounds.reset();` pair by `this.gate.reset()` (level start, new key press, pointer down, d-pad new direction), and call it in the `undo` and `restart` cases of `handle`. In `move`, play `vibrate(hapticFor(events), …)` and `playSfx(sfxFor(events), …)` directly; delete `HapticFeed`, `SfxFeed`, their fields and their tests (the doc comments that mention "once per series" go with them).
- [ ] **Step 4: Update the e2e tests** in `touch.spec.ts`: where they expect repeated bumps (`bumps()` ≥ 2, `tries()` ≥ 3) expect exactly **1** bump attempt then steady (the existing `steady` helper), and the vibration still `[[10]]`.
- [ ] **Step 5: Run** `npx vitest run packages/game/src/input/bumpGate.test.ts packages/game/src/sfx.test.ts packages/game/src/haptics.test.ts` — PASS; `npm run typecheck` — no error; `npm run e2e -- touch.spec.ts tapZones.spec.ts` — PASS.
- [ ] **Step 6: Commit** the files of this task — message: `One bump per press: a held direction stops repeating once refused (replaces the sound and haptic filters)`.

### Task 4: The bump on the board (recoil, pebbles, choc)

**Files:**
- Create: `packages/game/src/render/bumpFx.ts`, `packages/game/src/render/bumpFx.test.ts`
- Modify: `packages/game/src/render/BoardView.ts` (new `bump`, a top effect layer), `packages/game/src/scenes/GameScene.ts` (`move`), `packages/game/e2e/` (new `bump.spec.ts`)

**Interfaces:**
- Consumes: `bumpOf`, `BumpKind` (Task 1); the gate in `move` (Task 3).
- Produces (pure, `bumpFx.ts`): `BUMP_OUT_MS = 70`, `BUMP_BACK_MS = 130`, `BUMP_PX = 1`; `recoil(ms: number): number` (0 → 1 at 70 ms, ease-out quad; → 0 at 200 ms, ease-in-out quad; 0 after); `pebbles(dir: Dir, t: number): { x: number; y: number; z: number; alpha: number }[]` (3 pebbles, art px relative to the contact point, t in 0..1 over 600 ms, from the mock-up's `pebbles` parameters `[[-1, 0.022, 3], [1, 0.016, 2], [0.2, 0.03, 4]]`, flight 200/230/260 ms then fade); `chocPixels(dir: Dir, t: number): { x: number; y: number; alpha: number }[]` (the mock-up's `impact`: 4 rays, 2 px each, at distance 2 then 3 after half of 150 ms, alpha 1 then 0.6).
- Produces (`BoardView`): `bump(state: GameState, dir: Dir, kind: BumpKind): void`.

- [ ] **Step 1: Write the failing tests** (`bumpFx.test.ts`): `recoil(0) === 0`, `recoil(70) === 1`, `recoil(200) === 0`, `recoil(500) === 0`, `0 < recoil(35) < 1`; `pebbles('right', 0)` has 3 items all with `z === 0`; at the end of flight (`t = 0.5`) every `z === 0` and `alpha` falls to 0 at `t = 1`; `chocPixels('right', 0)` has 8 pixels, none with `x > 0` (strokes on the barrel's side of the contact, as in the mock-up), and `chocPixels('up', 0)` is the same set rotated.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/render/bumpFx.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement `bumpFx.ts`** (pure, no Phaser).
- [ ] **Step 4: Implement `BoardView.bump`**: `finishAll()` first; the player (and for `barrel`/`gravel` the block image at the destination cell) gets a pending tween (a `Pending` entry, like `slide`) driven by `recoil`, offset `BUMP_PX × dir` art px from its cell position, whose `finish` puts it back on its cell — so `apply`/`bump`/`rebuild` end it at once. At `BUMP_OUT_MS` (through `fxLater`) start the effect with `effect()`: `gravel` → pebbles at the gravel side of the contact (contact point: the cell border between barrel and target, +4 px down for a horizontal push, as the mock-up), colours `c` top-left `#5c7678`, `b` `#4e5964`, `d` `#312e3d` (2×2 pebble + 2 px shadow while in the air); `barrel` → choc pixels in `#c9ccd6`, drawn in a container added to `items` after the player (above it), created in `drawItems` next to `fxLayer`; `hero` → no effect. Effects are `fx` (they finish on their own, like splashes, and do not hold a move).
- [ ] **Step 5: Wire `GameScene.move`**: when the attempt did not move and `bumpOf(before, dir)` is not null, call `this.board.bump(after, dir, kind)` — also when `events` is empty (today's early return comes after it). Add `setDebug({ lastBump: kind })` for the e2e test.
- [ ] **Step 6: Write the e2e test** `bump.spec.ts` on a level with a barrel next to gravel (or the ASCII author level route other e2e tests use): push into the gravel → `lastBump === 'gravel'`, `moves` unchanged; then immediately (no wait) press the opposite direction → `moves` +1 within one frame and the player's debug position is the new cell (never blocks).
- [ ] **Step 7: Run** `npx vitest run packages/game/src/render/bumpFx.test.ts` — PASS; `npm run typecheck`; `npm run e2e -- bump.spec.ts` — PASS.
- [ ] **Step 8: Manual check in the game** (`npm run dev`): smoothing on and off, the four chapter tints; pebbles on gravel, choc on wall/barrel, recoil only for the hero alone, nothing at water; mash a direction during a recoil. Show Steven before going on.
- [ ] **Step 9: Commit** the files of this task — message: `Bump feedback: a 1 px recoil, pebbles on gravel, a choc elsewhere; never in the way`.

### Task 5: Imported replays drop refused moves

**Files:**
- Modify: `packages/game/src/scenes/ReplayScene.ts:120-123` (`init`)

**Interfaces:**
- Consumes: `normalizeMoves(level, moves, mode)` (Task 1).

- [ ] **Step 1: Implement**: in `init`, after `this.level = levelById(...)`, replace `data.moves` by `normalizeMoves(this.level, data.moves, data.mode).moves` in `this.info` (so `Playback`, the counter, Export, Save and the author tools all see only real moves). A replay recorded by the game is unchanged by this.
- [ ] **Step 2: Test** in `packages/core/src/improve/macro.test.ts` (Task 1 already covers the mode); add one case: a replay with a refused move in the middle keeps the same length as the real moves and the same end state as the raw list.
- [ ] **Step 3: Run** `npx vitest run packages/core/src/improve/macro.test.ts` and `npm run e2e -- replay.spec.ts` — Expected: PASS.
- [ ] **Step 4: Commit** — message: `Replays: refused moves of an imported replay are ignored`.

### After Steven's OK

- [ ] `npm test` and `npm run e2e` (full), `npm run typecheck`, `npx prettier --check .` on the changed files. Then the merge procedure of the memory (rebase on origin/main, offer `push HEAD:main`).
