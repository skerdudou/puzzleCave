import Phaser from 'phaser';
import { KonamiCode } from '../achievements';
import { app } from '../app';
import { ARCADE_ON } from '../arcadeSwitch';
import { cloud, connectFailureMessage } from '../cloud';
import { setDebug } from '../debug';
import { fullscreenEnv, isFullscreen, offersFullscreen, toggleFullscreen } from '../fullscreen';
import { t, type MessageKey } from '../i18n';
import { showNotice } from '../notice';
import { canInstall, onInstallChange, promptInstall } from '../install';
import { isTouchDevice } from '../touch';
import { onSceneKeyDown } from '../input/sceneKeys';
import { konamiEntered } from '../konami';
import { preloadMusic, syncMusic } from '../music';
import { PREVIEW, PREVIEW_SHA } from '../preview';
import { menuBlockLayout } from '../menuLayout';
import { browserStorage } from '../save';
import { needsWelcome } from '../welcome';
import type { WelcomeNext } from './WelcomeScene';
import { COLORS, KeyFocus, dpr, makeButton, px, sameWidth, textStyle, uiScale } from '../ui';
import { version } from '../../package.json';

/** The title and the column placed by menuBlockLayout (their origins at their centres). */
function placeMenuBlock(
  title: Phaser.GameObjects.Text,
  buttons: readonly Phaser.GameObjects.Text[],
  height: number,
): void {
  const { titleY, buttonYs } = menuBlockLayout(
    height,
    title.height,
    buttons.map((b) => b.height),
    dpr() * uiScale(),
  );
  title.setY(titleY);
  buttons.forEach((b, i) => b.setY(buttonYs[i]!));
}

