# Ranking identity, automatic submission and a welcome screen: design

Date: 2026-12-07. Status: agreed with the user in conversation; to be released as v1.1.2 by Claude on its own (the user delegated: deploys, release, visual checks on screenshots).

## Intent

Sending a ranked run today takes a tap ("Sign" / "Anonymous" panel on the result screen), which the user finds heavy. The owner wants:
- every run that enters a top 10 sent **automatically**;
- a **ranking identity** per player, so that a player holds **one place per level** and **changing initials renames all of the player's entries**, the id proving it is the same player;
- a **welcome screen**, shown once, that sets the three choices up front: ranking participation, where the save lives, anonymous statistics.

## Decisions made with the user

- A second random id, the **ranking id**, separate from the stats id (spec 2026-12-06-analytics). The two are never sent together; turning stats off does not touch the ranking and vice versa.
- The server keeps only **SHA-256 of the ranking id** (approach B), never the id itself, and never publishes it.
- **One place per player per level**: a better run of the same player replaces the old entry.
- Participation has **three choices**: my initials / anonymous (`???`) / do not take part. Default: anonymous.
- **Do not take part**: nothing is sent and no ranking id exists, except that a run **beating the best known solution** is still sent with no id and no initials: the Worker verifies it and opens the GitHub issue, but does not list it. This is mentioned **only in the privacy page** (not on the welcome screen).
- Leaving the ranking (switching to "do not take part") deletes the player's entries on the server (proposed, not refused).
- Welcome screen: one screen, shown **to everyone once** (existing players included), **nothing carried over** from earlier saves (no pre-filled initials; earlier entries without an id stay as they are, unrenamable). Layout agreed:

```
            Bienvenue dans puzzleCave

  Participer au classement
   ( ) mes initiales  [A][B][C]
   (•) anonyme (???)
   ( ) ne pas participer

  Sauvegarde
   (•) sur cet appareil
   ( ) synchronisée avec Google Drive

  [x] Stats anonymes (aident à régler les niveaux)

        Tout se change dans les Options.
                [ C'est parti ]
```
  Choosing Google Drive starts the usual connect flow on the "C'est parti" tap. The Drive block is hidden where the build or device has no cloud (`cloud` null).
- **No popups**: the result screen shows the outcome as an on-screen indication or a notice ("Classé 3e", "Nouveau record !", "Envoi en attente"), not a panel to answer.
- The current ranking data may be **wiped** at the switch (only the user and one colleague have played). A later import from the colleague's save is a separate, optional task.
- Options get the same three settings (participation with initials, save, stats).

## Constraints

- Free tiers only; the existing records Worker and D1 (one Worker for release and preview).
- Privacy (CNIL): the ranking is a service the player chooses on the welcome screen, so storing the ranking id is necessary for a requested service; the stats stay unlinkable (never sent with the ranking id or the initials). Privacy page rewritten accordingly.
- Ranked chapters only (`"ranking": true`: Hard and Expert), the top 10 rules unchanged otherwise: moves, then earlier date first; credited repository rows as today (`ABC+` hidden once equalled); tie with the 10th does not enter; record = strictly better than the best known.
- 5 UI languages (fr, en, de, es, it); every new i18n key in all five. Screens must fit 320×568.

## Approaches (chosen: B)

- A. The ranking id stored as is next to each entry. Simplest, but a leaked database would let anyone rename or delete others' entries.
- **B. Only SHA-256(id) stored** (chosen). The Worker hashes what the game sends and compares. A leak gives nothing usable; cost: a few lines.
- C. Worker-signed ids. Prevents invented ids, which steal nothing; rejected as complexity without gain.

## Design

### Save (packages/game)

New optional fields, merged by the Drive sync:
```ts
ranking?: { choice: 'initials' | 'anonymous' | 'off'; id: string | null; changed: number };
welcomed?: number;   // ms when the welcome screen was completed; absent: show it
```
- `id`: 16 random bytes, base64url, 22 chars (same generator as the stats id, a different value). Drawn when the choice becomes `initials` or `anonymous` and there is none; set to `null` on `off`.
- `trigram` (existing) holds the initials used with `initials`.
- Merge: the side with the newer `changed` wins the whole `ranking` field; on a tie, `off` wins, else the smaller id (same rule as stats). `welcomed`: the earliest non-absent value. `trigram`: unchanged rule.
- `parseSave` validates both fields; malformed → dropped.

### Welcome scene

A new Phaser scene shown after boot instead of the menu when `welcomed` is absent (after the update resume screen logic of `pwa.ts` `startScreen()`). Contents as in the layout above; the initials row reuses `TrigramEntry` inline (blocked initials refused as today). "C'est parti" applies the three choices, sets `welcomed`, persists, and goes to the menu; with Drive chosen it calls `cloud.connect()` from that tap (a failure shows the existing `cloudConnectFailed` notice and still goes on). Keyboard and touch usable, like the other scenes.

### Options

A "Classement" section: the three-way choice, and the initials (editable with `TrigramEntry`) when `initials` is chosen. Effects:
- choosing initials or anonymous with no id: draw one;
- changing initials, or switching between initials and anonymous: `POST /rename` with the id and the new `by` (`ABC` or `???`); retried at next launch if it fails (one pending rename kept);
- choosing "do not take part": `POST /forget` (ranking) with the old id, retried until acknowledged, then id `null`.
The existing save (Drive) and stats settings stay where they are.

### Result screen and sending

