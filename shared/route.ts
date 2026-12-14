/**
 * Road routing over graph.bin (docs/BRIEF.md section 4): snapping points to the network, A* from A to B, best order
 * for many stops, and turn-by-turn steps told by landmarks (the data has no street names).
 * Runs in the browser's route worker and, in phase 4, in the Cloudflare Worker.
 */
import { mapUnitsToMetres } from './coords.ts';
import type { Graph, RoadKind } from './graph.ts';

export type Mode = 'drive' | 'drive-no-minor' | 'foot';

/** Driving speeds in km/h, in the brief's ratio (highway 1.0, main 0.8, street 0.6, minor 0.4). */
export const SPEED_KMH: Record<RoadKind, number> = { highway: 100, main: 80, street: 60, minor: 40 };
export const WALK_KMH = 5;
/** "Avoid minor roads" makes them this much more costly, not forbidden: some places are only reached that way. */
const AVOID_MINOR = 4;
/**
 * Roads within this distance of a stop (map units, ≈ 96 m) are all considered as places to leave or join the road,
 * walking the rest. A point further than this from any road always ends its route with a walk.
 */
export const FOOT_LEG = 3;
/** Walks longer than this (map units, ≈ 32 m) are drawn as dashed on-foot legs. */
export const WALK_DRAWN = 1;

export interface Point {
  x: number;
  y: number;
}

export interface SnapResult {
  edge: number;
  /** Segment index within the edge's polyline. */
  seg: number;
  x: number;
  y: number;
  /** Distance from the point to the road, in map units. */
  dist: number;
  /** Distance along the edge from its from-node, in map units. */
  along: number;
}

export interface Step {
  /** Plain-text instruction, e.g. "Turn left onto the street by Starlet Motel". */
  text: string;
  kind: RoadKind | 'foot';
  metres: number;
  x: number;
  y: number;
}

export interface Leg {
  from: Point;
  to: Point;
  /** Road part of the route, map units. Empty when both ends are off-road and on the same spot. */
  line: [number, number][];
  /** Straight walks off the network at either end, when the point is more than FOOT_LEG units from a road. */
  walkStart: [number, number][] | null;
  walkEnd: [number, number][] | null;
  metres: number;
  seconds: number;
  steps: Step[];
  /** No road connection between the two points; the leg is a straight line. */
  unreachable: boolean;
}

const KIND_NAME: Record<RoadKind, string> = {
  highway: 'highway',
  main: 'main road',
  street: 'street',
  minor: 'minor road',
};

const kmhToUnitsPerSecond = (kmh: number) => kmh / 3.6 / mapUnitsToMetres(1);

class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, k: number) {
    const ids = this.ids;
    const keys = this.keys;
    let i = ids.length;
    ids.push(id);
    keys.push(k);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= k) break;
      ids[i] = ids[p]!;
      keys[i] = keys[p]!;
      i = p;
    }
    ids[i] = id;
    keys[i] = k;
  }
  pop(): number {
    const ids = this.ids;
    const keys = this.keys;
    const top = ids[0]!;
    const lastId = ids.pop()!;
    const lastK = keys.pop()!;
    const n = ids.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
        if (keys[c]! >= lastK) break;
        ids[i] = ids[c]!;
        keys[i] = keys[c]!;
        i = c;
      }
      ids[i] = lastId;
      keys[i] = lastK;
    }
    return top;
  }
}

const CELL = 2;

export class Router {
  readonly g: Graph;
  private cells = new Map<number, number[]>();
  /** Seconds per map unit, by kind index, for each mode. */
  private pace: Record<Mode, Float32Array>;
  private walkPace = 1 / kmhToUnitsPerSecond(WALK_KMH);

