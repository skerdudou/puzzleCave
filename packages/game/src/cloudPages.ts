import { hideChoicePage, showChoicePage, showCopyText } from './choicePage';
import type { ReplayConflict } from './cloud/merge';
import { t } from './i18n';
import { levelById, levelTitle } from './levels';
import { replayText } from './replayText';

const CONFLICT_PAGE = 'cloud-conflicts';
const OVERWRITE_PAGE = 'cloud-overwrite';
const DELETE_PAGE = 'cloud-delete';

/** A level's name for the player, its id when the game no longer has it. */
function nameOf(id: string): string {
  try {
    return levelTitle(levelById(id));
  } catch {
    return id;
  }
}

/** The local replays that lose, as text to keep: per level a `# <id>` line, then the replay. */
export function conflictsText(c: readonly ReplayConflict[]): string {
  return c.map(({ levelId, local }) => `# ${levelId}\n${replayText(local)}`).join('\n\n');
}

/**
 * A first connection's replay conflicts: the levels whose replay on this device the Drive's will
 * replace, a button to export those, Continue (true) or Cancel (false).
 */
export function confirmCloudConflicts(c: ReplayConflict[]): Promise<boolean> {
  return new Promise((resolve) => {
    const close = (ok: boolean) => {
      hideChoicePage(CONFLICT_PAGE);
      resolve(ok);
    };
    showChoicePage({
      id: CONFLICT_PAGE,
      title: t('cloudConflictTitle'),
      text: t('cloudConflictText'),
      items: c.map((x) => nameOf(x.levelId)),
      buttons: [
        {
          label: t('cloudExportReplays'),
          press: () => {
            const text = conflictsText(c);
            showCopyText(CONFLICT_PAGE, text);
            void navigator.clipboard?.writeText(text).catch(() => {});
          },
        },
        { label: t('cloudContinue'), press: () => close(true) },
        { label: t('cloudCancel'), press: () => close(false) },
      ],
    });
  });
}

/** Erase or Import while connected: overwrite everywhere, disconnect first, or cancel. */
export function confirmCloudOverwrite(): Promise<'continue' | 'disconnect' | 'cancel'> {
  return new Promise((resolve) => {
    const close = (v: 'continue' | 'disconnect' | 'cancel') => {
      hideChoicePage(OVERWRITE_PAGE);
      resolve(v);
    };
    showChoicePage({
      id: OVERWRITE_PAGE,
      title: t('cloudOverwriteTitle'),
      text: t('cloudOverwriteText'),
      buttons: [
        { label: t('cloudContinue'), press: () => close('continue') },
        { label: t('cloudDisconnectFirst'), press: () => close('disconnect') },
        { label: t('cloudCancel'), press: () => close('cancel') },
      ],
    });
  });
}

/** Options › Delete my Drive save: every device disconnected, the progress kept on each. */
export function confirmCloudDelete(): Promise<boolean> {
  return new Promise((resolve) => {
    const close = (ok: boolean) => {
      hideChoicePage(DELETE_PAGE);
      resolve(ok);
    };
    showChoicePage({
      id: DELETE_PAGE,
      title: t('cloudDelete'),
      text: t('cloudDeleteConfirm'),
      buttons: [
        { label: t('cloudContinue'), press: () => close(true) },
        { label: t('cloudCancel'), press: () => close(false) },
      ],
    });
  });
}
