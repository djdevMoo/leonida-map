/**
 * What the in-chat map card shows (worker/src/mcp/ builds it, web/card/ draws it). It travels in a tool result's
 * `_meta` under CARD_META, so Claude reads the short text answer and only the card gets the geometry.
 */
import type { RouteMode } from './api.ts';

export const CARD_URI = 'ui://leonida-map/card.html';
export const CARD_MIME = 'text/html;profile=mcp-app';
export const CARD_META = 'leonida-map/card';

export interface CardPlace {
  id: string;
  name: string;
  /** Type and area, e.g. "Basketball hoop · Port Gellhorn". */
  sub: string;
  x: number;
  y: number;
  colour: string;
  community: boolean;
  found: boolean;
  /** Stop number on a route, from 1. */
  n?: number;
  /** A place that isn't a location (a map point or named place): can't be marked found. */
  point?: boolean;
}

export interface CardRoute {
  mode: RouteMode;
  /** Road parts as polylines in map units, rounded to 0.1. */
  lines: [number, number][][];
  /** Straight hops: walks off the road, or legs with no road (and all legs of a straight-line plan). */
  hops: [number, number][][];
  summary: string;
}

export interface CardData {
  title: string;
  places: CardPlace[];
  route?: CardRoute;
  /** Where to look when there are no places (show_on_map with a view): app zoom as in `?view=`. */
  focus?: { x: number; y: number; zoom: number };
  /** Opens the same view in the full map. */
  link: string;
}

/** Card page settings, put into the page when it's served (worker/src/mcp/card.ts). */
export interface CardConfig {
  origin: string;
  /** The base map archive the page reads (shared/tiles.ts). */
  tiles: { base: string; bytes: number };
}

/** Drops points that bend the line less than `tolerance` map units (Douglas–Peucker), rounded to 0.1. */
export function thin(line: [number, number][], tolerance = 0.25): [number, number][] {
  if (line.length <= 2) return line.map(([x, y]) => [r1(x), r1(y)]);
  // Douglas–Peucker, iterative.
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = line[a]!;
    const [bx, by] = line[b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * line[i]![0] - dx * line[i]![1] + bx * ay - by * ax) / len;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return line.filter((_, i) => keep[i]).map(([x, y]) => [r1(x), r1(y)]);
}

const r1 = (v: number) => Math.round(v * 10) / 10;