  constructor(g: Graph) {
    this.g = g;
    const kinds = g.meta.kinds;
    const drive = new Float32Array(kinds.map((k) => 1 / kmhToUnitsPerSecond(SPEED_KMH[k])));
    const noMinor = drive.map((v, i) => (kinds[i] === 'minor' ? v * AVOID_MINOR : v));
    this.pace = { drive, 'drive-no-minor': noMinor, foot: new Float32Array(kinds.length).fill(this.walkPace) };

    // Grid of segments for snapping. Each entry packs edge and segment as edge * 4096 + seg.
    for (let e = 0; e < g.edgeFrom.length; e++) {
      for (let i = g.ptStart[e]!, s = 0; i < g.ptStart[e + 1]! - 1; i++, s++) {
        const x0 = Math.min(g.ptX[i]!, g.ptX[i + 1]!);
        const x1 = Math.max(g.ptX[i]!, g.ptX[i + 1]!);
        const y0 = Math.min(g.ptY[i]!, g.ptY[i + 1]!);
        const y1 = Math.max(g.ptY[i]!, g.ptY[i + 1]!);
        for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
          for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
            const k = cx * 4096 + cy;
            let list = this.cells.get(k);
            if (!list) this.cells.set(k, (list = []));
            list.push(e * 4096 + s);
          }
      }
    }
  }

  /** Nearest point on any road. Searches outwards ring by ring, up to 200 units. */
  snap(p: Point): SnapResult | null {
    const g = this.g;
    let best: SnapResult | null = null;
    const cx0 = Math.floor(p.x / CELL);
    const cy0 = Math.floor(p.y / CELL);
    for (let r = 0; r <= 100; r++) {
      for (let cx = cx0 - r; cx <= cx0 + r; cx++)
        for (let cy = cy0 - r; cy <= cy0 + r; cy++) {
          if (Math.max(Math.abs(cx - cx0), Math.abs(cy - cy0)) !== r) continue;
          const list = this.cells.get(cx * 4096 + cy);
          if (!list) continue;
          for (const packed of list) {
            const e = Math.floor(packed / 4096);
            const s = packed % 4096;
            const i = g.ptStart[e]! + s;
            const ax = g.ptX[i]!;
            const ay = g.ptY[i]!;
            const dx = g.ptX[i + 1]! - ax;
            const dy = g.ptY[i + 1]! - ay;
            const len2 = dx * dx + dy * dy;
            const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / len2));
            const x = ax + t * dx;
            const y = ay + t * dy;
            const d = Math.hypot(p.x - x, p.y - y);
            if (!best || d < best.dist)
              best = { edge: e, seg: s, x, y, dist: d, along: this.alongTo(e, s) + Math.sqrt(len2) * t };
          }
        }
      // Everything in later rings is at least r * CELL away.
      const found = best as SnapResult | null; // (TS loses the assignment made inside the loops)
      if (found && found.dist <= r * CELL) break;
    }
    return best;
  }

  private alongTo(e: number, seg: number): number {
    const g = this.g;
    let d = 0;
    for (let i = g.ptStart[e]!; i < g.ptStart[e]! + seg; i++)
      d += Math.hypot(g.ptX[i + 1]! - g.ptX[i]!, g.ptY[i + 1]! - g.ptY[i]!);
    return d;
  }

  /**
   * Places to join the road near a point: the nearest spot on every road within FOOT_LEG (one per edge, nearest
   * first, at most 16), or just the nearest road if none is that close.
   */
  candidates(p: Point): SnapResult[] {
    const near = this.snap(p);
    if (!near) return [];
    if (near.dist > FOOT_LEG) return [near];
    const g = this.g;
    const best = new Map<number, SnapResult>();
    const r = Math.ceil(FOOT_LEG / CELL);
    const cx0 = Math.floor(p.x / CELL);
    const cy0 = Math.floor(p.y / CELL);
    for (let cx = cx0 - r; cx <= cx0 + r; cx++)
      for (let cy = cy0 - r; cy <= cy0 + r; cy++) {
        const list = this.cells.get(cx * 4096 + cy);
        if (!list) continue;
        for (const packed of list) {
          const e = Math.floor(packed / 4096);
          const sg = packed % 4096;
          const i = g.ptStart[e]! + sg;
          const ax = g.ptX[i]!;
          const ay = g.ptY[i]!;
          const dx = g.ptX[i + 1]! - ax;
          const dy = g.ptY[i + 1]! - ay;
          const len2 = dx * dx + dy * dy;
          const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / len2));
          const x = ax + t * dx;
          const y = ay + t * dy;
          const d = Math.hypot(p.x - x, p.y - y);
          if (d > FOOT_LEG) continue;
          const cur = best.get(e);
          if (!cur || d < cur.dist)
            best.set(e, { edge: e, seg: sg, x, y, dist: d, along: this.alongTo(e, sg) + Math.sqrt(len2) * t });
        }
      }
    best.set(near.edge, near);
    return [...best.values()].sort((a, b) => a.dist - b.dist).slice(0, 16);
  }

  /**
   * Cheapest way between two points over the roads, where each end may join the road at any of its candidates
   * (walking there costs walking time). Returns the edges driven, the cost in seconds and the chosen joins.
   */
  private search(
    as: SnapResult[],
    bs: SnapResult[],
    mode: Mode,
    goal: Point,
  ): { cost: number; path: PathPart[]; a: SnapResult; b: SnapResult } | null {
    const g = this.g;
    const pace = this.pace[mode];
    const n = g.nodeX.length;
    const fastest = Math.min(...pace);
    const walk = (c: SnapResult) => c.dist * this.walkPace;

    let best = Infinity;
    let bestVia = -1;
    let bestA = as[0]!;
    let bestB = bs[0]!;
    // Both ends on one road: going straight along it may be best.
    for (const a of as)
      for (const b of bs)
        if (a.edge === b.edge) {
          const c = walk(a) + Math.abs(a.along - b.along) * pace[g.edgeKind[a.edge]!]! + walk(b);
          if (c < best) {
            best = c;
            bestA = a;
            bestB = b;
          }
        }

    const dist = new Float64Array(n).fill(Infinity);
    const prevEdge = new Int32Array(n).fill(-1);
    const origin = new Int32Array(n).fill(-1);
    const heap = new MinHeap();
    const slack = Math.max(...bs.map((b) => Math.hypot(b.x - goal.x, b.y - goal.y)));
    const h = (v: number) => Math.max(0, Math.hypot(g.nodeX[v]! - goal.x, g.nodeY[v]! - goal.y) - slack) * fastest;

    as.forEach((a, ai) => {
      const pa = pace[g.edgeKind[a.edge]!]!;
      for (const [v, c] of [
        [g.edgeFrom[a.edge]!, walk(a) + a.along * pa],
        [g.edgeTo[a.edge]!, walk(a) + (g.edgeLen[a.edge]! - a.along) * pa],
      ] as const)
        if (c < dist[v]!) {
          dist[v] = c;
          origin[v] = ai;
          heap.push(v, c + h(v));
        }
    });

    // Finishing costs from each node that ends a candidate's edge.
    const goalAt = new Map<number, [number, number][]>();
    bs.forEach((b, bi) => {
      const pb = pace[g.edgeKind[b.edge]!]!;
      for (const [v, c] of [
        [g.edgeFrom[b.edge]!, b.along * pb + walk(b)],
        [g.edgeTo[b.edge]!, (g.edgeLen[b.edge]! - b.along) * pb + walk(b)],
      ] as const) {
        let list = goalAt.get(v);
        if (!list) goalAt.set(v, (list = []));
        list.push([bi, c]);
      }
    });

    const done = new Uint8Array(n);
    while (heap.size) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = 1;
      const du = dist[u]!;
      if (du + h(u) >= best) break;
      for (const [bi, c] of goalAt.get(u) ?? [])
        if (du + c < best) {
          best = du + c;
          bestVia = u;
          bestB = bs[bi]!;
        }
      for (let k = g.adjStart[u]!; k < g.adjStart[u + 1]!; k++) {
        const e = g.adjEdge[k]!;
        const v = g.edgeFrom[e] === u ? g.edgeTo[e]! : g.edgeFrom[e]!;
        const nd = du + g.edgeLen[e]! * pace[g.edgeKind[e]!]!;
        if (nd < dist[v]!) {
          dist[v] = nd;
          prevEdge[v] = e;
          origin[v] = origin[u]!;
          heap.push(v, nd + h(v));
        }
      }
    }
    if (best === Infinity) return null;
    if (bestVia < 0)
      return {
        cost: best,
        a: bestA,
        b: bestB,
        path: [{ edge: bestA.edge, fromAlong: bestA.along, toAlong: bestB.along }],
      };

    const a = as[origin[bestVia]!]!;
    const b = bestB;
    const eb = b.edge;
    // Walk back from the node where we joined b's edge to the node we reached from a's edge.
    const parts: PathPart[] = [];
    parts.push({ edge: eb, fromAlong: bestVia === g.edgeFrom[eb] ? 0 : g.edgeLen[eb]!, toAlong: b.along });
    let v = bestVia;
    while (prevEdge[v]! >= 0) {
      const e = prevEdge[v]!;
      const u = g.edgeFrom[e] === v ? g.edgeTo[e]! : g.edgeFrom[e]!;
      parts.push({
        edge: e,
        fromAlong: g.edgeFrom[e] === u ? 0 : g.edgeLen[e]!,
        toAlong: g.edgeFrom[e] === u ? g.edgeLen[e]! : 0,
      });
      v = u;
    }
    parts.push({ edge: a.edge, fromAlong: a.along, toAlong: v === g.edgeFrom[a.edge] ? 0 : g.edgeLen[a.edge]! });
    parts.reverse();
    return { cost: best, a, b, path: parts.filter((p) => Math.abs(p.toAlong - p.fromAlong) > 1e-6) };
  }

  /** Route from a to b. */
  route(from: Point, to: Point, mode: Mode = 'drive', names: { from?: string; to?: string } = {}): Leg {
    const as = this.candidates(from);
    const bs = this.candidates(to);
    const straight = (): Leg => {
      const units = Math.hypot(to.x - from.x, to.y - from.y);
      return {
        from,
        to,
        line: [],
        walkStart: [
          [from.x, from.y],
          [to.x, to.y],
        ],
        walkEnd: null,
        metres: mapUnitsToMetres(units),
        seconds: units * this.walkPace,
        steps: [
          {
            text: `Walk ${fmtMetres(mapUnitsToMetres(units))} ${compass(from, to)}`,
            kind: 'foot',
            metres: mapUnitsToMetres(units),
            x: from.x,
            y: from.y,
          },
        ],
        unreachable: true,
      };
    };
    if (!as.length || !bs.length) return straight();
    const found = this.search(as, bs, mode, to);
    if (!found) return straight();
    const { a, b } = found;

    const line = this.polyline(found.path);
    const walkStart: Leg['walkStart'] =
      a.dist > WALK_DRAWN
        ? [
            [from.x, from.y],
            [a.x, a.y],
          ]
        : null;
    const walkEnd: Leg['walkEnd'] =
      b.dist > WALK_DRAWN
        ? [
            [b.x, b.y],
            [to.x, to.y],
          ]
        : null;
    // Short hops onto the road (under WALK_DRAWN) count towards distance and time but aren't drawn as walks.
    const roadUnits = found.path.reduce((s, p) => s + Math.abs(p.toAlong - p.fromAlong), 0);
    const walkUnits = a.dist + b.dist;
    const steps = this.describe(found.path, mode, line[line.length - 1], names.to);
    if (walkStart) {
      const m = mapUnitsToMetres(a.dist);
      steps.unshift({
        text: `Walk ${fmtMetres(m)} ${compass(from, a)} to the road`,
        kind: 'foot',
        metres: m,
        x: from.x,
        y: from.y,
      });
    }
    if (walkEnd) {
      const m = mapUnitsToMetres(b.dist);
      const last = steps[steps.length - 1]!;
      last.text = `Leave the road and walk ${fmtMetres(m)} ${compass(b, to)}${names.to ? ` to ${names.to}` : ''}`;
      last.kind = 'foot';
      last.metres = m;
    }
    return {
      from,
      to,
      line,
      walkStart,
      walkEnd,
      metres: mapUnitsToMetres(roadUnits + walkUnits),
      seconds: found.cost,
      steps,
      unreachable: false,
    };
  }

  private polyline(path: PathPart[]): [number, number][] {
    const out: [number, number][] = [];
    for (const p of path) for (const pt of this.slice(p.edge, p.fromAlong, p.toAlong)) push(out, pt);
    return out;
  }

  /** Points of edge e between two distances along it, in travel order. */
  slice(e: number, fromAlong: number, toAlong: number): [number, number][] {
    const g = this.g;
    const lo = Math.min(fromAlong, toAlong);
    const hi = Math.max(fromAlong, toAlong);
    const out: [number, number][] = [];
    let d = 0;
    const s = g.ptStart[e]!;
    const end = g.ptStart[e + 1]!;
    for (let i = s; i < end - 1; i++) {
      const ax = g.ptX[i]!;
      const ay = g.ptY[i]!;
      const bx = g.ptX[i + 1]!;
      const by = g.ptY[i + 1]!;
      const len = Math.hypot(bx - ax, by - ay);
      const d2 = d + len;
      if (d2 >= lo && d <= hi) {
        const t0 = len ? Math.max(0, (lo - d) / len) : 0;
        const t1 = len ? Math.min(1, (hi - d) / len) : 1;
        push(out, [ax + (bx - ax) * t0, ay + (by - ay) * t0]);
        push(out, [ax + (bx - ax) * t1, ay + (by - ay) * t1]);
      }
      d = d2;
    }
    if (out.length === 1) out.push([...out[0]!]);
    return fromAlong > toAlong ? out.reverse() : out;
  }

  /** Turn-by-turn steps for a path, told by road kind, road number and nearby landmarks. */
  private describe(path: PathPart[], mode: Mode, end: [number, number] | undefined, toName?: string): Step[] {
    const g = this.g;
    interface Run {
      kind: number;
      units: number;
      pts: [number, number][];
      /** Degrees turned at the start of this run, + = right. */
      turn: number;
    }
    const runs: Run[] = [];
    for (let i = 0; i < path.length; i++) {
      const p = path[i]!;
      const pts = this.slice(p.edge, p.fromAlong, p.toAlong);
      const units = Math.abs(p.toAlong - p.fromAlong);
      const kind = g.edgeKind[p.edge]!;
      const prev = runs[runs.length - 1];
      if (prev) {
        const turn = turnAngle(prev.pts, pts);
        // Only a junction (three or more roads) can be a turn; a bend in the road isn't.
        const node = p.fromAlong === 0 ? g.edgeFrom[p.edge]! : g.edgeTo[p.edge]!;
        const degree = g.adjStart[node + 1]! - g.adjStart[node]!;
        if (prev.kind === kind && (degree <= 2 || Math.abs(turn) < 40)) {
          prev.units += units;
          for (const pt of pts) push(prev.pts, pt);
          continue;
        }
        runs.push({ kind, units, pts, turn });
      } else runs.push({ kind, units, pts, turn: 0 });
    }

    // Fold tiny runs (under ~30 m) into their neighbour so the list reads like directions, not a trace.
    // Then join neighbours that are the same kind of road with no real turn between them.
    const merged: Run[] = [];
    for (const r of runs) {
      const prev = merged[merged.length - 1];
      if (prev && (r.units < 1 || (prev.kind === r.kind && Math.abs(r.turn) < 40))) {
        prev.units += r.units;
        for (const pt of r.pts) push(prev.pts, pt);
      } else merged.push(r);
    }
    // A tiny first stretch (starting right by a junction) isn't worth its own step.
    if (merged.length > 1 && merged[0]!.units < 1) {
      const [first, second] = merged as [Run, Run];
      second.units += first.units;
      second.pts = [...first.pts, ...second.pts];
      second.turn = 0;
      merged.shift();
    }

    const steps: Step[] = merged.map((r, i) => {
      const kind = g.meta.kinds[r.kind]!;
      const m = mapUnitsToMetres(r.units);
      const start = r.pts[0]!;
      const road = `the ${KIND_NAME[kind]}${this.shieldNear(r.pts, kind)}`;
      const by = this.landmarkNear(start[0], start[1]);
      const lead =
        i === 0
          ? `${mode === 'foot' ? 'Walk' : 'Head'} ${compass({ x: start[0], y: start[1] }, pointAlong(r.pts, 2))} on ${road}`
          : `${turnWord(r.turn)} onto ${road}${by ? ` by ${by}` : ''}`;
      return { text: `${lead} for ${fmtMetres(m)}`, kind, metres: m, x: start[0], y: start[1] };
    });
    if (end)
      steps.push({
        text: `Arrive${toName ? ` at ${toName}` : ''}`,
        kind: g.meta.kinds[merged[merged.length - 1]?.kind ?? 2]!,
        metres: 0,
        x: end[0],
        y: end[1],
      });
    return steps;
  }

  private shieldNear(pts: [number, number][], kind: RoadKind): string {
    if (kind !== 'highway' && kind !== 'main') return '';
    let best: { ref: string; d: number } | null = null;
    for (const s of this.g.meta.shields)
      for (let i = 1; i < pts.length; i++) {
        const d = distToSegment(s.x, s.y, pts[i - 1]!, pts[i]!);
        if (d < 3 && (!best || d < best.d)) best = { ref: s.ref, d };
      }
    return best ? ` (${best.ref})` : '';
  }

  private landmarkNear(x: number, y: number): string | null {
    let best: { name: string; d: number } | null = null;
    for (const l of this.g.meta.landmarks) {
      const d = Math.hypot(l.x - x, l.y - y);
      if (d < 4 && (!best || d < best.d)) best = { name: l.name, d };
    }
    return best?.name ?? null;
  }

  /**
   * Travel times in seconds from one point to many, in one road search (Infinity where there's no connection).
   * `within` stops the search at that many seconds; `nearest` stops it once that many targets are settled. Targets
   * the search didn't reach are Infinity.
   */
  costsFrom(from: Point, targets: Point[], mode: Mode, opts: { within?: number; nearest?: number } = {}): Float64Array {
    const g = this.g;
    const pace = this.pace[mode];
    const out = new Float64Array(targets.length).fill(Infinity);
    const as = this.candidates(from);
    if (!as.length) return out;
    const walk = (c: SnapResult) => c.dist * this.walkPace;
    const limit = opts.within ?? Infinity;
    const want = Math.min(opts.nearest ?? targets.length, targets.length);

    // Finishing costs from the two nodes that end each target candidate's edge, and same-road shortcuts.
    const goalAt = new Map<number, [number, number][]>();
    const add = (v: number, t: number, c: number) => {
      let list = goalAt.get(v);
      if (!list) goalAt.set(v, (list = []));
      list.push([t, c]);
    };
    targets.forEach((p, t) => {
      for (const b of this.candidates(p)) {
        const pb = pace[g.edgeKind[b.edge]!]!;
        add(g.edgeFrom[b.edge]!, t, b.along * pb + walk(b));
        add(g.edgeTo[b.edge]!, t, (g.edgeLen[b.edge]! - b.along) * pb + walk(b));
        for (const a of as)
          if (a.edge === b.edge) out[t] = Math.min(out[t]!, walk(a) + Math.abs(a.along - b.along) * pb + walk(b));
      }
    });

    const dist = new Float64Array(g.nodeX.length).fill(Infinity);
    const heap = new MinHeap();
    for (const a of as) {
      const pa = pace[g.edgeKind[a.edge]!]!;
      for (const [v, c] of [
        [g.edgeFrom[a.edge]!, walk(a) + a.along * pa],
        [g.edgeTo[a.edge]!, walk(a) + (g.edgeLen[a.edge]! - a.along) * pa],
      ] as const)
        if (c < dist[v]!) {
          dist[v] = c;
          heap.push(v, c);
        }
    }
    const done = new Uint8Array(g.nodeX.length);
    let pops = 0;
    while (heap.size) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = 1;
      const du = dist[u]!;
      if (du > limit) break;
      // A target's cost is final once the search has passed it. Check now and then, not on every node.
      if (want < targets.length && ++pops % 64 === 0) {
        let settled = 0;
        for (const c of out) if (c <= du) settled++;
        if (settled >= want) break;
      }
      for (const [t, c] of goalAt.get(u) ?? []) if (du + c < out[t]!) out[t] = du + c;
      for (let k = g.adjStart[u]!; k < g.adjStart[u + 1]!; k++) {
        const e = g.adjEdge[k]!;
        const v = g.edgeFrom[e] === u ? g.edgeTo[e]! : g.edgeFrom[e]!;
        const nd = du + g.edgeLen[e]! * pace[g.edgeKind[e]!]!;
        if (nd < dist[v]!) {
          dist[v] = nd;
          heap.push(v, nd);
        }
      }
    }
    for (let t = 0; t < out.length; t++) if (out[t]! > limit) out[t] = Infinity;
    return out;
  }

  /** Travel times in seconds between every pair of points (Infinity where there's no road connection). */
  matrix(points: Point[], mode: Mode): number[][] {
    return points.map((p, i) => {
      const row = [...this.costsFrom(p, points, mode)];
      row[i] = 0;
      return row;
    });
  }

  /**
   * Best visiting order over road travel times (see bestOrder). Returns indexes into `points`. Each stop costs one
   * road search, so keep it to a few dozen.
   */
  order(points: Point[], mode: Mode, opts: { fixedStart?: boolean; fixedEnd?: boolean } = {}): number[] {
    if (points.length <= 2) return points.map((_, i) => i);
    const m = this.matrix(points, mode);
    return bestOrder(points.length, (i, j) => m[i]![j]!, opts);
  }
}

