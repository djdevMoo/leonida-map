import { describe, expect, it } from 'vitest';
import { TILE_BOUNDS, fromLngLat, toAppZoom, toLngLat, toMapZoom } from './projection.ts';

describe('projection', () => {
  it('puts the PMTiles header bounds exactly on the tile edges in map units', () => {
    const nw = fromLngLat(-37.96875, 35.4606699);
    const se = fromLngLat(-8.4375, 9.7956776);
    expect(nw.x).toBeCloseTo(TILE_BOUNDS.minX, 3);
    expect(nw.y).toBeCloseTo(TILE_BOUNDS.minY, 3);
    expect(se.x).toBeCloseTo(TILE_BOUNDS.maxX, 3);
    expect(se.y).toBeCloseTo(TILE_BOUNDS.maxY, 3);
  });

  it('round-trips map units', () => {
    for (const [x, y] of [
      [312.8, 400.1],
      [160, 800],
      [503.9, 489.7],
    ] as const) {
      const [lng, lat] = toLngLat(x, y);
      const back = fromLngLat(lng, lat);
      expect(back.x).toBeCloseTo(x, 9);
      expect(back.y).toBeCloseTo(y, 9);
    }
  });

  it('shifts zoom by 4 (8192-unit world drawn 512 px wide at zoom 0)', () => {
    expect(toMapZoom(4)).toBe(8);
    expect(toAppZoom(9)).toBe(5);
  });
});
