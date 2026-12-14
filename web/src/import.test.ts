import { describe, expect, it } from 'vitest';
import type { Data } from './data.ts';
import { linesOf, matchLines, tidy } from './import.ts';

describe('progress import', () => {
  it('tidies names', () => {
    expect(tidy('  Jack of Hearts card: Jada Watts (Gold) ')).toBe('jack of hearts card jada watts gold');
    expect(tidy('Café Mañana’s')).toBe('cafe mananas');
  });

  it('reads lines, CSV first columns and id lists', () => {
    expect(linesOf('name,found\n"Starlet Motel, Room 2",yes\nDelights\n\nsafehouse-003,nightclub-002')).toEqual([
      'Starlet Motel, Room 2',
      'Delights',
      'safehouse-003',
      'nightclub-002',
    ]);
    expect(linesOf('Bocamar Bridge\tdone')).toEqual(['Bocamar Bridge']);
  });

  it('matches ids and unique names, and lists shared or unknown ones', () => {
    const ids = ['a-1', 'b-2', 'c-3', 'd-4'];
    const data = { index: new Map(ids.map((id, i) => [id, i])), pins: { ids } } as unknown as Data;
    const names = ['Starlet Motel', 'Hoop', 'Hoop', 'Delights'];
    const r = matchLines(['c-3', 'starlet motel', 'HOOP', 'Nowhere', 'Delights'], data, names, (id) => id === 'd-4');
    expect(r.matched.sort()).toEqual([0, 2, 3]);
    expect(r.ambiguous).toEqual([{ line: 'HOOP', count: 2 }]);
    expect(r.unmatched).toEqual(['Nowhere']);
    expect(r.already).toBe(1);
  });
});
