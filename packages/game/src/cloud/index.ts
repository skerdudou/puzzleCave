import type { KV, SaveContext, SaveData, SaveKeys } from '../save';
import { CloudSync, type LeftAllReason } from './cloudSync';
import { DriveRemote } from './driveRemote';
import type { MessageKey } from '../i18n';
import { GoogleAuth, ScopeMissing } from './googleAuth';
import type { ReplayConflict } from './merge';

/** The notice for a connection that failed: the Drive's access left unticked, or any other cause. */
export function connectFailureMessage(e: unknown): MessageKey {
  return e instanceof ScopeMissing ? 'cloudScopeMissing' : 'cloudConnectFailed';
}

/** Where the e2e tests turn the cloud on (e2e/cloud.spec.ts); read only in e2e builds. */
export const E2E_CLOUD_KEY = 'puzzlecave.e2e.cloud';

export interface CloudConfig {
  clientId: string;
  workerUrl: string;
}

/**
 * The cloud save's settings, or null when it is off: without both build variables
 * (VITE_GOOGLE_CLIENT_ID, VITE_TOKEN_WORKER_URL), and in the iPhone/iPad home screen app (Google's
 * popup is unreliable there). The e2e build (VITE_E2E=1) keeps it off unless a test sets
 * E2E_CLOUD_KEY, then uses stand-ins the test answers.
 */
export function cloudConfig(
  env: { clientId?: string; workerUrl?: string; e2e?: boolean },
  iosStandalone: boolean,
  storage: Pick<KV, 'getItem'> | null,
  origin: string,
): CloudConfig | null {
  if (iosStandalone) return null;
  if (env.e2e)
    return storage?.getItem(E2E_CLOUD_KEY) === '1'
      ? { clientId: 'e2e', workerUrl: `${origin}/__token` }
      : null;
  if (!env.clientId || !env.workerUrl) return null;
  return { clientId: env.clientId, workerUrl: env.workerUrl.replace(/\/+$/, '') };
}

/** The game's cloud save: null when off (set once by initCloud, at launch). */
export let cloud: CloudSync | null = null;

export interface CloudHost {
  getData(): SaveData;
  /** the merged save in place of the game's, written locally only */
  setData(d: SaveData): void;
  storage: KV | null;
  keys: SaveKeys;
  ctx: SaveContext;
  confirmConflicts(c: ReplayConflict[]): Promise<boolean>;
  /** this device's id (its compartment's key in the save's play counters) */
  device(): string;
  /** an explicit disconnect split this device off the shared save (gone mark dated goneAt) */
  onSplit(goneAt: number): void;
  /**
   * every device left the shared save: the Drive save deleted (on this device, `fromHere`, or on
   * another one) or Google's access lost
   */
  onLeftAll(reason: LeftAllReason, fromHere: boolean): void;
}

/** Builds the cloud save when its config allows (app.init); returns it. */
export function initCloud(config: CloudConfig | null, host: CloudHost): CloudSync | null {
  if (!config) return (cloud = null);
  const auth = new GoogleAuth({
    clientId: config.clientId,
    workerUrl: config.workerUrl,
    storage: host.storage,
    key: host.keys.cloud,
  });
  cloud = new CloudSync({
    auth,
    remote: new DriveRemote(host.keys.driveFile, auth.token),
    getData: host.getData,
    setData: host.setData,
    storage: host.storage,
    corruptKey: `${host.keys.cloud}.corrupt`,
    confirmConflicts: host.confirmConflicts,
    ctx: host.ctx,
    device: host.device,
    onSplit: host.onSplit,
    onLeftAll: host.onLeftAll,
  });
  return cloud;
}