/**
 * Best visiting order for n stops under a symmetric cost: nearest neighbour from every allowed start, then 2-opt.
 * `fixedStart` keeps stop 0 first; `fixedEnd` keeps the last stop last. Infinite costs count as very large.
 */
export function bestOrder(
  n: number,
  costOf: (i: number, j: number) => number,
  opts: { fixedStart?: boolean; fixedEnd?: boolean } = {},
): number[] {
  if (n <= 2) return Array.from({ length: n }, (_, i) => i);
  const cost = (i: number, j: number) => {
    const c = costOf(i, j);
    return c === Infinity ? 1e9 : c;
  };
  const endFixed = opts.fixedEnd ? n - 1 : -1;
  const tourCost = (t: number[]) => t.slice(1).reduce((s, v, k) => s + cost(t[k]!, v), 0);

  const nearest = (start: number) => {
    const t = [start];
    const left = new Set(Array.from({ length: n }, (_, i) => i).filter((i) => i !== start && i !== endFixed));
    while (left.size) {
      const last = t[t.length - 1]!;
      let best = -1;
      for (const j of left) if (best < 0 || cost(last, j) < cost(last, best)) best = j;
      t.push(best);
      left.delete(best);
    }
    if (endFixed >= 0) t.push(endFixed);
    return t;
  };
  const starts = opts.fixedStart ? [0] : Array.from({ length: n }, (_, i) => i).filter((i) => i !== endFixed);
  const tour = starts.map(nearest).reduce((a, b) => (tourCost(b) < tourCost(a) ? b : a));

  // 2-opt: reverse any stretch that makes the trip shorter, comparing only the two links that change. Ends stay put
  // when fixed.
  const lo = opts.fixedStart ? 1 : 0;
  const hi = opts.fixedEnd ? n - 2 : n - 1;
  let improved = true;
  for (let round = 0; improved && round < 50; round++) {
    improved = false;
    for (let i = lo; i < hi; i++)
      for (let j = i + 1; j <= hi; j++) {
        const before = i > 0 ? tour[i - 1]! : -1;
        const after = j < n - 1 ? tour[j + 1]! : -1;
        let delta = 0;
        if (before >= 0) delta += cost(before, tour[j]!) - cost(before, tour[i]!);
        if (after >= 0) delta += cost(tour[i]!, after) - cost(tour[j]!, after);
        if (delta < -1e-6) {
          for (let a = i, b = j; a < b; a++, b--) [tour[a], tour[b]] = [tour[b]!, tour[a]!];
          improved = true;
        }
      }
  }
  return tour;
}

