# Arcade achievements: design

Date: 2026-12-18. Status: approved by the user (2026-12-18); a small change.

## Intent

The arcade mode (spec `2026-12-09-arcade-design.md`) has no achievements yet. Five, named after
songs (the user's theme: "Rolling Stones", "Let it burn"), give the mode a few goals beyond the
time: one milestone, the three ways to die, and one secret for a curious player.

## The six (the user's choice)

| id | name (all languages) | earned when | shown |
|---|---|---|---|
| `arcade4min` | Highway to Hell | a run survives 4 minutes (the fire at its top speed, `RED_RAMP_TO_S`) | visible |
| `arcadeBurn` | Let it burn | dying in the fire (cause `red`) | visible |
| `arcadeRock` | Rolling Stones | crushed by a rock (cause `rock`) | visible |
| `arcadeWater` | Smoke on the Water | drowned (cause `water`) | visible |
| `arcadeEdge` | The Edge of Glory | the player stands on the right edge, the last column they may enter (`limitX - 1`), at some point of a run (added by the user, 2026-12-18) | visible |
| `arcadeKeys` | I Want It All | all 5 keys of one `bomberman13b` piece picked in a run, upside down or not | secret |

The names are song titles, kept in English in the 5 languages; the descriptions are translated.
In `bomberman13b` the extra key (5 keys, 4 doors) sits in the pocket at the top left (row 6),
reached only through a door, a barrel pushed or the water filled: it costs what it brings.

## Decisions

- **Left out** (the user): survival tiers other than 4 minutes, the distance and phases, the
  ranking places, "all deaths", a run counter, the other pieces with more keys than doors.
- **Highway to Hell is also earned from the save**: `arcade.best >= 240 s` earns it at launch,
  so a player who already survived 4 minutes gets it with the update.
- **I Want It All**: counted per piece laid (two `bomberman13b` in one run are two chances, their
  keys not added together), from the world's `keyPicked` events and `pieceAt(x)`. Before coding,
  checked that the 5 keys can be picked ahead of the fire (the solver or a test run, in both
  orientations); if not, back to the user.
- **The notice does not interrupt the run**: an achievement earned during a run (4 minutes, the
  keys) is granted at once but its toast and sound wait for the end screen, with the death's.
- **Shown to everyone** (the user): the achievements screen lists the arcade ones as a group of
  their own (before the secrets or after them: the builder's call), with no check of the arcade
  switch: the arcade goes live in the release at the next release.
- **Local only**: nothing sent to the server, no check by the Worker; the Drive merge of
  `achievements` already keeps them.

## Left to the builder

The descriptions' wording in the 5 languages; where the group sits on the screen; the tests
(death causes, 4 minutes reached in a run and from the save, keys counted per piece laid).
