import type { KV } from '../save';
import { REQUEST_TIMEOUT_MS } from './driveRemote';
import { RemoteError, type TokenSource } from './remote';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
/** What the game asks the player's Google account: the Drive's hidden folder, nothing else. */
export const SCOPES = DRIVE_SCOPE;
/** The account's address, read from Drive (no extra scope: Google's page has no checkbox to untick). */
const ABOUT = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)';
/** Ends the grant at Google (Options › Delete my Drive save only). */
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
/** an access token with less than this left is renewed first */
const MARGIN_MS = 60_000;

/** Nothing silent works: the player must tap (reconnect) before the sync goes on. */
export class NeedsClick extends Error {
  constructor(message = 'needs a click') {
    super(message);
    this.name = 'NeedsClick';
  }
}

/** Google's consent page was left with the Drive's access unticked: nothing could sync. */
export class ScopeMissing extends Error {
  constructor() {
    super('scope');
    this.name = 'ScopeMissing';
  }
}

/** The part of Google Identity Services (`google.accounts.oauth2`) the game uses. */
export interface Gis {
  initCodeClient(cfg: {
    client_id: string;
    scope: string;
    ux_mode: 'popup';
    callback(r: { code?: string; error?: string }): void;
    error_callback?(e: { type: string }): void;
  }): { requestCode(): void };
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    callback(r: { access_token?: string; expires_in?: number; error?: string }): void;
    error_callback?(e: { type: string }): void;
  }): { requestAccessToken(o?: { prompt?: string; hint?: string }): void };
}

