import { describe, expect, it } from 'vitest';
import { issueFor } from './issue';
import type { NewEntry } from './store';

const record: NewEntry = {
  level: 'pc-42',
  moves: 6,
  mode: 'master',
  by: 'ABC',
  at: Date.UTC(2026, 11, 5, 10, 30),
  solution: 'RRDDLU',
  fp: '1234abcd',
  owner: '',
};

describe('issueFor', () => {
  it('titles a beaten record with the old count', () => {
    expect(issueFor(record, { moves: 37, by: 'XYZ' }, 'The Cave').title).toBe(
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

  it('gives the level, mode, previous record, date and the solution as a .sol only', () => {
    const { body } = issueFor(record, { moves: 37, by: 'XYZ' }, 'The Cave');
    for (const part of [
      'pc-42',
      'The Cave',
      'master',
      '6',
      '37',
      'Previous record: 37 by XYZ',
      '2026-12-05T10:30:00.000Z',
      // the submission's day: the ranking's date of the saved solution
      '```\n# best known — not proven optimal\n# by ABC 2026-12-05\nv1:',
    ])
      expect(body).toContain(part);
    // one fenced block, the .sol: no letters form
    expect(body.match(/```/g)?.length).toBe(2);
    expect(body).not.toContain('Letters');
    expect(body).not.toContain('RRDDLU');
  });

  it('names no author for a previous record without one', () => {
    const { title, body } = issueFor(record, { moves: 37, by: null }, 'The Cave');
    expect(title).toBe('pc-42: 6 moves by ABC (record was 37)');
    expect(body).toContain('Previous record: 37\n');
  });

  it('writes no # by line for an anonymous record', () => {
    const { title, body } = issueFor({ ...record, by: '???' }, undefined, 'The Cave');
    expect(title).toBe('pc-42: 6 moves, anonymous (first record)');
    expect(body).toContain('```\n# best known — not proven optimal\nv1:');
    expect(body).not.toContain('# by');
  });

  it("writes the .sol header in the tools' format, keeping a known lower bound", () => {
    const { body } = issueFor(record, undefined, 'The Cave', 5);
    expect(body).toContain(
      '```\n# best known — not proven optimal (proven lower bound ≥ 5)\n# by ABC 2026-12-05\nv1:',
    );
  });
});
