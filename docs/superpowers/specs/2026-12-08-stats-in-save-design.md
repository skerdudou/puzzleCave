# Play statistics kept in the save, per device: design

Date: 2026-12-08. Status: agreed with the user in conversation (approach A, reset of the stats tables). Replaces the "deltas outside the save" part of `2026-12-06-analytics-design.md`; everything not said here stays as that spec has it (what is counted, the Stats page, the aggregates, retention, the opt-out switch, privacy wording except where noted).

## Intent

Today the launches, play time and attempts are counted outside the save (a per-device localStorage key) and sent to the records Worker as deltas, which the Worker adds up. When a Drive merge gives a device another stats id, everything it counted under its old id is deleted with that id: history is lost. The user wants:
- the counters in the save, so that nothing is lost when saves merge ("c'est déjà ce que je voulais un peu à la base");
- a device that **disconnects from Drive to become a separate player** in the stats, with its own id, and to be merged again if it reconnects;
- **coherent numbers**: "on ne peut pas savoir avec certitude comment a été utilisé le jeu sur les devices et par qui en vrai, il faut juste avoir qqch de cohérent, qui évite de dire n'importe quoi ou compter des trucs en double (ou en tout cas limiter les effets néfastes)".

The rule that follows: **at any time, each device's counters are counted under exactly one stats id.**

## Goals

- Counters (launches, play time, attempts per level, attempts before the first win) live in the save, one compartment per device, and survive every Drive merge.
- Disconnecting a device that shares its save with other devices splits it off: new stats id for it, its compartment leaves the shared save; level progress is kept by both.
- The last connected device disconnecting keeps its id (nothing to split).
- Reconnecting merges back: the shared id wins, the device's compartment returns with what it counted meanwhile, the temporary id is deleted on the server.
- The Worker receives totals and replaces its values (idempotent; no per-device batch numbering).

## Non-goals

- Showing the counters to the player in the game (possible later; the data will be in the save).
- Knowing who really played: devices are counted, not people.
- Keeping the current server stats: the tables are emptied at the switch (agreed; two days of data).
- Any change to the ranking id (it does not change on disconnect: same player, same initials).

## Anti-goals

- Counting the same device's activity under two ids at once (double counting), beyond the rare case below.
- Losing what a device counted because of a merge, a split or a reconnect.
- A save that grows without bound.

## Approaches (chosen: A)

- **A. Compartments in the save** (chosen). The save holds one counter compartment per device plus a "device left" mark; the Drive merge keeps the newest of each; the game sends totals. History follows the save everywhere; the Worker gets simpler. Cost: more merge logic, save version 5.
- B. Compartments on the server: the Worker keeps rows per (id, device); a disconnect asks it to move a device's rows to a new id, a reconnect moves them back. The save is unchanged, but the history never lives in the save (against the user's wish) and the server explicitly links two ids.

## Design

### Save (packages/game), version 5

New optional field, merged by the Drive sync:

```ts
play?: {
  /** one compartment per device, keyed by the device's random id */
  devices: Record<string, {
    launches: number;
    playMs: number;
    attempts: Record<string, number>;   // level id → attempts on this device
    changed: number;                    // ms: last time this device changed its compartment
  }>;
  /** devices that left this save (split off at a disconnect): device id → when (ms) */
  gone: Record<string, number>;
  /** level id → attempts (all devices of this save) before and including the first win; set once */
  firstWin: Record<string, number>;
}
```

- **Device id**: the random 22-char id this browser already keeps in the stats localStorage key (`device`), kept there (per browser, never in Settings). The key keeps only that and what is needed to send (below).
- Only the device itself changes its own compartment, so a compartment only grows; `changed` orders two copies of it.
- **Totals of a save** = the sum over its compartments; `firstWin` as stored.
- `SAVE_VERSION` 4 → 5 with an identity migration (same reason as 4: a v1.1.2 device must not write the save back without `play`; it gets 'updateNeeded').
- `parseSave` validates; a malformed `play` is dropped (they are statistics).
- **Merge** (`cloud/merge.ts`, also the reset branch like `ranking`):
  - per device id: the copy with the newer `changed` (equal: the larger counters);
  - `gone[X] = t` and a compartment X with `changed > t`: X came back; keep X, drop the mark. Else drop X, keep the mark (the later of two marks);
  - `firstWin[level]`: the lower of the two values (the first win happened once; the lower count is the earlier view of it).
