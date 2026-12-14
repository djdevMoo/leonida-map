import { describe, expect, it } from 'vitest';
import { buildRoadGraph, type RoadFeature } from '../pipeline/lib/roads.ts';
import { decodeGraph, encodeGraph } from './graph.ts';
import { fmtDuration, fmtMetres, Router } from './route.ts';

const road = (kind: string, ...coords: [number, number][]): RoadFeature => ({
  properties: { kind },
  geometry: { type: 'LineString', coordinates: coords },
});

function router(features: RoadFeature[]) {
  const { graph } = buildRoadGraph(features);
  const bin = encodeGraph(graph, {
    kinds: ['highway', 'main', 'street', 'minor'],
    landmarks: [{ name: 'Old Mill', x: 110, y: 100 }],
    shields: [{ ref: 'I-1', x: 105, y: 99 }],
    source: { repo: 'r', commit: 'c' },
  });
  return new Router(decodeGraph(bin));
}

// A square block: a fast highway along the top and a slow minor road straight across the middle.
//   (100,100) ── highway ── (120,100)
//      │                        │
//   street                   street
//      │                        │
//   (100,120) ── minor ──── (120,120)
const block = () =>
  router([
    road('highway', [100, 100], [110, 100], [120, 100]),
    road('street', [100, 100], [100, 120]),
    road('street', [120, 100], [120, 120]),
    road('minor', [100, 120], [120, 120]),
  ]);

describe('Router', () => {
  it('snaps a point to the nearest road', () => {
    const s = block().snap({ x: 110, y: 101 })!;
    expect(s.x).toBeCloseTo(110);
    expect(s.y).toBeCloseTo(100);
    expect(s.dist).toBeCloseTo(1);
  });

  it('follows the roads and reports distance in metres (1 unit = 32 m)', () => {
    const leg = block().route({ x: 100, y: 110 }, { x: 120, y: 110 });
    expect(leg.unreachable).toBe(false);
    expect(leg.walkStart).toBeNull();
    expect(leg.walkEnd).toBeNull();
    // Up 10, across 20, down 10 = 40 units, either way round.
    expect(leg.metres).toBeCloseTo(40 * 32, -1);
  });

  it('prefers the faster road when the distance is the same', () => {
    const leg = block().route({ x: 100, y: 110 }, { x: 120, y: 110 });
    // The highway (top) is faster than the minor road (bottom).
    expect(Math.min(...leg.line.map(([, y]) => y))).toBeCloseTo(100);
    expect(leg.steps.some((s) => s.text.includes('highway (I-1)'))).toBe(true);
  });

  it('avoids minor roads when asked, and walks everything on foot', () => {
    const r = block();
    const drive = r.route({ x: 100, y: 119 }, { x: 120, y: 119 }, 'drive');
    const noMinor = r.route({ x: 100, y: 119 }, { x: 120, y: 119 }, 'drive-no-minor');
    expect(Math.max(...drive.line.map(([, y]) => y))).toBeCloseTo(120);
    expect(Math.min(...noMinor.line.map(([, y]) => y))).toBeCloseTo(100);
    const foot = r.route({ x: 100, y: 119 }, { x: 120, y: 119 }, 'foot');
    expect(foot.seconds).toBeGreaterThan(drive.seconds * 5);
  });

  it('ends with a dashed walk when the destination is off the road', () => {
    const leg = block().route({ x: 100, y: 110 }, { x: 110, y: 90 }, 'drive', { to: 'the tower' });
    expect(leg.walkEnd).not.toBeNull();
    expect(leg.steps[leg.steps.length - 1]!.text).toMatch(/walk 320 m north to the tower/);
  });

  it('falls back to a straight walk when no road links the two points', () => {
    const r = router([road('street', [0, 0], [10, 0]), road('street', [0, 50], [10, 50])]);
    const leg = r.route({ x: 5, y: 0 }, { x: 5, y: 50 });
    expect(leg.unreachable).toBe(true);
  });

  it('orders stops along the way and keeps a fixed start and end', () => {
    const r = router([road('street', [100, 100], [200, 100])]);
    const pts = [130, 110, 190, 150, 170].map((x) => ({ x, y: 100 }));
    const order = r.order(pts, 'drive', { fixedStart: true });
    // From 130 the shortest tour visits 110 first, then sweeps right (or the reverse); either way no back-tracking twice.
    const xs = order.map((i) => pts[i]!.x);
    expect(xs[0]).toBe(130);
    const total = xs.slice(1).reduce((s, x, k) => s + Math.abs(x - xs[k]!), 0);
    expect(total).toBe(20 + 80); // 130→110, then 110→190
    const fixedEnd = r.order(pts, 'drive', { fixedStart: true, fixedEnd: true });
    expect(pts[fixedEnd[0]!]!.x).toBe(130);
    expect(pts[fixedEnd[fixedEnd.length - 1]!]!.x).toBe(170);
  });
});

describe('formatting', () => {
  it('formats distances and durations', () => {
    expect(fmtMetres(4)).toBe('10 m');
    expect(fmtMetres(434)).toBe('430 m');
    expect(fmtMetres(1234)).toBe('1.2 km');
    expect(fmtMetres(23456)).toBe('23 km');
    expect(fmtDuration(20)).toBe('under a minute');
    expect(fmtDuration(600)).toBe('10 min');
    expect(fmtDuration(4000)).toBe('1 h 7 min');
  });
});
