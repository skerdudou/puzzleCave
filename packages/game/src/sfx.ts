import type Phaser from 'phaser';
import type { GameEvent } from '@puzzlecave/core';

/**
 * Sound effects, synthesised by ZzFX (no audio files). Each sound is a ZzFX parameter list:
 * paste it into the ZzFX designer (https://killedbyapixel.github.io/ZzFX/) to hear and tune it.
 * Order: volume, randomness, frequency, attack, sustain, release, shape (0 sine, 1 triangle,
 * 2 saw, 3 tan, 4 noise), shapeCurve, slide, deltaSlide, pitchJump, pitchJumpTime, repeatTime,
 * noise, modulation, bitCrush, delay, sustainVolume, decay, tremolo, filter.
 */
export const SOUNDS = {
  step: [0.15, 0.1, 260, 0, 0, 0.03, 1],
  bump: [0.4, 0.05, 90, 0, 0, 0.06, 2, 1, -5],
  // a muffled grainy scrape: low noise, soft attack, a light tremolo, low-passed at 500 Hz (negative filter)
  push: [1, 0.1, 90, 0.04, 0.12, 0.12, 4, 1, -0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0.7, 0, 0.3, -500],
  sink: [0.6, 0.3, 400, 0.01, 0.1, 0.3, 4, 1, -8, 0, 0, 0, 0, 0.5],
  key: [0.5, 0, 880, 0.01, 0.05, 0.2, 0, 1, 0, 0, 440, 0.06],
  door: [0.5, 0.05, 200, 0.01, 0.04, 0.15, 2, 1, 0, 0, -80, 0.05],
  undo: [0.25, 0, 600, 0, 0, 0.05, 0, 1, -20],
  drown: [0.7, 0.1, 500, 0.02, 0.2, 0.4, 0, 1, -12, 0, 0, 0, 0, 0.2],
  fail: [0.6, 0, 220, 0.02, 0.3, 0.4, 2, 1, -2, 0, 0, 0, 0, 0, 10],
  win: [0.8, 0, 523, 0.02, 0.25, 0.35, 1, 1, 0, 0, 262, 0.08, 0.16],
  achievement: [0.6, 0, 784, 0.01, 0.12, 0.3, 1, 1, 0, 0, 392, 0.07, 0.14],
  // master mode's last seconds: a heartbeat, "lub" then "dub", on each second of the countdown
  // (115–150 Hz, triangle: lower, a phone's or a laptop's speaker plays nothing; volume 2, above
  // the other sounds, to be heard over the music)
  beat: [2, 0, 150, 0.004, 0.06, 0.14, 1, 1.5, -5],
  beatSoft: [1.4, 0, 115, 0.004, 0.04, 0.12, 1, 1.5, -5],
  // the arcade's countdown: a short beep on "3", "2", "1", an octave higher and longer on "GO !"
  count: [0.6, 0, 660, 0.005, 0.07, 0.1, 0],
  countGo: [0.7, 0, 1320, 0.005, 0.16, 0.22, 0],
  // the arcade's clock picked (the fire stands still): a quick tick-tock, high then lower
  clock: [0.5, 0, 1400, 0, 0.02, 0.04, 0, 1, 0, 0, -500, 0.07, 0.14],
} as const satisfies Record<string, readonly number[]>;
export type Sfx = keyof typeof SOUNDS;

/**
 * The sound of one move attempt: the most telling of its events only (a key picked is heard,
 * not the step that reached it). No move at all is a bump.
 */
export function sfxFor(events: readonly GameEvent[]): Sfx {
  const has = (type: GameEvent['type']) => events.some((e) => e.type === type);
  if (has('won')) return 'win';
  if (has('drowned')) return 'drown';
  if (has('keyPicked')) return 'key';
  if (has('doorOpened')) return 'door';
  if (has('blockSank')) return 'sink';
  if (has('pushed')) return 'push';
  if (has('moved')) return 'step';
  return 'bump';
}

let zzfx: (typeof import('zzfx'))['ZZFX'] | null = null;
let context: AudioContext | null = null;
/** The effects' volume at 100 % in the options (ZzFX's master volume). */
const SFX_FULL = 0.3;
/** the options' effects volume, 0–1 */
let sfxLevel = 1;
/**
 * ZzFX's master volume for the options' level: squared, because ZzFX up to 1.3.2 applied its
 * master volume twice (to the samples and to the gain), and the sounds were tuned so; 1.4.0
 * applies it once: squared, they keep their loudness at every level.
 */
const masterVolume = (): number => (SFX_FULL * sfxLevel) ** 2;

/** The options' sound effects volume (%), for the next sounds. */
export function setSfxVolume(percent: number): void {
  sfxLevel = percent / 100;
  if (zzfx) zzfx.volume = masterVolume();
}

/**
 * Loads ZzFX and plays it through Phaser's audio context, which Phaser unlocks on the first
 * touch or key (mobile browsers keep audio silent until then). Without Web Audio: no effects.
 */
export function initSfx(game: Phaser.Game): void {
  const ctx = (game.sound as { context?: AudioContext }).context;
  if (!ctx) return;
  context = ctx;
  void import('zzfx').then(({ ZZFX }) => {
    const own = ZZFX.audioContext;
    ZZFX.audioContext = ctx;
    void own.close().catch(() => {});
    ZZFX.volume = masterVolume();
    zzfx = ZZFX;
  });
}

/** Plays `s` when the effects are on and the audio unlocked; fails silently otherwise. */
export function playSfx(s: Sfx | null, enabled: boolean): void {
  if (!s || !enabled || !zzfx || context?.state !== 'running') return;
  try {
    zzfx.playSamples([zzfx.buildSamples(...SOUNDS[s])]);
  } catch {
    /* audio unusable: silence */
  }
}

/** A short tune: one ZzFX sound (`voice`, its frequency replaced) per note, `stepMs` apart. */
export interface Tune {
  voice: readonly number[];
  /** Hz; 0 is a rest */
  notes: readonly number[];
  stepMs: number;
}

/** The Konami code's fanfare: a quick square-wave arpeggio up to a held high E. */
export const KONAMI_TUNE: Tune = {
  voice: [0.5, 0, 0, 0.005, 0.06, 0.08, 2, 0.5],
  notes: [523, 659, 784, 1047, 0, 784, 1047, 1047, 1319],
  stepMs: 95,
};

/** Plays `tune` when the effects are on and the audio unlocked; fails silently otherwise. */
export function playTune(tune: Tune, enabled: boolean): void {
  if (!enabled || !zzfx || context?.state !== 'running') return;
  const z = zzfx;
  tune.notes.forEach((hz, i) => {
    if (hz === 0) return;
    setTimeout(() => {
      try {
        const p = [...tune.voice];
        p[2] = hz;
        // the last note is held
        if (i === tune.notes.length - 1) p[4] = 0.3;
        z.playSamples([z.buildSamples(...p)]);
      } catch {
        /* audio unusable: silence */
      }
    }, i * tune.stepMs);
  });
}
