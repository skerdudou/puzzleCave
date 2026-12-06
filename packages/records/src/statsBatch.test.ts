import { describe, expect, it } from 'vitest';
import { parseBatch } from './statsBatch';

const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
const level = (over: object = {}) => ({
  level: 'a',
  completed: true,
  bestMoves: 12,
  bestTimeMs: 34_000,
  medals: { moves: 'gold', time: 'silver', master: 'grandMaster' },
  attempts: 3,
  winAt: 2,
  ...over,
});
const batch = (over: object = {}) => ({
  id: ID,
  device: 'DDDDDDDDDDDDDDDDDDDDDD',
  seq: 1,
  version: '1.1.0',
  launches: 2,
  playMs: 60_000,
  levels: [level()],
  ...over,
});
const all = () => true;

describe('parseBatch', () => {
  it('accepts a well-formed batch', () => {
    expect(parseBatch(batch(), all)).toEqual(batch());
  });

  it('drops unknown levels and keeps the rest', () => {
    const b = batch({ levels: [level({ level: 'a' }), level({ level: 'new' })] });
    const parsed = parseBatch(b, (l) => l === 'a');
    expect(parsed?.levels.map((l) => l.level)).toEqual(['a']);
  });

  it.each([
    ['a bad id', batch({ id: 'short' })],
    ['a seq of 0', batch({ seq: 0 })],
    ['no device', batch({ device: undefined })],
    ['a bad device', batch({ device: 'short' })],
    ['a negative number', batch({ playMs: -1 })],
    ['launches 51', batch({ launches: 51 })],
    ['playMs above a day', batch({ playMs: 24 * 3600 * 1000 + 1 })],
    ['attempts 501', batch({ levels: [level({ attempts: 501 })] })],
    ['an unknown medal', batch({ levels: [level({ medals: { moves: 'platinum' } })] })],
    ['winAt above attempts', batch({ levels: [level({ attempts: 2, winAt: 3 })] })],
    ['winAt on an uncompleted level', batch({ levels: [level({ completed: false })] })],
    ['a level twice', batch({ levels: [level(), level()] })],
  ])('refuses %s', (_name, b) => {
    expect(parseBatch(b, all)).toBeNull();
  });
});
