# Cloud save on Google Drive — design

Date: 2026-12-05. Status: design, awaiting approval.

## Intent

A player's progress follows them across every browser and device where they connect their Google
account, all the time, the way WhatsApp keeps its backup in the user's Google space. No server of
ours: the game talks to Google Drive straight from the browser (the user rules out paying for or
running a backend). This is step 1. Step 2, later and out of this design's scope, swaps Drive for
a portal's own storage (Armor Games `saveGame`, CrazyGames) when the game runs on a portal; step 1
must leave a seam for it.

## Goals

- Connecting a Google account keeps the save in sync on every connected device, continuously:
  launch, and after every change.
- Progress never regresses through a sync: a level's best moves, times and medals, and
  achievements, merge as "best of both". The one exception is the player's own Erase or Import
  while connected, after a warning (below).
- Saved replays sync with "the last action wins", deletions included: a replay deleted on one
  browser disappears from the others.
- On a device's first connection, replays that conflict with the Drive's (same level, different
  replay) are replaced by the Drive's, after a warning that lists the levels and offers to export
  the local ones that will be lost.
- The game stays fully playable offline and starts as fast as today: Drive is a mirror, never a
  prerequisite.

## Non-goals

- Settings are not synced: each device keeps its own (user's decision).
- No portal backend in this step (step 2).
- No server, no leaderboard, no account of ours.
- No sync indicator during levels.

## Anti-goals

- Losing progress: a sync must never lower a record or bring back nothing where something was
  (only an Erase or Import the player confirmed may).
- Blocking or slowing the game on Google: a Drive failure, an expired token or being offline only
  changes the sync status.
- Touching the player's real progress from the preview of `main`.

## Constraints

- Hosting: GitHub Pages, `https://skerdudou.github.io/puzzleCave/`; the preview of `main` is on
  the same origin under `preview-<secret>/` (src/preview.ts). OAuth's authorised JavaScript
  origin is `https://skerdudou.github.io` (an origin has no path), shared by both.
- Scope `https://www.googleapis.com/auth/drive.appdata` only: the hidden `appDataFolder`, readable
  by this app alone, invisible in the user's Drive; Google classes it non-sensitive (basic app
  verification only). Until verified, the OAuth consent screen runs in testing mode with listed
  test users.
- Browser-only OAuth (Google Identity Services token model): access tokens last about an hour and
  there is no refresh token; a new one is asked silently (`prompt: ''`), which may fail and then
  needs a click.
- The page has no CSP today; the GIS script (`https://accounts.google.com/gsi/client`) loads at
  runtime, only when needed. The PWA's Workbox precache must not try to cache Google's endpoints.
- The save format has migrations (`MIGRATIONS`, `SAVE_VERSION` in src/save.ts); every save write
  goes through `app.persist()` (src/app.ts) → `SaveStore.save`.
- Saved replays (docs/superpowers/specs/2026-11-13-replay-save-design.md): one per level, chosen
  by the player, overwritten or deleted deliberately (src/replays.ts).

## Approaches

- **A. Local stays the source of truth, Drive mirrors it — chosen.** The game keeps reading and
  writing localStorage exactly as today. A sync module pulls the Drive file at launch and merges it
  into local; after each change (debounced) it pulls, merges and pushes. Offline, instant start,
  Google outages harmless; a portal is just another "remote" at the same seam. Cost: two devices
  writing in the same second can overwrite each other; the next merge heals progress (monotone),
  only a replay change could be lost, which is very unlikely.
- B. One Drive file per device, merged on read. No overwrite possible, but more requests and code
  for a risk A already makes negligible, and portals offer one save slot only.
- Rejected: Drive as the primary storage (the game waits on Google). Breaks offline play and slows
  every launch.

## Decided with the user

- Always-on sync, in every case (backup and multi-device alike).
- Settings per device.
- First connection: Drive replays win conflicts; warning lists the levels; a button exports the
  local replays about to be lost.
- After connection: the last action wins for replays, deletions propagate across connected
  browsers.
- UI: a "Google Drive" block in Options, beside Export/Import; plus a discreet entry on the title
  screen (below).
