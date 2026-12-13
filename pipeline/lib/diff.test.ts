import { describe, expect, it } from 'vitest';
import { diffLocations, formatDiff } from './diff.ts';

const p = (id: string, name: string, x: number, y: number) => ({ id, name, x, y });

describe('diffLocations', () => {
  it('finds added, removed, moved and renamed ids', () => {
    const before = [p('a', 'A', 0, 0), p('b', 'B', 10, 10), p('c', 'C', 5, 5), p('d', 'D', 1, 1)];
    const after = [p('a', 'A', 0.5, 0.5), p('b', 'B', 12, 10), p('c', 'C two', 5, 5), p('e', 'E', 3, 3)];
    const d = diffLocations(before, after);

    expect(d.added.map((l) => l.id)).toEqual(['e']);
    expect(d.removed.map((l) => l.id)).toEqual(['d']);
    expect(d.moved.map((m) => m.id)).toEqual(['b']); // 'a' moved only 0.71 units
    expect(d.renamed).toEqual([{ id: 'c', from: 'C', to: 'C two' }]);
  });

  it('reports nothing for identical lists', () => {
    const list = [p('a', 'A', 1, 2)];
    const d = diffLocations(list, list);
    expect(formatDiff(d)).toBe('Locations: +0 added, -0 removed, 0 moved > 1 unit, 0 renamed');
  });
});
