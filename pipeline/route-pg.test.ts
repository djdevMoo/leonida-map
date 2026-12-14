/**
 * The Port Gellhorn test routes from docs/BRIEF.md section 4, run on the real graph built from the pinned
 * upstream roads.json.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodeGraph, encodeGraph } from '../shared/graph.ts';
import { Router, type Leg } from '../shared/route.ts';
import { UPSTREAM_DIR } from './lib/paths.ts';
import { buildRoadGraph, type RoadFeature } from './lib/roads.ts';

const DELIGHTS = { x: 312.8, y: 400.1 };
const STARLET = { x: 344.7, y: 403.8 };
const AXIOM_JUMP = { x: 270.4, y: 352.1 };
const JADA_CARD = { x: 347.7, y: 415.8 };
const BOCAMAR_BRIDGE = { x: 301.7, y: 369.4 };

let router: Router;
beforeAll(() => {
  const roads = JSON.parse(readFileSync(join(UPSTREAM_DIR, 'roads.json'), 'utf8')) as { features: RoadFeature[] };
  const noJunction = JSON.parse(readFileSync(join(UPSTREAM_DIR, '../no-junction.json'), 'utf8'));
  const { graph } = buildRoadGraph(roads.features, noJunction);
  const bin = encodeGraph(graph, {
    kinds: ['highway', 'main', 'street', 'minor'],
    landmarks: [],
    shields: [{ ref: 'I-404', x: 317.4, y: 408 }],
    source: { repo: 'test', commit: 'test' },
  });
  router = new Router(decodeGraph(bin));
});

const straightMetres = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y) * 32;
const minDistance = (leg: Leg, p: { x: number; y: number }) =>
  Math.min(...leg.line.map(([x, y]) => Math.hypot(x - p.x, y - p.y)));

describe('Port Gellhorn test routes', () => {
  it('Delights → Starlet Motel follows roads, no on-foot leg, under 2× the straight line', () => {
    const leg = router.route(DELIGHTS, STARLET);
    expect(leg.unreachable).toBe(false);
    expect(leg.walkStart).toBeNull();
    expect(leg.walkEnd).toBeNull();
    expect(leg.line.length).toBeGreaterThan(10);
    expect(leg.metres).toBeLessThan(2 * straightMetres(DELIGHTS, STARLET));
  });

  it('Delights → Axiom House stunt jump crosses Bocamar Bridge', () => {
    const leg = router.route(DELIGHTS, AXIOM_JUMP);
    expect(leg.unreachable).toBe(false);
    expect(minDistance(leg, BOCAMAR_BRIDGE)).toBeLessThan(3);
  });

  it('Starlet Motel → Jada Watts Gold card is short and southbound (may end on foot)', () => {
    const leg = router.route(STARLET, JADA_CARD);
    expect(leg.unreachable).toBe(false);
    expect(leg.metres).toBeLessThan(2.5 * straightMetres(STARLET, JADA_CARD));
    const end = leg.walkEnd ? leg.walkEnd[0]! : leg.line[leg.line.length - 1]!;
    expect(end[1]).toBeGreaterThan(STARLET.y);
  });

  it('a route along I-404 through Port Gellhorn never turns where a street passes under or over it', () => {
    const g = router.g;
    const highwayPointNear = (x: number, y: number) => {
      let best: [number, number] = [0, 0];
      let bestD = Infinity;
      for (let e = 0; e < g.edgeFrom.length; e++) {
        if (g.meta.kinds[g.edgeKind[e]!] !== 'highway') continue;
        for (let i = g.ptStart[e]!; i < g.ptStart[e + 1]!; i++) {
          const d = Math.hypot(g.ptX[i]! - x, g.ptY[i]! - y);
          if (d < bestD) [bestD, best] = [d, [g.ptX[i]!, g.ptY[i]!]];
        }
      }
      return { x: best[0], y: best[1] };
    };
    // I-404 runs north–south through town at x ≈ 313–316, past its signs at (317.4, 408) and (317.4, 483.9).
    // The tracer labels stretches of it highway, main or street, so the check is geometric: the route keeps to the
    // interstate's corridor and isn't longer than the road itself, so it can't have left it at a crossing.
    const north = highwayPointNear(315.3, 409);
    const south = highwayPointNear(313, 470);
    const leg = router.route(north, south);
    expect(leg.unreachable).toBe(false);
    expect(leg.metres).toBeLessThan(1.1 * straightMetres(north, south));
    const off = Math.max(...leg.line.map(([x, y]) => distanceToLine(x, y, north, south)));
    expect(off).toBeLessThan(3);

    // The test only means something if streets really do cross the route without meeting it.
    let crossings = 0;
    const segs = leg.line.slice(1).map((p, i) => [leg.line[i]!, p] as const);
    for (let e = 0; e < g.edgeFrom.length; e++) {
      if (g.meta.kinds[g.edgeKind[e]!] === 'highway') continue;
      for (let i = g.ptStart[e]!; i < g.ptStart[e + 1]! - 1; i++) {
        const a: [number, number] = [g.ptX[i]!, g.ptY[i]!];
        const b: [number, number] = [g.ptX[i + 1]!, g.ptY[i + 1]!];
        if (segs.some(([c, d]) => intersects(a, b, c, d))) crossings++;
      }
    }
    expect(crossings).toBeGreaterThan(0);
  });

  it('one search to many points gives the same times as routing to each', () => {
    const targets = [STARLET, AXIOM_JUMP, JADA_CARD, BOCAMAR_BRIDGE];
    for (const mode of ['drive', 'foot', 'drive-no-minor'] as const) {
      const many = router.costsFrom(DELIGHTS, targets, mode);
      targets.forEach((t, i) => expect(many[i]).toBeCloseTo(router.route(DELIGHTS, t, mode).seconds, 3));
    }
    // Stopping early still settles the nearest ones correctly and leaves the far ones out.
    const all = router.costsFrom(DELIGHTS, targets, 'drive');
    const two = router.costsFrom(DELIGHTS, targets, 'drive', { nearest: 2 });
    const order = [...all.keys()].sort((a, b) => all[a]! - all[b]!);
    for (const i of order.slice(0, 2)) expect(two[i]).toBeCloseTo(all[i]!, 6);
    const inside = router.costsFrom(DELIGHTS, targets, 'drive', { within: all[order[0]!]! + 1 });
    expect(inside.filter((c) => c < Infinity).length).toBe(1);
  });

  it('routes in a few milliseconds', () => {
    const t = performance.now();
    for (let i = 0; i < 20; i++) router.route(DELIGHTS, AXIOM_JUMP);
    expect((performance.now() - t) / 20).toBeLessThan(50);
  });
});

function distanceToLine(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.abs(dy * x - dx * y + b.x * a.y - b.y * a.x) / Math.hypot(dx, dy);
}

function intersects(a: [number, number], b: [number, number], c: [number, number], d: [number, number]) {
  const cross = (o: [number, number], p: [number, number], q: [number, number]) =>
    (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
