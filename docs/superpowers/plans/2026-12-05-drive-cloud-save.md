# Cloud save on Google Drive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep a player's save in sync, all the time, in the hidden `appDataFolder` of their Google Drive, with a free stateless Cloudflare Worker renewing tokens so no popup shows after the first connection.

**Architecture:** localStorage stays the source of truth. A `CloudSync` pulls the Drive file, merges it with `mergeSaves` and pushes, at launch and a few seconds after every `app.persist()`. `GoogleAuth` gets tokens through Google Identity Services (code model) and the token Worker (`/exchange`, `/refresh`), with the browser-only token model as the fallback. `RemoteSave` is the seam a portal backend plugs into in step 2.

**Tech Stack:** TypeScript, Phaser 4, Vite 8, vite-plugin-pwa, Vitest 5 (unit), Playwright (e2e), Cloudflare Workers (wrangler, run through npx), Google Identity Services, Drive REST API v3.

**Spec:** `docs/superpowers/specs/2026-12-05-drive-cloud-save-design.md`

## Global Constraints

- OAuth scopes, exactly: `openid email https://www.googleapis.com/auth/drive.appdata`.
- Drive file in `spaces=appDataFolder`: `puzzlecave.save.json` (release), `puzzlecave.preview.save.json` (preview).
- The Drive file is the export text (`encodeSave`) of the save **without `settings`**; settings never leave the device.
- The client secret lives only as the Worker secret `GOOGLE_CLIENT_SECRET`, never in the repo or the page.
- The Worker stores nothing and logs no token; it answers only origins in `ALLOWED_ORIGINS` (`https://skerdudou.github.io`, plus `http://localhost:5199` for development).
- Cloud features are off unless both `VITE_GOOGLE_CLIENT_ID` and `VITE_TOKEN_WORKER_URL` are set at build time.
- Drive entries hidden in the installed iPhone/iPad app (iOS standalone).
- The preview never touches the release's cloud keys or Drive file.
- Every UI text goes through i18n in all of `LANGS` (`en fr de es it`).
- Code, comments, commits in English; commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; stage only this plan's files.
- Visual iteration: run the full suites (`npm test`, `npm run e2e`) only once the user has OKed the screens; until then, run the tests of the task at hand.

## Review Focus

- An unreadable Drive file (bad hash, garbage): sync must not stall forever nor drop it silently: the text is copied to localStorage key `<cloud key>.corrupt`, then the merged local save replaces it. (Task 5)
- A change made while a sync is in flight: it must not be lost: a second sync runs right after. (Task 5)
- The tab is hidden or closed within the debounce: the pending change is pushed at once on `visibilitychange` → hidden. (Task 5)
- An access token that expires mid-session or a 401: one retry with a fresh token, then status, never an exception reaching the game. (Tasks 3, 4)
- Network down during a push: status `offline`, local play untouched, retried on `online`. (Task 5)

---

### Task 1: Save format version 3

**Files:**
- Modify: `packages/game/src/save.ts` (`SavedReplay`, `SaveData`, `SAVE_VERSION`, `MIGRATIONS`, `parseSave`, `sanitiseReplays`, `defaultSave`, `SaveKeys`, `RELEASE_KEYS`, `PREVIEW_KEYS`)
- Modify: `packages/game/src/replays.ts`
- Test: `packages/game/src/save.test.ts`

