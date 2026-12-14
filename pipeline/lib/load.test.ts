import { describe, expect, it } from 'vitest';
import type { District } from '../../shared/geo.ts';
import { enrich, parseDescription } from './load.ts';
import type { Location } from './upstream.ts';

describe('parseDescription', () => {
  it('splits prose from Label: value facts', () => {
    const d = parseDescription(
      'Ultimate Edition exclusive; Mod shop known for its custom rims and interiors. Part of the Ultimate Edition; Specialty: Donks',
    );
    expect(d.summary).toBe(
      'Ultimate Edition exclusive; Mod shop known for its custom rims and interiors. Part of the Ultimate Edition',
    );
    expect(d.facts).toEqual([{ label: 'Specialty', value: 'Donks' }]);
  });

  it('copes with empty and missing descriptions', () => {
    expect(parseDescription('')).toEqual({ summary: '', facts: [] });
    expect(parseDescription(undefined)).toEqual({ summary: '', facts: [] });
  });

  it('keeps a plain sentence with a colon later on as prose', () => {
    const d = parseDescription('Behind the motel sign, look up: it is on the roof.');
    expect(d.facts).toEqual([]);
  });
});

describe('enrich', () => {
  const districts: District[] = [
    {
      name: 'Port Gellhorn',
      x: 5,
      y: 5,
      rings: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
      ],
    },
  ];
  const loc = (id: string, x: number, y: number, area?: string): Location => ({
    id,
    kind: 'card',
    type: 'Card',
    name: id,
    x,
    y,
    description: '',
    ...(area ? { area } : {}),
  });

  it('keeps upstream areas and fills missing ones from districts', () => {
    const [a, b, c] = enrich([loc('a', 1, 1, 'Somewhere'), loc('b', 2, 2), loc('c', 50, 50)], districts, {});
    expect([a!.area_resolved, a!.area_source]).toEqual(['Somewhere', 'upstream']);
    expect([b!.area_resolved, b!.area_source, b!.area]).toEqual(['Port Gellhorn', 'district', undefined]);
    expect([c!.area_resolved, c!.area_source]).toEqual([null, null]);
  });

  it('applies overrides before assigning areas', () => {
    const [e] = enrich([loc('a', 50, 50)], districts, { a: { x: 3, y: 3, note: 'Behind the sign' } });
    expect(e).toMatchObject({ x: 3, y: 3, area_resolved: 'Port Gellhorn', overridden: true });
    expect(e!.override_note).toBe('Behind the sign');
  });
});
