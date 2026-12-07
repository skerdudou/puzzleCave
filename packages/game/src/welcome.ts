import type { KV, SaveData } from './save';

/**
 * Where an e2e test opts in to the welcome screen (e2e/welcome.spec.ts); read only in e2e builds.
 * Every other spec starts from a save that never saw the welcome, and goes straight to the menu.
 */
export const E2E_WELCOME_KEY = 'puzzlecave.e2e.welcome';

/**
 * Whether the game opens on the welcome screen (src/scenes/WelcomeScene.ts): until it has been
 * completed once, on this device or on another one whose save the cloud merged. An e2e build
 * (`e2e`) shows it only to a page that opted in.
 */
export function needsWelcome(
  data: SaveData,
  e2e: boolean,
  storage: Pick<KV, 'getItem'> | null,
): boolean {
  if (data.welcomed !== undefined) return false;
  if (!e2e) return true;
  try {
    return storage?.getItem(E2E_WELCOME_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The game's first screen: the welcome while it is needed (`welcome`), even after an update's
 * reload (a player updating from a version without it, on the menu, still sees it once: the screen
 * to come back to is dropped); else that screen, else the main menu.
 */
export function startScreenFor(
  welcome: boolean,
  resume: { scene: string; data: object } | null,
): { scene: string; data: object } {
  if (welcome) return { scene: 'Welcome', data: {} };
  return resume ?? { scene: 'Menu', data: {} };
}
