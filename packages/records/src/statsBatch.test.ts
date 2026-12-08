import { describe, expect, it } from 'vitest';
import { parseTotals } from './statsBatch';

const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
const level = (over: object = {}) => ({
  level: 'a',
  completed: true,
  bestMoves: 12,
  bestTimeMs: 34_000,
  medals: { moves: 'gold', time: 'silver', master: 'grandMaster' },
  attempts: 3,
  firstWin: 2,
  ...over,
});
const totals = (over: object = {}) => ({
  id: ID,
  version: '1.1.3',
  stamp: 1_700_000_000_000,
  launches: 2,
  playMs: 60_000,
  levels: [level()],
  ...over,
});
const all = () => true;

describe('parseTotals', () => {
  it('accepts well-formed totals', () => {
    expect(parseTotals(totals(), all)).toEqual(totals());
  });

  it('totals without settings are accepted', () => {
    const parsed = parseTotals(totals(), all);
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty('settings');
    expect(parsed).not.toHaveProperty('platform');
  });

  it('keeps good settings and platform', () => {
    const settings = { lang: 'fr', musicVolume: 0.5, cloud: true, ranking: 'anonymous' };
    expect(parseTotals(totals({ settings, platform: 'android' }), all)).toMatchObject({
      settings,
      platform: 'android',
    });
  });

  it('bad settings are dropped, the totals kept', () => {
    const settings = {
      lang: 'fr',
      unknown: 'x',
      touchControl: 'x'.repeat(17),
      repeatRate: 1001,
      dragStep: -1,
      sfxVolume: 'loud',
      music: 'yes',
      ranking: 'everyone',
      sfx: true,
    };
    const parsed = parseTotals(totals({ settings }), all);
    expect(parsed?.settings).toEqual({ lang: 'fr', sfx: true });
    expect(parsed?.launches).toBe(2);
    expect(parseTotals(totals({ settings: 'x' }), all)).not.toHaveProperty('settings');
  });

  it('platform must match [a-z0-9-]{1,16}', () => {
    for (const platform of ['Web', '', 'a'.repeat(17), 'we b', 3]) {
      expect(parseTotals(totals({ platform }), all)).not.toHaveProperty('platform');
    }
    expect(parseTotals(totals({ platform: 'a-1' }), all)?.platform).toBe('a-1');
  });

  it('drops unknown levels and keeps the rest', () => {
    const t = totals({ levels: [level({ level: 'a' }), level({ level: 'new' })] });
    const parsed = parseTotals(t, (l) => l === 'a');
    expect(parsed?.levels.map((l) => l.level)).toEqual(['a']);
  });

  it('accepts totals at the caps', () => {
    const t = totals({
      launches: 100_000,
      playMs: 36_000_000_000,
      levels: [level({ attempts: 100_000, firstWin: 100_000 })],
    });
    expect(parseTotals(t, all)).not.toBeNull();
  });

  it('firstWin may exceed attempts', () => {
    const t = totals({ levels: [level({ attempts: 2, firstWin: 5, completed: true })] });
    expect(parseTotals(t, all)?.levels[0]).toMatchObject({ attempts: 2, firstWin: 5 });
  });

  it.each([
    ['a bad id', totals({ id: 'short' })],
    ['a body with seq', { ...totals(), seq: 1 }],
    ['a body with a device', { ...totals(), device: 'DDDDDDDDDDDDDDDDDDDDDD' }],
    ['no stamp', totals({ stamp: undefined })],
    ['a negative stamp', totals({ stamp: -1 })],
    ['a fractional stamp', totals({ stamp: 1.5 })],
    ['a negative number', totals({ playMs: -1 })],
    ['launches 100 001', totals({ launches: 100_001 })],
    ['playMs 36 000 000 001', totals({ playMs: 36_000_000_001 })],
    ['attempts 100 001', totals({ levels: [level({ attempts: 100_001 })] })],
    ['firstWin 100 001', totals({ levels: [level({ firstWin: 100_001 })] })],
    ['a firstWin of 0', totals({ levels: [level({ firstWin: 0 })] })],
    ['an unknown medal', totals({ levels: [level({ medals: { moves: 'platinum' } })] })],
    ['firstWin on an uncompleted level', totals({ levels: [level({ completed: false })] })],
    ['a level twice', totals({ levels: [level(), level()] })],
  ])('refuses %s', (_name, t) => {
    expect(parseTotals(t, all)).toBeNull();
  });
});
