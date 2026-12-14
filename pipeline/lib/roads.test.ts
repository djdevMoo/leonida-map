import { describe, expect, it } from 'vitest';
import { decodeGraph, encodeGraph } from '../../shared/graph.ts';
import { buildRoadGraph, simplify, type RoadFeature } from './roads.ts';

const road = (kind: string, ...coords: [number, number][]): RoadFeature => ({
  properties: { kind },
  geometry: { type: 'LineString', coordinates: coords },
});

const meta = { kinds: ['highway', 'main', 'street', 'minor'] as const, landmarks: [], shields: [] };
const encode = (g: ReturnType<typeof buildRoadGraph>['graph']) =>
  encodeGraph(g, { ...meta, kinds: [...meta.kinds], source: { repo: 'r', commit: 'c' } });

describe('buildRoadGraph', () => {
  it('joins lines that share an end exactly', () => {
    const { graph, stats } = buildRoadGraph([road('street', [0, 0], [10, 0]), road('street', [10, 0], [10, 10])]);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(2);
    expect(stats.sharedEnds).toBe(2);
    expect(stats.components).toBe(1);
  });

  it('never joins lines that only cross mid-segment (bridges)', () => {
    const { stats } = buildRoadGraph([road('highway', [0, 5], [10, 5]), road('street', [5, 0], [5, 10])]);
    expect(stats.components).toBe(2);
  });

  it('splits a line where another shares one of its middle vertices', () => {
    const { graph } = buildRoadGraph([road('main', [0, 0], [5, 0], [10, 0]), road('street', [5, 0], [5, 8])]);
    expect(graph.edges).toHaveLength(3);
  });

  it('snaps a loose end to a nearby vertex', () => {
    const { stats } = buildRoadGraph([road('main', [0, 0], [5, 0], [10, 0]), road('street', [5.1, 0.2], [5, 8])]);
    expect(stats.snappedToVertex).toBe(1);
    expect(stats.components).toBe(1);
  });

  it('snaps a loose end onto a segment, splitting it', () => {
    const { graph, stats } = buildRoadGraph([road('main', [0, 0], [10, 0]), road('street', [4, 0.3], [4, 8])]);
    expect(stats.snappedToSegment).toBe(1);
    expect(graph.edges).toHaveLength(3);
    expect(graph.nodes.some(([x, y]) => x === 4 && y === 0)).toBe(true);
  });

  it('leaves ends further than the snap radius loose', () => {
    const { stats } = buildRoadGraph([road('main', [0, 0], [10, 0]), road('street', [4, 8], [4, 2])]);
    expect(stats.loose).toBe(4);
    expect(stats.components).toBe(2);
  });

  it('reaches a little further for a street heading straight at another street', () => {
    const ahead = buildRoadGraph([road('street', [0, 0], [10, 0]), road('minor', [4, 8], [4, 0.7])]);
    expect(ahead.stats.reached).toBe(1);
    expect(ahead.stats.components).toBe(1);
    // Same gap, but the minor road runs alongside rather than towards it: no join.
    const alongside = buildRoadGraph([road('street', [0, 0], [10, 0]), road('minor', [-8, 0.7], [-0.6, 0.7])]);
    expect(alongside.stats.reached).toBe(0);
  });

  it('never reaches onto a highway (it may be passing overhead)', () => {
    const { stats } = buildRoadGraph([road('highway', [0, 0], [10, 0]), road('street', [4, 8], [4, 0.7])]);
    expect(stats.reached).toBe(0);
    expect(stats.components).toBe(2);
  });

  it('respects no-junction vetoes', () => {
    const { stats } = buildRoadGraph(
      [road('main', [0, 0], [10, 0]), road('street', [4, 0.3], [4, 8])],
      [{ x: 4, y: 0.3, radius: 0.5 }],
    );
    expect(stats.vetoed).toBe(1);
    expect(stats.components).toBe(2);
  });

  it('round-trips through graph.bin within quantisation error', () => {
    const { graph } = buildRoadGraph([
      road('highway', [100, 100], [110.5, 100.25], [120, 103]),
      road('minor', [120, 103], [120, 130]),
    ]);
    const g = decodeGraph(encode(graph));
    expect(g.nodeX).toHaveLength(graph.nodes.length);
    expect(g.edgeFrom).toHaveLength(graph.edges.length);
    for (let i = 0; i < graph.nodes.length; i++) {
      expect(Math.abs(g.nodeX[i]! - graph.nodes[i]![0])).toBeLessThan(0.01);
      expect(Math.abs(g.nodeY[i]! - graph.nodes[i]![1])).toBeLessThan(0.01);
    }
    const total = [...g.edgeLen].reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(Math.hypot(10.5, 0.25) + Math.hypot(9.5, 2.75) + 27, 1);
    // Every edge appears twice in the adjacency lists (once per end).
    expect(g.adjEdge).toHaveLength(2 * g.edgeFrom.length);
  });
});

describe('simplify', () => {
  it('drops points within tolerance of a straight line and keeps corners', () => {
    const out = simplify(
      [
        [0, 0],
        [1, 0.001],
        [2, 0],
        [2, 5],
      ],
      0.02,
    );
    expect(out).toEqual([
      [0, 0],
      [2, 0],
      [2, 5],
    ]);
  });
});
