import {
  decodeSave,
  encodeSave,
  exportCloud,
  importSave,
  NO_LEVELS,
  type KV,
  type SaveContext,
  type SaveData,
} from '../save';
import { NeedsClick } from './googleAuth';
import { mergeSaves, sameCloudContent, type ReplayConflict, type SyncMode } from './merge';
import { RemoteError, type RemoteSave } from './remote';
import { hasOtherDevices, markGone } from '../stats/play';

/**
 * Where the cloud save stands: off (not connected), syncing, synced, offline (waiting for the
 * network), needsClick (the access could not be renewed silently: a tap reconnects), updateNeeded
 * (the Drive's file comes from a newer version of the game: never written over).
 */
export type CloudStatus = 'off' | 'syncing' | 'synced' | 'offline' | 'needsClick' | 'updateNeeded';

/** The player's connection, as the sync needs it (GoogleAuth). */
export interface CloudAuth {
  readonly connected: boolean;
  readonly email: string | null;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  renewOnTap(): Promise<void>;
  /** connected, the first sync not done yet (kept across reloads) */
  readonly firstSyncPending: boolean;
  markFirstSynced(): void;
  /** not connected because Google refused the access (not by the player's choice) */
  readonly accessLost: boolean;
  /** ends the grant at Google for every device, then forgets this one's tokens (Delete only) */
  revoke(): Promise<void>;
}

/**
 * The deletion mark's save version: far above any shipped, so that an older game (before the
 * mark) reads it as a save from a newer version ('updateNeeded') and writes nothing over it.
 */
const DELETION_MARK_VERSION = 1000;

/**
 * What Options › Delete my Drive save leaves in the Drive file in place of the save, framed as a
 * save (encodeSave): a device that syncs over it leaves too, writing nothing; a later (deliberate)
 * connection takes it as no file.
 */
export function deletionMark(now: number): string {
  return encodeSave(JSON.stringify({ version: DELETION_MARK_VERSION, deleted: now }));
}

/** Whether the Drive file is the deletion mark: read before any migration (whatever SAVE_VERSION). */
export function isDeletionMark(text: string): boolean {
  try {
    const j = JSON.parse(decodeSave(text)) as unknown;
    return (
      typeof j === 'object' &&
      j !== null &&
      typeof (j as { deleted?: unknown }).deleted === 'number'
    );
  } catch {
    return false;
  }
}

/** Why this device left the shared save for good: the Drive save deleted, or Google's access lost. */
export type LeftAllReason = 'deleted' | 'lost';

export interface CloudSyncDeps {
  auth: CloudAuth;
  remote: RemoteSave;
  getData(): SaveData;
  /** replaces the game's save with a merged one and writes it locally (not to the cloud) */
  setData(d: SaveData): void;
  storage: KV | null;
  /** where an unreadable Drive file is copied before it is replaced */
  corruptKey: string;
  /** a first connection's replay conflicts shown to the player: true to go on */
  confirmConflicts(c: ReplayConflict[]): Promise<boolean>;
  ctx?: SaveContext;
  /** this device's id (its compartment's key in the save's play counters) */
  device(): string;
  /** this device split off the shared save, its gone mark dated `goneAt` in the Drive's copy */
  onSplit(goneAt: number): void;
  /**
   * every device left the shared save (this one now disconnected): the Drive save deleted or the
   * access lost; `fromHere`: the player deleted it on this device (they saw the confirm page)
   */
  onLeftAll(reason: LeftAllReason, fromHere: boolean): void;
  debounceMs?: number;
  /** how the sync hears of the network coming back and of the page hidden or shown */
  listen?(online: () => void, visibility: (hidden: boolean) => void): void;
}

function browserListen(online: () => void, visibility: (hidden: boolean) => void): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  window.addEventListener('online', online);
  document.addEventListener('visibilitychange', () => visibility(document.hidden));
}

/**
 * The cloud save (docs/superpowers/specs/2026-12-05-drive-cloud-save-design.md): the local save
 * stays the reference, the remote one mirrors it. A sync reads the remote file, merges it with the
 * local save, keeps the merge locally and writes it back when the remote one differs. It runs at
 * launch, a few seconds after each change, when the network comes back and when the page is hidden
 * or shown again. Nothing it does throws into the game: failures only change the status.
 */
export class CloudSync {
  status: CloudStatus;
  lastSyncAt: number | null = null;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  private pending = false;
  private listening = false;
  /** the Drive's copy is being deleted: no sync may write it back meanwhile */
  private closing = false;
  /** the Disconnect or the Delete running (a second tap gets the same one) */
  private leaving: Promise<'split' | 'kept' | 'left'> | null = null;
  private deleting: Promise<void> | null = null;
  /** the access lost at Google has been left on (onLeftAll): at launch, an earlier visit did */
  private lostSeen: boolean;

  constructor(private readonly deps: CloudSyncDeps) {
    this.status = deps.auth.connected ? 'syncing' : this.offStatus();
    this.lostSeen = deps.auth.accessLost;
  }

