import Phaser from 'phaser';
import { levels } from '../levels';
import { afterStartCheck, hideUpdatingAfter, startScreen } from '../pwa';
import { SHORE_TEXTURES, shoreArt } from '../render/shore';
import { SHADED_TEXTURES, shade } from '../render/wallShadow';
import { FOOT_TEXTURE, footArt } from '../render/decor';
import { SUNK_STEPS, SUNK_TEXTURES, sunkBlock, sunkKey } from '../render/sunk';
import {
  SMOOTH_SPRITES,
  addPixels,
  smoothKey,
  smoothSprite,
  texturePixels,
} from '../render/smoothing';
import { t } from '../i18n';
import { prefetchMusic } from '../music';
import { clockArt } from '../render/clockArt';
import { makeButton, px, textStyle } from '../ui';

export const TEXTURES = [
  'FLOOR',
  'GRAVEL',
  'WATER',
  'EXIT',
  'KEY',
  'DOOR',
  'BLOCK',
  'player',
  'player_up',
  'player_side',
  'WALL',
  'WALL_N',
  'WALL_W',
  'WALL_E',
  'WALL_S',
  'WALL_NW',
  'WALL_NE',
  'WALL_NS',
  'WALL_WE',
  'WALL_WS',
  'WALL_ES',
  'WALL_NWE',
  'WALL_NWS',
  'WALL_NES',
  'WALL_WES',
  'WALL_NWES',
];

export class BootScene extends Phaser.Scene {
  private failed: string[] = [];
  constructor() {
    super('Boot');
  }
  preload(): void {
    for (const t of TEXTURES) this.load.image(t, `textures/${t}.png`);
    this.load.audio('music-menu', 'music/RPG-Battle-Climax.mp3');
    this.load.on('loaderror', (file: Phaser.Loader.File) => this.failed.push(file.key));
  }
  create(): void {
    // the barrel sunk in the water, a sprite a step of its sinking, made from its art
    if (this.textures.exists('BLOCK')) {
      const block = texturePixels(this.textures, 'BLOCK');
      for (const by of SUNK_STEPS)
        addPixels(this.textures, sunkKey(by), sunkBlock(block, by), false, false);
    }
    // the water's banks, made from the water's art (and the floor's, for the bank face)
    if (this.textures.exists('WATER') && this.textures.exists('FLOOR')) {
      const water = texturePixels(this.textures, 'WATER');
      const floor = texturePixels(this.textures, 'FLOOR');
      for (const { key, shore } of SHORE_TEXTURES)
        addPixels(this.textures, key, shoreArt(water, floor, shore), false, false);
    }
    // the floor, the gravel and the exit in the walls' shadow, made from their art
    for (const { key, base, shadow } of SHADED_TEXTURES)
      if (this.textures.exists(base))
        addPixels(
          this.textures,
          key,
          shade(texturePixels(this.textures, base), shadow),
          false,
          false,
        );
    // the pebbles at the foot of a barrel on gravel, made from their pixels
    addPixels(this.textures, FOOT_TEXTURE, footArt(16), false, false);
    // the arcade's clock (a bonus), drawn in code
    addPixels(this.textures, 'CLOCK', clockArt(), false, false);
    // the sprites that move, smoothed once (the board smooths its terrain itself)
    for (const key of [...SMOOTH_SPRITES, ...SUNK_TEXTURES])
      if (this.textures.exists(key))
        addPixels(
          this.textures,
          smoothKey(key, true),
          smoothSprite(texturePixels(this.textures, key)),
        );
    if (this.failed.length || levels.length === 0) {
      // often a network hiccup on the first visit (later ones play from the offline cache)
      const cx = this.scale.width / 2;
      const cy = this.scale.height / 2;
      this.add
        .text(cx, cy - px(30), t('loadError', { what: this.failed.join(', ') || t('noLevels') }), {
          ...textStyle(14, '#ff8080'),
          align: 'center',
          wordWrap: { width: this.scale.width - px(32) },
        })
        .setOrigin(0.5, 1);
      makeButton(this, cx, cy + px(10), t('retry'), () => location.reload());
      return;
    }
    // a new version found at start-up is applied before any screen shows (the page reloads);
    // else the screen the game was on before an update, the welcome screen (once per player), or
    // the main menu (pwa.ts startScreen)
    // the chapters' musics, downloaded meanwhile (music.ts)
    prefetchMusic(this);
    void afterStartCheck().then((applying) => {
      if (applying) return;
      const { scene, data } = startScreen();
      hideUpdatingAfter(this.scene.get(scene));
      this.scene.start(scene, data);
    });
  }
}