- **Counting** goes into this device's compartment directly (launch at page load, play time on visibility, attempts at the first move as today, `firstWin` set at a first win to the sum of all compartments' attempts on that level). The save is persisted as it is today after a run; play time is flushed into the compartment on hide and before a send.
- **The opt-out** (stats id null) does not stop the counting in the save (local data, never sent); it stops the sending, as today. (Call: Claude's.)
- **Erase** empties `play` like the rest of the save (new id as today). **Import** takes the imported save's `play`.

### Disconnecting from Drive

Options "Se déconnecter" (and only an explicit disconnect by the player; a connection that never synced, the Welcome's undone connection, a refused conflict page are not splits: the device's id was never shared).

1. **Other devices in the save?** If the save holds a compartment of another device that is not marked gone, the device splits off; else (the last one) it disconnects as today and keeps its id.
2. **Split, at once, even offline:**
   - this device: a new stats id marked as temporary (it must lose the next merge against the shared id: e.g. `changed: -1`, the builder picks the mark), `play` reduced to its own compartment (the others' belong to the shared id) and `gone` cleared; `firstWin` and level progress kept;
   - the UI shows the device disconnected right away.
3. **The leaving write**: the device keeps its Drive access (not shown, not used for syncing) until one last write succeeds: read the Drive save, merge, add `gone[thisDevice] = now`, remove its compartment, write it. Then the access is forgotten. Offline: retried at each launch and when the network comes back. If Google refused the access meanwhile (the player removed it from their account), the write is given up: that device's compartment stays counted in the shared save too (the only remaining double count; accepted, rare).
4. **The shared id's numbers drop** when another device of the shared save syncs the mark and sends its new totals.

### Reconnecting

A plain first-connection merge: the shared id wins the stats identity (the temporary one always loses), this device's compartment (newer than its `gone` mark) returns to the shared save, the temporary id is deleted on the server by the existing "id changed" path (`POST /stats/forget`). Nothing counted during the separation is lost.

Two devices that were never connected and each counted under their own id: as today, the identity with the newer `changed` wins and the other id is forgotten on the server, but now its counters are not lost: its compartment is in the merged save.

### Sending (client)

- What a send carries for the save's stats id: the totals (launches, playMs), and per level the progress (as today) with the total attempts and `firstWin`.
- Only what changed since the last acknowledged send for that id is sent (the local key keeps a small summary of what was acknowledged: per level a fingerprint of the values sent, and the totals sent); an id the device has not sent for gets a full send (as today).
- When: as today (at launch, on hide if none in 15 min).
- No more `seq`, `device` or `outgoing` batches: a resend is harmless.

### Worker (packages/records)

Migration `0004_stats_totals.sql`: empty `players`, `player_levels`, `stats_devices`, `stats_cache` (the reset agreed); drop `stats_devices` (no longer used).

`POST /stats` body:
```
{ id, version, launches, playMs,
  levels: [{ level, completed, bestMoves?, bestTimeMs?, masterBestMoves?, masterBestTimeMs?,
             medals: { moves?, time?, master? }, attempts, firstWin? }] }
```
- Same checks as today (origin, id shape, unknown levels skipped, medal enum, non-negative integers); caps become caps on totals (e.g. launches ≤ 100 000, playMs ≤ 10 000 h, attempts ≤ 100 000 per level; the builder tunes).
- Writes **replace**: the player row's launches, play_ms, version, last_seen; per level every field, attempts and first_win_attempts as sent. A smaller value than stored is accepted (a split lowers the shared id's totals).
- `POST /stats/forget`, `GET /stats` (aggregates, 10-minute cache), the budget and the cron are unchanged.
- A v1.1.2 batch (with `seq`/`device`, delta semantics) is refused as a bad request after the deploy; the old client drops it. Release order as for v1.1.2: migrate, deploy, release at once.

### Google access (same release, v1.1.3)

- **Only the Drive scope is asked** (`drive.appdata`, no `openid email`): Google's consent page then has no checkbox to untick (granular consent applies only when sign-in scopes come with another scope, or several are asked). Tested by the user on 2026-12-08 with a local build: no checkbox, the address shown. The account's address comes from Drive (`GET https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)`) instead of the userinfo endpoint; it is still shown in Options and used as the renewal hint; a failure there leaves it empty (not blocking). The `cloudScopeMissing` notice stays as a safety net (an older grant, a narrowed request).
- **The grant is revoked when the last device leaves**: an explicit disconnect that is not a split (no other live compartment in the save, see above), and always on Options › Delete my Drive save (call 2), revoke the access at Google once their write (if any) is done; a split never revokes (the other devices still use the grant). (User: "est-ce que quand on déco le dernier appareil il faudrait pas aussi révoquer ?"; Claude's call on the details.) A device forgotten while still connected would then have to reconnect: one tap, no checkbox.
- DEVELOPMENT.md (Cloud save section: the scopes, the revoke rule) and the privacy page (what Google access is asked; the revoke) are updated.

### Privacy page

The statistics section: the counters are also kept in the save (and so in the Drive copy when connected); disconnecting a device that shares its save makes it a separate anonymous player. Nothing else changes.

## Calls made after the builder check (Claude's, for the user to check)

1. **Erase, or Import while connected** (a reset, `resetAt`): a reset for every device, as progress is today. `play` comes from the reset save as it is (Erase: empty; Import: the file's, `gone` and `firstWin` included); it is **not** merged across the reset like `ranking`, so the id Erase draws does not inherit the old history. The other devices take the reset save and count on from zero in their compartments.
2. **Options › Delete my Drive save disconnects every device** (user, 2026-12-08: "faudrait pas qu'un autre appareil encore connecté repousse tout alors qu'on voulait tout supprimer"):
   - the Drive file's content is replaced by a deletion mark (`{deleted: <ms>}`, no data), then the grant is revoked at Google (every device loses its access at its next renewal);
   - a device that syncs before that (its access token lasts up to an hour) reads the mark and disconnects itself without writing anything;
   - a later connection is a deliberate one (the grant is gone): it treats the mark as an empty Drive and writes its own save;
   - every device keeps its progress locally; each becomes a separate stats player (own compartment only, a new id) and the shared id, used by nobody now, is forgotten on the server. The same holds when a device finds its access revoked at Google (the player removed it from their account): it leaves as on a deletion.
3. **The leaving write** merges into the Drive save a snapshot of this device's save taken at the moment of the split (what was not yet synced is not lost), with `gone[thisDevice]` added and its compartment removed; nothing played after the split goes into it.
5. **(User, "KISS") A split id sends everything**, inherited level progress and `firstWin` included, as any first send for an id: the level aggregates count a split device's inherited completions and medals twice (accepted). The Worker's `winAt <= attempts` check (statsBatch.ts) goes: `firstWin` may exceed the id's own attempts.
4. **A device connected but not in sync** (status other than `synced`: offline, needsClick, updateNeeded, syncing) sends no stats for the shared id; it sends again once synced. A device not connected sends for its own id as usual.

## Revision after the player and stats reviews (user, 2026-12-08)

The user: keep it simple; the stats must hold for a public release (game portals), not only for two players. These rulings replace what they contradict above.

1. **No revoke on a last-device disconnect.** "Last" is not reliable (a device not yet on v1.1.3 has no compartment; orphans). The grant is revoked only by Options › Delete my Drive save. Every other disconnect only forgets this device's tokens.
2. **The leaving write happens only online, at the disconnect.** No parked token: if the write fails (offline, error), the tokens are forgotten anyway and the device does **not** split (it keeps the shared id and its compartment stays shared). Such a device sends no stats while it is not connected and its save still holds another live device (not gone, not an orphan): its counts wait in its compartment until it reconnects and merges (or the other device becomes an orphan). The split decision uses the save merged with the Drive's copy read at the disconnect (the local one if that read fails); a Drive copy that is the deletion mark leaves all instead. The privacy page's "forgets the access on this device" stays true.
3. **A split id sends only the levels this device played itself** (attempts > 0 in its own compartment); `keepOnly` clears `firstWin` (merge-safe: the lower value is kept by the shared side). Inherited progress stays in the save and the game, never counted twice on the Stats page. Supersedes call 5.
4. **Orphan compartments**: a compartment of another device unchanged for more than 60 days is still kept and still counted in the totals, but does not count as "another device" when deciding whether a disconnect splits.
5. **Freshness stamp**: every send carries `stamp` = the latest of the save's compartments' `changed` and `gone` dates. The Worker keeps a `stamp` column per player and ignores a send whose stamp is older than the stored one (answers ok, writes nothing). A split adds a `gone` date, so lowering totals still works.
6. **Opt-out counts nothing** (as before v1.1.3): while the stats id is null, no compartment changes. Supersedes the opt-out line under Save.
7. **Ranking choice on a first connection**: in a first-connection merge, the Drive save's `ranking` (when it has one) wins when the Drive save has `welcomed` and this device's choice is its own Welcome answer or none (`ranking.changed <= welcomed`); a choice changed later here goes by the latest change (fixes a v1.1.2 bug: a device answered the Welcome locally, then connected, and its default "anonymous" replaced the initials chosen on the other devices).
8. **Delete my Drive save**: a confirmation page (like the overwrite one): "Supprime la sauvegarde Drive et déconnecte tous tes appareils. Ta progression reste sur chaque appareil." A device that leaves through the deletion mark or a lost access shows a notice once ("Google Drive déconnecté : la sauvegarde Drive a été supprimée ou l'accès retiré").
9. **Texts** (5 languages): `cloudScopeMissing` "Autorise l'accès à Google Drive dans la fenêtre de Google"; "Reconnecter" for a reconnection in Options and the menu; one name, "sauvegarde Drive"; the Welcome's Drive button "Jouer avec ma sauvegarde Google Drive"; the stats switch in Options gets the Welcome's help line; "Ne pas participer"'s confirm says the entries will be deleted.
10. **Privacy page** (EN + FR): no device id sent; the stats id also changes when a device leaves a shared save; the counters are in the save and its Drive copy; nothing counted while opted out; a "delete everything" recipe in order: 1. Effacer while connected (empties every connected device); 2. Ne pas participer; 3. Statistiques anonymes off; 4. open each other device once so that it syncs these choices; 5. Supprimer ma sauvegarde Drive, last.
11. Dropped: a release/preview channel, the level layout fingerprint, a "counters since v1.1.3" note.

## Left to the builder

- Names, the module layout, the temporary-id mark, how the leaving write is stored and retried, the summary of what was acknowledged.
- Caps on totals and on the save's size (e.g. a compartment per device is small; `gone` marks older than the retention could be pruned).
- Tests in the style of the existing stats, merge and save tests; e2e: a won level reaches a mocked `/stats` with its attempts; a split and a reconnect through the cloud stand-ins.
- DEVELOPMENT.md: the statistics section updated.
