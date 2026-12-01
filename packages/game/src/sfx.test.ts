import { expect, test } from 'vitest';
import type { GameEvent } from '@puzzlecave/core';
import { sfxFor } from './sfx';

const at = { x: 0, y: 0 };
const moved: GameEvent = { type: 'moved', from: at, to: at };

test.each<[GameEvent[], string]>([
  [[], 'bump'],
  [[{ type: 'turned', facing: 'up' }], 'bump'],
  [[moved], 'step'],
  [[moved, { type: 'pushed', from: at, to: at }], 'push'],
  [[moved, { type: 'pushed', from: at, to: at }, { type: 'blockSank', at }], 'sink'],
  [[moved, { type: 'keyPicked', at }], 'key'],
  [[moved, { type: 'doorOpened', at }], 'door'],
  [[moved, { type: 'drowned', at }], 'drown'],
  [[moved, { type: 'won' }], 'win'],
])('%j sounds as %s', (events, sound) => {
  expect(sfxFor(events)).toBe(sound);
});
