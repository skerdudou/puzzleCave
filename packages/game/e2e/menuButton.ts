import { expect, type Page } from '@playwright/test';

/**
 * The centre of a main menu button, CSS px, as the menu reports it (MenuScene's debug
 * `buttons`): the menu's block is centred on the screen, so its buttons move with its size.
 */
export async function menuButton(page: Page, id: string): Promise<[number, number]> {
  const read = () =>
    page.evaluate((id) => {
      const pc = (window as unknown as { __pc?: Record<string, unknown> }).__pc ?? {};
      const buttons = pc.buttons as Record<string, [number, number]> | undefined;
      return pc.scene === 'Menu' ? (buttons?.[id] ?? null) : null;
    }, id);
  await expect.poll(read).not.toBeNull();
  return (await read())!;
}