interface PathPart {
  edge: number;
  fromAlong: number;
  toAlong: number;
}

function push(out: [number, number][], p: [number, number]) {
  const last = out[out.length - 1];
  if (!last || Math.abs(last[0] - p[0]) > 1e-6 || Math.abs(last[1] - p[1]) > 1e-6) out.push(p);
}

function distToSegment(px: number, py: number, a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

function heading(a: [number, number], b: [number, number]) {
  return (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI; // 0 = north, 90 = east (y grows south)
}

/** Point about `units` along a polyline (or its end). */
function pointAlong(pts: [number, number][], units: number): Point {
  let left = units;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    if (d >= left) {
      const t = d ? left / d : 0;
      return {
        x: pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * t,
        y: pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * t,
      };
    }
    left -= d;
  }
  const last = pts[pts.length - 1]!;
  return { x: last[0], y: last[1] };
}

function pointBack(pts: [number, number][], units: number): Point {
  return pointAlong([...pts].reverse(), units);
}

function turnAngle(before: [number, number][], after: [number, number][]): number {
  const a = pointBack(before, 1.5);
  const j = before[before.length - 1]!;
  const b = pointAlong(after, 1.5);
  let d = heading(j, [b.x, b.y]) - heading([a.x, a.y], j);
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function turnWord(deg: number): string {
  const a = Math.abs(deg);
  const side = deg > 0 ? 'right' : 'left';
  if (a < 20) return 'Continue';
  if (a < 50) return `Bear ${side}`;
  if (a < 140) return `Turn ${side}`;
  return 'Make a U-turn';
}

export function compass(a: Point, b: Point): string {
  const deg = (Math.atan2(b.x - a.x, -(b.y - a.y)) * 180) / Math.PI;
  const names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return names[(Math.round(deg / 45) + 8) % 8]!;
}

export function fmtMetres(m: number): string {
  if (m < 950) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`;
}

export function fmtDuration(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