  get email(): string | null {
    return this.deps.auth.email;
  }
  get connected(): boolean {
    return this.deps.auth.connected;
  }

  /** The status while not connected: reconnection needed when Google refused the access. */
  private offStatus(): CloudStatus {
    return this.deps.auth.accessLost ? 'needsClick' : 'off';
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private set(status: CloudStatus): void {
    this.status = status;
    for (const cb of this.listeners) cb();
  }

  private listen(): void {
    if (this.listening) return;
    this.listening = true;
    (this.deps.listen ?? browserListen)(
      () => void this.syncNow(),
      (hidden) => {
        if (!hidden || this.pending) void this.syncNow();
      },
    );
  }

  /** At launch: a sync when this device is connected. */
  async start(): Promise<void> {
    this.listen();
    if (this.deps.auth.connected) await this.syncNow();
  }

  /** Connects (Google's popup: from a tap) and runs a first connection's sync. */
  async connect(): Promise<void> {
    this.listen();
    try {
      await this.deps.auth.connect();
    } catch (e) {
      this.set(this.deps.auth.connected ? this.status : this.offStatus());
      throw e;
    }
    this.lostSeen = false;
    await this.locked(() => this.once('first'));
  }

  /** The save changed: a sync in a few seconds (one for many changes), or right after the one running. */
  changed(): void {
    if (!this.deps.auth.connected || this.closing) return;
    this.pending = true;
    if (this.running) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncNow(), this.deps.debounceMs ?? 3000);
  }

  /** A sync now (after the one running, if any). */
  syncNow(): Promise<void> {
    clearTimeout(this.timer);
    if (this.closing) return Promise.resolve();
    if (!this.deps.auth.connected) {
      this.set(this.offStatus());
      return Promise.resolve();
    }
    return this.locked(() => this.once('sync'));
  }

