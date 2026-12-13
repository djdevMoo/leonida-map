export type Ring = [number, number][];

/**
 * Even-odd point-in-polygon over any number of rings. Works for several separate polygons
 * (as in districts.json) and for polygons with holes, as long as separate polygons don't overlap.
 */
export function pointInRings(x: number, y: number, rings: Ring[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export interface District {
  name: string;
  x: number;
  y: number;
  rings: Ring[];
}

/** The first district containing the point, or null. */
export function districtAt(x: number, y: number, districts: District[]): string | null {
  for (const d of districts) if (pointInRings(x, y, d.rings)) return d.name;
  return null;
}