export class MenuScene extends Phaser.Scene {
  constructor() {
    super('Menu');
  }
  create(): void {
    const cx = this.scale.width / 2;
    const cy = this.scale.height / 2;
    const title = this.add.text(cx, cy, 'puzzleCave', textStyle(36, COLORS.accent)).setOrigin(0.5);
    // the version (package.json), small and dim at the bottom; on the preview of main
    // (src/preview.ts), which commit too, and whether author mode (?dev) is on
    const where = PREVIEW ? ` · preview · main · ${PREVIEW_SHA}${app.author ? ' · dev' : ''}` : '';
    const versionLine = this.add
      .text(cx, this.scale.height - px(6), `v${version}${where}`, textStyle(9, COLORS.dim))
      .setOrigin(0.5, 1)
      .setAlpha(0.6);
    // a player's first game goes through the welcome screen (once), then on to the screen asked for
    const game = (next: WelcomeNext) =>
      needsWelcome(app.data, import.meta.env.VITE_E2E === '1', browserStorage())
        ? this.scene.start('Welcome', { next })
        : this.scene.start(next);
    const play = () => game('Select');
    const trophies = () => this.scene.start('Achievements');
    const options = () => this.scene.start('Options');
    const journal = () => this.scene.start('Journal');
    const arcade = () => game('Arcade');
    // the column: Play, Arcade (when offered), Options, Achievements
    const column = [
      { id: 'play', label: t('play'), size: 20, press: play },
      ...(ARCADE_ON ? [{ id: 'arcade', label: t('arcade'), size: 16, press: arcade }] : []),
      { id: 'options', label: t('options'), size: 16, press: options },
      { id: 'achievements', label: t('achievements'), size: 16, press: trophies },
    ];
    const items: { id: string; button: Phaser.GameObjects.Text; press: () => void }[] = column.map(
      (c) => ({
        id: c.id,
        button: makeButton(this, cx, cy, c.label, c.press, c.size),
        press: c.press,
      }),
    );
    // one column of buttons as wide as the widest
    sameWidth(items.map((i) => i.button));
    placeMenuBlock(
      title,
      items.map((i) => i.button),
      this.scale.height,
    );
    // the arcade's music decoded meanwhile, so that a run starts with it
    if (ARCADE_ON && app.data.settings.sound) preloadMusic(this, 'music-arcade');
    // the credits: small, in the bottom left corner (off the menu's column)
    const credits = () => this.scene.start('Credits');
    items.push({
      id: 'credits',
      button: makeButton(
        this,
        px(12),
        this.scale.height - px(12),
        t('credits'),
        credits,
        11,
      ).setOrigin(0, 1),
      press: credits,
    });
    // the preview only: its update journal (updateLog.ts), on a page of its own, behind a small
    // icon in the bottom right corner (off the menu's column)
    if (PREVIEW)
      items.push({
        id: 'journal',
        button: makeButton(
          this,
          this.scale.width - px(12),
          this.scale.height - px(12),
          '📜',
          journal,
          14,
        ).setOrigin(1, 1),
        press: journal,
      });
    // the preview's author mode only: the anonymous statistics page (stats.html, built only in
    // the preview), in a new tab, behind a small icon left of the journal's
    if (PREVIEW && app.author) {
      const journalButton = items.find((i) => i.id === 'journal')!.button;
      const stats = () => window.open('stats.html', '_blank', 'noopener');
      items.push({
        id: 'stats',
        button: makeButton(
          this,
          journalButton.getBounds().left - px(12),
          this.scale.height - px(12),
          '📊',
          stats,
          14,
        ).setOrigin(1, 1),
        press: stats,
      });
    }
    // the cloud save (src/cloud; off unless the build and this device allow it), small, in the
    // bottom right corner; on the preview, left of the journal's icon (and of the statistics')
    const c = cloud;
    let cloudMenu: MessageKey | null = null;
    if (c) {
      const menuKey = (): MessageKey =>
        c.status === 'off'
          ? 'menuCloudConnect'
          : c.status === 'needsClick'
            ? 'menuCloudReconnect'
            : 'menuCloudOk';
      cloudMenu = menuKey();
      const press =
        cloudMenu === 'menuCloudConnect'
          ? () => void c.connect().catch((e) => showNotice(t(connectFailureMessage(e)), '#ff8080'))
          : cloudMenu === 'menuCloudReconnect'
            ? () => void c.reconnect()
            : // connected: Options, focused (so scrolled) on the Drive section's first button
              () => this.scene.start('Options', { focus: 'cloudDisconnect' });
      const cornerButton = (
        items.find((i) => i.id === 'stats') ?? items.find((i) => i.id === 'journal')
      )?.button;
      const right = cornerButton
        ? cornerButton.getBounds().left - px(12)
        : this.scale.width - px(12);
      const rest =
        cloudMenu === 'menuCloudReconnect'
          ? COLORS.accent
          : cloudMenu === 'menuCloudOk'
            ? COLORS.dim
            : COLORS.text;
      const button = makeButton(this, right, this.scale.height - px(12), t(cloudMenu), press, 11)
        .setOrigin(1, 1)
        .setColor(rest);
      // back to its own colour once the pointer leaves (makeButton's goes back to the text's)
      button.on('pointerout', () => {
        if (!button.getData('focused')) button.setColor(rest);
      });
      items.push({ id: 'cloud', button, press });
      // drawn again when the button's label changes (not on every sync)
      const shown = cloudMenu;
      this.events.once(
        'shutdown',
        c.onChange(() => {
          if (menuKey() !== shown) this.scene.restart();
        }),
      );
    }
    // full screen (a phone's browser tab only, where the page may go full screen: not the
    // installed app, nor an iPhone's Safari), small, in the top right corner (off the menu's
    // column); the menu is drawn again on the resize that follows, with the other label
    const fullscreen = offersFullscreen(fullscreenEnv(isTouchDevice()));
    if (fullscreen)
      items.push({
        id: 'fullscreen',
        button: makeButton(
          this,
          this.scale.width - px(12),
          px(12),
          t(isFullscreen() ? 'fullscreenExit' : 'fullscreen'),
          toggleFullscreen,
          11,
        ).setOrigin(1, 0),
        press: toggleFullscreen,
      });
    // install as an app (only where the browser offers it: Chrome, Edge; not once installed),
    // small, in the top left corner (off the menu's column); drawn again when that changes
    const install = canInstall();
    if (install) {
      const press = () => void promptInstall();
      items.push({
        id: 'install',
        button: makeButton(this, px(12), px(12), t('install'), press, 11).setOrigin(0, 0),
        press,
      });
    }
    this.events.once(
      'shutdown',
      onInstallChange(() => this.scene.restart()),
    );
    const focus = new KeyFocus(items);
    const konami = new KonamiCode();
    // arrows or Tab, then Enter; Enter alone plays
    onSceneKeyDown(this, (e) => {
      if (!e.repeat && konami.key(e.key)) konamiEntered(this);
      if (focus.key(e)) return;
      if (e.key === 'Enter') play();
    });
    const onResize = () => this.scene.restart();
    this.scale.on('resize', onResize);
    this.events.once('shutdown', () => this.scale.off('resize', onResize));
    syncMusic(this, app.data.settings.sound, 'music-menu');
    // button centres and widths in CSS pixels, for the e2e tests
    const buttons = Object.fromEntries(
      items.map(({ id, button: b }) => {
        const c = b.getBounds();
        return [id, [c.centerX / dpr(), c.centerY / dpr()]];
      }),
    );
    const buttonWidths = Object.fromEntries(
      items.map(({ id, button: b }) => [id, b.width / dpr()]),
    );
    setDebug({
      scene: 'Menu',
      buttons,
      buttonWidths,
      versionLine: versionLine.text,
      fullscreenOffered: fullscreen,
      installOffered: install,
      cloudMenu,
    });
  }
}
