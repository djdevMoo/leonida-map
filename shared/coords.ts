/**
 * Coordinate maths shared by the pipeline, the web app and the Worker.
 *
 * Map units: 0..1024 across the whole map at zoom 0, y grows southwards.
 * Game units: centred on 0, y grows northwards. 1 map unit = 32 game units.
 */

export const MAP_SIZE = 1024;
export const GAME_UNITS_PER_MAP_UNIT = 32;
const GAME_HALF = (MAP_SIZE / 2) * GAME_UNITS_PER_MAP_UNIT; // 16384

/** Metres per game unit. Assumed 1 until checked in game (see docs/DECISIONS.md). */
export const METRES_PER_GAME_UNIT = 1;

export interface MapPoint {
  x: number;
  y: number;
}

export interface GamePoint {
  gx: number;
  gy: number;
}

export function gameToMap({ gx, gy }: GamePoint): MapPoint {
  return {
    x: (gx + GAME_HALF) / GAME_UNITS_PER_MAP_UNIT,
    y: (GAME_HALF - gy) / GAME_UNITS_PER_MAP_UNIT,
  };
}

export function mapToGame({ x, y }: MapPoint): GamePoint {
  return {
    gx: x * GAME_UNITS_PER_MAP_UNIT - GAME_HALF,
    gy: GAME_HALF - y * GAME_UNITS_PER_MAP_UNIT,
  };
}

export function mapUnitsToMetres(units: number): number {
  return units * GAME_UNITS_PER_MAP_UNIT * METRES_PER_GAME_UNIT;
}

export function mapDistance(a: MapPoint, b: MapPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const QUANT_MAX = 0xffff;

/** Quantise a map coordinate (0..1024) to uint16. Step is 1024 / 65535 ≈ 0.0156 units (about 0.5 m). */
export function quantise(value: number): number {
  const clamped = Math.min(MAP_SIZE, Math.max(0, value));
  return Math.round((clamped / MAP_SIZE) * QUANT_MAX);
}

export function dequantise(q: number): number {
  return (q / QUANT_MAX) * MAP_SIZE;
}

/** Largest error quantise→dequantise can introduce, in map units. */
export const QUANT_MAX_ERROR = MAP_SIZE / QUANT_MAX / 2;
