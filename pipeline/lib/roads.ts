/**
 * Turns upstream roads.json (traced LineStrings, no junction data) into a routable graph (docs/BRIEF.md section 4):
 *   1. Nodes are line ends plus vertices shared exactly by two or more lines.
 *   2. Loose ends snap to the nearest vertex within SNAP units, or failing that to the nearest point on a segment
 *      within SNAP units (which splits that segment).
 *   3. Lines that merely cross mid-segment are never joined: in a flat map most crossings are bridges.
 */
import { ROAD_KINDS, type RawGraph } from '../../shared/graph.ts';

export const SNAP = 0.5;
/** A segment point wins over a vertex only when it is this much closer (vertices are where the tracer joined roads). */
const SEGMENT_PREFERENCE = 0.1;
/**
 * Second pass for ends still loose: reach up to REACH units, but only straight ahead (within ~45° of the way the
 * road was heading) and never to or from a highway, so a street that stops short of a junction joins it while one
 * passing under a highway doesn't get joined onto it.
 */
export const REACH = 0.75;
const REACH_COS = Math.cos((45 * Math.PI) / 180);
/** Douglas-Peucker tolerance for edge geometry, in map units (0.02 units ≈ 0.6 m). */
export const SIMPLIFY = 0.02;

export interface RoadFeature {
  properties: { kind: string };
  geometry: { type: string; coordinates: number[][] };
}

export interface NoJunction {
  /** Map position of a wrong junction; any loose end within `radius` of it is left loose. */
  x: number;
  y: number;
  radius?: number;
  note?: string;
}

export interface Snap {
  /** Joined by the careful second pass (beyond SNAP, straight ahead, no highways). */
  reached: boolean;
  line: number;
  end: 'start' | 'end';
  x: number;
  y: number;
  to: 'vertex' | 'segment';
  distance: number;
  /** Kind of the road the end was joined to. */
  ontoKind: string;
  fromKind: string;
}

export interface GraphStats {
  lines: number;
  ends: number;
  sharedEnds: number;
  snappedToVertex: number;
  snappedToSegment: number;
  /** Of the snapped ends, how many the careful second pass joined. */
  reached: number;
  loose: number;
  vetoed: number;
  nodes: number;
  edges: number;
  pointsIn: number;
  pointsOut: number;
  components: number;
  largestComponentShare: number;
}

type Pt = [number, number];
const key = (x: number, y: number) => Math.round(x * 100) * 1_000_000 + Math.round(y * 100);

class Grid<T> {
  private cells = new Map<number, T[]>();
  private size: number;
  constructor(size: number) {
    this.size = size;
  }
  private k(cx: number, cy: number) {
    return cx * 100_000 + cy;
  }
  add(x0: number, y0: number, x1: number, y1: number, item: T) {
    const s = this.size;
    for (let cx = Math.floor(Math.min(x0, x1) / s); cx <= Math.floor(Math.max(x0, x1) / s); cx++)
      for (let cy = Math.floor(Math.min(y0, y1) / s); cy <= Math.floor(Math.max(y0, y1) / s); cy++) {
        const kk = this.k(cx, cy);
        let list = this.cells.get(kk);
        if (!list) this.cells.set(kk, (list = []));
        list.push(item);
      }
  }
  near(x: number, y: number, r: number): T[] {
    const s = this.size;
    const out: T[] = [];
    for (let cx = Math.floor((x - r) / s); cx <= Math.floor((x + r) / s); cx++)
      for (let cy = Math.floor((y - r) / s); cy <= Math.floor((y + r) / s); cy++) {
        const list = this.cells.get(this.k(cx, cy));
        if (list) for (const it of list) out.push(it);
      }
    return out;
  }
}

function nearestOnSegment(px: number, py: number, a: Pt, b: Pt) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
  const x = a[0] + t * dx;
  const y = a[1] + t * dy;
  return { t, x, y, d: Math.hypot(px - x, py - y) };
}

