import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ownerOf, RANKING_ID_RE } from './owner';

describe('RANKING_ID_RE', () => {
  it('takes 22 base64url characters only', () => {
    expect(RANKING_ID_RE.test('AAAAAAAAAAAAAAAAAAAAAA')).toBe(true);
    expect(RANKING_ID_RE.test('aZ09_-aZ09_-aZ09_-aZ09')).toBe(true);
    for (const bad of [
      '',
      'A'.repeat(21),
      'A'.repeat(23),
      `${'A'.repeat(21)}=`,
      `${'A'.repeat(21)}+`,
    ])
      expect(RANKING_ID_RE.test(bad)).toBe(false);
  });
});

describe('ownerOf', () => {
  it('is the hex SHA-256 of the id, never the id itself', async () => {
    const id = 'aZ09_-aZ09_-aZ09_-aZ09';
    const owner = await ownerOf(id);
    expect(owner).toBe(createHash('sha256').update(id).digest('hex'));
    expect(owner).toMatch(/^[0-9a-f]{64}$/);
    expect(owner).not.toContain(id);
  });

  it('gives two ids two owners', async () => {
    expect(await ownerOf('A'.repeat(22))).not.toBe(await ownerOf('B'.repeat(22)));
  });
});
