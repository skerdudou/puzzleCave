import { describe, expect, it } from 'vitest';
import { MemoryStore, type StoredRecord } from './store';

const rec = (moves: number, fp = 'aaaaaaaa'): StoredRecord => ({
  level: 'pc-04',
  moves,
  mode: 'normal',
  by: 'ABC',
  at: 0,
  solution: 'U',
  fp,
});

describe('MemoryStore.put (the rule of the D1 upsert)', () => {
  it('writes a new level', async () => {
    expect(await new MemoryStore().put(rec(50))).toBe(true);
  });

  it('replaces a record only by a better one on the same layout', async () => {
    const store = new MemoryStore();
    await store.put(rec(50));
    expect(await store.put(rec(50))).toBe(false);
    expect(await store.put(rec(60))).toBe(false);
    expect((await store.get('pc-04'))?.moves).toBe(50);
    expect(await store.put(rec(40))).toBe(true);
    expect((await store.get('pc-04'))?.moves).toBe(40);
  });

  it('replaces a record of another layout whatever its moves', async () => {
    const store = new MemoryStore();
    await store.put(rec(10, 'old00000'));
    expect(await store.put(rec(90))).toBe(true);
    expect(await store.get('pc-04')).toEqual(rec(90));
  });
});
