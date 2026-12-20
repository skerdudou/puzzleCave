# puzzleCave — development

Technical notes for building, testing, creating levels and running the solver. For the game itself
and its rules, see the [README](README.md).

## Running

Requirements: Node 24+.

    npm install
    npm run dev        # game on http://localhost:5173 (author mode enabled)
    npm test           # unit tests (the GPU ones only run if a compatible adapter is present)
    npm run test:slow  # slow tests (~6 min): compact solver against the old v2 engine
    npx playwright install chromium   # once, before npm run e2e
    npm run e2e        # end-to-end test (Playwright)
    npm run build      # publishable build in packages/game/dist (PWA)

### End-to-end tests

`npm run e2e` starts its own Vite server on port 5199 and runs `packages/game/e2e/*.spec.ts` in
headless Chromium (`e2e/*.test.ts` are unit tests, run by `npm test`). Chromium is launched with
`--enable-gpu`, and the game is capped at 15 frames a second during the tests (`VITE_E2E_FPS`,
`e2e/fps.ts`; 0 = uncapped).

Without a usable GPU (a GitHub-hosted runner, a virtual machine), WebGL is drawn in software by
SwiftShader: one page sitting in a level then costs about 4.5 CPU cores at 15 fps (0.02 with the
GPU), and Playwright's default workers (half the cores) saturate the machine. So the config first
probes the renderer (`e2e/gpuProbe.ts`: the same Chromium with the same arguments, a WebGL context
on a blank page, `WEBGL_debug_renderer_info`; about 0.2–0.4 s) and prints one line, for example:

    e2e: WebGL renderer ANGLE (… SwiftShader Device (Subzero) …) (probed in 212 ms): software, 3 workers unless --workers is given

- Software renderer (SwiftShader, llvmpipe, Microsoft Basic Render Driver…), no WebGL, or the
  probe failed: workers = max(1, floor(cores / 5)) (`availableParallelism()`; 5 cores a page,
  measured). On 16 threads that is 3 workers: 2.4 min, as fast as 4 or 5 (the suite is bounded
  by `fit.spec.ts`, about 130 s in one worker), while 8 workers starved the pages (a timeout
  every other run).
- A GPU: Playwright's default.
- `--workers N` on the command line always wins. The worker processes reuse the runner's result
  (`PC_E2E_RENDERER` in their environment) instead of probing again.

`PC_E2E_SOFTWARE_GL=1` launches Chromium with `--disable-gpu` instead, to reproduce a GPU-less
machine locally (the probe then reports SwiftShader).

## Publishing

The game is published on GitHub Pages at https://skerdudou.github.io/puzzleCave/ by
`.github/workflows/pages.yml`: the root always holds the **latest release**, the highest `v*` tag,
and a sub-folder known only by its link holds a **preview of `main`** (below). The workflow runs
when a commit is pushed to `main`, or by hand (Actions › Deploy to GitHub Pages › Run workflow).
It runs the typecheck, `validate` and the tests on the code pushed, then
`.github/scripts/build-site.sh` builds both: the release from a `git worktree` of its tag (with
its own `npm ci`), the preview from the commit pushed to `main` (for a manual run: `main` as it
is then).

GitHub Pages identifies a deployment by its commit (`GITHUB_SHA`) and keeps the site already
deployed for that commit: a second deployment of the same commit reports success but changes
nothing. A tag goes on a commit of `main`, which is already deployed: a run for the tag would
build for nothing (seen with v0.3.0 and v0.4.0), so pushing a tag (or publishing a GitHub
release) runs nothing. To release, set the version of the root and of every package to the
release's (they all carry the latest release's number), commit, tag that commit and push the tag,
then push a commit to `main` (an empty one if there is nothing else to push): its run puts the new
tag at the root.

    npm version 1.0.0 --workspaces --include-workspace-root --no-git-tag-version
    git commit -am "Version 1.0.0" && git push origin main
    git tag -a v1.0.0 -m v1.0.0 && git push origin v1.0.0
    git commit --allow-empty -m "Publish v1.0.0" && git push origin main
    npm run deploy -w @puzzlecave/records   # the records Worker, below

Deploy the records Worker with each release (it is not part of the Pages workflow): the levels it
bundles must match the published game, or a run is checked against other rules. A submission
made in the gap stays pending on the player's side and goes through once both agree. For additive
level changes, deploy it from `main` right away (see "Live records" for the rules of thumb).

A manual run deploys the commit `main` is at again: it only changes the site if that commit's
deployment failed. The `github-pages` environment only accepts `main` and `v*` tags, so a manual
run from another branch is refused.

### Preview of `main`

The current `main` can be played before it is released, at
`https://skerdudou.github.io/puzzleCave/preview-<secret>/`, where `<secret>` is the repository
secret `PREVIEW_DIR`. To set it up once: GitHub › the repository › Settings › Secrets and
variables › Actions › New repository secret, name `PREVIEW_DIR`, value a random string of 16 or
more letters and digits (`-` and `_` allowed too; for example `openssl rand -hex 12`). The next
deploy publishes the preview there; to move it, change the secret and run the workflow again (the
old folder disappears with that deploy). Without the secret (or with other characters in it), the
workflow publishes the release alone, with a warning: the preview is never put at a guessable
path. The folder is not linked from anywhere, and its `index.html` asks search engines not to
index it; it is hidden, not protected: anyone with the link can play it.

The preview is built with `VITE_PREVIEW=1` and `VITE_PREVIEW_SHA=<short commit>`
(`packages/game/src/preview.ts`; in the release both are absent and none of this is in the
bundle):

- it saves under keys of its own, `puzzlecave.preview.save.v1` (and
  `puzzlecave.preview.save.corrupt`): every project page of the account shares the origin
  `skerdudou.github.io`, so its `localStorage` too, and the preview never touches the player's
  real progress (it starts from scratch, and an export/import of progress moves it across);
- `<meta name="robots" content="noindex, nofollow">`, the title and the app's name
  "puzzleCave (preview)", and a manifest `id` of its own: installed, it is a second app beside the
  release, never a replacement;
- the main menu shows "preview · main · <commit>", small and dim at the bottom (followed by
  "· dev" in author mode);
- author mode can be turned on there: open the preview's link with `?dev` (`…/preview-<secret>/?dev`);
  the choice is remembered (key `puzzlecave.preview.dev`, so the installed app keeps it) until
  `?dev=0`. All levels are then unlocked, the selection screen has "Replay solution" (or S) on a
  level with a saved solution, and the result screen has the two copy buttons and "Replay my
  solution". The saved solutions are bundled in the preview, as of its commit
  (`virtual:solutions`, `solutionsPlugin` in `vite-plugin-levels.ts`; a chunk of its own, loaded
  on the first replay); the release's table is empty. Saving a solution (and its optimization)
  needs the development server: not shown. The release has no such switch (the code is not in its
  bundle);
- its service worker, registered from its folder, is scoped to that folder (the release's is
  scoped to `/puzzleCave/`): each precaches and updates its own build, the same way as below.

