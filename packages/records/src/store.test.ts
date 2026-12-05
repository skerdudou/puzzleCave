import { describe, expect, it } from 'vitest';
import { MemoryStore, type NewEntry } from './store';

const row = (moves: number, level = 'pc-04'): NewEntry => ({
  level,
  moves,
  mode: 'normal',
  by: 'ABC',
  at: 0,
  solution: 'U',
  fp: 'aaaaaaaa',
});

describe('MemoryStore (the behaviour of the D1 store)', () => {
  it('inserts entries with increasing ids, listed by level', async () => {
    const store = new MemoryStore();
    const a = await store.insert(row(50));
    const b = await store.insert(row(50));
    await store.insert(row(40, 'pc-07'));
    expect(b).toBeGreaterThan(a);
    expect(await store.list('pc-04')).toEqual([
      { id: a, ...row(50) },
      { id: b, ...row(50) },
    ]);
    expect((await store.all()).map((e) => e.level)).toEqual(['pc-04', 'pc-04', 'pc-07']);
  });

  it("prunes a level's entries but the kept ids, other levels untouched", async () => {
    const store = new MemoryStore();
    const ids = [];
    for (const m of [10, 20, 30]) ids.push(await store.insert(row(m)));
    await store.insert(row(5, 'pc-07'));
    await store.prune('pc-04', [ids[0]!, ids[2]!], ids[2]!);
    expect((await store.list('pc-04')).map((e) => e.moves)).toEqual([10, 30]);
    await store.prune('pc-04', [], ids[2]!);
    expect(await store.list('pc-04')).toEqual([]);
    expect(await store.list('pc-07')).toHaveLength(1);
  });

  it('leaves the entries above `upTo`: inserted after the ranking was read', async () => {
    const store = new MemoryStore();
    const seen = await store.insert(row(10));
    await store.insert(row(20)); // written meanwhile
    await store.prune('pc-04', [], seen);
    expect((await store.list('pc-04')).map((e) => e.moves)).toEqual([20]);
  });

  it('hands out copies', async () => {
    const store = new MemoryStore();
    await store.insert(row(50));
    (await store.list('pc-04'))[0]!.moves = 1;
    expect((await store.list('pc-04'))[0]!.moves).toBe(50);
  });
});
