# Gravel art and bump feedback — design

Date: 2026-12-01. Branch: `worktree-gravel-bump`.

Reference mock-up (interactive, real textures, the game's own xBR): `2026-12-01-gravel-mockup.html`
next to this file. Online copy: https://claude.ai/artifact/WYXPk9WQqb1ykeUywiVrZM. Steven chose variant
**B**, a **1 px** recoil, **Gravillons** (pebbles) on gravel and **Choc** (the "poc") elsewhere.

## Intent

Gravel's rule is "the hero walks on it, a barrel cannot be pushed onto it". The current tile (a light
slab with a cross crack, centred in the cell) reads as a paving slab or an object on the floor: it
does not suggest that rule. And a refused move today has a sound and a vibration but nothing on the
board, so the player who has the sound off does not see why nothing happened.

## Goals

1. **New gravel tile:** rough, loose ground: small pebbles of 2 to 5 px scattered over the whole cell,
   each lit from the top left with a one-pixel shadow; mostly floor colour, so it never reads as wall.
   Fixed art (one PNG, no variation by position), in the 4-tone terrain palette.
2. **Bump recoil:** on a refused move, the hero (and the barrel he pushes, if any) moves 1 px toward
   the obstacle and back, ~200 ms in all (70 ms out, ease-out; 130 ms back, ease-in-out).
3. **Contact effect**, at the moment of contact (end of the 70 ms):
   - a barrel refused by **gravel**: **pebbles**: 3 two-pixel pebbles kicked from the gravel's edge,
     a small hop with a shadow, then they fade (~600 ms);
   - a barrel refused by **anything else** (wall, another barrel or object, the exit, the board's
     edge): **choc** (the "poc"): 4 short light strokes around the contact point, 150 ms;
   - the **hero alone** refused (wall, a door without a key, the board's edge): the recoil only, no
     effect;
   - **water** (the hero refused by water in normal mode): **nothing**: no recoil, no effect (sound and
     vibration unchanged).
4. **Never blocks play:** the bump is drawn only. Any move during it ends it at once (the board's
   `finishAll()` path, as moves do today): the next move starts immediately from the rest position.
5. **One bump per press:** a held key, d-pad or tap zone that meets an obstacle stops repeating; a
   new press or another direction tries again. Nothing on the board moves by itself, so the same
   attempt would only be refused again. One bump is then one sound, one vibration, one animation.
6. **Imported replays:** a replay imported as text is not checked against the level, so it may hold
   refused moves. They are dropped when the replay is loaded (`normalizeMoves`, with the replay's
   mode), so the replay holds only real moves, as the game records them.

## Non-goals

- No change to rules, solver, levels, sounds or vibrations.
- No new option in Options (see "Calls made" below).
- No change to what a replay records: the game records only the moves that moved the player; a
  refused move is not a move (it does not count, it is not recorded, undo does not see it).
- Replays show no bump (they hold none). The replay counter stays as it is: real index / real total.

## Anti-goals

- An animation that delays or swallows a move, or that leaves a sprite off its cell.
- A gravel that reads as wall (large light areas) or as danger (points, spikes).

## Approaches considered

- **Gravel art:** A (round stubs), B (scattered pebbles), C (soft silt), mixes, and mixes varied by
  position. Steven picked **B**: the clearest "rough ground", and the least code since it is fixed.
  A raised ledge was set aside as a separate gameplay idea (a barrel could go down, not up).
- **Contact effect:** puff, pebbles, shake, choc, grains. Steven picked pebbles on gravel, choc elsewhere.

## How it fits the code

- `GRAVEL.png` (packages/game/public/textures) replaced by variant B; the Tiled tileset atlas
  `levels/tileset.png` (tile 1) updated to match.
- The bump's cause is computed from the state before the move and the direction (pure, tested):
  `gravel` (barrel refused by gravel), `water` (hero refused by water), `hard` (everything else
  refused). Today `GameScene.move` returns early when a move produced no event, so the bump needs its
  own call into `BoardView`.
- `BoardView` draws the recoil and the effects; they register as pending animations, so `apply()`
  (the next move) finishes them first.
- **Held input:** the repeat of a held key, the d-pad and the tap zones lives in `GameScene`'s input
  feed; it stops after a refused attempt. That handles the repeat at its source: `SfxFeed` and
  `HapticFeed` (their "once per series" filters) are removed.
- **Replays:** dropping the refused moves of an imported replay happens where the replay is read for
  playing (`ReplayScene`), with its mode (a master run's water drowns instead of refusing).

## Decided with Steven

- A refused move: hero alone, recoil without effect; a barrel, pebbles on gravel, choc elsewhere;
  water, nothing.
- Refused moves are not recorded; an imported replay's refused moves are ignored; the replay counter
  stays real index / real total; undo undoes the last real move, as today.
- A turn against an obstacle (facing changes, no move) is a bump like any other.

## Calls made (Steven to check)

- **No option to turn it off:** the effects are small and short. The Torchlight/Dust options stay as
  they are.
- **Effects in art pixels:** pebbles and strokes are drawn as art-sized pixels, not smoothed by xBR.
- **Exact pixels of B:** taken from the mock-up as is (Steven compared it with xBR on and off there);
  checked again in the real game before merging.