- Erase and Import while connected: a warning pop-in says it will overwrite the online save (and
  so the other connected devices' progress), with Continue, Cancel, and a button to disconnect
  first (then the action applies to this device only).
- Token renewal at launch (see Open question): decided after a throwaway spike.

## Design

### Save format, version 3

`SaveData` gains what replay sync needs; the migration from 2 dates existing replays at
migration time.

- `SavedReplay` gets `savedAt: number` (ms since 1970, the device's clock).
- `replayDeletions: Record<string, number>`: level id → when its replay was deleted (a tombstone).
  Saving a replay on a level removes its tombstone; deleting one writes it.
- `resetAt: number`: when this save's progress was last replaced wholesale by an Erase or an
  Import while connected (0 for a save never reset; the migration sets 0).
- The export format carries both (an export is a full save); settings stay in it for the local
  file. The Drive file is the same export text with the settings left out (the merge ignores
  settings anyway; leaving them out keeps devices from reading each other's).

### Merge (pure, in core or src/save.ts, unit-tested)

`mergeSaves(local, remote, mode)` where mode is `first` (a device's first connection) or `sync`.

- Reset first (mode `sync` only): if `remote.resetAt > local.resetAt`, the result is the remote
  save as it is (levels, achievements, replays, tombstones, `resetAt`) with the local settings;
  nothing local is kept. If `local.resetAt > remote.resetAt`, the result is the local save as it
  is (it gets pushed). Only when they are equal does the field-by-field merge below apply. In mode
  `first` the field-by-field merge always applies and the result takes the larger `resetAt`.

- Levels, per id, field by field: `completed` OR; `bestMoves`, `bestTimeMs`, `masterBestMoves`,
  `masterBestTimeMs` the lower defined one; each medal the better one (existing `bestMedal` /
  `bestMasterMedal`).
- Achievements: union, the earlier date when both have one.
- Replays, mode `sync`: per level, the latest of {local replay `savedAt`, remote replay `savedAt`,
  local tombstone, remote tombstone} wins; a winning tombstone means no replay (and the tombstone
  is kept).
- Replays, mode `first`: the remote replay wins whenever both sides have one and they differ
  (moves or mode); a remote tombstone newer than a local replay deletes it as in `sync`; otherwise
  as in `sync`. The merge also returns the list of conflicting level ids with the local replays
  that lose.
- Settings: always the local ones.
- Idempotent and commutative apart from `first`'s tie rule, so repeated syncs settle.

### Sync module (src/cloud/…)

- `RemoteSave` interface — `read(): Promise<string | null>`, `write(text): Promise<void>` — the
  seam for step 2. `DriveRemote` implements it on the Drive REST API v3 with `fetch`:
  find the file by name in `spaces=appDataFolder`, create it on the first write
  (`parents: ['appDataFolder']`), then update its media. The file name follows the save keys:
  `puzzlecave.save.json` for the release, `puzzlecave.preview.save.json` for the preview.
- `GoogleAuth`: loads the GIS script on demand, holds the token in memory, asks a new one silently
  when it expires or on a 401, and reports `needsClick` when that fails. Whether the player is
  connected (and with which file id, cached) is remembered per device in localStorage under a key
  of its own (preview keys apart, like the save's).
- `CloudSync` drives it: at launch (when connected) pull → merge → persist locally → push if the
  merge changed what the Drive has; after `app.persist()`, a debounced (a few seconds) pull → merge
  → push; on `online` and on the page becoming visible again, a sync. Writes from the merge go
  through the normal local save; the merged data replaces `app.data` (the current scene redraws
  where it shows progress, e.g. the selection screen on its next visit).
- A Drive file written by a newer save version (`version` above `SAVE_VERSION`) is never
  overwritten: status "update the game", local play goes on.
- Disabled unless `VITE_GOOGLE_CLIENT_ID` is set at build time: the dev server and the e2e runs
  show no Drive UI unless they set it (e2e tests mock the remote).

### Erase and Import while connected

Options › Erase and Options › Import, when the device is connected, first show a pop-in: this
will overwrite the online save, and the progress of the other devices connected to it. Buttons:
- Continue: the action applies, `resetAt` = now, then an immediate push.
- Disconnect first: the device disconnects, then the action applies to this device only
  (`resetAt` untouched); a later reconnection is a first connection, merged as usual.
- Cancel.

Options also gets "Delete my Drive save" when connected (removes the Drive file and disconnects);
the privacy policy points to it.

### Reconnection, other accounts, iOS (builder's calls)

- Every connection is a first connection: after Disconnect, after the browser's storage was
  cleared, or with another Google account. Drive replays win conflicts, with the warning.
- The installed app on iPhone/iPad (home screen, standalone) is not a target of this step: the
  Google popup is unreliable there; the Drive entries are hidden in that context. Safari tabs
  keep them.

### Open question: token renewal at launch

Browser-only OAuth gives no refresh token; renewing the hour-long access token (even with
`prompt: ''`) likely opens a popup, which browsers block unless it follows a tap. To be settled
by a throwaway spike (a minimal page on an HTTPS origin, tried on a PC and an Android phone)
before planning. Candidates:
- (a) renew on the player's first tap of the session (e.g. PLAY), and keep the token in
  localStorage for its hour so quick relaunches need nothing;
- (b) nothing automatic: `☁ Reconnect` until pressed;
- (c) a free Cloudflare Worker holding the client secret and a refresh token: truly continuous,
  but a server, even if free (the user's call).

### Statuses

not connected · syncing · synced (with the time) · offline (waiting, resumes on its own) ·
reconnection needed (silent token refresh failed) · game update needed.

### First connection

1. The player presses Connect (title screen or Options); the Google popup asks consent.
2. Drive empty: push the local save.
3. Drive has a save: `mergeSaves(local, remote, 'first')`. No replay conflict: apply and push.
   Conflicts: a confirmation page lists the levels (by their names) whose local replay will be
   replaced by the Drive's, with "Export my replays" (all the losing ones, in the existing replay
   export text, one per level with its level id, copied to the clipboard / shown in a text area)
   and "Continue"; "Cancel" leaves the device disconnected and nothing changed.

### UI

Options, beside Export/Import:

```
┌─ SAVE ────────────────────────────────┐
│  Export            Import             │
│  Google Drive: synced ✓ (14:32)       │
│  [ Disconnect ]                       │
└───────────────────────────────────────┘
```

Not connected: `Google Drive: not connected` and `[ Connect my Google account ]`. Disconnect keeps
everything on the device, stops syncing, leaves the Drive file.

Title screen, bottom right corner (free in the release), small like Credits:

```
 Install                          Full screen
                 puzzleCave
                    PLAY
                  OPTIONS
                ACHIEVEMENTS
 Credits                        ☁ Connect Drive
                   v1.4.0
```

- Not connected: `☁ Connect Drive` — a press starts the Google connection directly.
- Connected: `☁ ✓`, dim — a press opens Options.
- Reconnection needed: `☁ Reconnect`, in the accent colour — a press reconnects.
- Preview: left of the journal 📜 on the same row. Keyboard focus like the other menu buttons.
- Texts in i18n for every language the game has.

### Google Cloud setup (the user, guided)

A Google Cloud project; the Drive API enabled; an OAuth consent screen (app name, the game's
home page, a privacy policy page — both can live on GitHub Pages; Search Console verification of
`skerdudou.github.io` for the authorised domain); an OAuth client "Web application" with origin
`https://skerdudou.github.io` (and `http://localhost:<port>` for development); its client id in
`VITE_GOOGLE_CLIENT_ID` for the release and preview builds. Testing mode with test users until
verification.

## Left to the builder

- Where the merge lives (core vs src/save.ts), module layout under src/, the debounce delay.
- How the conflict page is drawn, within the game's existing scene and button style.
- The privacy policy page's wording (short: what is stored, where, that nothing else is read).
- e2e coverage: a mocked remote for first connection with and without conflicts, sync after a
  change, deletion propagation, newer-version refusal, offline then back.
