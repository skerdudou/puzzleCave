/**
 * The token Worker of the cloud save (docs/superpowers/specs/2026-12-05-drive-cloud-save-design.md
 * › Token renewal): it adds the Google client secret, which must stay off the game's page, to
 * Google's token calls. It stores nothing and logs no token.
 *
 * - POST /exchange {code}           → {access_token, expires_in, refresh_token}
 * - POST /refresh  {refresh_token}  → {access_token, expires_in}
 *
 * Only the origins in ALLOWED_ORIGINS are answered.
 */
export interface Env {
  GOOGLE_CLIENT_ID: string;
  /** a Worker secret (wrangler secret put GOOGLE_CLIENT_SECRET), never in the repository */
  GOOGLE_CLIENT_SECRET: string;
  /** the origins allowed, comma-separated */
  ALLOWED_ORIGINS: string;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function allowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  return env.ALLOWED_ORIGINS.split(',')
    .map((o) => o.trim())
    .includes(origin)
    ? origin
    : null;
}

const json = (body: unknown, status: number, origin: string) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
    },
  });

/** Google's token endpoint, with the client's id and secret; only the tokens go back. */
async function token(
  params: Record<string, string>,
  env: Env,
  origin: string,
  fetchFn: typeof fetch,
): Promise<Response> {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...params,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
    }).toString(),
  });
  const g = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof g.access_token !== 'string')
    return json({ error: typeof g.error === 'string' ? g.error : 'token_failed' }, 400, origin);
  const out: Record<string, unknown> = { access_token: g.access_token, expires_in: g.expires_in };
  if (typeof g.refresh_token === 'string') out.refresh_token = g.refresh_token;
  // what the player granted (they may untick the Drive's access on Google's page)
  if (typeof g.scope === 'string') out.scope = g.scope;
  return json(out, 200, origin);
}

export async function handle(
  request: Request,
  env: Env,
  fetchFn: typeof fetch = fetch,
): Promise<Response> {
  const origin = allowedOrigin(request, env);
  if (!origin) return new Response('forbidden', { status: 403 });
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      },
    });
  const path = new URL(request.url).pathname;
  if (request.method !== 'POST' || (path !== '/exchange' && path !== '/refresh'))
    return json({ error: 'not_found' }, 404, origin);
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  if (path === '/exchange') {
    if (typeof body.code !== 'string') return json({ error: 'missing_code' }, 400, origin);
    return token(
      { code: body.code, grant_type: 'authorization_code', redirect_uri: 'postmessage' },
      env,
      origin,
      fetchFn,
    );
  }
  if (typeof body.refresh_token !== 'string')
    return json({ error: 'missing_refresh_token' }, 400, origin);
  return token(
    { refresh_token: body.refresh_token, grant_type: 'refresh_token' },
    env,
    origin,
    fetchFn,
  );
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
};
