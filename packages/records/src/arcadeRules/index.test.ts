import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { arcade } from '@puzzlecave/core';
import frozenMeta from './frozen.json';
import { FROZEN_ENGINES } from './frozen.gen';
import { engineFor, rulesOf } from './index';
import { FROZEN_FILES, rulesPrint, type FrozenMeta, type RulesEngine } from './meta';

const here = fileURLToPath(new URL('.', import.meta.url));
const META = frozenMeta as Record<string, FrozenMeta>;
const DAY = 24 * 3600 * 1000;

describe('arcade rules', () => {
  it("reads a run's rules number (none: 1)", () => {
    expect(rulesOf('arcade 5 8 4r')).toBe(1);
    expect(rulesOf('arcade/3 5 8 4r')).toBe(3);
    expect(rulesOf('  arcade/12 5 0')).toBe(12);
    for (const bad of ['', 'nonsense', 'arcade/0 5 0', 'arcade/x 5 0', 'arcade5 0'])
      expect(rulesOf(bad)).toBeNull();
  });

  it("replays the current rules with the core's engine, grace or not", () => {
    expect(engineFor(arcade.RULES, 0, false)).toBe(arcade);
    expect(engineFor(arcade.RULES, 0, true)).toBe(arcade);
  });

  it("calls rules newer than the Worker's 'newer' (sent again later)", () => {
    expect(engineFor(arcade.RULES + 1, 0, true)).toBe('newer');
  });

  it('replays older rules with their frozen copy until the end of its day, with grace only', () => {
    const old = { RULES: 0 } as unknown as RulesEngine;
    const engines = { [-1]: old };
    const meta = { '-1': { acceptUntil: '2026-12-22', print: '' } };
    const day = Date.parse('2026-12-22T00:00:00Z');
    const at = (now: number, grace: boolean) => engineFor(-1, now, grace, engines, meta);
    expect(at(day + DAY - 1, true)).toBe(old);
    expect(at(day + DAY, true)).toBe('outdated');
    expect(at(day, false)).toBe('outdated');
    // no copy, or no day: outdated
    expect(engineFor(-1, day, true, {}, meta)).toBe('outdated');
    expect(engineFor(-1, day, true, engines, {})).toBe('outdated');
  });

  it('has a frozen copy of every older rules, never edited, its number its own', () => {
    for (let r = 1; r < arcade.RULES; r++) {
      expect(FROZEN_ENGINES[r], `rules ${r}: npm run arcade:freeze`).toBeDefined();
      expect(META[String(r)], `rules ${r} in frozen.json`).toBeDefined();
    }
    for (const [r, meta] of Object.entries(META)) {
      const dir = `${here}/v${r}/`;
      for (const f of FROZEN_FILES) expect(existsSync(dir + f), dir + f).toBe(true);
      expect(
        rulesPrint((f) => readFileSync(dir + f, 'utf8')),
        `v${r} was edited`,
      ).toBe(meta.print);
      expect(meta.acceptUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(FROZEN_ENGINES[Number(r)]!.RULES).toBe(Number(r));
      expect(Number(r)).toBeLessThan(arcade.RULES);
    }
  });
});