**Interfaces:**
- Produces:
  - `interface SavedReplay { mode: Mode; moves: string; savedAt: number }`
  - `interface SaveData { version: 3; settings; levels; achievements; replays; replayDeletions: Record<string, number>; resetAt: number }`
  - `SAVE_VERSION = 3`; `MIGRATIONS[2]` dates every replay `savedAt = Date.now()` at migration, adds `replayDeletions: {}`, `resetAt: 0`.
  - `interface SaveKeys { save; corrupt; cloud: string; driveFile: string }`; `RELEASE_KEYS.cloud = 'puzzlecave.cloud.v1'`, `driveFile = 'puzzlecave.save.json'`; `PREVIEW_KEYS.cloud = 'puzzlecave.preview.cloud.v1'`, `driveFile = 'puzzlecave.preview.save.json'`.
  - `exportCloud(d: SaveData): string` — `encodeSave` of the save without `settings`.
  - `setReplay` stamps `savedAt: Date.now()` and deletes `replayDeletions[levelId]`; `deleteReplay` writes `replayDeletions[levelId] = Date.now()`.

- [ ] **Step 1: Write the failing tests** in `save.test.ts`:
  - `migrates a version 2 save: replays dated, no deletions, resetAt 0` — a v2 save with one replay → `version 3`, `replays.x.savedAt` a number ≥ the test's start time, `replayDeletions` `{}`, `resetAt` `0`.
  - `sanitises replayDeletions and resetAt` — non-number values dropped, missing → `{}` / `0`; a replay without `savedAt` gets `0`.
  - `exportCloud leaves the settings out` — `JSON.parse` of the decoded text has no `settings` key; `importSave(exportCloud(d))` gives `d` with default settings.
  - `preview keys are apart from the release's` — the four `PREVIEW_KEYS` values all differ from `RELEASE_KEYS`'s.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/save.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the Interfaces above. Existing tests that compare whole saves need `version: 3`, `replayDeletions: {}`, `resetAt: 0` and `savedAt` where replays appear: update them.
- [ ] **Step 4: Run** `npx vitest run packages/game/src` and `npm run typecheck` — Expected: PASS (fix every `SavedReplay` literal the compiler flags, e.g. `toSaved` in `replayText.ts` takes `savedAt` from `Date.now()`).
- [ ] **Step 5: Commit** — `Save format 3: replays dated, deletions kept as tombstones, resetAt; cloud keys`.

### Task 2: mergeSaves

**Files:**
- Create: `packages/game/src/cloud/merge.ts`
- Test: `packages/game/src/cloud/merge.test.ts`

**Interfaces:**
- Consumes: Task 1's `SaveData`, `SavedReplay`; `bestMedal`, `bestMasterMedal` from `@puzzlecave/core`.
- Produces:
  - `type SyncMode = 'first' | 'sync'`
  - `interface ReplayConflict { levelId: string; local: SavedReplay }`
  - `interface MergeResult { merged: SaveData; conflicts: ReplayConflict[] }`
  - `mergeSaves(local: SaveData, remote: SaveData, mode: SyncMode): MergeResult`
  - `sameCloudContent(a: SaveData, b: SaveData): boolean` — true when `exportCloud(a) === exportCloud(b)` (decides whether to push).

