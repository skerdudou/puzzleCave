import { expect, test } from 'vitest';
import { defaultSave } from './save';
import { E2E_WELCOME_KEY, needsWelcome } from './welcome';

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
