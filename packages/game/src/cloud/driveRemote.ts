import { RemoteError, type RemoteSave, type TokenSource } from './remote';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

/**
 * The save as one file in the hidden `appDataFolder` of the player's Google Drive (Drive REST API
 * v3): only this app sees it. Found by its name, created on the first write.
 */
export class DriveRemote implements RemoteSave {
  /** the file's id: undefined until looked up, null when there is none */
  private id: string | null | undefined;

  constructor(
    private readonly fileName: string,
    private readonly token: TokenSource,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

  /** A call with the access token; a 401 is tried once more with a fresh one. */
  private async call(
    url: string,
    init: RequestInit = {},
    okStatus: number[] = [],
  ): Promise<Response> {
    for (const fresh of [false, true]) {
      const token = await this.token(fresh);
      let res: Response;
      try {
        res = await this.fetchFn(url, {
          ...init,
          headers: {
            ...(init.headers as Record<string, string>),
            Authorization: `Bearer ${token}`,
          },
        });
      } catch {
        throw new RemoteError('offline');
      }
      if (res.status === 401) continue;
      if (!res.ok && !okStatus.includes(res.status))
        throw new RemoteError('http', `HTTP ${res.status}`);
      return res;
    }
    throw new RemoteError('auth');
  }

  private async findId(): Promise<string | null> {
    if (this.id !== undefined) return this.id;
    const q = encodeURIComponent(`name='${this.fileName}'`);
    const res = await this.call(`${FILES}?spaces=appDataFolder&q=${q}&fields=files(id)`);
    const list = (await res.json()) as { files?: { id: string }[] };
    this.id = list.files?.[0]?.id ?? null;
    return this.id;
  }

  async read(): Promise<string | null> {
    const id = await this.findId();
    if (id === null) return null;
    const res = await this.call(`${FILES}/${id}?alt=media`, {}, [404]);
    if (res.status === 404) {
      // deleted elsewhere: look for it again (another device may have made a new one)
      this.id = undefined;
      return (await this.findId()) === null ? null : this.read();
    }
    return res.text();
  }

  async write(text: string): Promise<void> {
    const id = await this.findId();
    if (id !== null) {
      const res = await this.call(
        `${UPLOAD}/${id}?uploadType=media`,
        { method: 'PATCH', headers: { 'Content-Type': 'text/plain' }, body: text },
        [404],
      );
      if (res.status !== 404) return;
      this.id = null;
    }
    const form = new FormData();
    form.append(
      'metadata',
      new Blob([JSON.stringify({ name: this.fileName, parents: ['appDataFolder'] })], {
        type: 'application/json',
      }),
    );
    form.append('file', new Blob([text], { type: 'text/plain' }));
    const res = await this.call(`${UPLOAD}?uploadType=multipart&fields=id`, {
      method: 'POST',
      body: form,
    });
    this.id = ((await res.json()) as { id: string }).id;
  }

  async remove(): Promise<void> {
    const id = await this.findId();
    if (id === null) return;
    await this.call(`${FILES}/${id}`, { method: 'DELETE' }, [404]);
    this.id = null;
  }
}