- [ ] **Step 1: Write the failing tests** (rules from the spec's Merge section; `merged.settings` is always `local.settings`):
  - `levels: completed OR, lowest moves and times, best medals` — local `{completed:true,bestMoves:40,bestTimeMs:9000,medals:{moves:'silver'}}`, remote `{completed:false,bestMoves:38,bestTimeMs:9500,medals:{moves:'gold',time:'bronze'}}` → `{completed:true,bestMoves:38,bestTimeMs:9000,medals:{moves:'gold',time:'bronze'}}`; same for `masterBestMoves`/`masterBestTimeMs`/`medals.master`.
  - `a level on one side only is kept`.
  - `achievements: union, earlier date`.
  - `sync: the latest replay wins` — local `savedAt 100`, remote `savedAt 200` → remote's; reversed → local's.
  - `sync: a newer tombstone deletes, an older one does not` — remote tombstone 300 vs local replay 200 → no replay, tombstone kept; tombstone 100 vs replay 200 → replay kept, tombstone dropped.
  - `first: the remote replay wins a conflict and the local one is reported` — both have a replay on `pc-3`, different moves → merged has remote's, `conflicts` = `[{levelId:'pc-3', local}]`; identical replays → no conflict.
  - `first: a local replay with no remote one is kept, no conflict`.
  - `sync: a newer remote resetAt replaces everything but the settings` — remote `resetAt 500` empty levels, local `resetAt 0` with levels → merged levels `{}`, `resetAt 500`, local settings.
  - `sync: a newer local resetAt keeps local as it is`.
  - `first: resetAt ignored by the rules, the larger one kept`.
  - `merging twice changes nothing` — `mergeSaves(m, remote, 'sync').merged` equals `m` for `m = mergeSaves(local, remote, 'sync').merged`.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/cloud/merge.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `mergeSaves` and `sameCloudContent` in `merge.ts`, pure, no `app` import.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `Cloud save: mergeSaves (best of both, replays by date, tombstones, resets)`.

### Task 3: Token Worker

**Files:**
- Create: `packages/token-worker/package.json` (`"name": "@puzzlecave/token-worker"`, `"private": true`, `"type": "module"`, script `"deploy": "npx wrangler deploy"`)
- Create: `packages/token-worker/wrangler.toml` (`name = "puzzlecave-token"`, `main = "src/worker.ts"`, `[vars] GOOGLE_CLIENT_ID`, `ALLOWED_ORIGINS = "https://skerdudou.github.io,http://localhost:5199"`)
- Create: `packages/token-worker/src/worker.ts`
- Test: `packages/token-worker/src/worker.test.ts`
- Modify: `DEVELOPMENT.md` (a "Token Worker" section: `npx wrangler secret put GOOGLE_CLIENT_SECRET` in your own terminal, `npm run deploy -w @puzzlecave/token-worker`, the GitHub variables of Task 8)

**Interfaces:**
- Produces: `export default { fetch(request: Request, env: Env): Promise<Response> }` with `interface Env { GOOGLE_CLIENT_ID: string; GOOGLE_CLIENT_SECRET: string; ALLOWED_ORIGINS: string }`, and `handle(request, env, fetchFn = fetch)` for the tests.
  - `OPTIONS` from an allowed origin → 204 with `Access-Control-Allow-Origin: <origin>`, `Access-Control-Allow-Methods: POST`, `Access-Control-Allow-Headers: Content-Type`.
  - `POST /exchange {code}` → `https://oauth2.googleapis.com/token` with `grant_type=authorization_code`, `redirect_uri=postmessage` → `{access_token, expires_in, refresh_token}`.
  - `POST /refresh {refresh_token}` → `grant_type=refresh_token` → `{access_token, expires_in}`.
  - Google's error → 400 `{error}` (`invalid_grant` passed through as is). Other origin → 403. Other path → 404.

- [ ] **Step 1: Write the failing tests** with a fake `fetchFn` that records the body:
  - `exchange sends the code, the client id and secret, redirect_uri postmessage`, and returns only `access_token`, `expires_in`, `refresh_token`.
  - `refresh sends grant_type refresh_token`.
  - `refuses another origin (403) and a missing origin (403)`.
  - `answers the preflight of an allowed origin`.
  - `passes invalid_grant through as 400 {error:'invalid_grant'}`.
- [ ] **Step 2: Run** `npx vitest run packages/token-worker` — Expected: FAIL.
- [ ] **Step 3: Implement** `worker.ts` (no dependency; minimal local types, no `@cloudflare/workers-types`). Check that `npm run typecheck` covers the new package or add it to the root `tsconfig.json` like the others.
- [ ] **Step 4: Run** `npx vitest run packages/token-worker` and `npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** — `Token Worker: exchanges and refreshes Google tokens, stores nothing`.

### Task 4: Drive remote and Google auth

**Files:**
- Create: `packages/game/src/cloud/remote.ts` (`RemoteSave`)
- Create: `packages/game/src/cloud/driveRemote.ts`
- Create: `packages/game/src/cloud/googleAuth.ts`
- Test: `packages/game/src/cloud/driveRemote.test.ts`, `packages/game/src/cloud/googleAuth.test.ts`

**Interfaces:**
- Consumes: Task 1's `KV`, `SaveKeys`.
- Produces:
  - `interface RemoteSave { read(): Promise<string | null>; write(text: string): Promise<void>; remove(): Promise<void> }`
  - `class RemoteError extends Error { kind: 'offline' | 'auth' | 'http' }`
  - `type TokenSource = (fresh?: boolean) => Promise<string>`
  - `class DriveRemote implements RemoteSave { constructor(fileName: string, token: TokenSource, fetchFn?: typeof fetch) }`: finds the file with `files?spaces=appDataFolder&q=name='<fileName>'&fields=files(id)` (id cached), creates it with a multipart `POST upload/drive/v3/files?uploadType=multipart` and `parents:['appDataFolder']`, updates with `PATCH upload/drive/v3/files/<id>?uploadType=media`, reads with `?alt=media`, `remove` = `DELETE files/<id>`. A 401 retries once with `token(true)`; a 404 on a cached id forgets it and searches again. A `fetch` rejection → `RemoteError('offline')`.
  - `class NeedsClick extends Error {}`
  - `interface Gis` — the subset of `google.accounts.oauth2` used: `initCodeClient`, `initTokenClient`, `revoke`.
  - `class GoogleAuth { constructor(cfg: { clientId: string; workerUrl: string; storage: KV | null; key: string; loadGis?: () => Promise<Gis>; fetchFn?: typeof fetch; now?: () => number }) }` with `connected: boolean`, `email: string | null`, `connect(): Promise<void>` (code model popup → `POST <workerUrl>/exchange` → stores `{refreshToken, accessToken, expiresAt, email}` as JSON under `key`; the email from `https://www.googleapis.com/oauth2/v3/userinfo`), `token: TokenSource` (stored token if more than 60 s left, else `/refresh`; Worker unreachable or refusing → throws `NeedsClick`; `invalid_grant` → forgets everything, `connected` false, throws `NeedsClick`), `renewOnTap(): Promise<void>` (token model, `prompt: ''`, `hint: email`; must be called from a tap), `disconnect(): Promise<void>` (revokes the refresh token, clears `key`).
  - `loadGisScript(): Promise<Gis>` — appends `https://accounts.google.com/gsi/client` once, resolves with `google.accounts.oauth2`.

- [ ] **Step 1: Write the failing tests** (fake `fetchFn`, fake `Gis`, in-memory `KV`, injected `now`):
  - DriveRemote: `read returns null when there is no file`; `write creates the file in appDataFolder then updates it` (second write is a PATCH on the same id); `a 401 retries once with a fresh token`; `a second 401 throws RemoteError auth`; `a network failure throws RemoteError offline`; `remove deletes the file`.
  - GoogleAuth: `connect stores the tokens and the email`; `token reuses a token with more than 60 s left`; `token refreshes through the Worker near expiry`; `invalid_grant disconnects and throws NeedsClick`; `an unreachable Worker throws NeedsClick and keeps the connection`; `disconnect revokes and forgets`; `connected survives a new instance on the same storage`.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/cloud` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the three files.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `Cloud save: Drive appDataFolder remote, Google auth through the token Worker`.

### Task 5: CloudSync

**Files:**
- Create: `packages/game/src/cloud/cloudSync.ts`
- Test: `packages/game/src/cloud/cloudSync.test.ts`

**Interfaces:**
- Consumes: `mergeSaves`, `sameCloudContent`, `ReplayConflict` (Task 2); `RemoteSave`, `RemoteError`, `NeedsClick` (Task 4); `importSave`, `exportCloud`, `SaveData` (Task 1).
- Produces:
  - `type CloudStatus = 'off' | 'syncing' | 'synced' | 'offline' | 'needsClick' | 'updateNeeded'`
  - `interface CloudAuth { connected: boolean; email: string | null; connect(): Promise<void>; disconnect(): Promise<void>; renewOnTap(): Promise<void> }` (GoogleAuth satisfies it)
  - `class CloudSync { constructor(deps: { auth: CloudAuth; remote: RemoteSave; getData(): SaveData; setData(d: SaveData): void; storage: KV | null; corruptKey: string; confirmConflicts(c: ReplayConflict[]): Promise<boolean>; debounceMs?: number /* 3000 */ }) }` with `status: CloudStatus`, `lastSyncAt: number | null`, `onChange(cb: () => void): () => void`, `start(): Promise<void>` (when connected: a sync), `connect(): Promise<void>` (auth.connect, then a `first` sync; conflicts → `confirmConflicts`, false → `auth.disconnect()`, nothing changed), `changed(): void` (debounced sync), `syncNow(): Promise<void>`, `reconnect(): Promise<void>` (from a tap: `renewOnTap` then sync), `disconnect(): Promise<void>`, `deleteRemote(): Promise<void>` (remove then disconnect), `pushReset(): Promise<void>` (sets `resetAt = Date.now()` on the data, `setData`, push at once).
  - A sync: read → none: push local; unreadable (`importSave` throws other than `version`): copy the text to `corruptKey`, push local; `Error('version')`: status `updateNeeded`, no write; else merge (`sync` mode), `setData` if merged differs from local, push if `!sameCloudContent(merged, remote)`.
  - Errors: `RemoteError offline` → `offline`, retried on `window` `online`; `NeedsClick` → `needsClick`; nothing ever throws out of `changed`/`start`.
  - A `changed()` while a sync runs → one more sync after it. `document` `visibilitychange` to hidden with a pending change → sync at once; to visible → sync.

- [ ] **Step 1: Write the failing tests** (fake remote holding a string, fake auth, Vitest fake timers):
  - `first connection with an empty Drive pushes the local save`.
  - `first connection merges and asks about conflicts; refusing disconnects and changes nothing`.
  - `a change is pushed once after 3 s, however many changes`.
  - `a change during a sync triggers one more sync`.
  - `a Drive file of a newer version is never written: status updateNeeded`.
  - `an unreadable Drive file is kept aside, then replaced`.
  - `offline: status offline, local data untouched, synced again on online`.
  - `NeedsClick: status needsClick; reconnect syncs`.
  - `pushReset writes resetAt and pushes at once`.
  - `hidden with a pending change syncs at once`.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/cloud/cloudSync.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `cloudSync.ts` (window/document listeners added in `start`, guarded for the node test environment by injecting them or checking `typeof window`).
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `Cloud save: CloudSync (launch, debounced pushes, statuses, conflicts, resets)`.

### Task 6: Wiring and texts

**Files:**
- Create: `packages/game/src/cloud/index.ts` — builds the singleton from the env and `SAVE_KEYS`.
- Modify: `packages/game/src/app.ts` (`persist` → `cloud?.changed()` after a successful local save; `init` → `cloud?.start()`)
- Modify: `packages/game/src/i18n.ts`
- Modify: `packages/game/src/vite-env.d.ts` or the existing env typing (`VITE_GOOGLE_CLIENT_ID`, `VITE_TOKEN_WORKER_URL`)
- Test: `packages/game/src/cloud/index.test.ts`, `packages/game/src/i18n.test.ts` (the existing completeness test covers the new keys)

**Interfaces:**
- Consumes: Tasks 4, 5.
- Produces: `export const cloud: CloudSync | null` (null when an env var is missing or in the iOS standalone app); `cloudEnabled(env: { clientId?: string; workerUrl?: string }, iosStandalone: boolean): boolean`; `setData` = `app.data = d; app.store.save(d)` (local only, not `persist`, to avoid a loop), then `app.checkRecords(true)`.
- i18n keys (en / fr; de, es, it translated by the implementer): `cloudTitle` "Google Drive" / "Google Drive"; `cloudNotConnected` "not connected" / "non connecté"; `cloudConnect` "Connect my Google account" / "Connecter mon compte Google"; `cloudSyncing` "syncing…" / "synchronisation…"; `cloudSynced` "synced ✓ ({time})" / "synchronisé ✓ ({time})"; `cloudOffline` "offline, waiting" / "hors ligne, en attente"; `cloudNeedsClick` "reconnection needed" / "reconnexion nécessaire"; `cloudUpdate` "update the game to sync" / "mets le jeu à jour pour synchroniser"; `cloudDisconnect` "Disconnect" / "Déconnecter"; `cloudDelete` "Delete my Drive save" / "Supprimer ma sauvegarde du Drive"; `menuCloudConnect` "☁ Connect Drive" / "☁ Connecter Drive"; `menuCloudOk` "☁ ✓"; `menuCloudReconnect` "☁ Reconnect" / "☁ Reconnecter"; `cloudOverwriteTitle` "Online save" / "Sauvegarde en ligne"; `cloudOverwriteText` "This will overwrite your online save, and the progress on your other connected devices." / "Ceci va écraser ta sauvegarde en ligne, et la progression de tes autres appareils connectés."; `cloudContinue` "Continue" / "Continuer"; `cloudDisconnectFirst` "Disconnect first" / "Me déconnecter d'abord"; `cloudCancel` "Cancel" / "Annuler"; `cloudConflictTitle` "Replays on your Drive" / "Replays sur ton Drive"; `cloudConflictText` "These levels have another replay on your Drive; it will replace the one on this device:" / "Ces niveaux ont un autre replay sur ton Drive ; il remplacera celui de cet appareil :"; `cloudExportReplays` "Export my replays" / "Exporter mes replays".

- [ ] **Step 1: Write the failing test** `cloudEnabled`: false without client id, false without worker URL, false in iOS standalone, true otherwise.
- [ ] **Step 2: Run** `npx vitest run packages/game/src/cloud/index.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `index.ts`, the `app.ts` hooks, the i18n keys. iOS standalone: reuse the detection in `fullscreen.ts`/`install.ts` if one exists, else `navigator.standalone === true`.
- [ ] **Step 4: Run** `npx vitest run packages/game/src` and `npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** — `Cloud save: wired to the save, texts in every language`.

### Task 7: Screens

**Files:**
- Create: `packages/game/src/choicePage.ts` — a page over the game like `importReplayPage.ts`: a title, a text, an optional list, an optional read-only text area, buttons.
- Modify: `packages/game/src/scenes/OptionsScene.ts` (a Google Drive block under the progress row; Import and Erase behind the overwrite page when connected)
- Modify: `packages/game/src/scenes/MenuScene.ts` (the bottom-right entry)
- Test: `packages/game/e2e/cloud.spec.ts`

**Interfaces:**
- Consumes: `cloud` (Task 6), `CloudSync` API (Task 5), `replayText` (`replayText.ts`).
- Produces: `showChoicePage(opts: { id: string; title: string; text: string; items?: string[]; copyText?: string; buttons: { label: string; press(): void }[] }): void`.
  - Options block: `cloudTitle: <status>` (`cloudSynced` with `HH:MM` of `lastSyncAt`), the email under it when connected; buttons `cloudConnect` (not connected), `cloudDisconnect` + `cloudDelete` (connected, Delete asks twice with `TwoPress` like Erase), status `needsClick` → the connect button reconnects (`cloud.reconnect()`).
  - Erase / Import when `cloud.status !== 'off'`: after the existing "Sure?", the overwrite page with `cloudContinue` (Erase or Import as today, then `cloud.pushReset()`), `cloudDisconnectFirst` (`await cloud.disconnect()`, then the action as today), `cloudCancel`.
  - Conflicts (`confirmConflicts`): the page lists the levels by name; `cloudExportReplays` fills `copyText` with, per conflict, `# <levelId>` then `replayText(local)`, separated by a blank line, and copies it to the clipboard; `cloudContinue` → true, `cloudCancel` → false.
  - Menu: release bottom-right, preview left of 📜 on the same row, size 11 like Credits: `menuCloudConnect` → `cloud.connect()`; `menuCloudOk` (dim) → Options; `menuCloudReconnect` (accent) → `cloud.reconnect()`; absent when `cloud` is null; in the keyboard focus list; redrawn on `cloud.onChange`.

- [ ] **Step 1: Write the failing e2e tests** in `cloud.spec.ts`. The web server gets `VITE_GOOGLE_CLIENT_ID=e2e` and `VITE_TOKEN_WORKER_URL=http://localhost:5199/__token` in `playwright.config.ts`; each test routes `accounts.google.com/gsi/client` to a fake `google.accounts.oauth2` (code client calls back `{code:'c'}` at once; token client gives `{access_token:'t', expires_in:3599}`), `**/__token/**` to fixed tokens, and `www.googleapis.com/**` to an in-memory Drive file:
  - `title screen: Connect Drive connects, then shows ☁ ✓`.
  - `first connection with a conflicting replay lists the level and keeps the Drive's after Continue`.
  - `Cancel on the conflict page leaves the device disconnected and the save unchanged`.
  - `a finished level reaches the Drive file`.
  - `Erase while connected: Continue empties the Drive file's levels and sets resetAt`.
  - `Erase while connected: Disconnect first leaves the Drive file as it was`.
  - `Options shows the account email and Disconnect`.
- [ ] **Step 2: Run** `npm run e2e -w @puzzlecave/game -- cloud.spec.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `choicePage.ts`, the Options and Menu changes.
- [ ] **Step 4: Run** the same command — Expected: PASS. Show the user the title screen, Options block, overwrite and conflict pages (screenshots from the dev server) and wait for their OK before the full suites.
- [ ] **Step 5: Commit** — `Cloud save: Options block, title screen entry, overwrite and conflict pages`.

### Task 8: Publishing

**Files:**
- Create: `packages/game/public/privacy.html` — what is stored (the save in the Drive's hidden app folder; the refresh token and email in this browser), what is never read (the rest of the Drive), how to remove it (Options › Delete my Drive save; Google account › Security › Third-party apps), in English and French.
- Modify: `.github/workflows/pages.yml` — the build step's `env`: `VITE_GOOGLE_CLIENT_ID: ${{ vars.GOOGLE_CLIENT_ID }}`, `VITE_TOKEN_WORKER_URL: ${{ vars.TOKEN_WORKER_URL }}`.
- Modify: `packages/game/vite.config.ts` only if a check shows Workbox serving or caching `googleapis.com`, `accounts.google.com` or the Worker (cross-origin requests are not precached; verify with the built `sw.js`).
- Modify: `DEVELOPMENT.md` (Google Cloud setup, GitHub variables, removing the spike).

- [ ] **Step 1: Build** `VITE_GOOGLE_CLIENT_ID=x VITE_TOKEN_WORKER_URL=https://w npm run build` — Expected: success; `grep -c googleapis packages/game/dist/sw.js` → `0`; `dist/privacy.html` present.
- [ ] **Step 2: User steps (listed in DEVELOPMENT.md, done with the user):** deploy the Worker and set its secret; add `https://skerdudou.github.io` to the OAuth client's origins and remove the spike's; consent screen home page and privacy page URLs; GitHub repository variables `GOOGLE_CLIENT_ID`, `TOKEN_WORKER_URL`; delete the spike (`npx wrangler delete` in its folder).
- [ ] **Step 3: Commit** — `Cloud save: privacy page, build variables, setup notes`.

