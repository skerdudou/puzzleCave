import { describe, expect, it } from 'vitest';
import { sqliteD1 } from './sqliteD1';
import { D1Store, MemoryStore, type NewEntry, type RecordStore } from './store';

let nextOwner = 1;
const row = (moves: number, level = 'pc-04', over: Partial<NewEntry> = {}): NewEntry => ({
  level,
  moves,
  mode: 'normal',
  by: 'ABC',
  at: 0,
  solution: 'U',
  fp: 'aaaaaaaa',
  owner: `owner-${nextOwner++}`,
  ...over,
});

describe('MemoryStore (the behaviour of the D1 store)', () => {
  it('inserts entries with increasing ids, listed by level', async () => {
    const store = new MemoryStore();
    const r1 = row(50);
    const r2 = row(50);
    const a = await store.insert(r1);
    const b = await store.insert(r2);
    await store.insert(row(40, 'pc-07'));
    expect(b).toBeGreaterThan(a);
    expect(await store.list('pc-04')).toEqual([
      { id: a, ...r1 },
      { id: b, ...r2 },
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

// the same behaviour from both stores: the D1 one over a real SQLite, its migrations applied
describe.each([
  ['MemoryStore', () => new MemoryStore()],
  ['D1Store', () => new D1Store(sqliteD1())],
] as [string, () => RecordStore][])('%s: owners', (_name, make) => {
  const moves = async (store: RecordStore, level = 'pc-04') =>
    (await store.list(level)).map((e) => [e.owner, e.moves]);

  it('refuses a second entry of the same owner on a level (the unique index)', async () => {
    const store = make();
    await store.insert(row(10, 'pc-04', { owner: 'o1' }));
    await expect(store.insert(row(9, 'pc-04', { owner: 'o1' }))).rejects.toThrow();
    await store.insert(row(9, 'pc-07', { owner: 'o1' }));
    expect(await moves(store)).toEqual([['o1', 10]]);
  });

  it("finds an owner's entry on a level, or null", async () => {
    const store = make();
    const id = await store.insert(row(10, 'pc-04', { owner: 'o1' }));
    await store.insert(row(8, 'pc-04', { owner: 'o2' }));
    expect(await store.ownEntry('pc-04', 'o1')).toMatchObject({ id, moves: 10, owner: 'o1' });
    expect(await store.ownEntry('pc-07', 'o1')).toBeNull();
    expect(await store.ownEntry('pc-04', 'o3')).toBeNull();
  });

  it("replaces the owner's old entry by the new one, or only inserts without one", async () => {
    const store = make();
    const old = await store.insert(row(10, 'pc-04', { owner: 'o1' }));
    const id = await store.replace(row(8, 'pc-04', { owner: 'o1' }), old);
    expect(id).toBeGreaterThan(old);
    expect(await store.list('pc-04')).toEqual([expect.objectContaining({ id, moves: 8 })]);
    const other = await store.replace(row(9, 'pc-04', { owner: 'o2' }), null);
    expect((await store.list('pc-04')).map((e) => e.id)).toEqual([id, other]);
  });

  it('renames every entry of the owner, answering how many', async () => {
    const store = make();
    await store.insert(row(10, 'pc-04', { owner: 'o1', by: 'ABC' }));
    await store.insert(row(10, 'pc-07', { owner: 'o1', by: 'ABC' }));
    await store.insert(row(10, 'pc-08', { owner: 'o2', by: 'XYZ' }));
    expect(await store.rename('o1', '???')).toBe(2);
    expect((await store.all()).map((e) => e.by)).toEqual(['???', '???', 'XYZ']);
    expect(await store.rename('o3', 'DEF')).toBe(0);
  });

  it('forgets every entry of the owner, and only those', async () => {
    const store = make();
    await store.insert(row(10, 'pc-04', { owner: 'o1' }));
    await store.insert(row(10, 'pc-07', { owner: 'o1' }));
    await store.insert(row(10, 'pc-04', { owner: 'o2' }));
    await store.forget('o1');
    expect((await store.all()).map((e) => e.owner)).toEqual(['o2']);
  });

  it('adopts: per level the better of the two (moves, then the earlier date), the rest moved', async () => {
    const store = make();
    // pc-04: from is better; pc-07: to is better; pc-08: equal moves, from earlier;
    // pc-09: equal moves and date, to kept; pc-10: from only; pc-11: to only; another owner untouched
    await store.insert(row(10, 'pc-04', { owner: 'from', by: 'FRM' }));
    await store.insert(row(12, 'pc-04', { owner: 'to', by: 'TOO' }));
    await store.insert(row(12, 'pc-07', { owner: 'from' }));
    await store.insert(row(10, 'pc-07', { owner: 'to' }));
    await store.insert(row(10, 'pc-08', { owner: 'from', at: 1 }));
    await store.insert(row(10, 'pc-08', { owner: 'to', at: 2 }));
    await store.insert(row(10, 'pc-09', { owner: 'from', at: 5, by: 'FRM' }));
    await store.insert(row(10, 'pc-09', { owner: 'to', at: 5, by: 'TOO' }));
    await store.insert(row(20, 'pc-10', { owner: 'from' }));
    await store.insert(row(30, 'pc-11', { owner: 'to' }));
    await store.insert(row(5, 'pc-04', { owner: 'else' }));
    await store.adopt('from', 'to');
    const all = (await store.all()).map((e) => [e.level, e.owner, e.moves, e.at, e.by]).sort();
    expect(all).toEqual(
      [
        ['pc-04', 'else', 5, 0, 'ABC'],
        ['pc-04', 'to', 10, 0, 'FRM'],
        ['pc-07', 'to', 10, 0, 'ABC'],
        ['pc-08', 'to', 10, 1, 'ABC'],
        ['pc-09', 'to', 10, 5, 'TOO'],
        ['pc-10', 'to', 20, 0, 'ABC'],
        ['pc-11', 'to', 30, 0, 'ABC'],
      ].sort(),
    );
  });

  it('keeps the best id-less record per level, only ever lowered', async () => {
    const store = make();
    expect(await store.anonBest('pc-04')).toBeNull();
    await store.setAnonBest('pc-04', 50, 1);
    expect(await store.anonBest('pc-04')).toBe(50);
    await store.setAnonBest('pc-04', 60, 2);
    expect(await store.anonBest('pc-04')).toBe(50);
    await store.setAnonBest('pc-04', 40, 3);
    expect(await store.anonBest('pc-04')).toBe(40);
    expect(await store.anonBest('pc-07')).toBeNull();
  });
});

describe('migration 0003', () => {
  it('the entries table has an owner column, empty by default', async () => {
    const db = sqliteD1();
    await db
      .prepare(
        `INSERT INTO entries (level, moves, mode, by, at, solution, fp) VALUES ('pc-04', 1, 'normal', 'ABC', 0, 'U', 'f')`,
      )
      .run();
    expect(await db.prepare('SELECT owner FROM entries').first()).toEqual({ owner: '' });
  });
});