A navigation into the preview's folder is still within the release worker's scope; the release
worker leaves those to the network (`navigateFallbackDenylist: /\/preview-[^/]+(\/|$)/`,
`vite.config.ts`) instead of answering with the release's `index.html`. That rule only ships
with the releases built after it: until the next release, in a browser where the release's
worker is installed (the game was opened there) and the preview's is not yet, the preview's link
shows a blank page (the release's `index.html`, whose files are not in that folder); open the
preview in a private window there.

One more effect of sharing the origin: when a release's worker takes over, Workbox's
`cleanupOutdatedCaches` deletes every precache whose name holds its scope, and the preview's
(`workbox-precache-v2-…/puzzleCave/preview-…/`) does. The preview then still works online (its
worker falls back to the network), but not offline until its own next update.

### How a release reaches players

The game is a PWA: a service worker (Workbox `generateSW`, `vite-plugin-pwa` in `prompt` mode,
registered by `packages/game/src/pwa.ts` through `virtual:pwa-register`) precaches the whole build,
so the game starts from the cache, offline included. A new release therefore cannot show on the
very first launch after a deploy; it arrives this way:

1. **Detection**: the browser fetches `sw.js` again at start-up (the registration), then
   once a day in the release and once a minute in the preview while the game stays open, on a
   timer and when it comes back to the screen (an installed app left open in the background is
   covered). The service worker script is fetched
   past the HTTP cache, and Workbox fetches the files it lists past it too (hashed names, or a
   `__WB_REVISION__` parameter for `index.html` and the manifest): GitHub Pages' `max-age=600`
   does not delay an update in the browser. Its CDN may still hand out the previous `sw.js` for
   up to 10 minutes after a deployment, which would pass for a new version: no start-up check on
   the reload that puts a new version in (it is the latest), else a second update to the same
   version would follow.
2. **Download**: the new service worker precaches the new files in the background, then waits
   (it does not take over a page by itself).
3. **Switch** (`UpdateGate`, `packages/game/src/updateGate.ts`; `pwa.ts`): never under the
   player's fingers. The new version takes over (the page reloads) only:
   - at start-up: the first screen waits for the check (at most 2.5 s; not on the first visit,
     nor offline), and a new version found then is applied before anything shows;
   - on going to a menu screen (main menu, level list, options, achievements) from another
     screen: an "Updating…" box shows until that screen is drawn by the new version;
   - when the game goes to the background (another app, the screen locked) on a menu screen.

   Never during a level, a replay or a result screen, nor while a menu screen is in use. After the
   reload the game comes back to the same screen (`sessionStorage`; the level list on the level
   picked, the options where they were scrolled). Nothing is lost: progress and settings are
   saved in `localStorage` as soon as they change (since v0.3.1 in the export format, scrambled
   and with a hash, so that the console cannot edit them, and a save stored as plain JSON by an
   older version is set aside as unreadable: export from the old version, import into the new
   one).
4. The previous version's precache is deleted (`cleanupOutdatedCaches`).

In practice, a player who opens the game after a deploy starts on the new version (one reload
before the menu shows, if the check answers within 2.5 s), and a game left open switches the next
time it goes to the background or to another menu screen. On the dev server the service worker is disabled
(`registerSW` does nothing).

### Cloud save on Google Drive

The player's save can follow them on their Google Drive, in its hidden `appDataFolder`
(docs/superpowers/specs/2026-12-05-drive-cloud-save-design.md). Two pieces outside the game:

- **The Google OAuth client** (Google Cloud project `puzzleCave` › Google Auth Platform): a "Web
  application" client whose authorised JavaScript origins are `https://skerdudou.github.io` and
  `http://localhost:5199`; the one scope `…/auth/drive.appdata` (Data access; the account's address is read from Drive's `about`). Branding:
  home page `https://skerdudou.github.io/puzzleCave/`, privacy policy
  `https://skerdudou.github.io/puzzleCave/privacy.html` (`packages/game/public/privacy.html`), the
  authorised domain `skerdudou.github.io` verified in Google Search Console. In testing mode
  (Audience) only the listed test users can connect; publishing the app opens it to everyone
  after Google's basic verification (the scopes are non-sensitive).
- **The token Worker** (`packages/token-worker`), on Cloudflare's free plan: it adds the client
  secret to Google's token calls, so the page never holds it and the sync renews its access
  without a popup. It stores nothing. To deploy it (wrangler logged in to the Cloudflare account):
  1. set the client id in `packages/token-worker/wrangler.toml` (`GOOGLE_CLIENT_ID`);
  2. in **your own terminal** (the secret must not land in a chat or a log), from
     `packages/token-worker`: `npx wrangler secret put GOOGLE_CLIENT_SECRET`;
  3. `npm run deploy -w @puzzlecave/token-worker`; it prints the Worker's URL.

The game turns the cloud save on only when both `VITE_GOOGLE_CLIENT_ID` and
`VITE_TOKEN_WORKER_URL` are set at build time. The Pages workflow reads them from the repository
variables `GOOGLE_CLIENT_ID` and `TOKEN_WORKER_URL` (Settings › Secrets and variables › Actions ›
Variables). The preview of `main` gets them whenever they are set; the release only once the
repository variable `CLOUD_IN_RELEASE` is `1` (set it when Google has verified the app, then
publish a release: `.github/scripts/build-site.sh` builds the release without them otherwise, and
fails if the release bundles the Worker's URL anyway). The dev server and the e2e tests run
without them (the e2e tests turn the cloud on with stand-ins, `e2e/cloud.spec.ts`).

Options › Disconnect (`CloudSync.leave`) forgets this device's tokens only, as does a connection
refused for want of the Drive's access: the grant is revoked by nothing but Options › Delete my
Drive save. Disconnect first reads the Drive's save and merges it (kept locally, as a sync would:
the local save may predate another device's first sync). When the merged save is shared with
another device (a compartment in `play` not marked gone and changed within the last 60 days,
`hasOtherDevices`), it makes the leaving write: this device marked gone in `play` (its compartment
removed), written to the Drive. Only if that write succeeds does the device split off
(`splitStatsOff`): a new temporary stats id (`changed: -1`, `split: true`) and its own compartment
only, dated after the mark; the shared id is not forgotten on the server (the other devices still
send for it). Offline or on any error the tokens are forgotten anyway and the device keeps the
shared id (no split); it then sends no statistics while its save still holds another live device
(`CloudState` 'off' in `src/stats/index.ts`): its counts wait in its compartment until it
reconnects and merges, or until the other device becomes an orphan. A Drive file that is the
deletion mark leaves all instead (`onLeftAll('deleted')`, below). A later reconnection merges
back: the shared id wins, the compartment returns, and the temporary id is forgotten on the server
through the usual id change. The Welcome's undone connection and a refused conflict page
disconnect without a split (the device's id was never shared).

A revoke ends the grant for the whole Google account: every other connected device loses its
Drive access, and the next connection shows Google's full consent page again, the Drive's access
unticked. Only Options › Delete my Drive save does it (`CloudSync.deleteRemote`, after a confirm
page): it writes a deletion mark over the Drive file (`deletionMark`: `{"version": 1000,
"deleted": <ms>}` in the save's export framing, so that an older game reads it as a newer
version, 'updateNeeded', and writes nothing; `isDeletionMark` checks it before any migration), then
revokes the grant (`GoogleAuth.revoke`, best effort, the tokens forgotten), so that every device
leaves, none writing its save back:

- a device that syncs while its access token still lasts (up to an hour) reads the mark and
  leaves without writing (its tokens forgotten);
- a device whose renewal Google then refuses (`invalid_grant`: the grant revoked, or the player
  removed it from their account, or it expired) is disconnected, once, and **keeps its stats id**: a
  loss may be temporary, and a new id at each one counted the same player again. While its save
  still holds another live device it sends no statistics, until it reconnects;
- a later connection is a deliberate one (the grant is gone): its first sync takes the mark as
  no file and writes this device's save.

Leaving through the mark (`onLeftAll('deleted')`, `leaveStatsAll`) keeps the progress; the device becomes a separate stats
player: a new id for good (`changed`: now; `split: true` only if the save was shared with another
device, else the new id sends the whole progress), its own compartment only. Only the device that
deleted the Drive save has the old id forgotten on the server; the others only drop its
acknowledgement. Once the save of a split id is in sync with a Drive again, the id is no longer split
(`synced` in `src/stats/index.ts`): it sends all the progress. A device that left through
the mark or a lost access shows the notice `cloudLeftAll` once; the one that deleted it does not
(it saw the confirm page). If the mark cannot be written (offline), nothing is revoked and the
device stays connected. Disconnect and Delete each run once: a second tap meanwhile gets the same
promise.

The OAuth consent screen's home page is `packages/game/public/about.html` (a presentation page,
left out of the PWA's precache), its privacy policy `packages/game/public/privacy.html`; both are
served by the release, at the root. Publishing the app (Google Auth Platform › Audience) and its
brand verification (Verification Center) need them online. The domain `skerdudou.github.io` is
verified in Google Search Console through the file at the root of the user site's repository
(`skerdudou/skerdudou.github.io`).

### Arcade in the release

The arcade mode's menu button (`ARCADE_ON` in `packages/game/src/arcadeSwitch.ts`) is shown on
the development server and in the preview of `main`. The release gets it only once the repository
variable `ARCADE_IN_RELEASE` is `1` (Settings › Secrets and variables › Actions › Variables):
the Pages workflow passes it to `.github/scripts/build-site.sh`, which then builds the release
with `VITE_ARCADE=1`. Set it, then publish a release; unset it (or any other value) and the next
release is built without the button. Without the mode, the release neither downloads the arcade's
music at start-up nor precaches it (`vite.config.ts` leaves `Chasing-Villains.mp3` out of the
service worker), and `build-site.sh` fails if the release's `sw.js` names it.

### Arcade rules

The records Worker scores an arcade run by replaying it. `arcade.RULES`
(`packages/core/src/arcade/world.ts`) numbers what a list of moves does: the pieces, the fire, the
reach, the rocks, the bonuses. A run's text carries it (`arcade/<rules> <seed> <end> <moves>`; a text
without it is rules 1). The Worker replays the current rules with the core and older ones with a
frozen copy (`packages/records/src/arcadeRules/v<N>/`), each until its day in `frozen.json`, but
only with its variable `ARCADE_GRACE` set to `1` (`wrangler.toml`; on since the arcade is in the
release, 1.2.0). Otherwise, or after that day, an older run is refused as `outdated`, and the game says
so on the end screen. A run of rules newer than the Worker's is refused as `newer` and the game
sends it again later.

To change the rules (`packages/core/src/arcade/rules.test.ts` fails on any change to the engine
and tells you to do this):

1. Before the change, run `npm run arcade:freeze`. It copies the current engine into
   `arcadeRules/v<RULES>/`, records its print and `acceptUntil` (today + 7 days) in
   `frozen.json`, and regenerates `frozen.gen.ts`. Never edit a frozen copy: a test checks its print.
2. Raise `RULES`, make the change, and pin the new prints in `rules.test.ts`.
3. Deploy the Worker together with the preview (`npm run deploy` in `packages/records`).

A change to the engine that no run can feel (a comment, a rename, a refactor) needs only the code
print re-pinned. `acceptUntil` can be moved by hand in `frozen.json`; deploy the Worker afterwards.

## Live records (Cloudflare Worker)

`packages/records` is a Cloudflare Worker (free plan) that keeps a top 10 of the best solutions of
each ranked level in a D1 database (table `entries`) and receives solutions from players. It
replays a submitted solution against the level; when it enters the top 10 it stores it, and when it
is strictly better than the first place it also opens a GitHub issue (label `record`, plus
`check-solver` when the solution is shorter than the proven lower bound) for the designer to bring
it into the repository. Routes: `GET /best` (first place and cutoff of each level, read by the game
at launch), `GET /board?level=<id>` (the ranking screen), `POST /submit`, and since v1.1.2
`POST /rename`, `POST /forget-ranking`, `POST /adopt-ranking` (below). The game reads them from
`VITE_RECORDS_URL` (`packages/game/.env.development`: `http://localhost:8787`; release default
`https://puzzlecave-records.puzzlecave.workers.dev`; the e2e builds fetch nothing unless the page
sets the storage flag `puzzlecave.e2e.records` to `1`, as `e2e/records.spec.ts` does, which mocks
`http://records.test`). Design (revisions 2 to 6 win over the first sections):
`docs/superpowers/specs/2026-12-05-live-records-design.md`.

The ranking:

- Only the chapters with `"ranking": true` in `levels/chapters.json` (hard and expert) have one,
  proven optimal levels included (the first ten to find the optimum). Other levels are refused
  (`no-ranking`).
- Order: moves, then date (on a tie the first arrival is ahead; an undated row first), then the
  repository's rows ahead of players' entries. A run enters when the ranking has fewer than 10
  listed entries or beats the 10th strictly. Equalling the first enters but opens no issue; there
  is no protection against copies of public solutions or repeated initials.
- The reference is the solution saved in `levels/solutions/<id>.sol`. It is **listed only when
  credited** (a `# by` line), with the date of that line (`—` when undated). An uncredited reference
  (a proven optimum, or one that does not beat the grand master limit) is not listed and takes no
  place, but it stays the record: only a run strictly below it opens an issue, and the first player
  equalling it is ranked first. `GET /best`'s `top` is that record (the reference, `by` null when
  uncredited, or the first listed entry when it equals or beats it); `count` and `cutoff` count the
  listed entries only.
- **Archived credited solutions are listed**: each `levels/solutions/archive/<id>/*.sol` with a
  `# by` line that wins on the current layout (replayed in normal mode by `build:levels`) is a fixed
  row with its own moves, author and date (today PFO's original 263 on pc-44, optimized into the
  253 `PFO+`).
- A player entry with the same author and moves as a listed repository solution is the same
  solution, listed once (as the player's entry).
- Entries are kept only while in the top 10. The layout fingerprint is stored with each entry and
  sent by `/best` (v1.1.x games show a live record only when it matches theirs), but nothing is
  refused or hidden on it: the Worker replays every run on the level it bundles, and a released
  level does not change its play (see the rules of thumb below).
- Initials: `ABC`, or one separator (`.` or `-`) in the middle or last position (`J.P`, `JP-`), a
  letter first; a blocklist refuses some. A player who does not sign is `???`.
- `ABC+` is an optimized solution (see `# by ... optimized` below). Any repository row shown `ABC+`
  is hidden once a player entry equals or beats its moves; a row `ABC` stays.
- The game's "doable in N (by ABC)" after the grand master limit shows whenever the record (the
  built-in one or `/best`'s) beats that limit, **grand master held or not** (the ranking shows the
  record to everyone anyway).

Players and sending (since v1.1.2, design `docs/superpowers/specs/2026-12-07-ranking-id-design.md`):

- The player chooses on the one-time welcome screen, shown at their first Play or Arcade (and in
  Options) to take part with initials,
  anonymously (`???`), or not at all. A participant has a random **ranking id** in the save (22
  characters, separate from the statistics id and never sent with it); runs that enter a top 10
  are sent **automatically** with it. The Worker keeps only its SHA-256 (column `entries.owner`,
  never published). Two saves merged keep the choice changed last, except on a **first
  connection** to a Drive save that was welcomed: its choice wins, the one made on the other
  devices (since v1.1.3; `cloud/merge.ts` `withIdentity`).
- **One place per player and level**: a worse or equal run answers `not-better`; a better one
  replaces the player's entry. `POST /rename {id, by}` renames all of a player's entries,
  `POST /forget-ranking {id}` deletes them (leaving the ranking), `POST /adopt-ranking {from, to}`
  moves one id's entries to another, keeping the better per level (two devices joined by Drive).
  These POSTs, and `/submit`, need an allowed origin. The game sends them in order
  (`records/rankingSync.ts`): one that keeps failing with a server error (or no answer) blocks the
  calls queued behind it until the Worker answers again.
- A run **without an id** (a non-participant, or a v1.1.1 game) only counts as a record: if it is
  strictly better than the best known and than the best id-less run already sent (the table
  `anon_records`, so that the same record opens one issue), the Worker opens the issue (no `# by`
  line) and stores nothing in `entries`; otherwise `not-ranked`. When the issue cannot be opened,
  it answers `server` and remembers nothing: the game keeps the run and sends it again at a later
  launch. The game sends such a run, and a pending one, without initials, and drops a pending one
  no longer strictly below the best known.
- The save is **version 4** since v1.1.2 (the migration from 3 changes nothing): a v1.1.1 game
  syncing through Drive then finds a newer save and asks for its update (`updateNeeded`) instead
  of writing it back without the fields it does not know (`ranking`, `welcomed`).
- Migration `0003_owner.sql` **empties `entries`** (the switch to owned entries, agreed on
  2026-12-07). Apply it remotely, then deploy at once (a v1.1.1 Worker would insert rows without an
  owner).
- Migration `0004_stats_totals.sql` (v1.1.3) **empties `players`, `player_levels` and
  `stats_cache`**, drops `stats_devices` and adds `players.stamp` (the statistics now arrive as
  stamped totals, see "Play statistics"). Apply it remotely, then deploy the Worker at once. v1.1.2
  games then get 400 for their per-device delta batches (`device`, `seq`) and drop them; v1.1.3
  games send stamped totals.
- Migration `0005_stats_settings.sql` adds `players.settings` and `players.platform` (the game's
  settings and platform, sent with the totals) and empties `stats_cache`. Apply it remotely before
  deploying the Worker. Additive: any game version may come before or after (an older client sends
  none, and the stored ones are kept).
- Migration `0006_stats_days.sql` adds `stats_days` (the players active each UTC day) and empties
  `stats_cache`. Apply it remotely before deploying the Worker. Additive: any game version may come
  before or after (the counting is on the Worker's side).
- Migration `0007_arcade.sql` creates `arcade_entries` (the arcade top 100, one row per owner).
  Apply it remotely before deploying the Worker:
  `npx wrangler d1 migrations apply puzzlecave-records --remote` (from `packages/records`).
  Additive: nothing existing changes.
- Migration `0008_stats_arcade.sql` creates `player_arcade` (a stats id's arcade runs: runs, best,
  and JSON columns for the runs per day, per 15 s bucket, the deaths per cause and phase and per
  piece) and empties `stats_cache`. Apply it remotely before deploying the Worker (the Worker's
  `/stats` writes and reads the table). Deploy the Worker before a game that counts arcade runs
  reaches players: an older Worker ignores the `arcade` field but acknowledges the send, and the
  game sends its arcade totals again only once they change (its next run). Right after the
  deploy, the Stats page's Arcade section may stay hidden up to 10 minutes: the old Worker may
  have refilled `stats_cache` between the migration and the deploy.
- Migration `0009_stats_forms.sql` adds `players.touch_ms` and `desktop_ms` (the play time of a
  stats id's touch and desktop devices) and empties `stats_cache`. Apply it remotely before
  deploying the Worker (its `/stats` writes and reads the columns). Additive: an older Worker
  ignores the `forms` field, an older game sends none and the stored ones are kept.
- The **arcade board** (`arcadeRoutes.ts`, `arcadeStore.ts`): `GET /arcade/board` answers
  `{rows: [{by, ticks, at}]}`, at most 100, best first (more ticks first, the earlier `at` first on
  equal ticks; never the owner, seed or run). `POST /arcade/submit {run, id?, by?}` (an allowed
  origin) takes `formatArcadeRun`'s text and **plays it again** with the core's arcade engine: the
  score is the replay's ticks, never the client's end tick. It answers `{ok: true, rank, ticks, at}`
  (`at`, the server time, is the stored row's) or `{ok: false, reason}`: `bad-request` (400, a bad
  body, id or trigram), `origin` (403), `bad-run` (not a run, a move refused, or not dead by the
  end), `too-long` (end beyond `MAX_RUN_TICKS`), `no-ranking` (no id), `seed-taken` (another
  player's run on a seed already listed), `not-ranked` (not better than the player's row, or not
  above the 100th). One place per player; `/rename`, `/forget-ranking` and `/adopt-ranking` also
  sign anew, delete or move (the better of the two kept) the player's arcade row.

One-time setup, from `packages/records`:

1. `npx wrangler d1 create puzzlecave-records`, then put the `database_id` it prints in
   `wrangler.toml` (binding `DB`; done on 2026-12-06, the id is committed).
2. `npx wrangler d1 migrations apply puzzlecave-records --remote` (`migrations/`: `0001` creates
   the table `entries`).
3. A fine-grained GitHub token limited to the repository, permission Issues: write, with an
   expiry (note the date: after it, issues can no longer be opened), then
   `npx wrangler secret put GITHUB_TOKEN` (in a real terminal: run through a non-interactive
   shell it stores an empty value). Check it with `GET /health`
   (https://puzzlecave-records.puzzlecave.workers.dev/health): `{"github":"ok"}`, else
   `unauthorized` (wrong or expired token), `forbidden` (no access to the repo's issues) or
   `missing`. It reads one issue and creates nothing.
4. The labels `record` and `check-solver` in the repository (Issues › Labels).

`wrangler.toml` holds the other settings: `ALLOWED_ORIGINS` (comma-separated CORS origins: the
site's only, the deployed Worker refuses any other, localhost included; `scheme://host:*` stands
for that origin on any port) and `REPO` (`owner/name`, where issues are opened).

Local development: copy `.dev.vars.example` to `.dev.vars` (git-ignored; wrangler dev reads it over
`[vars]`: it adds `http://localhost:*` to `ALLOWED_ORIGINS`, so the game's dev server may call the
local Worker on any port), then `npx wrangler d1 migrations apply puzzlecave-records --local` (a
local database made before the migrations were squashed into `0001_entries.sql`: delete
`.wrangler/state` first), then
`npm run dev -w @puzzlecave/records` (Worker on http://localhost:8787, local D1 in `.wrangler/`)
beside `npm run dev` for the game, which reads `.env.development`. `npm run dev` and
`npm run deploy` first run `build:levels` (`scripts/buildLevels.ts`), which writes the git-ignored
`src/levels.gen.json`: each level, its fingerprint, its reference (moves, credit, date) and its
credited archived solutions, from `levels/`, the saved solutions and `solutions/archive/`.

Release: `npm run deploy -w @puzzlecave/records` with each release (see "Publishing").

One Worker and one database serve both the release and the preview of `main` (same origin, same
default URL). Rules of thumb:

- **Additive changes** (new levels, new chapters, new or better `.sol`, new `# by` lines) and
  **layout changes that keep the play** (a wall frame added or cropped): deploy the Worker from
  `main` as soon as they land. The preview can use them at once; the release never sends runs for
  levels it does not have, and a run played on the older layout replays the same on the new one.
  A v1.1.x game ignores the live record of a level whose layout changed until it gets the release.
- **A released level does not change its play.** If it ever must, deploy the Worker at the
  release with a migration that empties that level's ranking (its entries belong to the old
  puzzle): the Worker no longer tells layouts apart.
- **The preview plays for real**: runs sent from the preview enter the real ranking, and a real
  record opens a real issue. Choose anonymous or not taking part when testing, or accept your
  initials in the ranking.
- A forgotten deploy breaks nothing: runs on unknown levels stay pending on the player's
  side until the Worker knows them.

Bringing a record in: write the solution into `levels/solutions/<id>.sol` with a
`# by ABC YYYY-MM-DD` line (the author's initials, same rules as above, and the day the solution was
found, which may be approximate; the issue's `.sol` already carries the submission's day) right
after the first header line, then `npm run validate`. The full form is
`# by ABC [optimized] [YYYY-MM-DD]`; the ranking shows the date, `—` without one. A solution without
that line has no author (not listed in the ranking, no name in "doable in N"); no author is ever a
default. `# by ABC optimized` (shown `ABC+`) credits who shortened the solution of ABC. `improve`
writes it by itself: the saved solution's `# by ABC …` becomes `# by ABC optimized <today>` when
it is shortened (none if there was no author). The other writers (`optimal`, gold) keep the line
as it is when the moves are the same and drop it otherwise; a solution found from scratch has none.
When a credited solution is replaced, archive it with its `# by` line to keep it in the ranking.
Current credits: pc-04 PFO (2026-11-13), pc-08 PFO+ (2026-12-12) and its archived PFO 567, pc-14 PFO+
(2026-12-12) and its archived PFO 524, pc-44 PFO+
(2026-11-23) and its archived PFO 263, pc-13 and pc-18 SKE+ (2026-11-14).

Cleaning the ranking by hand (a test entry, an unwanted one): list the ids, then delete, from
`packages/records`:

    npx wrangler d1 execute puzzlecave-records --remote --command "SELECT id, level, moves, by, at FROM entries ORDER BY level, moves, at"
    npx wrangler d1 execute puzzlecave-records --remote --command "DELETE FROM entries WHERE id = N"

(without `--remote`, the local database). The ranking then fills from the next arrivals.

## Play statistics (anonymous)

The same Worker (`packages/records`) receives anonymous play statistics: per level, whether it was
completed, the best scores and medals, the number of attempts and the attempt of the first win; per
player, the launches and the game time (in a level or an arcade run, not in the menus; stopped
after 2 minutes without a key, a tap or a mouse move: `src/stats/tracker.ts`). Opening the page makes
nobody a player: the game sends nothing, and the Worker stores no new id, before a level was
attempted or completed or an arcade run ended. Nothing else (no initials, no solutions). The counters live
in the save (`play`, save version 5, `src/stats/play.ts`): one compartment per device, keyed by the
device id kept in the `puzzlecave.stats.v1` storage key, so the Drive merge keeps every device's
counts; nothing is counted while the player opted out. The game sends the save's totals with a
freshness stamp (`POST /stats`, text/plain JSON; the levels that changed since the last acknowledged
send) at launch, then while playing at most every 5 minutes (`SEND_GAP_MS`: the first change at once,
the next ones together at the end of the 5 minutes, nothing without a change), and what is left when
the page is hidden or closed (at most once a minute); about 4 D1 rows a send. Nothing goes while connected
to Drive but not in sync, nor while disconnected from Drive with a save another device still shares
(a Disconnect that could not split this device off: its counts wait in its compartment until it
reconnects); the Worker replaces its values unless its stamp is newer. A body of per-device batches
(`device`, `seq`: a v1.1.2 game) is refused with 400. The Options
screen has the switch, and switching off has the Worker delete the player's rows. The POST routes
(`/stats`, `/stats/forget`) take the allowed origins only; `GET /stats` (the aggregates) needs the
key. What is sent, how it is counted and the privacy rules:
`docs/superpowers/specs/2026-12-06-analytics-design.md`, with the counters in the save per
`docs/superpowers/specs/2026-12-08-stats-in-save-design.md`. Each send also carries the device's
settings (never the initials: the ranking choice only) and the platform, which is the build-time
`VITE_PLATFORM` (`[a-z0-9-]{1,16}`, default `web`: the GitHub Pages build sets none; a portal build
would set its own, e.g. `VITE_PLATFORM=armor`); a change of them alone is sent at the next send
(`docs/superpowers/specs/2026-12-09-stats-settings-design.md`). The Worker also counts the players
active each UTC day (`stats_days`: a player counts on a day with the first send of theirs applied
that day; a stale send does not count), and `GET /stats` gives the last 30 days (`activeDays`),
charted on the Stats page beside "actifs sur 30 jours" (counted from migration 0006 on: earlier
days read 0). The arcade runs are counted in the save too (per device: runs, best, runs per
day, duration buckets, deaths per cause and phase, deaths per cause and duration bucket
(`deathTimes`, from 2026-12-18 on: the Stats page's chart of the deaths over the run's time, the
fire's entry into each phase marked by `arcade.redReachesMs`), deaths per piece;
`src/stats/play.ts`), sent
with the totals only when they changed, stored in `player_arcade` and shown in the Stats page's
"Arcade" section (players active in 30 days). The e2e builds send
nothing unless the page sets the storage flag `puzzlecave.e2e.stats` to `1`
(`e2e/stats.spec.ts` mocks `http://records.test/stats`).

Secrets (the key is a shared secret between the Worker and the preview's Stats page):

- On the Worker, from `packages/records`: `npx wrangler secret put STATS_KEY` (in a real terminal:
  a non-interactive shell stores an empty value).
- On GitHub (Settings › Secrets and variables › Actions): `VITE_STATS_KEY`, **the same value**. The
  preview is built with it (the Stats page reads the aggregates with it); the release is built
  without it, and `build-site.sh` fails if it finds it in the release.
- Local development: `STATS_KEY=...` in `packages/records/.dev.vars`, and
  `VITE_STATS_KEY=...` in `packages/game/.env.development.local` (git-ignored by `*.local`).

Going live: the remote migration **before** the deploy, from `packages/records`:

    npx wrangler d1 migrations apply puzzlecave-records --remote
    npm run deploy

(`0002_stats.sql` creates `players`, `player_levels`, `stats_devices`, `stats_budget` and
`stats_cache`; `0004_stats_totals.sql`, for v1.1.3, empties `players`, `player_levels` and
`stats_cache`, drops `stats_devices` and adds `players.stamp`; the deploy also registers the cron.)
Deploying first would make the routes fail on missing tables or columns. Deploy right after 0004:
from then on v1.1.2 games get 400 for their delta batches and drop them, and v1.1.3 games send
stamped totals. `0005_stats_settings.sql` adds `players.settings` and `players.platform` and
empties `stats_cache`; apply it before deploying the Worker. It is additive, so any game version
may come before or after. `0006_stats_days.sql` adds `stats_days` and empties `stats_cache`; the
same: apply it before deploying the Worker, additive. `0008_stats_arcade.sql` adds `player_arcade`
and empties `stats_cache`: apply it before deploying the Worker, and deploy the Worker before the
game counts arcade runs (see the migrations list above). `0009_stats_forms.sql` adds
`players.touch_ms` and `desktop_ms` and empties `stats_cache`: apply it before deploying the
Worker, additive. `0011_stats_days_forms.sql` adds `stats_days.touch` and `desktop` (the form sent with
the settings) and empties `stats_cache`: the same. `0012_stats_time_forms.sql` adds
`player_levels.best_time_form` and `player_arcade.durations_forms` (the device of a best time,
`bestTimeForm` in the save, and of the arcade runs) and empties `stats_cache`: the same.
`0013_stats_death_times.sql` adds `player_arcade.death_times` (the arcade deaths per cause and
duration bucket; an older client's totals keep the stored ones) and empties `stats_cache`: the
same. `0010_stats_game_time.sql` sets the stored play times back to 0 (they had the menus
in them; the totals now carry `gameMs`, an older game's `playMs` is ignored), deletes the players who
played nothing and empties `stats_cache`: apply it, then deploy the Worker, **before** the game goes
out (the older Worker refuses totals without `playMs`). The Stats page may lack the split up to 10 minutes after the deploy (the old
Worker may have refilled `stats_cache` in between).

- **Cron**: `17 3 * * *` (daily, UTC) deletes the players unseen for 760 days, the old budget
  days and the daily active counts older than 400 days.
- **Budget**: the statistics may write at most 60,000 D1 rows a day (`STATS_DAILY_ROWS`), the rest
  of the free quota being left to the rankings. Past it the Worker answers busy and the games send
  their totals again later; nothing is lost.
- **Aggregates cache**: `GET /stats` keeps its result 10 minutes in the D1 row `stats_cache`
  (the Cache API does nothing on `*.workers.dev`), so a page load scans the tables at most once
  per 10 minutes; each refresh writes that row and counts it in the budget.
- **Stats page**: `stats.html` exists only in the preview of `main`, at
  `preview-<dir>/stats.html` (see "Preview of `main`"); the release does not contain it.
- **Deleting one player's rows by hand** (an id the player gave you, or a test), from
  `packages/records`:

      npx wrangler d1 execute puzzlecave-records --remote --command "DELETE FROM player_levels WHERE player = 'ID'"
      npx wrangler d1 execute puzzlecave-records --remote --command "DELETE FROM player_arcade WHERE player = 'ID'"
      npx wrangler d1 execute puzzlecave-records --remote --command "DELETE FROM players WHERE id = 'ID'"

## Creating levels with Tiled

1. Create an orthogonal map, 16×16 tiles, tile layer data format **CSV**.
2. Add the tileset `levels/tileset.tsx`.
3. Paint the `terrain` layer (floor, gravel, water, wall, exit). Start, keys, doors and blocks are
   painted in that same layer (placed on floor) or in an object layer (for example to put a key on
   gravel).
4. Map properties: `name`, `author`, `initialKeys` (int, can be negative), `goldMoves`,
   `platinumMoves` and, if needed, `silverMoves`, `bronzeMoves`, `goldTime` (seconds),
   `silverTime`, `bronzeTime`. An old `platinum` or `platinumTime` property is ignored.
5. Save as `levels/<id>.tmx` and add `<id>` to `levels/chapters.json`.
6. `npm run validate`, then `npm run solve -- <id> --apply` (or `improve`, `plan`, … `--apply`,
   or "Save solution" in author mode) to compute the solution: on a level without `goldMoves` it
   writes `goldMoves` and `goldTime` from that same solution (see “Time medals” below).
   `validate` warns about a level without `goldTime`.
   A start placed on water is allowed (the player can leave it but never come back); `validate`
   reports it with a warning so that it is a deliberate choice.

### Medal thresholds and master mode

- `goldMoves`: a "good honest" solution, chosen by the designer. Silver and bronze derive from it
  (`max(⌈1.1 g⌉, g + 2)` and `max(⌈1.25 g⌉, g + 5)`) unless `silverMoves` / `bronzeMoves` are set.
- `goldTime`: the reference time of the gold route (seconds). The derived silver and bronze times
  follow the resolved move thresholds, with a slower pace: silver = `max(t × (S/g) × 1.25, t + 3)`
  and bronze = `max(t × (B/g) × 1.8, t + 6)`, where `t` = `goldTime`, `g` = `goldMoves` and `S` / `B`
  = the silver / bronze move limits (`silverMoves` / `bronzeMoves` overrides included): a player
  who earns silver or bronze plays more moves and plays them more slowly. Without `goldMoves`
  the old rule applies (`t × 1.25` and `t × 1.5`, same minimum gaps). Both are rounded up to the
  next tenth of a second (16.5957 → 16.6). `silverTime` / `bronzeTime`
  override them. Master mode's time limit is the gold time.
- `platinumMoves`: the **grand master** move limit (the "platinum limit" of the tools below);
  `goldMoves` when it is absent. It must not exceed `goldMoves`. Usually the best known solution
  length (master class, often another route), but the designer may leave a margin above it, so
  that grand master does not demand the very best route and the secret Big Brain (fewer moves
  than the limit) can be earned — pc-04: limit 196 (an earlier hand-found route), best known 170 (also by hand). The tools respect that margin
  (below).
- On levels with master mode, gold never demands the optimum: `goldMoves` is either the length
  of a **natural solution** (another well-optimised solution following a genuinely different,
  plausible strategy — another block-to-water assignment, door order, a simpler route —, kept
  roughly between optimum + 3 and optimum + 25 %), or, when no such solution exists,
  `max(optimum + 3, ⌈1.1 × optimum⌉)`; `platinumMoves` is the optimum (or best known).
- Levels without a proven optimum (Hard and Expert chapters): `goldMoves` stays within
  `[⌈1.1 p⌉, ⌊1.25 p⌋]` of the best known `p = platinumMoves` — a natural solution in that window
  (often an earlier, plainer solution of the level), else `max(p + 3, ⌈1.1 p⌉)`. When a shorter
  platinum solution is found, `goldMoves` is re-evaluated only once the gap leaves that window.
- Gold reference solution: when `goldMoves` comes from a real solution that differs from the saved
  (platinum) one, that solution is kept in `levels/solutions/gold/<id>.sol`; `validate` replays it
  and errors unless it wins in exactly `goldMoves` moves. `goldTime` comes from it (`npm run times`
  reads it first). For a level on the `+10 %` rule there is no such file: `goldTime` comes from the
  optimal route, scaled by `goldMoves` / its length (a gold player plays `goldMoves` moves).
- Master mode (`Mode` `'master'` in `@puzzlecave/core`): water drowns the player and there is no
  undo (`Session.canUndo` is false; a restart cannot be undone either). It unlocks on a level
  once the save holds gold (moves) there — or a master medal earned without gold (a platinum of an
  older save) — and author mode does not bypass that. Master mode has two medals
  (`MasterMedal`, `masterMedalFor(th, moves, timeMs)`): **master** = a master finish within
  `goldMoves` (`Thresholds.masterMoves`); **grand master** = within `platinumMoves`
  (`Thresholds.grandMasterMoves`), which implies master; on a level with `goldTime`, both within
  the gold time, master mode's time limit (`masterTimeLimitMs`), which a finished run has kept.
  The save keeps the better one (`medals.master`); medals saved under earlier rules (the bronze
  limit, grand master within the silver time) are kept (nothing recomputes saved medals). Where
  the two move limits are equal (no `platinumMoves`, or equal to `goldMoves`) such a finish is
  grand master, shown alone. A master finish also earns the move and time medals it qualifies
  for (gold in time, always). Past the time limit the attempt fails like drowning (the game's
  `RunClock` and `countdown`; the clock starts at the first move and does not count while the
  page is hidden — the same clock measures the time medals). A platinum route is often longer to
  find than to play, but it must be played within the gold time for grand master.
- Master mode's box (select and result screens, `masterBoxTitle`, `strokeMasterBox` in `ui.ts`):
  under the record over all runs, a framed box: "Master mode", then its rules, muted ("Time limit
  · no undo · deadly water", `masterRules`; `masterRulesUntimed` on a level without `goldTime`),
  one line per medal (`thresholdRows`' master row: "Master ≤ 610 moves", "Grand master ≤ 538
  moves"; where a name does not fit, `drawThresholdLine` keeps the mark alone), then the master
  record as the record over all runs (`masterLineText`: "Best: 538 moves · 1:40.12" after the
  medal held, or "Not finished yet") — on the result screen, after a master run, this run
  instead ("Grand master: 538 · 1:40.12", revealed with the others; its "New!" stays in the box,
  `MedalSpot.minX`). While master mode is locked, the sentence that says how to unlock it takes
  the box's place. The best moves and time are separate minima (`masterBestMoves`,
  `masterBestTimeMs`), maybe of different runs. The level's banner no longer repeats the rules
  (only the keys at start).
- Master mode's look in game (`AmbienceView`, `master: true`): a cold blue torch, frost (motes
  falling and twinkling) instead of dust, and in the countdown's warning a tighter red vignette
  pulsing on each second with a heartbeat (`beat`, `beatSoft` sounds); steady when motion is
  reduced.
- Medal marks (`paintMedal`), for the colour-blind as well: bronze plain, silver an inner ring,
  gold a star, master a crown on violet, grand master a white sparkle on light blue. The result
  screen reveals master with one ring and sparkles, grand master with two rings and more.
- Saves: version 2 replaced `medals.platinum: true` with `medals.master` (`'master'` or
  `'grandMaster'`). The migration from version 1 (`MIGRATIONS[1]` in `save.ts`) turns a platinum
  into grand master and also awards, from the level's current thresholds (`SaveContext`, from
  `levels.ts`), the medal that `masterBestMoves` qualified for under the rules of that version
  (`migratedMasterMedal`: master within gold, grand master within platinum only on a level
  without `goldTime`, since the time of that run is unknown). Version 3 dated the replays (cloud
  sync); version 4 changes nothing but the number (see Players and sending, v1.1.2).
- Chapters: `"masterMode": false` in `levels/chapters.json` removes master mode and its medals from
  a chapter's levels (the Easy chapter); absent means true. The loader rejects a non-boolean.

The solver tools never touch a designer's thresholds: they write `goldMoves` only for a level
that has none, and `platinumMoves` only for a level that has none (a solution strictly shorter
than `goldMoves`); an existing `platinumMoves` is only lowered with `--force`. A shorter solution
is still saved in `levels/solutions/`. `validate` errors on `platinumMoves > goldMoves` and on a
platinum limit below the proven optimum or the proven lower bound written in the saved
solution's header; it warns when the saved solution is longer than the platinum limit, or, on a
level without `platinumMoves`, shorter than `goldMoves` (a grand master limit to set). A
`platinumMoves` above the saved solution is a deliberate margin: no warning.

In author mode (`npm run dev`, or the preview of `main` opened with `?dev`; the release never enables it), all levels are unlocked and the result screen
lets you copy `goldMoves`/`goldTime` and the solution you played.

### Achievements

`packages/game/src/achievements.ts` lists them (menu › Achievements shows them):

- Per chapter: finish every level, gold (moves) on every level, gold (time) on every level that
  has time medals, and grand master on every level for a chapter with master mode. Only the chapters named in `CHAPTER_NAMES` get them (`easy`,
  `medium`, `hard`, `expert`): a new chapter needs its names there and in `i18n.ts`.
- Over the whole game: a first gold, 10 and 25 golds (only when there are that many levels),
  gold everywhere, a first master medal, a first grand master, and gold plus grand master
  everywhere.
- Secrets, shown as "???" until earned: Deep Thought (a minute of the run clock without a move,
  bump, undo or restart, in normal mode, after the first move; the time the game is hidden does
  not count), Big Brain (FR "Y’en a là-dedans !": a level with master mode finished, in either
  mode, in strictly fewer moves than its grand master limit — `bestMoves` or `masterBestMoves`
  below `Thresholds.grandMasterMoves`; earned from the records, so an old save that already beat
  a limit gets it too) and the Konami code (↑ ↑ ↓ ↓ ← → ← → B A on the main menu, keyboard only). The code
  plays a fanfare and sends the player sprite running across the screen each time, and its
  achievement opens every chapter for good (`isChapterUnlocked(…, allOpen)`; the levels inside
  still open two at a time). Select still starts where the player's own progress is.

The save keeps the earned ones as `achievements` (id → when, ms since 1970). The field came with a
default, so no version bump. Those earned from the level records are checked after each finished
level (a toast and a sound for each new one), at start and after an import (quietly: an older
save gets what its records already earn). Erase clears them with the levels.

### Providing your own solution (levels too large for the exact solver)

1. Play the level in author mode until the exit.
2. On the result screen, "Copy solution".
3. Paste it into a file, then `npm run solution -- set <id> <file>` (it must win; see "Solutions").
4. `npm run improve -- <id> --apply`: the solution is shortened if possible, saved with its status
   on the first line, and `platinumMoves` is set if the level has none and it is shorter than `goldMoves` (an existing one is kept, see "Medal thresholds").

## Solutions (spoilers!)

`levels/solutions/` contains a reference solution for every level of the pack (54 on 2026-12-18: 37 proven optimal, 17 best known but not proven optimal: pc-04, pc-07, pc-08, pc-09, pc-11, pc-13, pc-14, pc-16, pc-17, pc-18, pc-44 to pc-50; the first line of each file gives its status, so `grep -l "best known" levels/solutions/*.sol` lists the unproven ones), replayed by `npm run validate` and the tests. The solver found some of them directly; the first hard ones (pc-07, pc-08, pc-09, pc-11, pc-13, pc-14, pc-16, pc-17, pc-18) were built by chaining small sub-goal searches (one key or one filled water cell at a time, other blocks frozen as walls), then shortened with `improve`. New ones can be added with `npm run solve -- <id> --apply`, or by playing in author mode and saving the solution from the result screen. They are not included in the published game, but they are readable in the repository.

Format (`packages/core/src/solutionFile.ts`): `levels/solutions/<id>.sol` (and `gold/`, `archive/`) holds comment lines (`# optimal (proven)`, `# best known — … (proven lower bound ≥ L)`, the route of an archived one), then the moves encoded on one line: `v1:` and base64url of 4 bits a move (up 0, down 1, left 2, right 3; 4–14 kept for later actions, 15 pads an odd count). It keeps a solution from being pasted as is into the game's replay import, which reads U/D/L/R letters only; it is no secret (the decoder is here). The tools read and write it (`parseSolution`, `formatSolution`; `parseSolution` also reads letters, for a solution written by hand), and:

    npm run solution -- show <id | file>          # the moves as letters, the header kept
    npm run solution -- set <id> <file> [--force]  # save letters (or encoded) as the solution

`set` replays the solution (it must win) and refuses one that is not shorter than the saved one without `--force`; it keeps the saved header and does not touch the thresholds. The working files of the tools stay letters: `explore --save` / `--from` (`<id>-<length>.txt`), `times --from` (`<dir>/<id>.txt`). Until 2026-11-24 the files were letters in `<id>.txt`: their history is under those names.

`levels/solutions/archive/<id>/<moves>-<name>.sol` keeps other noteworthy routes of a level, for the record: former best known solutions and solutions found by players, when they follow a genuinely different strategy (other blocks sunk, other doors, another way to the exit). A worse variant of a kept route (the same interactions in another order, or a few more) is not archived; neither is the gold reference, already in `gold/`. The first line says where it comes from and its route (the keys, waters and doors in order). `npm run validate` replays them: each must win in the moves its file name starts with, in a folder named after a level of the pack. A `# by ABC [optimized] [YYYY-MM-DD]` second line credits it: on a ranked level it is then listed in the live ranking (see "Live records"), as long as it wins on the current layout.

Current solver limits: exact A* search bounded by time (60 s by default, `--timeout <s>`) and by memory (`--max-memory <MB>` per process, computed by default, see below); `--max-states <n>` adds a state limit (none by default). The compact engine stores a macro-state in ~60–110 bytes (typed arrays outside the V8 heap, which it caps itself) and processes one in ~1–6 µs. When memory or the state limit stops it before the deadline, it restarts for the remaining time with partial expansion (slower, but deeper for the same memory) and keeps the best bound. Large levels with many pushable objects exceed these limits and stay without an optimal solution: `improve` (below) then starts from the designer's solution or looks for a non-optimal one. When a limit is hit, `solve` prints a **proven lower bound** (`≥ L moves`: no solution is shorter) and reports an error if the level's platinum limit (`platinumMoves`, else `goldMoves`) is below that bound (unreachable threshold).

`--apply` writes the solution and `goldMoves` of a level that has none; on a level with a `goldMoves` and no `platinumMoves`, a proven optimum strictly shorter than `goldMoves` sets `platinumMoves`; an existing `platinumMoves` is kept (it may leave a margin); `--force` always writes it (and raises a `goldMoves` below it). `goldMoves` itself is never lowered. The solution replaces the saved one when it is strictly shorter (or none wins), never otherwise without `--force`.

Parallel solving: with `--all` or several identifiers, each level is solved in a separate Node process, `--jobs <n>` at a time. A single identifier without `--all` is solved in the current process and `--jobs` is then ignored.

By default, the number of processes is the smallest of three values: the number of levels, half the logical cores, and what memory allows. The memory budget is 70% of RAM minus what is already in use at launch. Each process needs at least 1.5 GB without a state limit (with `--max-states n`: ~120 bytes per state plus 150 MB; with `--max-memory M`: M MB plus 150 MB). For example, on 32 GB of which 37% is already taken (budget ~10.5 GB), the default gives 7 processes. If the budget is not enough for even one process, `solve` says so and starts only one.

Each process gets at least that requirement, and its share of the budget if there is room; its solver is capped at that share minus 150 MB (Node, tsx, the pack) and stops cleanly at that cap (lower bound printed). Sequentially (a single identifier), the default cap is the whole budget. The V8 heap of the processes is limited to 512 MB: the solver keeps almost nothing in it.

An explicit `--jobs` is honored, with a warning if it exceeds the budget. A process that runs out of memory, crashes or stops responding is reported without stopping the others: past the `--timeout` deadline plus 30 s, a watchdog kills it. Child processes are stopped with the parent (end, Ctrl+C).

### Exact search on the GPU: `--gpu`

    npm run solve -- <id…>|--all [--gpu auto|on|off] [--max-vram <MB>]
    npm run improve -- <id…>|--all [--gpu auto|on|off] [--max-vram <MB>]

The exact search can run on the graphics card (WebGPU, package `@puzzlecave/gpu`, loaded only if `--gpu` ≠ `off`). Same contract as the compact engine: optimal solution in moves, `upperBound` ("nothing shorter"), proven lower bound when a limit is hit. On an RTX 4070 it stores 2.5–7 M states/s (versus ~0.1–0.25 M on one core) in 76–108 bytes of VRAM per state, and goes deeper in a few seconds than the CPU in two minutes (measurements in `docs/solver-study.md`).

- `auto` (default): GPU if a compatible adapter is present and free, otherwise the compact engine with a single message ("GPU unavailable (reason) — exact searches on the CPU").
- `on`: GPU required; without a compatible adapter, a clear error and exit code 2. If another puzzleCave process holds the card, waits until it is released.
- `off`: compact engine, nothing is loaded.
- `--max-vram <MB>`: VRAM of each search (4096 by default). The search starts small (256 MB) and restarts ×8 larger if it overflows, without exceeding this cap. On a 12 GB card, stay under ~6–7 GB: beyond that, Windows moves some buffers to shared memory (measured: 8 GB of VRAM → up to 2.2 GB of RAM for the process, versus ~380 MB up to 7 GB).

The GPU is only used for global searches: `solve`, and in `improve` the frozen blocks and the proof. The small re-optimization windows and the solution search stay on the CPU.

Safeguards: every GPU solution is replayed (`replay`) before being accepted — if it does not win, does not have the announced length or is not shorter than the requested bound, it is discarded with a message and the level is taken over by the compact engine. A level larger than 32 × 32 cells goes to the CPU (message). If the GPU fails (device lost, no response), a message is printed and the process finishes on the CPU.

Only one process at a time on the card: a machine lock (file `puzzlecave-gpu.lock` in the temp folder, taken over if its process has disappeared). In parallel (`--all`), the parent checks the card once, then one of the lanes becomes the GPU lane (one child at a time, heaviest levels first) while the others continue on the CPU.

Requirements: a WebGPU adapter with subgroups of at least 32 threads (`subgroups`) and 15 storage buffers per stage — for example a recent NVIDIA card (D3D12 on Windows). The `webgpu` npm package (Dawn) provides the Windows, Linux and macOS binaries. `PUZZLECAVE_GPU=none` simulates the absence of an adapter.

Limits: maps of at most 32 × 32; weaker lower bound than the CPU's (distance to the exit only, without the "distinct doors" bound) — on the keys/doors family, the GPU stores more states for the same depth; the search stops when VRAM is full (proven bound), without continuing on the CPU; ~0.3 s of compilation at the first level of a given state size; horizon of 65,534 moves.

### Best known solution: `improve`

    npm run improve -- <id…>|--all [--timeout <s per level>] [--max-memory MB] [--max-states n] [--jobs n] [--apply] [--force]
                       [--from-scratch] [--find-timeout s] [--find-memory MB] [--key-closure]

Same memory and parallelism rules as `solve` (same plan: processes, per-process cap; the whole budget when sequential). The steps of a level run one after another, a single search at a time, each capped at that budget; all use the compact engine's structures (packed state, typed table and heap). Without `--max-states`, there is no state limit (at most 2 M states per window).

`solve` remains the exact search alone. `improve` looks for the best possible solution and says whether it is **proven optimal** or only **best known**. For each level, within the `--timeout` time:

1. **Starting point**: the solution in `levels/solutions/<id>.sol` if it wins (the designer's solution, takes priority); otherwise a non-optimal solution search (best-first by novelty, BFWS), with 30 % of the time; if it finds nothing, the event planner (see `plan` below) gets the next 30 % (`planFallback`, on by default: it only runs when the search failed, so it costs nothing otherwise; `planShare` sets its share). The later stages then share the time left. The report says `solution planned` when the start comes from the planner.
2. **Windows**: the solution is cut at interactions (key, door, push); each window of 8, 16, 24… interactions is replaced by the exact shortest path to the same state, if it is shorter.
3. **Spare keys**: the windows keep keys in hand and on the ground identical, so they never drop a useless key pickup. A pickup is droppable when, from it to the end, the keys in hand never fall below 1; windows of 2, 4, 8… 32 interactions around it then look for a shorter path to the same state but with that key left on the ground and one key fewer in hand. The best saving is applied (one key at a time), and the windows run again on the new solution if time remains.
4. **Frozen blocks**: blocks the solution never pushes become walls, then an exact search on that restricted level (and greedy removal of other blocks if it does not finish). Optimum for that set of blocks only.
5. **Proof**: global exact search bounded by the current length (only strictly shorter solutions are searched). If it finishes, the solution is proven optimal; otherwise its proven lower bound is kept. Like `solve`, it switches to partial expansion if memory stops it before the deadline.

Solution search options (step 1, used only when no saved solution wins):

- `--from-scratch`: ignore the saved solution and start from the solution search. With `--apply`, the result replaces the saved solution only if it is strictly shorter (or with `--force`).
- `--find-timeout <s>`: duration of the search (default: 30% of `--timeout`). When given, it comes on top of `--timeout`: the later steps keep their usual 70% of `--timeout` after the search, and the watchdog waits that much longer.
- `--find-memory <MB>`: memory cap of the search (default: the cap of every search, `--max-memory` or computed). It is not counted in the parallel memory plan: with several levels, set `--jobs` accordingly. The search needs ~65–76 bytes per stored state (measured), so 1 GB ≈ 15 M states, 5.5 GB ≈ 75–88 M; beyond ~3 GB no extra level was solved (`docs/solver-study.md`).
- `--key-closure`: after each interaction, the player also picks up every key reachable by walking (one macro step). The search stays complete but is not optimal; off by default because the measured gains are inconsistent (`docs/solver-study.md`).

For measurements, `npx tsx packages/tools/src/findBench.ts <id…> [--memory MB] [--timeout s] [--key-closure [--no-closure-filter]] [--save dir]` runs the search alone from scratch and prints its progress (states, memory, time when the peak crosses 1/2/4/8 GB) as JSON lines.

Each step replays the solution: it always wins and is never longer than the input. One line per level gives the start (designer's or found solution), the length before → after, the status, the lower bound and the duration, followed by the detail of the steps.

Without `--apply`, nothing is written. With `--apply`, the solution is written with a first comment line (ignored when reading): `# optimal (proven)` or `# best known — not proven optimal (proven lower bound ≥ L)`. The thresholds follow the `solve` rule: `goldMoves` only for a level without one, otherwise `platinumMoves` only for a level without one (an existing one is kept), or always with `--force`; the solution itself is saved when strictly shorter. `npm run validate` checks that all solutions win and compares the platinum limit with the saved solution (see "Medal thresholds").

A saved solution that is unreadable or does not win is never overwritten without `--force`: it is kept and reported, the solution found is written next to it in `levels/solutions/<id>.found.sol`, and the thresholds are left untouched; that `.found.sol` is deleted as soon as the saved solution is valid again (or with `--force`). `solve --apply` also writes the `# optimal (proven)` header. `solve` and `improve` replay every solution before writing it: a solution that does not win is an error and nothing is written. The `improve` watchdog kills a child process past `--timeout` plus 60 s.

### Long run on one level: `longrun`

    npm run longrun -- <id> [--work-dir d] [--max-disk GB] [--max-memory MB] [--threads n] [--partitions n]
                            [--timeout s] [--bound n] [--watch file]… [--gpu auto|on|off]
                            [--dominance off|player|keys] [--compress none|gen|all] [--resume] [--apply]

Exact search of a single level with the whole machine: worker threads, the GPU, RAM, then the disk. It only
looks for solutions strictly shorter than the saved one (`levels/solutions/<id>.sol`, re-read before
each layer, as are the `--watch` files: a shorter winning solution saved meanwhile lowers the bound;
`--bound n` replaces the saved solution, the `--watch` files can still lower it). States are
processed by layers of moves (uniform cost), partitioned by the hash of their blocks, waters and
doors into files, duplicates removed per partition against the states already expanded (delayed
duplicate detection). Design and measurements in `docs/solver-study.md`: it proved pc-12 optimal at
122 moves (662 M states, 20–35 min on 8 threads, 35–90 GB of disk); the keys/doors levels grow far
too fast for it.

- Work dir: `.oneshot/longrun/<id>/` by default (git-ignored): `manifest.json` (checkpoint after
  each layer), `progress.log` (one line per layer: states, disk, pending records, lower bound),
  `runs/` and `gen/`. `--resume` continues from the last finished layer (Ctrl+C drops the current
  layer and keeps the checkpoint); without it, the work dir is emptied.
- `--threads` (default: half the logical cores), `--max-memory` (all threads, default
  min(8 GB, half the free RAM)), `--partitions` (power of two, 256 by default), `--max-disk`
  (100 GB by default, never more than the free space minus 5 GB): the disk limit stops the run
  cleanly at the last checkpoint.
- `--gpu` (auto by default, same lock as `solve`): the walk BFS and the successors of each batch
  of states are computed by the card, the rest stays on the CPU (≤ 32 × 32 maps; ~1.3× faster
  end to end on pc-12). `--compress`: records packed (~2× smaller) in the transient successor
  files (`gen`, default), also in the run files (`all`: less disk, but they are unpacked at every
  layer), or `none`.
- Results: `solved` (an optimal solution shorter than the bound, saved in the work dir as
  `solution.sol`), `exhausted` (no shorter solution: the saved one is proven optimal, `proof.txt`),
  or `stopped` (time, disk, Ctrl+C) with a proven lower bound.
- `--apply` follows the `improve` rules: a shorter solution is written only if it wins
  (header `# optimal (proven)`, `platinumMoves` lowered); an exhausted search marks the saved solution
  `# optimal (proven)`; a stopped one raises the lower bound in its header.
- `--dominance` (`keys` by default): a state is dropped when a state expanded at an earlier
  layer, with the same blocks, waters and doors, reaches it by walking at no greater cost and
  holds at least as many useful keys (`player`: same keys on the ground and in hand only; `off`).
  Sound (proof in `expander.ts`); −6–8 % states on pc-12, −14 % on pc-11 by layer 124, −40 % on pc-03 and pc-19; it
  costs a candidate per closed state of a live core in the closed phase (a wash in time on pc-12).
  Checkpoints of the previous format (manifest version 4) are refused.
- On a level whose proof is out of reach, `--bound n` (below the saved solution) is the cheap way
  to raise the lower bound: successors with g + h ≥ n are never written, which removes most of
  the pending records (on pc-11 they span 40 layers ahead), and an exhausted run proves "no
  solution under n".
- Measurement options: `--dead-pruning` (dead-state test before expanding), `--gen-strong s`
  (strong bound on successors whose weak f is within `s` of the bound).

### Certifying a long-run checkpoint: `certify`

    npm run certify -- <work-dir> [--level id] [--threads n] [--target T] [--progress s] [--skip-fingerprint]

Reads a `longrun` checkpoint (version 4, or 5 with dominance pruning) **read-only** (manifest and pending `gen` files; nothing is written,
the run can be resumed afterwards) and reports a proven lower bound: the minimum of g + h over the
pending records, h = `StrongBound.value` (compact bound and timed relaxation, see
`packages/core/src/strongBound.ts`). Every optimal solution passes through a pending record at
its optimal cost (proof at the top of `packages/tools/src/longrun/certify.ts`), so the minimum is a
bound, usually well above the checkpoint's own (g + exit distance). Segments are scanned by
increasing min f and the scan stops once nothing can lower the minimum.

- `--target T`: only look for records with g + h < T; prints "≥ T" when there is none (much
  faster: the relaxation stops at T − g).
- `--threads`: worker threads (half the logical cores by default). Cost: 30–150 µs per record on
  the 36-block levels (pc-11: ~60 k records/s on 8 threads).
- `--skip-fingerprint`: accept a checkpoint whose level fingerprint differs (medal thresholds are
  part of it) when its start state matches the level's; only use it when the rules did not change.
- Pruning in an external search: `new StrongBound(model)`, then `layer + bound.value(best − layer)
  ≥ best` drops a loaded state (admissible, not consistent: fine for the layered search, not for
  the in-RAM A*).

### Fallback for large levels: `plan`

    npm run plan -- <id…> [--timeout s] [--keys auto|explicit] [--max-free n] [--fill-free n] [--exit-free n] [--tries n] [--sub-states n] [--alternatives k] [--widen n] [--all-doors level] [--side-keys on|off] [--improve s] [--max-memory MB] [--apply]

When `improve` finds no starting solution, the event planner builds one from sub-goals: take a key, fill a water cell, open a door, move a block to enlarge the reachable area, reach the exit. Each event is checked by a small exact search where everything not allowed is a wall (blocks are unfrozen one at a time), and a best-first search chains the events. `--improve s` then runs the `improve` pipeline from the plan; `--apply` saves the result only if it wins and is shorter than the saved solution. It solved pc-11 with no hints (346 moves, 310 after `improve`), but it is incomplete and weak on key-and-door grids: use it after `findSolution`, not instead of it. The static dead-state test (`deadPruning`, `keyDominance`) is sound but off by default: it never fired on the real levels and slows the search. Details in `docs/solver-study.md`.

Limits (defaults in brackets): blocks unfrozen per key event `--max-free` [3], per fill `--fill-free` [1], for the exit `--exit-free` [2]; restricted searches per event `--tries` [60] and macro-states per search `--sub-states` [5,000] (and 8,000 per event attempt); end states kept per event `--alternatives` [1]. With `--widen n` [1], a state where a cap stopped an event is queued again one level higher, behind the states of the same estimate and lower novelty: each level adds one unfrozen block, doubles tries and macro-states, and, from level `--all-doors` [1] on, allows every door (not only those on a route with the fewest doors or with a key behind; `--all-doors 0` helps pc-09, where a door only gives access to blocks, but lengthens pc-11). Keys are taken only by their own event unless `--side-keys on` (a key taken on the way multiplies the restricted search). Cheap relaxed tests skip impossible events (key unreachable, water no block can reach, exit behind water or behind more doors than keys); a fill may open the doors next to its water. Failing runs print, per event kind, which cap stopped how many events.

### Hand-written stages: `subgoal`

    npm run subgoal -- <id> <stages-file> [--from-solution] [--timeout s] [--max-states N] [--max-memory MB] [--improve s] [--apply]

The same restricted searches as `plan`, but the event order is written by hand. A stages file has one stage per line (`#` starts a comment); a stage is a list of clauses, each a keyword followed by cells `x,y`:

| Clause | Meaning |
| --- | --- |
| `key x,y…` / `water x,y…` / `door x,y…` | goal: those keys taken / waters filled / doors opened |
| `at x,y…` | goal: a block stands on each cell |
| `reach x,y…` | goal: the player can walk to each cell |
| `player x,y` | goal: the stage ends with the player on that cell (cell of its last push, key or door) |
| `exit` | goal: win (alone on its line) |
| `blocks x,y…` | blocks allowed to move, named by their cell at the start of the stage |
| `doors x,y…` / `waters x,y…` / `waters all` | doors that may be opened / waters a block may fill (besides those of the goals) |
| `max N` | macro-state limit of this stage (default `--max-states`, 200 000) |

All goals of a line must hold together. Everything not allowed is frozen as a wall: other blocks and doors, other waters. Example: `water 14,8 blocks 13,8`, `key 0,0`, `door 6,4`, `exit`. Each stage is a shortest search from the end of the previous one (a stage already satisfied costs 0); the output gives the moves of each stage, or the failing stage, its line and why (unreachable, with the frozen blocks the player could push; state limit; `--timeout` per stage, default 60 s). The chained moves are replayed with the real rules and must win. `--improve` and `--apply` work as in `plan`.

`--from-solution` first writes the stages of the saved solution into the stages file (never overwritten): one stage per event, with the blocks moved in the segment, `at`/`player` pins on its end state and its length in a comment, so it rebuilds a solution at most as long. Edit it (reorder stages, drop the pins, free other blocks) to get starting points `improve` cannot reach by local changes (pc-11 went from 326 to 310 moves with another event order). Relative paths are resolved from the directory `npm` was started from.

### Other starting points: `explore`

    npm run explore -- <id…> [--timeout s per level] [--variants n] [--improve-top k] [--screen f] [--pass f] [--merge-window k] [--merge-neighbours n] [--merge-widen n] [--merge-states N] [--merge-timeout s] [--stage-states N] [--stage-states-max N] [--stage-timeout s] [--large-memory MB] [--seed n] [--max-memory MB] [--workers n] [--total-memory MB] [--rails | --rails-only] [--rails-states N] [--rails-memory MB] [--rails-timeout s] [--from dir] [--save dir] [--apply]

`improve` only shortens windows towards the same state, so it keeps the order of the events. `explore` starts from the saved solution, cuts it into its events (as `subgoal --from-solution`: one stage per key, water, door, exit, with its blocks and its end pins) and rebuilds **variants of that plan** with the exact per-stage searches of `subgoal`:

- stages swapped, moved (mostly up to 8 places, else anywhere), chains of 2–6 stages moved anywhere, sub-sequences reversed, adjacent blocks of stages exchanged;
- adjacent stages merged (one search reaches both goals in the best order; at most 4 movable blocks) or split again;
- any stage but the exit dropped (its event is no longer required: a useless fill, a door or a key the rest does without), and restored later;
- end pins dropped per stage (`player`, `at`);
- an extra stage that fills a water the solution leaves unfilled with a nearby block it never pushes (shortcut, as in pc-11's planner solution), or removes it.

Each round starts with a systematic **structural pass** on the best solution (`--pass`, 0.3 of the round; 0 turns it off). Its candidates are rebuilt from the end of the plan backwards (a late change only rebuilds a short suffix), first improvement kept (the pass then starts again from the shorter solution); at each stage: the stage dropped; the stages from there to the exit merged with it when they are at most `--merge-window` (6), door goals optional; every window of 2…6 consecutive stages starting there merged into one **wide search**: all blocks the window moves are free, plus the `--merge-neighbours` (2) closest blocks it does not move (≤ 4 cells from its goals and blocks), every water may be filled, up to `--merge-states` (2,000,000) macro-states and `--merge-timeout` (60 s); each window is tried with its end pinned, free, free with optional doors, and free with the neighbours. When every candidate failed, the pass widens (`--merge-widen` levels, 5): level i merges windows of up to window + 2i stages with neighbours + 4i blocks up to 4 + 2i cells away, with ¼, ½, then all of the merge limits (levels 0, 1, 2 and up: a quick first sweep; a window already tried with smaller limits is tried again with larger ones). Candidates already rebuilt are never rebuilt again (later rounds go on where the pass stopped). A shorter pass result gets improve's windows and spare keys right away (a door made useless by a merge frees a key pickup).

Stage limits: each stage search has `--stage-states` (200,000) macro-states and `--stage-timeout` (10 s). The rebuild of the plan as is and the structural pass retry a stage stopped by one of those caps with 4× the cap and the time, up to `--stage-states-max` (3,200,000), so a 3-block stage of pc-18 no longer makes the plan unbuildable; random variants do not retry (their failures are cheap and frequent). Each search has its own memory budget: `--max-memory` for ordinary stages (256 MB if not given; it also caps improve's windows), `--large-memory` (1,024 MB) for retried and wide searches; one search at a time per thread.

Threads: the structural pass rebuilds its candidates on `--workers` worker threads (default: the cores minus 2, at most 16; `--workers 1`: in the main thread, as before), each with its own memo of the current solution's stages; the screening and improve stay in the main thread. Each worker counts `max(--large-memory, --max-memory)` + 512 MB (its V8 heap is capped there), the main thread `--max-memory` + 512 MB; `--total-memory` (default: free memory − 4 GB) lowers the number of workers to fit (with not even one worker, one is kept with smaller large searches); the line `structural pass on N thread(s)` gives the choice. Determinism: candidates start in the order of the sequential pass and their results are committed in that order, so the gain kept is always the one with the lowest candidate index, as with one thread; a gain cancels the candidates after it (stopped within moments, nothing of them is memoised or counted as tried), the earlier ones still finish and win if they improve too. Only the search time limits can make a run differ from `--workers 1` (a thread slowed down by the others may stop a search that would have finished).

Blocks are named by identity (the block that started on a cell), so a moved stage still frees the same blocks wherever they stand; a block that has already sunk is simply not free. Every stage search is memoised (start state, stage, block cells): variants share most stages, so a level rebuilds from ~5 variants per second (pc-18, 1,500 moves) to several thousand (pc-11, pc-16). A local search accepts variants that are not longer and restarts from a kept one after 150 steps without progress; the `--improve-top` (3) shortest distinct variants, never the saved solution itself, then get improve's windows and spare keys pass (no proof: its time goes to the variants). A round takes `--screen` (0.3) of the time for the screening and at most (1 − screen) / k per improved variant; rounds repeat until `--timeout` (300 s), each from the best solution so far, with another seed and never the same variant twice. `--variants` caps the variants per round (default: time only).

The line per level gives saved → best length, rounds, the gains of the structural pass, variants (feasible, stage retries), the rebuild of the plan as is, the best variant of the first round and each improve run. Rounds start from the shortest solution so far, and a screened variant shorter than it is kept even if improve does not shorten it. `--from dir` starts from the shortest winning `dir/<id>-<n>.txt` when it beats the saved solution (to chain runs); the saved solution stays the reference for writing. Without `--apply` or `--save`, nothing is written; `--save dir` writes each shorter solution as `dir/<id>-<length>.txt` (moves only); `--apply` writes it with the rules of `plan --apply` (only if it wins and is strictly shorter, platinumMoves lowered only when shorter, the proven lower bound of the saved header kept). It is a separate command rather than an `improve` flag: it needs a winning solution, has its own knobs, and `improve` stays the reference pipeline with its proof. Measurements in `docs/solver-study.md`.

**Rails** (`--rails`: before the rounds; `--rails-only`: alone; `railsPass` in `packages/core/src/planner/rails.ts`): exact searches on the solution's own block routes. Every floor cell no block ever stands on while the solution is replayed becomes gravel (the player walks on it, a block cannot be pushed onto it), and only the waters the solution fills may be filled: the blocks stay on their routes, while the order of the pushes, their interleaving and where a block waits are free. That shrinks the states enough for an exact shortest search from a cut of the solution to the exit, cut after each interaction, from the end backwards; a shorter suffix is spliced in, replayed on the real level, and the pass starts again from the new solution (new rails). It runs twice: first with keys and doors restricted to those the solution takes and opens (key/door levels: whole solutions in seconds), then without. Each search has `--rails-states` (20,000,000) macro-states and `--rails-memory` (4,000 MB); the pass has `--rails-timeout` (half of `--timeout`, all of it with `--rails-only`), and the rounds get the rest. A line per run gives the lengths and the earliest cut searched to completion: `0/n (optimal on its own rails)` means the order of the pushes cannot be improved on those routes — not a proof of optimality, other routes may be shorter. It cannot find another strategy (pc-04's hand-found 170 used other routes than the tools' 240); measured on the unproven levels (2026-11-14), it found one gain (pc-18 1296 → 1288, a reordering in the middle), reached the start on pc-04, pc-07, pc-11, pc-16, pc-17 (pc-07, pc-16, pc-17 with keys restricted) and about half of pc-08, pc-09 and pc-13.

## Time medals: `times`

    npm run times -- [<id…>] [--from <dir>] [--apply] [--force]

Proposes `goldTime` (seconds) for each level from the shape of its gold reference solution
(`levels/solutions/gold/<id>.sol`), else of its saved one (or of `<dir>/<id>.txt` with `--from`); silver and bronze follow from it and from the move thresholds (move ratio × 1.25 and × 1.8, with
minimum gaps, see `resolveThresholds`). Without `--apply` it only prints the table (moves, turns, held moves,
estimate, margin, proposed and current goldTime); `--apply` writes goldTime into levels that have none,
`--force` also replaces an existing one.

New levels get it automatically: every tool that writes a solution (`solve`, `improve`, `plan`,
`subgoal`, `explore`, `longrun` with `--apply`, and "Save solution" in author mode, which runs
`improve --apply`) goes through the shared thresholds writer (`applyThresholds` in
`packages/tools/src/commands.ts`), which, for a level without `goldTime`, computes it from the
gold reference solution: the written one when the write sets `goldMoves`; otherwise the solution
saved before the write if it has `goldMoves` moves, else the written one if it has; else nothing
is guessed and the tool prints `goldTime missing: run npm run times -- <id> --apply [--from …]`.
An existing `goldTime` is never replaced there (only `times --force` does), and `validate` warns
about a level without one.

The rule (`TIME_RULE` and `CHAPTER_MARGINS` in `packages/tools/src/times.ts`) is the time of a
fast player who knows the route, on a touch screen with the key repeat at 20 per second (the
default stays 10: raising it helps on long straight runs), times the chapter's margin:

    expert  = (0.105 s × pressed moves + 0.21 s × turns + held runs) × fatigue
    held run of L moves (L ≥ 6) = 0.105 + 0.2 + (L − 2) × 0.05 s
    fatigue = 1 + min(5 %, 5 % × log2(1 + max(0, moves − 300) / 300))
    goldTime = expert × max(1, goldMoves / solution moves) × margin

rounded up to the tenth of a second below a minute, to the second above. The margin shrinks
chapter after chapter — Easy 1.15, Medium 1.1, Hard 1.05, Expert 1 (no margin: a better route
than the gold one is expected there) — so gold is a challenge everywhere and more so further on;
a better route than the gold one makes it easier. It is computed on the gold reference solution,
else on the saved (platinum) one scaled to `goldMoves`.

The coefficients were fitted on play-tested touch runs (repeat 20/s), scaled to the moves played
and never under any of them: Bomberman 254 moves in 41.4 s, Bomberman 2 A 124 in 18.94 s, No Way
Down 217 in 48.49 s (within 1 %). Keyboard runs at 10/s were 10–17 % faster than touch, and
raising the repeat to 20/s gained what the held runs predict. No fatigue showed up to 278 moves.
An earlier rule (0.05 s a move + 0.35 s a turn, fitted on the best times of an older version of
the game, where moves were faster) made levels with many turns far too easy and those made of
long runs nearly impossible. Adjust a level by hand when play-testing says so (`times --apply`
without `--force` never overwrites it). A save's time medals follow new thresholds when loaded:
its best time earns the medal it is now worth, never less than the one it had.

## Difficulty: `difficulty`

    npm run difficulty -- [<id…>] [--trap-points n] [--trap-states n] [--solver-states n] [--solver-timeout s]

Ranks the levels (all of them, by default) by a difficulty score computed from the level and its
saved solution, easiest first, with the chapter of each (`packages/tools/src/difficulty.ts`). The
move count says little about difficulty: a long walk is long, not hard. The tool measures what
asks for thought instead, along the saved solution:

- **episodes**: interactions grouped by the object handled — any number of pushes of the same
  block in a row (walking around it included) is one episode, each key and door one; how many
  times the player picks what to do next. **Actions** (push runs: the same block pushed on in the
  same direction) and **stages** (`deriveStages`: keys, waters, doors, exit) are shown too;
- **irreversible**: commitments — fills, doors opened, and push runs the player cannot push
  straight back right after;
- **branching**: the mean number of distinct interactions open at each decision point (the
  macro-state before each interaction of the solution);
- **traps**: at up to `--trap-points` (40) decision points evenly spaced, each alternative
  interaction is applied and tested: lost if the dead-state analysis says so, or if an exact
  search of at most `--trap-states` (5,000) macro-states (250 ms) proves it unwinnable. On large
  levels those small searches rarely conclude, so traps are mostly 0 there (a lower bound);
- **solver states**: macro-states the exact solver explores to find the optimum, capped at
  `--solver-states` (1,000,000) and `--solver-timeout` (30 s);
- **walk share**: moves without interaction.

The score is a weighted sum on log scales, so the 40th decision adds less than the 4th:

    score = 10·log2(1 + episodes) + 5·log2(1 + irreversible) + 4·log2(branching)
          + 2·log10(solver states) + 20·traps / (alternatives + 10) + 2·log2(1 + walking moves)

Calibration (2026-10-15): the Easy levels score 39–58, Medium 66–83, Hard and Expert 100–151;
Cubomatic (pc-10, 325 moves) scores 101, the lowest of the Hard and Expert levels, below
levels a third of its length. A score difference of a few points is noise; the tool ranks, the
designer decides (the tutorial pc-01 scores above most Easy levels: five one-shot lessons, every
wrong push fatal). The whole table takes about a minute.

## Designer tools in the game (`npm run dev` only)

In author mode (development server only):

- **Save solution**: on the result screen, after finishing a level, this button sends your moves to the server, which replays them (refused if they do not win), writes them to `levels/solutions/<id>.sol` (header `# designer solution (not optimized)`) and then runs `improve <id> --apply` in the background. The game shows the progress (current step, elapsed time) then the result: "Optimized: X → Y moves (proven optimal | best known, lower bound ≥ L)", "Already optimal" or "No improvement". If a saved solution that is as short or shorter already exists, saving is refused and the "Replace anyway" button appears.
- **Replay my solution / Replay optimized solution**: animated replay (8 moves/s at the start). Space: pause/play; ←/→: previous/next move; +/−: speed (1 to 20 moves/s); Home: back to the start; Esc: back. On-screen buttons do the same; ◀ and ▶ held down repeat (at the Repeat rate of the Options), and the progress bar above them is pressed or dragged to go to a move. The screen stays on while the replay plays (Screen Wake Lock, where the browser has it).
- On the selection screen of a level that has a saved solution: "Replay solution" button (or S key).

Settings: `PC_IMPROVE_TIMEOUT=<seconds>` (default 120) sets the maximum duration of an optimization; one job at a time per level; children are stopped when the server stops. The optimization may rewrite `platinumMoves` (or `goldMoves` and `goldTime` on a level without them; the result then shows the reference time) in the `.tmx` (same rule as the CLI): the page is then not reloaded automatically, reload it to see the new threshold. The `/__pc/*` routes do not exist in the build, and nothing from `levels/solutions` is bundled in the release (the preview of `main` bundles them, for its replays).

Details: a short `PC_IMPROVE_TIMEOUT` may show "best known" on a level proven optimal with a longer budget; forcibly replacing a proven solution never degrades it, though (the old one is kept in `<id>.prev.sol` during the work, then restored if the new run proves nothing). A stuck job is killed by the server after the timeout + 90 s. The write routes rely on Vite's host checks: do not start the server with `--host` or `allowedHosts: true`.

## Board art

The board is drawn from the 16×16 textures of `packages/game/public/textures`. Walls and water are
chosen by their neighbours (`src/render/autotile.ts`, `src/render/shore.ts`):

- `WALL_<NWES>`: the sides where the wall goes on (`WALL` alone).
- `WATER_<NWES>[_cNW][_cNE]`: the sides that are a bank (not water), and the corners above that
  are a bank between two water sides (`WATER` alone: open water). The water sits about 2 px below
  the floor: under a bank to the north, a 1 px dark bank face (the floor at 60 % of its light)
  then 2 rows of shadow (the water at 80 then 89 %); along a bank to the west or east, and at
  such a corner, 1 px of that softer shadow (89 %, the walls' `SIDE_LIGHT`); along a bank to the
  south, a 1 px light lip (the water + 21). Only `WATER.png` is a file: like the walls' shadow,
  the 25 bank textures are made at start from it and `FLOOR.png` (`shoreArt`), so a change to
  either carries to the banks.
- The walls stand above the floor: each casts a shadow (its cell shifted 3 px down, widened 1 px
  on each side) onto the floor, the gravel and the exit, never onto the water (shaded by its own
  banks) nor onto walls: 3 rows under a wall to the north, 1 column beside one to the west or
  east. Those textures (`FLOOR~N_cNE`…) are not files: they are made at start from the plain ones
  (`src/render/wallShadow.ts`). Shaded as the water's banks: the rows from the wall's foot keep 76, 85
  then 93 % of their light, the column beside 89 % (`ROW_LIGHT`, `SIDE_LIGHT`).
- The player faces the way they last went: `player.png` from the front, `player_up.png` from the
  back, `player_side.png` facing right (flipped facing left).

**Smoothing** (Options › Graphics, on by default): the art is drawn 4× larger through xBR
(`xbr-js`, `src/render/smoothing.ts`). The terrain is assembled whole and smoothed when a level
is drawn (walls, water and floor continue from one cell to the next), and drawn one texture a
cell (each with a 1-texel border from its neighbours: no seam). The terrain is assembled from
the level's start and smoothed once, when a level is drawn; it never changes afterwards: a barrel
pushed into water stays drawn in it (`src/render/sunkBarrels.ts`, shared with the arcade). An
undo, a restart or a replay's jump only draws again the things on it.
The sprites that move (key, door, block, player) are smoothed one by one at start,
inside a 2 px transparent border kept in their texture: xBR rounds the edges the art touches,
and the smooth drawing of a sprite between two cells fades them out instead of cutting them flat.
Smoothed textures are drawn with linear filtering (4 texels a pixel at most).

## Layout

- `packages/core` — rules, medals, progress, exact solver, the "best known" pipeline (`src/improve`) and the event planner, stages and explore (`src/planner`) (pure TypeScript, no dependencies)
- `packages/tiled` — reading/writing Tiled maps
- `packages/gpu` — exact GPU engine (WebGPU), loaded on demand by `--gpu`
- `packages/tools` — `validate` / `solve` / `improve` / `plan` / `subgoal` / `explore` CLI
- `packages/game` — Phaser 4 + Vite + PWA game

Credits: see `CREDITS.md`.
