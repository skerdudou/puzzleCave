# Play time by device form (touch / desktop): design

Date: 2026-12-15. Status: agreed with the user (short design). Builds on `2026-12-08-stats-in-save-design.md` and `2026-12-09-stats-settings-design.md`.

## Intent

The owner wants to know whether the game is played on touch screens or on desktops, to decide where to put the effort (touch controls, mobile layout…). The play time per device form is enough: no attempts, medals or arcade split.

## Decisions (user)

1. **Per device, summed in the save:** each device of a save says its own form; the totals sent carry the sum of the play time of the touch devices and the sum of the desktop ones. No device id nor per-device detail leaves the game.
2. **Stats page, main block:** one more line in the counts: the share of the play time, e.g. "62 % tactile · 38 % desktop" (players active in 30 days).
3. **The "Temps de jeu" histogram:** each bar in two colours, touch and desktop (plus a grey "inconnu" while old data remains). Each player is counted in the form where they played the most.

## Approaches

- **Sums in the totals (chosen):** fits the "totals replace the stored ones" model; two integers per send.
- Counting on the Worker at each send: breaks that model (a resend would count twice). Rejected.
- Sending each compartment: leaks per-device detail for nothing. Rejected.
- Splitting each player across the bar by their ratio: the tooltip would say "3,4 joueurs". Rejected for the majority form.

## Design

### Client (packages/game)
- `DeviceCounts` gains `form?: 'touch' | 'desktop'`, written by the device itself at each launch from `matchMedia('(pointer: coarse)')` (tablets count as touch; a touch-screen laptop, mouse first, counts as desktop). Sanitised (other values dropped), carried by the compartment merge like its other fields.
- `Totals` gains `forms: { touch: number; desktop: number }` (ms): the sum of `playMs` over the save's compartments of each form, orphans included. A compartment without a form counts in neither (the "unknown" part is `playMs − touch − desktop`).
- The ack fingerprint covers `forms` (it changes with the play time anyway).
- `privacy.html` (every language it has): one line, "the device type (touch or not), for the play time".

### Worker (packages/records)
- Migration `0009_stats_forms.sql`: `players` gains `touch_ms INTEGER` and `desktop_ms INTEGER` (null for older clients); empties `stats_cache`.
- `parseTotals`: `forms` optional (older clients); both safe non-negative integers, `touch + desktop ≤ playMs`, else the body is refused like other bad totals.
- `apply` stores them (`COALESCE` with the stored values, like `settings`).
- `GET /stats` aggregates gain, over the players active in 30 days:
  - `playHistForms: { touch: number[]; desktop: number[]; unknown: number[] }`, the same 7 buckets as `playHist` (which stays, for older pages): a player is touch when `touch_ms > desktop_ms`, desktop when `desktop_ms > touch_ms`, unknown when both are null or 0; a tie of non-zero values counts as touch (builder's call);
  - `formsMs: { touch: number; desktop: number }`, the sums.

### Stats page (packages/game/src/statsPage)
- Counts block: a line "62 % tactile · 38 % desktop" under the play-time median, from `formsMs` (hidden when both are 0 or absent).
- The play-time chart: stacked bars (touch, desktop, unknown in grey) with a legend and a tooltip per segment ("5–15 min, tactile : 12 joueurs"); the chart engine learns stacked bars for this chart only. Without `playHistForms` (an older Worker), the single-colour chart as today.

## Non-goals
- Attempts, medals, arcade per form; other charts.
- Telling phones from tablets; the user agent.

## Going live
A D1 migration and a Worker deploy (then the game release), proposed to the user, never done unasked.