- The `RecordOffer` panel and the "??? on leaving" rule are removed.
- After a win on a ranked level:
  - participating and the run enters the top 10 (`entersRanking`, as today) → send automatically `{level, mode, moves, fp, id, by}`;
  - not participating and the run strictly beats the best known (`effectiveRecord`) → send `{level, mode, moves, fp}` (no id, no `by`).
- The outcome is shown on the result screen as a short line or notice (exact wording and placement left to the builder, i18n in 5 languages): sending, ranked Nth, new record, not better than your current place, pending (offline, retried at next launch), refused.
- The pending queue (`records/pending.ts`) keeps working for both kinds; a pending entry carries the id it was made with (a pending entry whose id no longer matches the save's is dropped).
- Own entries stay highlighted in the ranking through the existing `sent` list (level + date), now meaning the player's single entry per level.

### Worker (packages/records)

Migration `0003_owner.sql`:
- delete all rows of `entries` (the wipe agreed with the user);
- add `owner TEXT NOT NULL DEFAULT ''` (hex SHA-256 of the ranking id);
- `CREATE UNIQUE INDEX entries_owner_level ON entries(owner, level)`.

`POST /submit`:
- with `id` (22-char base64url) and `by`: as today (replay, fp, cutoff, 3× bound), plus one place per owner: if the owner already has an entry on the level with moves ≤ the new run, answer `{ok:false, reason:'not-better'}` and change nothing; otherwise insert the new entry and delete the owner's older one in the same batch, then prune as today. Answer as today (`{ok, moves, rank, record, at}`).
- without `id`: accepted only if the replayed run is strictly better than the record (`recordTop`); then open the GitHub issue (the `.sol` without a `# by` line) and store nothing; answer `{ok:true, moves, rank:null, record:true, at}`; otherwise `{ok:false, reason:'not-ranked'}`.
- the origin must be allowed for `/submit`, `/rename` and `/forget-ranking` (as the stats POSTs).

`POST /rename` `{id, by}`: `UPDATE entries SET by=? WHERE owner=sha256(id)`; `by` must be `???` or an allowed trigram; answers `{ok:true, count}`.

`POST /forget-ranking` `{id}`: deletes the owner's entries; `{ok:true}`.

`/board` and `/best` are unchanged in shape (never expose `owner`). Issues: unchanged rule (a strictly better first place, or an anonymous record).

### Privacy page (EN + FR)

Rewrite "Rankings": choices made on the welcome screen and in Options; with participation, runs entering a top 10 are sent automatically with a random ranking id (kept on the server only as a fingerprint), the level, moves, mode and the chosen initials or `???`; one place per level; renaming and leaving (which deletes the entries); without participation, nothing is sent except a run that beats the best known solution, sent with no id and no initials, published as a GitHub issue. The ranking id and the statistics id are never linked.

## Non-goals

- No import of earlier saves or earlier entries (a possible later task for the colleague's data).
- No account, no email, no IP.
- No change to the stats feature, the Drive sync itself, or the ranking rules beyond one place per player.

## Left to the builder

Names, module layout, exact wording of the welcome and result texts in 5 languages, the result-screen outcome placement, scene transitions, test shapes (follow the existing records/stats tests: `handle(request, env, deps)`, `MemoryStore`/`sqliteD1`, Playwright with `page.route` for `records.test`).

## Calls made after the builder check (Claude's, for the user to check)

1. **Two devices, two ranking ids, joined by Drive.** When the save's ranking id changes under a device that had sent entries with another id (a merge picked the other device's id), the game calls `POST /adopt-ranking {from, to}`: the Worker moves `from`'s entries to `to`, keeping per level the better of the two (moves, then the earlier date), in one batch. Retried like a rename. One place per player is kept and no entry is orphaned. Choosing Drive on the welcome screen: the welcome choices apply first, then the first sync merges as usual (the newer `changed` wins).
2. **Welcome screen and existing settings.** The ranking block starts fresh (anonymous selected, as decided); the save and stats blocks **show the current state** (Drive selected when already connected, the stats box as it is), so tapping "C'est parti" never disconnects a player or turns stats back on.
3. **Published records stay as published.** A record opened as a GitHub issue and later committed as a `.sol` keeps its `# by` line; renaming or leaving does not change repository files. The privacy page says that initials in a published record stay public.
4. **Players still on v1.1.1.** A request without `id` is treated as a non-participant's (record only). The Worker is deployed right before the v1.1.2 release; the gap is minutes and only the user and one colleague play.
5. **Duplicate issues for records sent without an id.** The Worker keeps `anon_records(level PRIMARY KEY, moves, at)`: an id-less record opens an issue only if strictly better than both the ranking's record and the best id-less record already seen for that level; it never shows on the board.

## Revision: the welcome screen in two steps (user, 2026-12-07)

The choices of step 2 live in the save and follow it through Drive, so a device joining an existing Drive save must not ask them again (an answer there would overwrite, through the merge, what the player chose on another device).

1. **Step 1, the save** (only where `cloud` exists): "New game on this device" / "Get my game back with Google Drive". Choosing Drive starts `cloud.connect()` from that tap and waits for the first sync.
2. **Then:**
   - Drive chosen and the merged save already has `welcomed` → no more questions; the menu opens with the merged choices.
   - New game, or Drive with no `welcomed` in the merged save (this player's first device) → step 2: "Participer au classement" (initials / anonyme / ne pas participer) and "Stats anonymes", then "C'est parti".
   - Connection failed or cancelled → a notice, and step 2 with the device staying local.
3. Where `cloud` is null (no cloud build, iOS installed app) the welcome starts at step 2.

This replaces the one-screen layout's "Sauvegarde" block; call 2 of the builder check (show the current save state) no longer applies to the welcome.
