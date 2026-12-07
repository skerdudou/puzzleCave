// The routes of a player's ranking identity (design: docs/superpowers/specs/2026-12-07-ranking-id-design.md):
// POST /rename signs all of the player's entries anew, POST /forget-ranking deletes them, POST
// /adopt-ranking moves them to another id (two devices joined by the cloud save). Each takes the
// ranking id itself and works on its owner, the id's SHA-256.
import { isTrigramAllowed } from '@puzzlecave/core';
import { ownerOf, RANKING_ID_RE } from './owner';
import type { RecordStore } from './store';
import { ANONYMOUS } from './submit';

/** A route's answer and its HTTP status. */
export interface RouteAnswer {
  status: number;
  body: { ok: true; count?: number } | { ok: false; reason: 'bad-request' | 'bad-trigram' };
}

const BAD_REQUEST: RouteAnswer = { status: 400, body: { ok: false, reason: 'bad-request' } };

const isId = (v: unknown): v is string => typeof v === 'string' && RANKING_ID_RE.test(v);

/** The body's fields, or an empty record when it is no object. */
const fields = (input: unknown): Record<string, unknown> =>
  typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};

/** POST /rename `{id, by}`: `by` is ANONYMOUS or an allowed trigram; answers how many entries. */
export async function renameRanking(input: unknown, store: RecordStore): Promise<RouteAnswer> {
  const { id, by } = fields(input);
  if (!isId(id) || typeof by !== 'string') return BAD_REQUEST;
  if (by !== ANONYMOUS && !isTrigramAllowed(by))
    return { status: 400, body: { ok: false, reason: 'bad-trigram' } };
  const count = await store.rename(await ownerOf(id), by);
  return { status: 200, body: { ok: true, count } };
}

/** POST /forget-ranking `{id}`: the player leaves the ranking, their entries deleted. */
export async function forgetRanking(input: unknown, store: RecordStore): Promise<RouteAnswer> {
  const { id } = fields(input);
  if (!isId(id)) return BAD_REQUEST;
  await store.forget(await ownerOf(id));
  return { status: 200, body: { ok: true } };
}

/**
 * POST /adopt-ranking `{from, to}`: the entries of `from` become `to`'s, the better of the two kept
 * on a level where both have one. Two different ids only.
 */
export async function adoptRanking(input: unknown, store: RecordStore): Promise<RouteAnswer> {
  const { from, to } = fields(input);
  if (!isId(from) || !isId(to) || from === to) return BAD_REQUEST;
  await store.adopt(await ownerOf(from), await ownerOf(to));
  return { status: 200, body: { ok: true } };
}
