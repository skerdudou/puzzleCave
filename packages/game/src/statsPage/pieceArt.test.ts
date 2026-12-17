import { expect, test } from 'vitest';
import { ARCADE_CHUNKS } from '@puzzlecave/core';
import { pieceTiles } from './pieceArt';

test('every piece of the arcade has its tiles: one terrain a cell, its things over them', () => {
  for (const c of ARCADE_CHUNKS) {
    const t = pieceTiles(c.id)!;
    expect(t.terrain).toHaveLength(t.width * t.height);
    expect(t.height).toBe(c.rows.length);
    const text = c.rows.join('');
    expect(t.things).toHaveLength([...text].filter((x) => 'BkD'.includes(x)).length);
    expect(t.terrain.filter((x) => x.startsWith('WATER'))).toHaveLength(text.split('~').length - 1);
    expect(t.terrain.filter((x) => x.startsWith('GRAVEL'))).toHaveLength(
      text.split(',').length - 1,
    );
  }
});

test('the open column and an unknown id have no picture', () => {
  expect(pieceTiles('open')).toBeNull();
  expect(pieceTiles('nope')).toBeNull();
});
