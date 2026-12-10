import { describe, expect, it } from 'vitest';
import {
  ARCADE_TOP,
  D1ArcadeStore,
  MemoryArcadeStore,
  type ArcadeRow,
  type ArcadeStore,
} from './arcadeStore';
import { sqliteD1 } from './sqliteD1';

const row = (owner: string, seed: number, ticks: number, at: number, by = 'ABC') => ({
  owner,
  seed,
  by,
  ticks,
  at,
  run: `arcade ${seed} ${ticks}`,
});

const withoutRun = ({ run: _run, ...r }: ArcadeRow & { run: string }): ArcadeRow => r;

// the memory store the route tests use must behave as the D1 one
const stores: [string, () => ArcadeStore][] = [
  ['MemoryArcadeStore', () => new MemoryArcadeStore()],
  ['D1ArcadeStore', () => new D1ArcadeStore(sqliteD1())],
];

describe.each(stores)('%s', (_name, make) => {
  it('lists the rows best first, the earlier first on equal ticks', async () => {
    const store = make();
    const rows = [
      row('a', 1, 100, 5),
      row('b', 2, 300, 9),
      row('c', 3, 100, 2),
      row('d', 4, 300, 1),
    ];
    for (const r of rows) await store.put(r);
    expect((await store.board()).map((e) => e.owner)).toEqual(['d', 'b', 'c', 'a']);
    expect((await store.board())[0]).toEqual(withoutRun(rows[3]!));
  });

  it("replaces the owner's row", async () => {
    const store = make();
    await store.put(row('a', 1, 100, 5));
    await store.put(row('a', 2, 200, 6));
    expect(await store.board()).toEqual([withoutRun(row('a', 2, 200, 6))]);
  });

  it('keeps the best ARCADE_TOP rows', async () => {
    const store = make();
    for (let i = 0; i < ARCADE_TOP + 5; i++) await store.put(row(`o${i}`, i, 1000 + i, 1));
    const rows = await store.board();
    expect(rows).toHaveLength(ARCADE_TOP);
    expect(rows[0]!.ticks).toBe(1000 + ARCADE_TOP + 4);
    expect(rows.at(-1)!.ticks).toBe(1005);
  });

  it("moves the adopted owner's row to the new one", async () => {
    const store = make();
    await store.put(row('from', 1, 100, 5));
    await store.put(row('other', 2, 90, 5));
    await store.adopt('from', 'to');
    expect((await store.board()).map((e) => [e.owner, e.seed])).toEqual([
      ['to', 1],
      ['other', 2],
    ]);
  });

  it.each([
    ['from beats to', 200, 5, 1],
    ['to beats from', 50, 5, 2],
    ['equal ticks, from earlier', 100, 4, 1],
    ['equal ticks, from later', 100, 6, 2],
    ['a full tie keeps to', 100, 5, 2],
  ])('adopt with both rows: %s', async (_label, fromTicks, fromAt, winnerSeed) => {
    const store = make();
    await store.put(row('from', 1, fromTicks, fromAt));
    await store.put(row('to', 2, 100, 5));
    await store.adopt('from', 'to');
    expect((await store.board()).map((e) => [e.owner, e.seed])).toEqual([['to', winnerSeed]]);
  });

  it('adopt with no row on either side does nothing', async () => {
    const store = make();
    await store.put(row('other', 2, 90, 5));
    await store.adopt('from', 'to');
    expect((await store.board()).map((e) => e.owner)).toEqual(['other']);
    // a row only on the `to` side stays
    await store.adopt('from', 'other');
    expect((await store.board()).map((e) => e.owner)).toEqual(['other']);
  });

  it('renames and forgets an owner, others untouched', async () => {
    const store = make();
    await store.put(row('a', 1, 100, 5, 'AAA'));
    await store.put(row('b', 2, 90, 5, 'BBB'));
    await store.rename('a', 'XYZ');
    await store.rename('nobody', 'XYZ');
    expect((await store.board()).map((e) => e.by)).toEqual(['XYZ', 'BBB']);
    await store.forget('a');
    expect((await store.board()).map((e) => e.owner)).toEqual(['b']);
  });
});
