import { afterEach, expect, test, vi } from 'vitest';
import { onSceneKeyDown } from './sceneKeys';

afterEach(() => void vi.unstubAllGlobals());

const scene = () => ({ sys: { isActive: () => true }, events: { once: () => {} } });
const press = (target: EventTarget) =>
  target.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));

test('keys reach the scene', () => {
  const target = new EventTarget();
  const seen: string[] = [];
  onSceneKeyDown(scene(), (e) => seen.push(e.key), target);
  press(target);
  expect(seen).toEqual(['Escape']);
});

test('keys are not handled while a choice page is open over the game', () => {
  vi.stubGlobal('document', {
    querySelector: (s: string) => (s === '[role="dialog"]' ? {} : null),
  });
  const target = new EventTarget();
  const seen: string[] = [];
  onSceneKeyDown(scene(), (e) => seen.push(e.key), target);
  press(target);
  expect(seen).toEqual([]);
});
