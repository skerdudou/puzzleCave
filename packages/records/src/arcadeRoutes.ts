// The arcade routes: GET /arcade/board gives the top 100, POST /arcade/submit takes a run's text
// and ranks it. Every run is played again with the core's deterministic engine: the score is the
// replay's ticks, never what the client claims.
import { arcade, isTrigramAllowed } from '@puzzlecave/core';
import { ARCADE_TOP, type ArcadeRow, type ArcadeStore } from './arcadeStore';
import { ownerOf, RANKING_ID_RE } from './owner';
import { ANONYMOUS } from './submit';

export type ArcadeReason =
  | 'bad-request'
  | 'origin'
  | 'bad-run'
  | 'too-long'
  | 'seed-taken'
  | 'not-ranked'
  | 'no-ranking'
  | 'server';

/** A route's answer and its HTTP status. */
export interface ArcadeAnswer {
  status: number;
  body: { ok: true; rank: number; ticks: number; at: number } | { ok: false; reason: ArcadeReason };
}

const refused = (reason: ArcadeReason, status = 200): ArcadeAnswer => ({
  status,
  body: { ok: false, reason },
});

/** GET /arcade/board: the rows, best first, without owner, seed or run. */
export async function arcadeBoard(
  store: ArcadeStore,
): Promise<{ rows: { by: string; ticks: number; at: number }[] }> {
  return { rows: (await store.board()).map(({ by, ticks, at }) => ({ by, ticks, at })) };
}

/** Whether a run scoring `ticks` at `at` ranks before `row`. */
const before = (ticks: number, at: number, row: ArcadeRow) =>
  ticks > row.ticks || (ticks === row.ticks && at < row.at);

/**
 * POST /arcade/submit `{run, id?, by?}`: `run` is formatArcadeRun's text, `by` ANONYMOUS (the
 * default) or an allowed trigram. A run sent without an id is never ranked.
 */
export async function submitArcade(
  input: unknown,
  store: ArcadeStore,
  now: number,
): Promise<ArcadeAnswer> {
  const f = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const { run: text, id, by = ANONYMOUS } = f;
  if (typeof text !== 'string') return refused('bad-request', 400);
  if (id !== undefined && (typeof id !== 'string' || !RANKING_ID_RE.test(id)))
    return refused('bad-request', 400);
  if (typeof by !== 'string' || (by !== ANONYMOUS && !isTrigramAllowed(by)))
    return refused('bad-request', 400);
  const parsed = arcade.parseArcadeRun(text);
  if (!parsed) return refused('bad-run');
  if (parsed.end > arcade.MAX_RUN_TICKS) return refused('too-long');
  if (id === undefined) return refused('no-ranking');
  // the run is played again: a refused move, or a player not dead by the end, is no run
  const played = arcade.replayArcade(parsed.seed, parsed.moves, parsed.end);
  if (!played || played.status !== 'dead') return refused('bad-run');
  const ticks = played.tick;
  const owner = await ownerOf(id);
  const rows = await store.board();
  const own = rows.find((r) => r.owner === owner);
  if (rows.some((r) => r.owner !== owner && r.seed === played.seed)) return refused('seed-taken');
  // one place per player: only a better run replaces theirs (an equal one is the earlier's)
  if (own && ticks <= own.ticks) return refused('not-ranked');
  const others = rows.filter((r) => r.owner !== owner);
  if (others.length >= ARCADE_TOP && !before(ticks, now, others[ARCADE_TOP - 1]!))
    return refused('not-ranked');
  await store.put({
    owner,
    seed: played.seed,
    by,
    ticks,
    at: now,
    run: arcade.formatArcadeRun(played),
  });
  // the board as it is now (others may have written meanwhile)
  const rank = (await store.board()).findIndex((r) => r.owner === owner) + 1;
  if (rank === 0) return refused('not-ranked');
  return { status: 200, body: { ok: true, rank, ticks, at: now } };
}
