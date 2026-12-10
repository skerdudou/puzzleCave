import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const sw = vi.hoisted(() => ({ ARCADE_ON: false }));

vi.mock('phaser', () => {
  class WebAudioSoundManager {}
  return { default: { Sound: { WebAudioSoundManager } } };
});
vi.mock('./levels', () => ({ chapters: [], locate: () => undefined }));
vi.mock('./arcadeSwitch', () => sw);

/** The files prefetchMusic downloads, with the arcade mode offered or not. */
async function prefetched(arcadeOn: boolean): Promise<string[]> {
  sw.ARCADE_ON = arcadeOn;
  vi.resetModules();
  const Phaser = (await import('phaser')).default;
  const { prefetchMusic } = await import('./music');
  const f = vi.fn(async (_url: string) => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(1),
  }));
  vi.stubGlobal('fetch', f);
  const sound: unknown = Object.create(Phaser.Sound.WebAudioSoundManager.prototype);
  const scene = { sound } as unknown as Parameters<typeof prefetchMusic>[0];
  prefetchMusic(scene);
  return f.mock.calls.map(([url]) => url);
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

test("the arcade's music is downloaded only where the arcade mode is offered", async () => {
  const off = await prefetched(false);
  expect(off).toContain('music/Building-Strange-Things.mp3');
  expect(off).not.toContain('music/Chasing-Villains.mp3');
  expect(await prefetched(true)).toContain('music/Chasing-Villains.mp3');
});
