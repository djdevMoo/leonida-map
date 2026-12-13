import { describe, expect, it } from 'vitest';
import {
  QUANT_MAX_ERROR,
  dequantise,
  gameToMap,
  mapDistance,
  mapToGame,
  mapUnitsToMetres,
  quantise,
} from './coords.ts';

describe('game <-> map coordinates', () => {
  it('puts the game origin at the centre of the map', () => {
    expect(gameToMap({ gx: 0, gy: 0 })).toEqual({ x: 512, y: 512 });
  });

  it('maps the north-west game corner to map (0, 0)', () => {
    expect(gameToMap({ gx: -16384, gy: 16384 })).toEqual({ x: 0, y: 0 });
  });

  it('flips y: game north is map up (smaller y)', () => {
    expect(gameToMap({ gx: 0, gy: 3200 }).y).toBe(412);
  });

  it('round-trips', () => {
    const p = { x: 312.8, y: 400.1 };
    const back = gameToMap(mapToGame(p));
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
  });
});

describe('distances', () => {
  it('converts map units to metres at 32 m per unit', () => {
    expect(mapUnitsToMetres(1)).toBe(32);
    expect(mapUnitsToMetres(3)).toBe(96);
  });

  it('measures straight-line distance in map units', () => {
    expect(mapDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });
});

describe('uint16 quantisation', () => {
  it('keeps the ends exact', () => {
    expect(quantise(0)).toBe(0);
    expect(quantise(1024)).toBe(0xffff);
    expect(dequantise(0xffff)).toBe(1024);
  });

  it('clamps out-of-range values', () => {
    expect(quantise(-5)).toBe(0);
    expect(quantise(2000)).toBe(0xffff);
  });

  it('stays within half a step (about 0.008 units)', () => {
    for (const v of [0.001, 1.5, 312.8, 400.1, 511.99, 1023.7]) {
      expect(Math.abs(dequantise(quantise(v)) - v)).toBeLessThanOrEqual(QUANT_MAX_ERROR + 1e-12);
    }
    expect(QUANT_MAX_ERROR).toBeLessThan(0.008);
  });
});
