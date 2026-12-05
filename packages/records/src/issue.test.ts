import { describe, expect, it } from 'vitest';
import { issueFor } from './issue';
import type { StoredRecord } from './store';

const record: StoredRecord = {
  level: 'pc-42',
  moves: 6,
  mode: 'master',
  by: 'ABC',
  at: Date.UTC(2026, 11, 5, 10, 30),
  solution: 'RRDDLU',
  fp: '1234abcd',
};

describe('issueFor', () => {
  it('titles a beaten record with the old count', () => {
    expect(issueFor(record, { moves: 37, by: 'PFO' }, 'The Cave').title).toBe(
      'pc-42: 6 moves by ABC (record was 37)',
    );
  });

  it('titles a first record', () => {
    expect(issueFor(record, undefined, 'The Cave').title).toBe(
      'pc-42: 6 moves by ABC (first record)',
    );
  });

  it('labels it a record, and asks to check the solver below the proven lower bound', () => {
    expect(issueFor(record, undefined, 'The Cave').labels).toEqual(['record']);
    expect(issueFor(record, undefined, 'The Cave', 6).labels).toEqual(['record']);
    expect(issueFor(record, undefined, 'The Cave', 7).labels).toEqual(['record', 'check-solver']);
  });

  it('gives the level, mode, previous record, date and the solution in both forms', () => {
    const { body } = issueFor(record, { moves: 37, by: 'PFO' }, 'The Cave');
    for (const part of [
      'pc-42',
      'The Cave',
      'master',
      '6',
      '37',
      'PFO',
      '2026-12-05T10:30:00.000Z',
      '```\n# best known — not proven optimal\n# by ABC\nv1:',
      'RRDDLU',
    ])
      expect(body).toContain(part);
    expect(body.match(/```/g)?.length).toBe(4);
  });

  it("writes the .sol header in the tools' format, keeping a known lower bound", () => {
    const { body } = issueFor(record, undefined, 'The Cave', 5);
    expect(body).toContain(
      '```\n# best known — not proven optimal (proven lower bound ≥ 5)\n# by ABC\nv1:',
    );
  });
});