export function simplify(points: Pt[], tolerance: number): Pt[] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let best = -1;
    let bestD = tolerance;
    for (let k = i + 1; k < j; k++) {
      const d = nearestOnSegment(points[k]![0], points[k]![1], points[i]!, points[j]!).d;
      if (d > bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

export function buildRoadGraph(
  features: RoadFeature[],
  noJunction: NoJunction[] = [],
  snapRadius = SNAP,
): { graph: RawGraph; stats: GraphStats; snaps: Snap[] } {
  const SNAP_R = snapRadius;
  const lines: { kind: number; pts: Pt[] }[] = [];
  let pointsIn = 0;
  for (const f of features) {
    if (f.geometry.type !== 'LineString') continue;
    const kind = ROAD_KINDS.indexOf(f.properties.kind as (typeof ROAD_KINDS)[number]);
    if (kind < 0) continue;
    const pts: Pt[] = [];
    for (const c of f.geometry.coordinates) {
      const p: Pt = [c[0]!, c[1]!];
      const last = pts[pts.length - 1];
      if (!last || key(last[0], last[1]) !== key(p[0], p[1])) pts.push(p);
    }
    pointsIn += f.geometry.coordinates.length;
    if (pts.length >= 2) lines.push({ kind, pts });
  }

  // Which lines use each vertex.
  const linesAt = new Map<number, Set<number>>();
  const useVertex = (x: number, y: number, line: number) => {
    const k = key(x, y);
    let s = linesAt.get(k);
    if (!s) linesAt.set(k, (s = new Set()));
    s.add(line);
  };
  lines.forEach((l, i) => l.pts.forEach(([x, y]) => useVertex(x, y, i)));

  const vertexGrid = new Grid<[number, number]>(1);
  const segGrid = new Grid<[number, number]>(1);
  lines.forEach((l, li) =>
    l.pts.forEach((p, pi) => {
      vertexGrid.add(p[0], p[1], p[0], p[1], [li, pi]);
      const q = l.pts[pi + 1];
      if (q) segGrid.add(p[0], p[1], q[0], q[1], [li, pi]);
    }),
  );

  // --- snap loose ends
  const snaps: Snap[] = [];
  const insertions = new Map<number, { seg: number; t: number; p: Pt }[]>();
  /** Loose ends that another end has joined: they stay put. */
  const anchored = new Set<number>();
  /** Where an already-moved end went, by its original vertex key. */
  const movedTo = new Map<number, Pt>();
  let ends = 0;
  let sharedEnds = 0;
  let vetoed = 0;

  for (let li = 0; li < lines.length; li++) {
    const l = lines[li]!;
    for (const end of ['start', 'end'] as const) {
      ends++;
      const idx = end === 'start' ? 0 : l.pts.length - 1;
      const [x, y] = l.pts[idx]!;
      const k = key(x, y);
      if (linesAt.get(k)!.size > 1) {
        sharedEnds++;
        continue;
      }
      if (anchored.has(k)) continue;
      if (noJunction.some((v) => Math.hypot(v.x - x, v.y - y) <= (v.radius ?? 1))) {
        vetoed++;
        continue;
      }

      // Which way the road was heading as it reached this end (from a point ~1 unit back).
      const back = end === 'start' ? l.pts.slice(0, 6) : l.pts.slice(-6).reverse();
      const behind = back.find((p) => Math.hypot(p[0] - x, p[1] - y) >= 1) ?? back[back.length - 1]!;
      const hx = x - behind[0];
      const hy = y - behind[1];
      const hl = Math.hypot(hx, hy) || 1;
      const ahead = (p: Pt) => {
        const d = Math.hypot(p[0] - x, p[1] - y);
        return d === 0 || ((p[0] - x) * hx + (p[1] - y) * hy) / (d * hl) >= REACH_COS;
      };

      const find = (radius: number, careful: boolean) => {
        const ok = (oli: number) =>
          oli !== li && (!careful || (ROAD_KINDS[lines[oli]!.kind] !== 'highway' && ROAD_KINDS[l.kind] !== 'highway'));
        let bestV: { d: number; p: Pt; line: number } | null = null;
        for (const [oli, opi] of vertexGrid.near(x, y, radius)) {
          if (!ok(oli)) continue;
          const p = lines[oli]!.pts[opi]!;
          const d = Math.hypot(p[0] - x, p[1] - y);
          if (d <= radius && (!careful || ahead(p)) && (!bestV || d < bestV.d)) bestV = { d, p, line: oli };
        }
        let bestS: { d: number; p: Pt; line: number; seg: number; t: number } | null = null;
        for (const [oli, si] of segGrid.near(x, y, radius)) {
          if (!ok(oli)) continue;
          const o = lines[oli]!.pts;
          const r = nearestOnSegment(x, y, o[si]!, o[si + 1]!);
          if (r.d <= radius && (!careful || ahead([r.x, r.y])) && (!bestS || r.d < bestS.d))
            bestS = { d: r.d, p: [r.x, r.y], line: oli, seg: si, t: r.t };
        }
        return { bestV, bestS };
      };
      let { bestV, bestS } = find(SNAP_R, false);
      let reached = false;
      if (!bestV && !bestS) {
        ({ bestV, bestS } = find(REACH, true));
        reached = Boolean(bestV || bestS);
      }

      let target: Pt;
      let to: Snap['to'];
      let onto: number;
      let distance: number;
      if (bestV && (!bestS || bestV.d <= bestS.d + SEGMENT_PREFERENCE)) {
        const vk = key(bestV.p[0], bestV.p[1]);
        target = movedTo.get(vk) ?? bestV.p;
        anchored.add(vk);
        to = 'vertex';
        onto = bestV.line;
        distance = bestV.d;
      } else if (bestS) {
        // A point at the very end of a segment is that vertex.
        if (bestS.t <= 1e-6 || bestS.t >= 1 - 1e-6) {
          const v = lines[bestS.line]!.pts[bestS.t <= 1e-6 ? bestS.seg : bestS.seg + 1]!;
          target = movedTo.get(key(v[0], v[1])) ?? v;
          anchored.add(key(v[0], v[1]));
          to = 'vertex';
        } else {
          target = [Math.round(bestS.p[0] * 100) / 100, Math.round(bestS.p[1] * 100) / 100];
          let list = insertions.get(bestS.line);
          if (!list) insertions.set(bestS.line, (list = []));
          list.push({ seg: bestS.seg, t: bestS.t, p: target });
          to = 'segment';
        }
        onto = bestS.line;
        distance = bestS.d;
      } else continue;

      l.pts[idx] = target;
      movedTo.set(k, target);
      snaps.push({
        reached,
        line: li,
        end,
        x,
        y,
        to,
        distance,
        ontoKind: ROAD_KINDS[lines[onto]!.kind]!,
        fromKind: ROAD_KINDS[l.kind]!,
      });
    }
  }

  for (const [li, list] of insertions) {
    const pts = lines[li]!.pts;
    list.sort((a, b) => b.seg - a.seg || b.t - a.t);
    for (const ins of list) {
      const at = ins.seg + 1;
      const prev = pts[ins.seg]!;
      const next = pts[at];
      const k = key(ins.p[0], ins.p[1]);
      if (key(prev[0], prev[1]) === k || (next && key(next[0], next[1]) === k)) continue;
      pts.splice(at, 0, ins.p);
    }
  }

  // --- nodes: line ends plus vertices used by two or more lines (or twice by one line)
  const uses = new Map<number, number>();
  for (const l of lines) {
    const seen = new Set<number>();
    for (const [x, y] of l.pts) {
      const k = key(x, y);
      if (seen.has(k)) uses.set(k, (uses.get(k) ?? 0) + 2);
      else uses.set(k, (uses.get(k) ?? 0) + 1);
      seen.add(k);
    }
  }
  const nodeKeys = new Set<number>();
  for (const l of lines) {
    for (const [x, y] of [l.pts[0]!, l.pts[l.pts.length - 1]!]) nodeKeys.add(key(x, y));
    for (const [x, y] of l.pts) if (uses.get(key(x, y))! > 1) nodeKeys.add(key(x, y));
  }

  // Spatial order (8-unit bands, then x) keeps node ids close together, which keeps the deltas small.
  const nodePos = new Map<number, Pt>();
  for (const l of lines) for (const p of l.pts) if (nodeKeys.has(key(p[0], p[1]))) nodePos.set(key(p[0], p[1]), p);
  const ordered = [...nodePos.entries()].sort(
    ([, a], [, b]) => Math.floor(a[1] / 8) - Math.floor(b[1] / 8) || a[0] - b[0] || a[1] - b[1],
  );
  const nodeId = new Map<number, number>(ordered.map(([k], i) => [k, i]));
  const nodes = ordered.map(([, p]) => p);

  const edges: RawGraph['edges'] = [];
  let pointsOut = 0;
  for (const l of lines) {
    let start = 0;
    for (let i = 1; i < l.pts.length; i++) {
      const p = l.pts[i]!;
      if (!nodeKeys.has(key(p[0], p[1]))) continue;
      const part = simplify(l.pts.slice(start, i + 1), SIMPLIFY);
      const from = nodeId.get(key(part[0]![0], part[0]![1]))!;
      const to = nodeId.get(key(p[0], p[1]))!;
      start = i;
      if (from === to && part.length < 3) continue;
      const a = from <= to ? part : [...part].reverse();
      edges.push({ from: Math.min(from, to), to: Math.max(from, to), kind: l.kind, points: a });
      pointsOut += part.length;
    }
  }
  edges.sort((a, b) => a.from - b.from || a.to - b.to);

  // Connected components, to see how much of the network one route can reach.
  const parent = nodes.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  for (const e of edges) parent[find(e.from)] = find(e.to);
  const size = new Map<number, number>();
  for (let i = 0; i < nodes.length; i++) size.set(find(i), (size.get(find(i)) ?? 0) + 1);

  return {
    graph: { nodes, edges },
    snaps,
    stats: {
      lines: lines.length,
      ends,
      sharedEnds,
      snappedToVertex: snaps.filter((s) => s.to === 'vertex').length,
      snappedToSegment: snaps.filter((s) => s.to === 'segment').length,
      reached: snaps.filter((s) => s.reached).length,
      loose: ends - sharedEnds - snaps.length - vetoed,
      vetoed,
      nodes: nodes.length,
      edges: edges.length,
      pointsIn,
      pointsOut,
      components: size.size,
      largestComponentShare: Math.max(...size.values()) / nodes.length,
    },
  };
}
