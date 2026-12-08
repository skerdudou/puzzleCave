import { expect, test } from 'vitest';
import type { KV } from '../save';
import { GoogleAuth, NeedsClick, type Gis } from './googleAuth';
import { RemoteError } from './remote';

const WORKER = 'https://token.example';
const mem = (): KV & { data: Record<string, string> } => {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
};

/** A fake GIS: the code client calls back with a code, the token client with a token. */
function fakeGis() {
  const seen: { hint?: string; prompt?: string; scope?: string }[] = [];
  const gis: Gis = {
    initCodeClient: (cfg) => ({
      requestCode: () => {
        seen.push({ scope: cfg.scope });
        cfg.callback({ code: 'c0de' });
      },
    }),
    initTokenClient: (cfg) => ({
      requestAccessToken: (o) => {
        seen.push({ hint: o?.hint, prompt: o?.prompt });
        cfg.callback({ access_token: 'tap', expires_in: 3599 });
      },
    }),
  };
  return { gis, seen };
}

/** A fake network: the Worker and Drive's about. `refresh` answers the Worker's /refresh. */
const GRANTED = 'https://www.googleapis.com/auth/drive.appdata';
function fakeNet(
  refresh: () => Response = () => Response.json({ access_token: 'at2', expires_in: 3599 }),
  exchange: Record<string, unknown> = {
    access_token: 'at1',
    expires_in: 3599,
    refresh_token: 'rt',
    scope: GRANTED,
  },
) {
  const calls: string[] = [];
  /** the revoke requests' methods (the token is in the URL, in calls) */
  const revokes: string[] = [];
  const fetchFn = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith('https://oauth2.googleapis.com/revoke?')) {
      revokes.push(init.method ?? 'GET');
      if (revokeOffline) throw new TypeError('offline');
      return new Response('{}');
    }
    if (url === `${WORKER}/exchange`) {
      expect(JSON.parse(String(init.body))).toEqual({ code: 'c0de' });
      return Response.json(exchange);
    }
    if (url === `${WORKER}/refresh`) {
      expect(JSON.parse(String(init.body))).toEqual({ refresh_token: 'rt' });
      return refresh();
    }
    if (url.startsWith('https://www.googleapis.com/drive/v3/about'))
      return Response.json({ user: { emailAddress: 'me@example.com' } });
    throw new Error(`unexpected ${url}`);
  };
  let revokeOffline = false;
  return {
    calls,
    revokes,
    fetchFn: fetchFn as typeof fetch,
    offlineRevoke: () => void (revokeOffline = true),
  };
}

function make(net = fakeNet(), storage = mem(), gis = fakeGis()) {
  const clock = { t: 1_000_000 };
  const auth = new GoogleAuth({
    clientId: 'cid',
    workerUrl: WORKER,
    storage,
    key: 'cloud',
    loadGis: async () => gis.gis,
    fetchFn: net.fetchFn,
    now: () => clock.t,
  });
  return { auth, clock, storage, net, gis };
}

test('connect stores the tokens and the email', async () => {
  const { auth, storage, gis } = make();
  expect(auth.connected).toBe(false);
  await auth.connect();
  expect(auth.connected).toBe(true);
  expect(auth.email).toBe('me@example.com');
  expect(gis.seen[0]!.scope).toBe('https://www.googleapis.com/auth/drive.appdata');
  expect(JSON.parse(storage.data.cloud!)).toMatchObject({
    refreshToken: 'rt',
    email: 'me@example.com',
  });
  expect(await auth.token()).toBe('at1');
});

test('the code client asks the Drive scope only', async () => {
  const { auth, gis } = make();
  await auth.connect();
  expect(gis.seen[0]!.scope).toBe('https://www.googleapis.com/auth/drive.appdata');
});

test("the account address comes from Drive's about", async () => {
  const net = fakeNet();
  const { auth } = make(net);
  await auth.connect();
  expect(auth.email).toBe('me@example.com');
  expect(net.calls).toContain(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',
  );
});

test('an about failure leaves the address empty and still connects', async () => {
  const net = fakeNet();
  const base = net.fetchFn;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('/drive/v3/about')) throw new Error('boom');
    return base(input, init);
  }) as typeof fetch;
  const { auth } = make({ ...net, fetchFn });
  await auth.connect();
  expect(auth.connected).toBe(true);
  expect(auth.email).toBeNull();
});

test('token reuses a token with more than 60 s left', async () => {
  const { auth, clock, net } = make();
  await auth.connect();
  clock.t += 3599_000 - 61_000;
  expect(await auth.token()).toBe('at1');
  expect(net.calls.filter((c) => c.endsWith('/refresh'))).toHaveLength(0);
});

test('token refreshes through the Worker near expiry, or when asked fresh', async () => {
  const { auth, clock, net } = make();
  await auth.connect();
  clock.t += 3599_000 - 59_000;
  expect(await auth.token()).toBe('at2');
  expect(await auth.token(true)).toBe('at2');
  expect(net.calls.filter((c) => c.endsWith('/refresh'))).toHaveLength(2);
});

