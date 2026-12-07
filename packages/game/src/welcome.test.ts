import { expect, test } from 'vitest';
import { defaultSave } from './save';
import { E2E_WELCOME_KEY, needsWelcome, startScreenFor } from './welcome';

const storage = (v: string | null) => ({
  getItem: (k: string) => (k === E2E_WELCOME_KEY ? v : null),
});

test('the welcome shows until it is done', () => {
  const d = defaultSave();
  expect(needsWelcome(d, false, null)).toBe(true);
  d.welcomed = 1;
  expect(needsWelcome(d, false, null)).toBe(false);
});

test('the e2e builds skip it unless the page opts in', () => {
  const d = defaultSave();
  expect(needsWelcome(d, true, storage(null))).toBe(false);
  expect(needsWelcome(d, true, null)).toBe(false);
  expect(needsWelcome(d, true, storage('1'))).toBe(true);
  d.welcomed = 1;
  expect(needsWelcome(d, true, storage('1'))).toBe(false);
});

test('the first screen: the welcome before any update resume, else the resume, else the menu', () => {
  const resume = { scene: 'Select', data: { chapter: 2 } };
  expect(startScreenFor(true, resume)).toEqual({ scene: 'Welcome', data: {} });
  expect(startScreenFor(true, null)).toEqual({ scene: 'Welcome', data: {} });
  expect(startScreenFor(false, resume)).toBe(resume);
  expect(startScreenFor(false, null)).toEqual({ scene: 'Menu', data: {} });
});
