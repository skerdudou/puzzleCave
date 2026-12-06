/**
 * Where the cloud save keeps its copy: the player's Google Drive now (DriveRemote); a portal's own
 * storage later (Armor Games, CrazyGames), behind the same three calls.
 */
export interface RemoteSave {
  /** the save's text, or null when there is none yet */
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  remove(): Promise<void>;
}

/** Why a remote call failed: no network, access refused, or another answer. */
export class RemoteError extends Error {
  constructor(
    readonly kind: 'offline' | 'auth' | 'http',
    message: string = kind,
  ) {
    super(message);
    this.name = 'RemoteError';
  }
}

/** An access token; `fresh` asks a new one (the last one was refused). */
export type TokenSource = (fresh?: boolean) => Promise<string>;
