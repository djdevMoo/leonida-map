import { describe, expect, it } from 'vitest';
import { districtAt, pointInRings, type District, type Ring } from './geo.ts';

const square = (x0: number, y0: number, size: number): Ring => [
  [x0, y0],
  [x0 + size, y0],
  [x0 + size, y0 + size],
  [x0, y0 + size],
  [x0, y0],
];

describe('pointInRings', () => {
  it('finds points inside and outside a square', () => {
    expect(pointInRings(5, 5, [square(0, 0, 10)])).toBe(true);
    expect(pointInRings(15, 5, [square(0, 0, 10)])).toBe(false);
  });

  it('treats several rings as separate polygons', () => {
    const rings = [square(0, 0, 10), square(20, 0, 10)];
    expect(pointInRings(25, 5, rings)).toBe(true);
    expect(pointInRings(15, 5, rings)).toBe(false);
  });

  it('treats a ring inside another as a hole', () => {
    const rings = [square(0, 0, 10), square(3, 3, 4)];
    expect(pointInRings(5, 5, rings)).toBe(false);
    expect(pointInRings(1, 1, rings)).toBe(true);
  });
});

describe('districtAt', () => {
  const districts: District[] = [
    { name: 'West', x: 5, y: 5, rings: [square(0, 0, 10)] },
    { name: 'East', x: 25, y: 5, rings: [square(20, 0, 10)] },
  ];

  it('names the containing district, or null', () => {
    expect(districtAt(2, 2, districts)).toBe('West');
    expect(districtAt(28, 9, districts)).toBe('East');
    expect(districtAt(15, 5, districts)).toBeNull();
  });
});