  /** Runs `job` alone; a change meanwhile runs one more sync after it. */
  private locked(job: () => Promise<void>): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        await job();
        while (this.again && this.deps.auth.connected && !this.closing) {
          this.again = false;
          await this.once('sync');
        }
      } finally {
        this.again = false;
        this.running = null;
      }
    })();
    return this.running;
  }

  private async once(asked: SyncMode): Promise<void> {
    if (!this.deps.auth.connected) return this.set(this.offStatus());
    // a first connection's sync until one succeeds (an interrupted one is not a plain sync: the
    // Drive's reset would then replace this device's progress unmerged)
    const mode: SyncMode = this.deps.auth.firstSyncPending ? 'first' : asked;
    this.pending = false;
    this.set('syncing');
    try {
      let text = await this.deps.remote.read();
      if (text !== null && isDeletionMark(text)) {
        // deleted from another device: a connection made since is a deliberate one (the grant
        // was revoked), which starts the Drive save again; a plain sync leaves, writing nothing
        if (mode === 'first') text = null;
        else {
          await this.deps.auth.disconnect();
          this.deps.onLeftAll('deleted', false);
          return this.set('off');
        }
      }
      if (text === null) {
        await this.deps.remote.write(exportCloud(this.deps.getData()));
        return this.done();
      }
      let remote: SaveData;
      try {
        remote = importSave(text, this.deps.ctx ?? NO_LEVELS);
      } catch (e) {
        if ((e as Error).message === 'version') return this.set('updateNeeded');
        // unreadable: kept aside, then replaced by this device's save
        try {
          this.deps.storage?.setItem(this.deps.corruptKey, text);
        } catch {
          /* no copy */
        }
        await this.deps.remote.write(exportCloud(this.deps.getData()));
        return this.done();
      }
      let { merged, conflicts } = mergeSaves(this.deps.getData(), remote, mode);
      if (conflicts.length > 0) {
        if (!(await this.deps.confirmConflicts(conflicts))) {
          await this.deps.auth.disconnect();
          return this.set('off');
        }
        // the player may have played meanwhile
        merged = mergeSaves(this.deps.getData(), remote, mode).merged;
      }
      if (!sameCloudContent(merged, this.deps.getData())) this.deps.setData(merged);
      if (!sameCloudContent(merged, remote)) await this.deps.remote.write(exportCloud(merged));
      this.done();
    } catch (e) {
      this.fail(e);
    }
  }

  private done(): void {
    this.deps.auth.markFirstSynced();
    this.lastSyncAt = Date.now();
    this.set('synced');
  }

  private fail(e: unknown): void {
    if (e instanceof NeedsClick || (e instanceof RemoteError && e.kind === 'auth')) {
      // Google refused the renewal (the access revoked: the Drive save deleted from another
      // device, or the player removed it from their account): this device leaves as on a
      // deletion, once
      if (!this.deps.auth.connected && this.deps.auth.accessLost && !this.lostSeen) {
        this.lostSeen = true;
        this.deps.onLeftAll('lost', false);
      }
      this.set(this.deps.auth.connected ? 'needsClick' : this.offStatus());
    } else this.set('offline');
  }

  /**
   * From a tap: renews the access without the Worker (Google's popup), then syncs; when Google
   * refused the access (no connection left), connects again from the start.
   */
  async reconnect(): Promise<void> {
    if (!this.deps.auth.connected) {
      await this.connect().catch(() => this.set(this.offStatus()));
      return;
    }
    try {
      await this.deps.auth.renewOnTap();
    } catch (e) {
      this.fail(e);
      return;
    }
    await this.syncNow();
  }

  /**
   * Options › Disconnect: the Drive's copy is read and merged (kept locally, as a sync would); when
   * the merged save is shared with another device (not gone, not an orphan), the leaving write
   * marks this device gone in the Drive's copy, then it splits off (its own stats id,
   * `deps.onSplit`): 'split'. Online only: if the read or that write fails, no split ('kept'; the
   * stats then wait for a reconnect while the save holds another device). Over the deletion mark,
   * this device leaves as on a sync that reads it ('left'). In every case this device's tokens are
   * forgotten (the grant is not revoked). A second tap meanwhile gets the same leave.
   */
  leave(): Promise<'split' | 'kept' | 'left'> {
    this.leaving ??= this.leaveOnce().finally(() => (this.leaving = null));
    return this.leaving;
  }

  private async leaveOnce(): Promise<'split' | 'kept' | 'left'> {
    clearTimeout(this.timer);
    this.pending = false;
    this.closing = true;
    let outcome: number | 'kept' | 'deleted' = 'kept';
    try {
      await this.running;
      outcome = await this.leavingWrite();
    } finally {
      this.closing = false;
    }
    await this.deps.auth.disconnect();
    if (outcome === 'deleted') this.deps.onLeftAll('deleted', false);
    else if (outcome !== 'kept') this.deps.onSplit(outcome);
    this.set('off');
    return outcome === 'deleted' ? 'left' : outcome === 'kept' ? 'kept' : 'split';
  }

  /**
   * The Drive's copy merged into this device's save, then this device's gone mark written into it
   * when the merged save is shared: the mark's date; 'kept' when not shared, or the read or the
   * write failed; 'deleted' when the Drive file is the deletion mark (nothing written).
   */
  private async leavingWrite(): Promise<number | 'kept' | 'deleted'> {
    // a first sync still pending: this device's id was never shared, and a plain merge would let
    // the Drive's reset replace this device's progress unmerged
    if (!this.deps.auth.connected || this.deps.auth.firstSyncPending) return 'kept';
    const device = this.deps.device();
    const now = Date.now();
    try {
      const text = await this.deps.remote.read();
      if (text === null) return 'kept';
      if (isDeletionMark(text)) return 'deleted';
      const remote = importSave(text, this.deps.ctx ?? NO_LEVELS);
      const { merged } = mergeSaves(this.deps.getData(), remote, 'sync');
      // the local save may predate another device's first sync: the merged one decides (and stays,
      // so that a kept leave holds the stats back for that device too)
      if (!sameCloudContent(merged, this.deps.getData())) this.deps.setData(merged);
      if (!hasOtherDevices(merged.play, device, now)) return 'kept';
      await this.deps.remote.write(
        exportCloud({ ...merged, play: markGone(merged.play, device, now) }),
      );
      return now;
    } catch {
      return 'kept';
    }
  }

  async disconnect(): Promise<void> {
    clearTimeout(this.timer);
    this.pending = false;
    await this.running;
    await this.deps.auth.disconnect();
    this.set('off');
  }

  /**
   * Options › Delete my Drive save, for every device: the Drive file's content replaced by the
   * deletion mark (a device that syncs before its access ends reads it and leaves), the grant
   * revoked at Google (every device loses its access at its next renewal), then this device leaves
   * (`onLeftAll`). No sync may run meanwhile (a pending change would write the save back). If the
   * mark cannot be written (offline), nothing else is done: still connected. A second tap
   * meanwhile gets the same delete.
   */
  deleteRemote(): Promise<void> {
    this.deleting ??= this.deleteOnce().finally(() => (this.deleting = null));
    return this.deleting;
  }

  private async deleteOnce(): Promise<void> {
    clearTimeout(this.timer);
    this.pending = false;
    this.closing = true;
    try {
      await this.running;
      try {
        await this.deps.remote.write(deletionMark(Date.now()));
      } catch (e) {
        this.fail(e);
        return;
      }
      // still closing: a sync now would read this device's own mark and leave a second time
      await this.deps.auth.revoke();
    } finally {
      this.closing = false;
    }
    this.deps.onLeftAll('deleted', true);
    this.set('off');
  }

  /**
   * After an Erase or an Import the player confirmed while connected: the save, dated as reset now,
   * replaces the remote one as it is (the other devices then take it instead of merging).
   */
  async pushReset(): Promise<void> {
    clearTimeout(this.timer);
    this.pending = false;
    const d = { ...this.deps.getData(), resetAt: Date.now() };
    this.deps.setData(d);
    await this.running;
    await this.locked(async () => {
      this.set('syncing');
      try {
        await this.deps.remote.write(exportCloud(this.deps.getData()));
        this.done();
      } catch (e) {
        this.fail(e);
      }
    });
  }
}