test('invalid_grant disconnects and throws NeedsClick', async () => {
  const { auth } = make(fakeNet(() => Response.json({ error: 'invalid_grant' }, { status: 400 })));
  await auth.connect();
  await expect(auth.token(true)).rejects.toBeInstanceOf(NeedsClick);
  expect(auth.connected).toBe(false);
});

test('invalid_grant remembers the access was lost, until connected again or disconnected', async () => {
  const revoked = () => fakeNet(() => Response.json({ error: 'invalid_grant' }, { status: 400 }));
  const { auth, storage } = make(revoked());
  expect(auth.accessLost).toBe(false);
  await auth.connect();
  await auth.token(true).catch(() => {});
  expect(auth.accessLost).toBe(true);
  expect(auth.email).toBe('me@example.com');
  // no token kept, the mark survives a reload
  expect(storage.data.cloud).not.toContain('rt');
  const again = make(revoked(), storage).auth;
  expect(again.connected).toBe(false);
  expect(again.accessLost).toBe(true);
  await again.connect();
  expect(again.accessLost).toBe(false);
  expect(again.connected).toBe(true);
  await again.token(true).catch(() => {});
  await again.disconnect();
  expect(again.accessLost).toBe(false);
});

test('no network: RemoteError offline, the connection kept', async () => {
  const { auth } = make(
    fakeNet(() => {
      throw new TypeError('Failed to fetch');
    }),
  );
  await auth.connect();
  const err = await auth.token(true).catch((e) => e);
  expect(err).toBeInstanceOf(RemoteError);
  expect(err.kind).toBe('offline');
  expect(auth.connected).toBe(true);
});

test('a Worker that fails (500) throws NeedsClick and keeps the connection', async () => {
  const { auth } = make(fakeNet(() => Response.json({ error: 'boom' }, { status: 500 })));
  await auth.connect();
  await expect(auth.token(true)).rejects.toBeInstanceOf(NeedsClick);
  expect(auth.connected).toBe(true);
});

test('connect fails when the Drive permission was unticked', async () => {
  const { auth, net } = make(
    fakeNet(undefined, {
      access_token: 'at1',
      expires_in: 3599,
      refresh_token: 'rt',
      scope: 'openid email',
    }),
  );
  await expect(auth.connect()).rejects.toThrow('scope');
  expect(auth.connected).toBe(false);
  // the tokens dropped, not revoked (that would end the grant on the account's other devices)
  expect(net.calls.some((c) => c.includes('revoke'))).toBe(false);
});

test('an exchange without a refresh token connects; renewal then needs a tap', async () => {
  const { auth, clock } = make(
    fakeNet(undefined, { access_token: 'at1', expires_in: 3599, scope: GRANTED }),
  );
  await auth.connect();
  expect(auth.connected).toBe(true);
  expect(await auth.token()).toBe('at1');
  clock.t += 3600_000;
  await expect(auth.token()).rejects.toBeInstanceOf(NeedsClick);
  expect(auth.connected).toBe(true);
  await auth.renewOnTap();
  expect(await auth.token()).toBe('tap');
});

test('connect leaves a first sync pending until it is marked done, across instances', async () => {
  const { auth, storage } = make();
  await auth.connect();
  expect(auth.firstSyncPending).toBe(true);
  expect(make(fakeNet(), storage).auth.firstSyncPending).toBe(true);
  auth.markFirstSynced();
  expect(auth.firstSyncPending).toBe(false);
  expect(make(fakeNet(), storage).auth.firstSyncPending).toBe(false);
});

test('renewOnTap asks a token with the account as hint', async () => {
  const { auth, gis } = make();
  await auth.connect();
  await auth.renewOnTap();
  expect(gis.seen.at(-1)).toEqual({ hint: 'me@example.com', prompt: '' });
  expect(await auth.token()).toBe('tap');
});

test('disconnect forgets this device only, without a revoke', async () => {
  const { auth, net, storage } = make();
  await auth.connect();
  const calls = net.calls.length;
  await auth.disconnect();
  expect(auth.connected).toBe(false);
  expect(auth.email).toBeNull();
  // a revoke would end the grant for the whole account: the other devices would lose their access
  expect(net.calls.length).toBe(calls);
  expect(storage.data.cloud).toBe('');
  await expect(auth.token()).rejects.toBeInstanceOf(NeedsClick);
});

test('revoke posts the refresh token and forgets', async () => {
  const { auth, net, storage } = make();
  await auth.connect();
  await auth.revoke();
  expect(net.calls.at(-1)).toBe('https://oauth2.googleapis.com/revoke?token=rt');
  expect(net.revokes).toEqual(['POST']);
  expect(auth.connected).toBe(false);
  expect(auth.accessLost).toBe(false);
  expect(auth.email).toBeNull();
  expect(storage.data.cloud).toBe('');
});

test('revoke offline still forgets the tokens', async () => {
  const { auth, net, storage } = make();
  await auth.connect();
  net.offlineRevoke();
  await auth.revoke();
  expect(net.revokes).toHaveLength(1);
  expect(auth.connected).toBe(false);
  expect(storage.data.cloud).toBe('');
});

test('connected survives a new instance on the same storage', async () => {
  const first = make();
  await first.auth.connect();
  const second = make(fakeNet(), first.storage);
  expect(second.auth.connected).toBe(true);
  expect(second.auth.email).toBe('me@example.com');
});
