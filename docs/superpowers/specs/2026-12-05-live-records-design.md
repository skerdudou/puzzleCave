# Live records: players submit solutions that beat the best known

## Intent

Players sometimes find a solution shorter than the best one known (ours or the solver's), which is
already shorter than the grand master limit (platinumMoves) on some levels. Today such a solution
stays on the player's device. We want it to reach us automatically, checked, and we want the game to
show the new record right away, without waiting for a new release.

Constraints set by the user:

- no paid service: Cloudflare Workers free tier and GitHub only;
- no mail sent by us (a Worker cannot send mail without a domain of our own: tested 2026-12-04);
  GitHub's own notifications (a new issue) are the alert;
- the flow stops at an **issue**: a PR would not save work, since bringing the solution into the
  repo and releasing stays a manual step;
- records are signed with an **arcade trigram** (three letters A–Z);
- the records known today that beat the grand master limit are signed **PFO**.

## Goals

- A finished run with fewer moves than the record shown for its level is offered for submission.
- A Cloudflare Worker replays it with `@puzzlecave/core`. If it wins and beats the record, the Worker
  stores it and opens an issue on `skerdudou/puzzleCave` carrying the solution.
- The game fetches the live records and shows "doable in N, by ABC" with the best value, the live one
  or the one built into the game.

## Non-goals

- No leaderboard, no player accounts, no ranking.
- No change to thresholds or medals: grand master, platinum and Big Brain stay those of the release.
  A live record changes **what is shown**, never what is earned (see gold-time-difficulty: thresholds
  move only with a release).
- No PR or GitHub Action. The issue is the end of the automated flow.
- No cloud save. That is another project, on another branch.

## Anti-goals (a failure even if it works)

- A fake or broken solution reaching the issues or the records shown.
- The game slowed down or broken when offline or when the Worker is down. The network is always
  optional.
- An offensive trigram shown in the game.
- A token able to change code: the Worker's GitHub token can only write issues.

## Approaches considered

1. **Worker opens a PR itself.** It would need a token with Contents: write (able to push to `main`
   unless a ruleset forbids it), and it would duplicate `packages/tools` (`.sol` header, thresholds,
   archive). Rejected.
2. **Worker opens an issue; a GitHub Action verifies and opens the PR.** This needs a minimal token,
   but the PR saves no work since the release stays manual. Rejected by the user.
3. **Worker verifies, stores the record, opens an issue.** *Chosen.* It uses a minimal token, the
   record is live at once, and nothing runs in the repo.

## Design

### Parts

- **`packages/records`** (new workspace): the Worker (TypeScript, wrangler), bundling
  `@puzzlecave/core` and the levels.
- **`packages/core`**: `trigram.ts` (validity and blocklist, shared by the game and the Worker) and
  `levelFingerprint(level)` (a hash of the layout, excluding name and thresholds).
- **`packages/game`**: fetching the live records, the submission flow, trigram entry, the new line
  text.

### The Worker

Levels: a build step (`loadPack(levels)`, Node) writes a JSON module the Worker imports. It holds
each level's data and the baseline record (`bestKnownMoves`, proven or not, and the proven optima).
The Worker is deployed **with each release** (a release step, see release-procedure), so its levels
always match the published game.

Storage: D1, one table:

```
records(level TEXT PRIMARY KEY, moves INTEGER, mode TEXT, by TEXT, at INTEGER, solution TEXT,
        fingerprint TEXT)
```

A row whose fingerprint differs from the level the Worker has bundled belongs to an older layout.
`/best` leaves it out, `/submit` ignores it (the baseline applies), and a new record replaces it.
Nobody has to clean anything by hand after a release that edits a level.

`GET /best` returns `{ [levelId]: { moves, by, at } }` (player records only), with
`Cache-Control: public, max-age=300`. CORS allows `https://skerdudou.github.io`.

`POST /submit` takes `{ level, mode, moves, by, fingerprint }`, where `moves` is UDLR letters and
`by` is the trigram. The Worker rejects the submission, with a reason code, when:

- the level is unknown, or the fingerprint does not match (the game is a different version);
- the level is proven optimal (nothing to beat);
- `by` is not three letters A–Z, or is on the blocklist;
- `moves` does not parse, or has at least as many letters as the current record. This check comes
  before any replay. The game sends the run's moves with refused ones removed (`normalizeMoves`), so
  a real record is never longer than its move count. The check bounds the replay's cost by the
  record's length (a few hundred moves), well within the free tier's ~10 ms of CPU per request;
  a test replays the longest known solution to check that;
- `replay(level, moves, mode)` does not end in `won`;
- its move count (`replay(...).moves`, refused moves excluded) is not strictly below
  min(baseline, D1 record).

No rate limit and nothing stored about the sender (user's choice). An issue needs a strictly better
record, so the repo cannot be flooded without real improvements. Abuse can only use up the free
tier's 100 000 requests of the day; the game then goes on without live records until the reset.

When none of these apply, the Worker upserts D1, then opens an issue via the REST API, with the token
held as a Worker secret (fine-grained, this repo only, Issues: write).

- Issue title: `pc-42: 35 moves by ABC (record was 37)`
- Labels: `record`
- Body: level, mode, moves, previous record and its author, the solution as a `.sol` block
  (`formatSolution`, `v1:` line) only — no letters form (user's choice, 2026-12-06), the date.

The response is `{ ok: true, moves }`. If creating the issue fails, the record stays in D1: the record
matters more than the alert. The failure is logged.

A submission below a level's proven lower bound (from the `.sol` header) cannot happen. If one wins
anyway, it is still accepted and its issue gets a `check-solver` label.

### The game

**Records shown.** At launch the game fetches `GET /best` (with a timeout of a few seconds, ignoring
errors) and keeps the last answer in localStorage, outside the save. The record shown for a level is
the lower of the built-in value and the live one. For equal moves, the live signature wins. The
built-in value is signed by the author written in its `.sol` file (an optional `# by ABC` line, which
the levels plugin reads), and by `PFO` when there is none. The `# by` line comes **after** the first
header line, because `provenOptima` reads only the first `#` line. The tools (`packages/tools`, the
author-mode save) keep it when they rewrite a solution without changing its moves. They drop it when
they write a shorter solution (found by us or the solver: PFO again). An archived solution keeps its
file unchanged, author included.

**When it shows.** As today: once the player holds grand master on the level, and only where the
record beats the grand master limit. The line becomes `≤ {moves} moves (doable in {best} by {who})`
in the 5 languages (en, fr, de, es, it). This applies at the two `bestKnownFor` call sites
(ResultScene, SelectScene).

**Submission.** A run is offered when it wins, the level is not proven optimal, and its moves are
strictly below the **effective record**, in either mode. The effective record is min(built-in, live),
whether or not it is shown: no grand master needed, chapters without master mode included (user's
choice). The offer gives both numbers: "You beat the best known solution (37 → 35)! Send it?" with
Send / No thanks. Revealing the old record spoils nothing once it is beaten (user's choice). On Send:

- The first time, an arcade trigram entry: three letters, up/down to change a letter, left/right to
  move, confirm. A blocked trigram is refused on entry with a short message. The trigram is kept in
  the save (one per player, not per device) and offered again next time.
- If the send fails (offline, timeout), the run waits in a pending entry and is retried at the next
  launch. There is one entry per level, the shortest kept, with the level's fingerprint. A refusal
  for "different version" (fingerprint or unknown level) also keeps it pending: the game or the
  Worker is between two releases. At launch, a pending entry whose fingerprint no longer matches the
  game's level is dropped silently, since the puzzle has changed. Any other refusal drops it, with
  its message. The release order therefore does not matter.
- The answer is shown briefly: "Record sent!", or the reason if it was refused, or "the record has
  been beaten meanwhile".

The run's moves are known at that point (the result screen already has them for the replay feature).
The submission does not depend on the player saving a replay.

**Preview and dev.** The preview of `main` talks to the real Worker like the release. A level it
changed is refused by fingerprint and stays pending, which is harmless. The dev server and the tests
never reach the real Worker: the dev server uses a local one (`wrangler dev`, local D1), set by a
build-time API base URL, and the Playwright tests use a mocked one. This way development never
creates real issues or real records.

### Setup the user does once

1. `wrangler d1 create puzzlecave-records`, then put its id in `packages/records/wrangler.toml`.
2. Create a fine-grained GitHub token: `skerdudou/puzzleCave` only, Issues: write, with an expiry.
   Then `wrangler secret put GITHUB_TOKEN`. Note the expiry date in the release procedure.
3. Create the `record` and `check-solver` labels on the repo.
4. `npm run deploy -w @puzzlecave/records`, then add this step to the release procedure.

## Left to the builder

- The JSON module format for the Worker's levels, and how the build step is wired.
- The trigram blocklist content: exact matches, FR and EN, no digits possible. Start from known
  offensive acronyms.
- The trigram entry's look, in the game's style (Silkscreen, existing buttons and d-pad).
- Tests: Worker logic as pure functions (vitest), the game flow with Playwright and a mocked Worker.

## Calls made by Claude (to check)

- D1 rather than KV: KV allows only 1 000 writes per day, and D1 gives a submissions table.
- The fingerprint check, so that an old game version never submits against changed levels.
- A pending retry when offline.
- The trigram stored in the save (synced later if cloud save lands).
- The `# by ABC` line in `.sol` files, so that a record keeps its author once it is in the repo.
- Records tied to the level's fingerprint: an edited level starts again from its baseline.
- A "different version" refusal keeps the run pending; a changed puzzle drops it silently.
- The game sends moves without the refused ones; the Worker refuses, before replaying, any
  submission with at least as many letters as the record.
- `# by` sits after the first header line, kept on rewrites, dropped when the solution shortens.

## Revision 2 (2026-12-05): always sent, optional signature, top 10, optimized credit

The user's decisions after seeing the first screenshots. Where this section and the sections above
disagree, this section wins.

### Always sent, signature optional (user's choice)

- A run that enters a level's top 10 is **always** sent; there is no "No thanks". The panel asks
  only how to sign it: **[Sign ABC]** (the saved initials, or "Sign" the first time) and
  **[Anonymous]**. Sign opens the arcade entry, prefilled with the saved initials, so they can be
  changed each time.
- Leaving the result screen without answering (Next, Menu, Replay, Escape) sends it anonymously.
- An anonymous entry is signed `???`. The Worker accepts `???` besides `[A-Z]{3}`; the blocklist
  does not apply to it.
- Panel text: `New record ({from} → {to})! Sign it?` when the run beats the record, else
  `You enter the top 10 ({to} moves)! Sign it?`. The game cannot know the rank before sending
  (`/best` gives only the first and the cutoff); after sending, the toast gives the rank the Worker
  answered.

### Top 10 per level (user's choice: option B)

- Each level has a ranking of results, ordered by moves, then by date (the first arrival ahead).
  Equalling the record enters the ranking. **No protection** (user's choice): copies of public
  solutions and the same initials several times are all accepted.
- The baseline (the repo's saved solution) is an entry of the ranking. Its author is the `.sol`'s
  `# by` line; without one it shows `—`. Its date sorts before every player entry (it is the
  reference) and is shown as `—`. A player entry with the same author and the same moves as the
  baseline is the same solution, already brought into the repo: the baseline is not listed a second
  time.
- A run enters when the ranking has fewer than 10 entries, or when its moves are strictly below the
  10th's. A tie with the 10th does not enter: the first arrival keeps the place.
- **An issue is opened only for a new record strictly better than the current first.** Entering the
  ranking otherwise sends nothing to GitHub.
- Entries are kept only for the current layout (fingerprint), and only while in the top 10. The
  Worker prunes what falls out.
- Storage: D1 `entries(id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT, moves INTEGER, mode TEXT,
  by TEXT, at INTEGER, solution TEXT, fp TEXT)`, replacing `records`.
- `GET /best`: per level `{ top: { moves, by }, cutoff: number | null, count: number, fp }`.
  `cutoff` is the 10th's moves when the ranking is full, else null. The baseline is included. The
  game uses `top` for the "doable in" line and the offer's "new record", and `cutoff` to decide
  whether a run enters.
- `GET /board?level=<id>`: `{ entries: [{ rank, moves, by, at | null, mode }] }`, at most 10, the
  baseline included. It is fetched only when the ranking screen opens.
- `POST /submit` answers `{ ok: true, moves, rank, record: boolean }`, or a refusal. `not-better`
  is renamed `not-ranked` and means "does not enter the top 10".

### The ranking screen

- A **Ranking** button on the level's info on the select screen, and on the result screen.
- The screen lists up to 10 rows: rank, moves, initials (`???` anonymous, `—` unknown, `ABC+`
  optimized), and date (localised short date, `—` for the baseline). Under the list, a legend:
  `+: optimized solution of ABC`.
- Entries sent from this device are highlighted. The save keeps `{ level, at }` of the player's
  accepted submissions.
- Offline, or the Worker unreachable: "Ranking unavailable offline". Escape or Back returns.

### Optimized credit, and no default author (user's choices)

- **PFO is a person** (the user's colleague), not a default. No author is ever hard-coded: a
  solution without a `# by` line shows no author ("doable in N", as before the feature, and `—` in
  the ranking). The four solutions that beat the grand master limit today are PFO's: pc-04, pc-13,
  pc-18 and pc-44 get a `# by PFO` line.
- An optimized solution's line reads `# by ABC optimized` and is shown `ABC+`.
- `improve` shortens the saved solution, so it keeps the credit as optimized: `# by ABC` (or
  `# by ABC optimized`) becomes `# by ABC optimized`. A solution found from scratch (`solve`,
  `longrun`, `plan`, the author-mode save) drops the line. A rewrite with the same moves keeps it
  as it is. The user may also write or edit the line by hand.

## Revision 3 (2026-12-05): which levels have a ranking

User's choice: there is a ranking on **every level of the hard and expert chapters**, proven optimal
or not, and none on the easy and medium chapters. Today the easy and medium chapters hold only proven
levels, and all 17 levels that can still be beaten are in hard and expert.

- Data, not code: a chapter property `"ranking": true` in `levels/chapters.json` on `hard` and
  `expert`. It is optional and false when absent, like `masterMode`. Core's `Chapter` type and its
  validation gain it.
- On a ranked level, the `proven` refusal goes away. A run that equals the proven optimum enters the
  top 10 like any tie: "the first ten to find the optimum". It can never be a new record, so it
  opens no issue. A level of a chapter without ranking is refused with a new reason, `no-ranking`.
- The offer text on a proven level reads `You found the optimum ({to} moves)! Sign it?`
  (`recordOfferOptimum`).
- The Ranking button shows only on ranked levels.
- The "doable in N by ABC" line is unchanged: it still shows only when the record beats the grand
  master limit.

## Revision 4 (2026-12-06): after the second screenshots

User's choices:

- **Sign button.** Its label is always `Sign` (`recordSign`); `recordSignAs` is removed. It always
  opens the arcade entry, prefilled with the last initials used (already the behaviour).
- **Optimized entries make way.** An optimized baseline (`ABC+`) stays in the ranking only while no
  player entry for the current layout equals or beats its moves. Once one does, the `ABC+` entry is
  no longer listed. A non-optimized baseline (`PFO`, or no author) stays in place.
- **One separator in the initials.** Besides `[A-Z]{3}`, initials may hold exactly one separator, `.`
  or `-`, in the **middle or last** position: `J.P`, `J-P`, `JP.`, `JP-`. The first character is
  always a letter. The blocklist also holds the separated forms of its entries where they make sense
  (`S.S`, `S-S`…). The arcade entry cycles A–Z then `.` and `-` on the second and third letters only.
- **Unknown author shown `???`.** A baseline without a `# by` line shows `???`, like an anonymous
  entry, not `—`. The baseline's date still shows `—`.

## Revision 5 (2026-12-06): final review

- **A pending submission refused at launch** (not-ranked, no-ranking, bad-trigram, not-won,
  bad-request, or another layout) is dropped silently: no message.
- **Watch replay is a round trip**, like Ranking: going from the result to the replay player and
  back sends nothing, and the offer shows again on return. Every other way out of the result screen
  still sends the run once, anonymously (`???`).
- **No usable live data** for a ranked level (offline, never fetched, or another layout): the offer
  shows only for a run strictly below the built-in record (as a record). With live data the rule is
  unchanged (cutoff, then the first).
- **Initials and sent entries are per player** through the cloud save: the merge keeps the local
  initials when set (else the Drive's), and the union of the sent entries (deduplicated on level
  and date, the newest kept). Export and import keep both.
- An anonymous live first (`???`) is not named in "doable in N".
- The Worker stores the moves that count (refused moves stripped), bounds the replay by three times
  the baseline while the ranking has room, and lists a player entry equal to an anonymous baseline
  once. CORS: the deployed Worker allows only `ALLOWED_ORIGINS`; localhost only through
  `.dev.vars` (`http://localhost:*`) for wrangler dev.

## Revision 6 (2026-12-06): credited references only, archived credits, dates, no grand master gate

User's choices:

- **Only credited references are listed.** A level's reference solution (its `.sol`) is listed in
  the ranking only when it has a `# by` line. An uncredited reference (a proven optimum, or one that
  does not beat the grand master limit; no author) is not shown and takes no place. It stays the
  reference: only a run strictly below it is a new record (an issue), and the first player equalling
  it is ranked first.
- **Archived credited solutions are listed.** A solution in `levels/solutions/archive/<id>/` with a
  `# by` line, for the current layout, is a ranking entry like any other, with its own moves,
  author and date. Today this concerns PFO's original 263 on pc-44 (later optimized into the 253
  PFO+).
- **Dates in the author line.** The line reads `# by ABC [optimized] [YYYY-MM-DD]`. The date is the
  day the solution was found, which may be approximate, and the ranking shows it instead of `—`.
  The tools keep the line as it is on a rewrite with the same moves. `improve` writes
  `# by X optimized <today>` on a shorter solution, and an issue's `.sol` carries the submission's
  date.
- **No grand master gate.** "Doable in N (by ABC)" shows whenever the record beats the grand master
  limit, whether or not the player holds grand master. The ranking already shows the record to
  everyone, so hiding it until grand master no longer hides anything.
