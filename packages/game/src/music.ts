import Phaser from 'phaser';
import { ARCADE_ON } from './arcadeSwitch';
import { chapters, locate } from './levels';

/** The music's volume at 100 % in the options. */
const FULL = 0.5;

/** Each chapter's own music (the medium chapter's for a chapter without its own). */
const CHAPTER_MUSIC: Record<string, string> = {
  easy: 'music/Building-Strange-Things.mp3',
  medium: 'music/Self-Destruct-Sequence.mp3',
  hard: 'music/Cryptic-Dreams.mp3',
  expert: 'music/Defending-the-Princess-Haunted.mp3',
};

/**
 * The musics downloaded after start-up, by key: each chapter's, and the arcade mode's where the
 * mode is offered (a release without it never downloads its music, nor precaches it: vite.config.ts).
 */
const DOWNLOADED: Record<string, string> = {
  ...Object.fromEntries(Object.entries(CHAPTER_MUSIC).map(([id, url]) => [`music-${id}`, url])),
  ...(ARCADE_ON && { 'music-arcade': 'music/Chasing-Villains.mp3' }),
};

let current: Phaser.Sound.BaseSound | null = null;
let currentKey: string | null = null;
/** the music asked for last: a late download plays only if it is still the one wanted */
let wanted: string | null = null;
/** the scene that asked last (its sound manager and cache are the game's, shared) */
let lastScene: Phaser.Scene | null = null;
/** the downloaded musics decoding (or their files downloading) */
const loading = new Set<string>();

/** the options' music volume, 0–1 */
let level = 1;

/** The options' music volume (%), applied at once to the music playing. */
export function setMusicVolume(percent: number): void {
  level = percent / 100;
  (current as Phaser.Sound.WebAudioSound | Phaser.Sound.HTML5AudioSound | null)?.setVolume(
    FULL * level,
  );
}

/** the music of a level outside the chapters, or of a chapter without its own */
const DEFAULT_MUSIC = 'music-medium';

/** The music key of a chapter. */
export function chapterMusic(chapterIndex: number): string {
  const id = chapters[chapterIndex]?.id;
  return id && CHAPTER_MUSIC[id] ? `music-${id}` : DEFAULT_MUSIC;
}

/** The music key of a level's chapter. */
export function levelMusic(levelId: string): string {
  const loc = locate(levelId);
  return loc ? chapterMusic(loc.chapterIndex) : DEFAULT_MUSIC;
}

/** the downloaded musics' files (compressed, small), fetched at start-up */
const files = new Map<string, Promise<ArrayBuffer>>();

function download(url: string): Promise<ArrayBuffer> {
  let file = files.get(url);
  if (!file) {
    file = fetch(url).then((r) =>
      r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText)),
    );
    // a failed download is tried again the next time it is wanted
    file.catch(() => files.delete(url));
    files.set(url, file);
  }
  // decoding hands the buffer over (detached): each decoding gets its own copy
  return file.then((data) => data.slice(0));
}

/**
 * Downloads every chapter's music, and the arcade's, in the background at start-up (from the
 * installed game's cache once installed), so a level of any chapter starts with its own, whatever
 * way it is reached (the level select, Next after a result). Only the files: decoded, a music
 * takes tens of MB, so it is decoded only when its chapter (or the arcade's menu entry) is near
 * (preloadMusic).
 */
export function prefetchMusic(scene: Phaser.Scene): void {
  if (!(scene.sound instanceof Phaser.Sound.WebAudioSoundManager)) return;
  for (const url of Object.values(DOWNLOADED)) download(url).catch(() => {});
}

/**
 * Decodes a downloaded music ahead (the chapter shown in the level select, the next level's
 * after a result, the arcade's when the menu shows its entry), so the level starts with it.
 * Outside any scene's loader: a scene left halfway does not cut it short. Once ready, it plays
 * if it is the one wanted.
 */
export function preloadMusic(scene: Phaser.Scene, key: string): void {
  if (scene.cache.audio.exists(key) || loading.has(key)) return;
  const url = DOWNLOADED[key];
  if (!url) return;
  loading.add(key);
  const ready = () => {
    loading.delete(key);
    if (wanted === key && lastScene) syncMusic(lastScene, true, key);
  };
  const sound = scene.sound;
  if (sound instanceof Phaser.Sound.WebAudioSoundManager) {
    download(url)
      .then((data) => {
        const decoded = (k: string) => {
          if (k !== key) return;
          sound.off(Phaser.Sound.Events.DECODED, decoded);
          ready();
        };
        sound.on(Phaser.Sound.Events.DECODED, decoded);
        sound.decodeAudio(key, data);
      })
      .catch(() => loading.delete(key));
  } else {
    // HTML5 audio (no Web Audio): the scene's loader, the rare case
    scene.load.audio(key, url);
    scene.load.once(`filecomplete-audio-${key}`, ready);
    scene.load.once(Phaser.Loader.Events.COMPLETE, () => loading.delete(key));
    scene.load.start();
  }
}

export function syncMusic(scene: Phaser.Scene, enabled: boolean, key: string): void {
  wanted = enabled ? key : null;
  lastScene = scene;
  if (!enabled) {
    current?.stop();
    return;
  }
  // not downloaded yet (a level opened at once, after a refresh): what plays goes on meanwhile
  if (!scene.cache.audio.exists(key)) {
    preloadMusic(scene, key);
    return;
  }
  if (currentKey !== key) {
    current?.stop();
    current?.destroy();
    current = scene.sound.add(key, { loop: true, volume: FULL * level });
    currentKey = key;
  }
  if (current?.isPlaying) return;
  const start = () => current?.play();
  if (scene.sound.locked) scene.sound.once(Phaser.Sound.Events.UNLOCKED, start);
  else start();
}
