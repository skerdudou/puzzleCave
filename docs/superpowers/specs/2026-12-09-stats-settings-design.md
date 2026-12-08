# Stats page histograms, settings statistics, Drive hint, small fixes: design

Date: 2026-12-09. Status: agreed with the user point by point (short design). Builds on `2026-12-06-analytics-design.md` and `2026-12-08-stats-in-save-design.md`.

## Intent

The owner reads the preview's Stats page to tune the game; it will matter most once the game is published on portals (Armor Games…). He wants to see how launches and play time are spread, how players set the game up, and later which platform they play on; and three small things in the game.

## Decisions (user)

1. **Histograms of launches and play time** on the Stats page: a 📊 button next to each of the two medians opens the same chart dialog as the levels. Buckets over the players active in 30 days:
   - launches: 1, 2, 3–5, 6–10, 11–20, 21–50, 51+;
   - play time: < 5 min, 5–15 min, 15–30 min, 30 min–1 h, 1–2 h, 2–5 h, 5 h+.
2. **Bug: on mobile, a long press on a chart bar starts the text selection and closes the tooltip.** Fix: no text selection nor context menu on the charts; a tap (pointerdown) shows the bar's tooltip, a tap elsewhere hides it; hover keeps working on desktop.
3. **Drive merge hint**: one line under the Drive buttons of the Welcome (step 1) and of Options' Drive section: fr "Rien n'est perdu : en cas de conflit, on garde le meilleur de chaque niveau." (5 languages). No popup, no extra confirmation.
4. **The menu's cloud icon when connected** opens Options already scrolled to the Drive section (Options' existing `init({ scroll, focus })`).
5. **Settings statistics**: every stats send carries the device's settings and the platform; the Worker keeps the latest per player (last sender wins: the ranking choice lives in the save, the device settings are expected to match across a player's devices). The Stats page shows, compactly, the share of each value over the players active in 30 days for: language, repeat rate, Drive connected (yes/no), ranking choice (initials / anonymous / not taking part / not answered — never the initials themselves). Every other setting and the platform go in a "Détails" dialog.

## Design

### Client (packages/game)
- `Totals` gains `settings: { lang: string; repeatRate: number; cloud: boolean; ranking: 'initials' | 'anonymous' | 'off' | 'none'; music: boolean; musicVolume: number; sfx: boolean; sfxVolume: number; vibration: boolean; touchControl: string; dragMode: string; dragStep: number; torchlight: boolean; dust: boolean; vignette: boolean; smoothing: boolean; floatingBlocks: boolean }` and `platform: string`.
  - `lang`: the effective UI language (the setting, else the detected one).
  - `cloud`: the device is connected to Drive (cloud?.connected).
  - `ranking`: `save.ranking?.choice ?? 'none'`.
  - `platform`: build-time `VITE_PLATFORM`, default `'web'`; the Pages workflow sets nothing for now (`'web'` = GitHub Pages). Documented in DEVELOPMENT.md for a later portal build.
- The ack fingerprint covers `settings` and `platform`, so a settings change alone triggers a send at the next send point (no extra send timing).

### Worker (packages/records)
- Migration `0005_stats_settings.sql`: `ALTER TABLE players ADD COLUMN settings TEXT; ALTER TABLE players ADD COLUMN platform TEXT;`.
- `parseTotals` validates `settings` (known keys only, unknown keys dropped, strings ≤ 16 chars from small enums where the game has them, numbers non-negative integers ≤ 1000, booleans) and `platform` (≤ 16 chars, `[a-z0-9-]`); missing → accepted (older clients), stored null.
- `apply` stores them on the player row (replace, under the same stamp rule).
- `GET /stats` aggregates gain: `launchesHist` and `playHist` (counts per bucket above, active 30 days) and `settings: Record<key, Record<value, count>>` over active 30 days (values as strings; `platform` included as a key). Computed in SQL with `json_extract` per key, or in the Worker from one scan of active rows (the builder picks; the row count stays small and the result is cached 10 minutes).

### Stats page (packages/game/src/statsPage)
- The two medians get a 📊 button each → the chart dialog with the histogram.
- A compact "Réglages" block: four rows (Langue, Répétition, Drive, Classement), each a single stacked bar or a short list of value shares; a "Détails" button opens a dialog listing every other setting and the platform the same way.
- The tooltip fix (decision 2) applies to every chart.

### Privacy page (EN + FR)
The statistics section lists the settings and the platform among what is sent (never the initials; the ranking choice only).

## Non-goals
- No per-player view, no history of settings, no platform build yet (only the field).

## Left to the builder
Exact layout of the settings block, how shares are drawn, the SQL, tests in the existing styles (statsStore with sqliteD1, compute/charts tests, an e2e for the menu icon focus and the Drive hint fitting 320×568).
