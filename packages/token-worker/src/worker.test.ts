import { expect, test } from 'vitest';
import { handle, type Env } from './worker';

const ORIGIN = 'https://skerdudou.github.io';
const env: Env = {
  GOOGLE_CLIENT_ID: 'cid',
  GOOGLE_CLIENT_SECRET: 'secret',
  ALLOWED_ORIGINS: `${ORIGIN},http://localhost:5199`,
};

/** A fake fetch to Google's token endpoint: records the form, answers `reply`. */
function google(reply: Record<string, unknown>, status = 200) {
  const calls: { url: string; form: URLSearchParams }[] = [];
  const fetchFn = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), form: new URLSearchParams(String(init?.body)) });
    return new Response(JSON.stringify(reply), { status });
  };
  return { calls, fetchFn: fetchFn as typeof fetch };
}

const post = (path: string, body: unknown, origin: string | null = ORIGIN) =>
  new Request(`https://worker.example${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify(body),
  });

test('exchange sends the code, the client id and secret, redirect_uri postmessage', async () => {
  const g = google({
    access_token: 'at',
    expires_in: 3599,
    refresh_token: 'rt',
    id_token: 'not passed on',
    scope: 'x',
  });
  const res = await handle(post('/exchange', { code: 'c0de' }), env, g.fetchFn);
  expect(res.status).toBe(200);
  expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  // the scope granted goes back: the player may have unticked the Drive's on Google's page
  expect(await res.json()).toEqual({
    access_token: 'at',
    expires_in: 3599,
    refresh_token: 'rt',
    scope: 'x',
  });
  expect(g.calls).toHaveLength(1);
  expect(g.calls[0]!.url).toBe('https://oauth2.googleapis.com/token');
  expect(Object.fromEntries(g.calls[0]!.form)).toEqual({
    code: 'c0de',
    client_id: 'cid',
    client_secret: 'secret',
    grant_type: 'authorization_code',
    redirect_uri: 'postmessage',
  });
});

test('refresh sends grant_type refresh_token', async () => {
  const g = google({ access_token: 'at2', expires_in: 3599 });
  const res = await handle(post('/refresh', { refresh_token: 'rt' }), env, g.fetchFn);
  expect(await res.json()).toEqual({ access_token: 'at2', expires_in: 3599 });
  expect(Object.fromEntries(g.calls[0]!.form)).toEqual({
    refresh_token: 'rt',
    client_id: 'cid',
    client_secret: 'secret',
    grant_type: 'refresh_token',
  });
});

test('refuses another origin (403) and a missing origin (403)', async () => {
  const g = google({ access_token: 'at' });
  expect((await handle(post('/refresh', {}, 'https://evil.example'), env, g.fetchFn)).status).toBe(
    403,
  );
  expect((await handle(post('/refresh', {}, null), env, g.fetchFn)).status).toBe(403);
  expect(g.calls).toHaveLength(0);
});

test('answers the preflight of an allowed origin', async () => {
  const req = new Request('https://worker.example/refresh', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5199' },
  });
  const res = await handle(req, env, google({}).fetchFn);
  expect(res.status).toBe(204);
  expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5199');
  expect(res.headers.get('Access-Control-Allow-Methods')).toBe('POST');
  expect(res.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');
});

test('passes invalid_grant through as 400 {error:"invalid_grant"}', async () => {
  const g = google({ error: 'invalid_grant', error_description: 'Token has been revoked.' }, 400);
  const res = await handle(post('/refresh', { refresh_token: 'old' }), env, g.fetchFn);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: 'invalid_grant' });
});

test('another path is 404, a missing field 400', async () => {
  const g = google({});
  expect((await handle(post('/other', {}), env, g.fetchFn)).status).toBe(404);
  expect((await handle(post('/exchange', {}), env, g.fetchFn)).status).toBe(400);
  expect(g.calls).toHaveLength(0);
});