/** Loads the GIS script once (on the first connection or renewal), resolves with its oauth2. */
let gisPromise: Promise<Gis> | undefined;
export function loadGisScript(): Promise<Gis> {
  type WithGoogle = { google?: { accounts: { oauth2: Gis } } };
  gisPromise ??= new Promise<Gis>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => {
      const g = (globalThis as WithGoogle).google;
      if (g) resolve(g.accounts.oauth2);
      else reject(new Error('gis'));
    };
    s.onerror = () => {
      gisPromise = undefined;
      reject(new Error('gis'));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

interface Stored {
  /**
   * null when Google gave none (it may give one only on an account's first grant): the access is
   * then renewed on a tap (renewOnTap)
   */
  refreshToken: string | null;
  accessToken?: string;
  /** when the access token expires (ms since 1970) */
  expiresAt?: number;
  email: string | null;
  /**
   * connected, its first sync (merge with the Drive's replays winning, conflicts asked) not done
   * yet: kept so that one interrupted (reload, network) is not run as a plain sync
   */
  firstSync: boolean;
}

export interface GoogleAuthConfig {
  clientId: string;
  /** the token Worker's URL (packages/token-worker), no trailing slash */
  workerUrl: string;
  storage: KV | null;
  /** where this device keeps the connection (SaveKeys.cloud) */
  key: string;
  loadGis?: () => Promise<Gis>;
  fetchFn?: typeof fetch;
  now?: () => number;
}

/**
 * The player's Google connection (docs/superpowers/specs/2026-12-05-drive-cloud-save-design.md ›
 * Token renewal): connects once through GIS's code model and the token Worker, which hands back a
 * refresh token kept on this device; renews the access token through the Worker, without a popup;
 * falls back to GIS's token model on a tap when the Worker cannot.
 */
export class GoogleAuth {
  private stored: Stored | null = null;
  /**
   * Google refused the renewal (access revoked or expired there): the device is disconnected, no
   * token kept, but it remembers it, to say "reconnection needed" rather than "not connected"
   */
  private lost: { email: string | null } | null = null;
  private readonly loadGis: () => Promise<Gis>;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly cfg: GoogleAuthConfig) {
    this.loadGis = cfg.loadGis ?? loadGisScript;
    this.fetchFn = cfg.fetchFn ?? ((...a) => fetch(...a));
    this.now = cfg.now ?? Date.now;
    this.read();
  }

  get connected(): boolean {
    return this.stored !== null;
  }
  /** not connected because Google refused the access (not by the player's choice) */
  get accessLost(): boolean {
    return this.lost !== null;
  }
  get email(): string | null {
    return this.stored?.email ?? this.lost?.email ?? null;
  }
  /** connected, and the first sync with the Drive not done yet */
  get firstSyncPending(): boolean {
    return this.stored?.firstSync ?? false;
  }
  markFirstSynced(): void {
    if (this.stored?.firstSync) this.write({ ...this.stored, firstSync: false });
  }

  /** The connection this device keeps (or the mark of an access lost), into stored / lost. */
  private read(): void {
    try {
      const raw = this.cfg.storage?.getItem(this.cfg.key);
      if (!raw) return;
      const s = JSON.parse(raw) as Partial<Stored> & { lost?: unknown };
      const email = typeof s.email === 'string' ? s.email : null;
      if (s.lost === true) {
        this.lost = { email };
        return;
      }
      const refreshToken = typeof s.refreshToken === 'string' ? s.refreshToken : null;
      const accessToken = typeof s.accessToken === 'string' ? s.accessToken : undefined;
      if (refreshToken === null && accessToken === undefined) return;
      this.stored = {
        refreshToken,
        accessToken,
        expiresAt: typeof s.expiresAt === 'number' ? s.expiresAt : undefined,
        email,
        firstSync: s.firstSync === true,
      };
    } catch {
      // unreadable: not connected
    }
  }

  /** Keeps the connection (null: none); `lost`: none because Google refused the access. */
  private write(s: Stored | null, lost = false): void {
    const email = this.email;
    this.stored = s;
    this.lost = !s && lost ? { email } : null;
    const value = s ? JSON.stringify(s) : this.lost ? JSON.stringify({ lost: true, email }) : '';
    try {
      this.cfg.storage?.setItem(this.cfg.key, value);
    } catch {
      // storage refused: the connection lasts for this visit
    }
  }

  /** A call to the token Worker; no network (or no answer in time): RemoteError offline. */
  private async worker(path: string, body: unknown): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.cfg.workerUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new RemoteError('offline');
    }
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw Object.assign(new Error(String(j.error ?? res.status)), { code: j.error });
    return j;
  }

  /** The Google consent popup, then the Worker's exchange; must be called from a tap. */
  async connect(): Promise<void> {
    const gis = await this.loadGis();
    const code = await new Promise<string>((resolve, reject) => {
      gis
        .initCodeClient({
          client_id: this.cfg.clientId,
          scope: SCOPES,
          ux_mode: 'popup',
          callback: (r) => (r.code ? resolve(r.code) : reject(new Error(r.error ?? 'no code'))),
          error_callback: (e) => reject(new Error(e.type)),
        })
        .requestCode();
    });
    const t = await this.worker('/exchange', { code });
    if (typeof t.access_token !== 'string') throw new Error('no access token');
    const accessToken = t.access_token;
    // Google's page lets the player untick the Drive's access: without it nothing can sync. The
    // tokens are dropped, not revoked (see disconnect)
    if (typeof t.scope === 'string' && !t.scope.split(' ').includes(DRIVE_SCOPE))
      throw new ScopeMissing();
    const email = await this.userEmail(accessToken);
    this.write({
      // none: Google gave it on an earlier grant only; the access is then renewed on a tap
      refreshToken: typeof t.refresh_token === 'string' ? t.refresh_token : null,
      accessToken,
      expiresAt: this.now() + Number(t.expires_in ?? 0) * 1000,
      email,
      firstSync: true,
    });
  }

  private async userEmail(accessToken: string): Promise<string | null> {
    try {
      const res = await this.fetchFn(ABOUT, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const j = (await res.json()) as { user?: { emailAddress?: unknown } };
      const email = j.user?.emailAddress;
      return typeof email === 'string' ? email : null;
    } catch {
      return null;
    }
  }

  /** An access token: the kept one while it has time left, else a new one from the Worker. */
  token: TokenSource = async (fresh = false) => {
    const s = this.stored;
    if (!s) throw new NeedsClick('not connected');
    if (!fresh && s.accessToken && (s.expiresAt ?? 0) - this.now() > MARGIN_MS)
      return s.accessToken;
    // no refresh token (see Stored): only a tap renews the access
    if (s.refreshToken === null) throw new NeedsClick('no refresh token');
    let t: Record<string, unknown>;
    try {
      t = await this.worker('/refresh', { refresh_token: s.refreshToken });
    } catch (e) {
      // no network: the sync waits for it (status offline), the connection stays
      if (e instanceof RemoteError) throw e;
      // revoked or expired at Google: this device is disconnected
      if ((e as { code?: unknown }).code === 'invalid_grant') this.write(null, true);
      throw new NeedsClick(String((e as Error).message));
    }
    if (typeof t.access_token !== 'string') throw new NeedsClick('no token');
    this.write({
      ...s,
      accessToken: t.access_token,
      expiresAt: this.now() + Number(t.expires_in ?? 0) * 1000,
    });
    return t.access_token;
  };

  /**
   * The fallback when the Worker cannot renew: GIS's token model, the account as the hint (the
   * popup closes by itself); must be called from a tap.
   */
  async renewOnTap(): Promise<void> {
    const s = this.stored;
    if (!s) throw new NeedsClick('not connected');
    const gis = await this.loadGis();
    const t = await new Promise<{ access_token: string; expires_in: number }>((resolve, reject) => {
      gis
        .initTokenClient({
          client_id: this.cfg.clientId,
          scope: SCOPES,
          callback: (r) =>
            r.access_token
              ? resolve({ access_token: r.access_token, expires_in: r.expires_in ?? 0 })
              : reject(new NeedsClick(r.error ?? 'no token')),
          error_callback: (e) => reject(new NeedsClick(e.type)),
        })
        .requestAccessToken({ prompt: '', hint: s.email ?? undefined });
    });
    this.write({ ...s, accessToken: t.access_token, expiresAt: this.now() + t.expires_in * 1000 });
  }

  /**
   * Forgets this device's connection, nothing more. No revoke at Google: that ends the grant for
   * the whole account (every other connected device loses its access, and the next connection
   * shows Google's full consent page again, the Drive's access unticked): only Options › Delete
   * my Drive save does it (revoke).
   */
  async disconnect(): Promise<void> {
    this.write(null);
  }

  /**
   * Options › Delete my Drive save only: ends the grant at Google for the whole account (every
   * other device loses its access at its next renewal), best effort, then forgets this device's
   * connection. Offline, the grant stays until the player removes it from their Google account.
   */
  async revoke(): Promise<void> {
    const s = this.stored;
    const token = s?.refreshToken ?? s?.accessToken;
    if (token) {
      try {
        await this.fetchFn(`${REVOKE}?token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        // offline: the grant stays at Google
      }
    }
    this.write(null);
  }
}
