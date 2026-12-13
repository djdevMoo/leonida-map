/**
 * Map units ↔ MapLibre (Web Mercator) for the upstream base map tiles.
 *
 * Read from the PMTiles header (data/tiles/*.pmtiles): bounds lng -37.96875..-8.4375 and lat 9.7957..35.4607.
 * Those edges land exactly on map units 160 and 832 (x) and 160 and 800 (y) when the 1024-unit square sits in
 * a world WORLD units wide at OFFSET on both axes. MapLibre draws that world 512·2^z px wide.
 *
 * "App zoom" is the zoom the brief and deep links use: 1024 units span 1024·2^z px, so 2^z px per map unit.
 * MapLibre zoom = app zoom + ZOOM_SHIFT.
 */

export const WORLD = 8192;
export const OFFSET = 3072;
export const ZOOM_SHIFT = Math.log2(WORLD / 512); // 4

/** Map units the base map tiles cover. */
export const TILE_BOUNDS = { minX: 160, minY: 160, maxX: 832, maxY: 800 } as const;

export function toLngLat(x: number, y: number): [number, number] {
  const mx = (x + OFFSET) / WORLD;
  const my = (y + OFFSET) / WORLD;
  return [mx * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI];
}

export function fromLngLat(lng: number, lat: number): { x: number; y: number } {
  const mx = (lng + 180) / 360;
  const s = Math.sin((lat * Math.PI) / 180);
  const my = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  return { x: mx * WORLD - OFFSET, y: my * WORLD - OFFSET };
}

export const toMapZoom = (appZoom: number) => appZoom + ZOOM_SHIFT;
export const toAppZoom = (mapZoom: number) => mapZoom - ZOOM_SHIFT;
