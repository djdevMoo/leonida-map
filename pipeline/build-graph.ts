/**
 * pnpm graph: builds the road graph from the pinned upstream roads.json.
 *   data/graph.bin                    the graph (shared/graph.ts), for the Worker (phase 4) and the size check
 *   web/src/generated/graph.bin.gz    the same, pre-gzipped for the browser (Cloudflare won't compress it)
 *   data/graph-report.md              snap and loose-end stats, plus joins near "Under the bridge" spots to review
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { encodeGraph, type Landmark, type Shield } from '../shared/graph.ts';
import { at, LOCK_FILE, readJson, UPSTREAM_DIR } from './lib/paths.ts';
import { buildRoadGraph, REACH, SIMPLIFY, SNAP, type NoJunction, type RoadFeature } from './lib/roads.ts';
import type { UpstreamLock } from './lib/upstream.ts';

const lock = readJson<UpstreamLock>(LOCK_FILE);
const roads = readJson<{ features: RoadFeature[] }>(join(UPSTREAM_DIR, 'roads.json'));
const noJunction = readJson<NoJunction[]>(at('data/no-junction.json'));
const places = readJson<{ name: string; x: number; y: number }[]>(join(UPSTREAM_DIR, 'places.json'));
const routes = readJson<{ ref: string; x: number; y: number }[]>(join(UPSTREAM_DIR, 'routes.json'));
const locations = readJson<{ locations?: Loc[] } | Loc[]>(join(UPSTREAM_DIR, 'locations.json'));
interface Loc {
  id: string;
  kind: string;
  name: string;
  x: number;
  y: number;
}
const locs = Array.isArray(locations) ? locations : (locations.locations ?? []);

const t0 = performance.now();
const { graph, stats, snaps } = buildRoadGraph(roads.features, noJunction);
const ms = performance.now() - t0;

const GENERIC = /^(turn\b|lake|tank|pool|pier|park|silo|p|bite|sign\b)$|^turn\b/i;
// Landmarks for turn-by-turn text: named places plus upstream's landmark locations, deduplicated by name.
const seen = new Set<string>();
const landmarks: Landmark[] = [];
for (const p of [...places, ...locs.filter((l) => l.kind === 'landmark')]) {
  const name = p.name?.trim();
  // Generic or repeated names ("Lake", "Tank", "Turn 16" on the raceway) don't help anyone find a junction.
  if (!name || seen.has(name.toLowerCase()) || GENERIC.test(name)) continue;
  seen.add(name.toLowerCase());
  landmarks.push({ name, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
}
const shields: Shield[] = routes.map((r) => ({ ref: r.ref, x: r.x, y: r.y }));

const bin = encodeGraph(graph, {
  kinds: ['highway', 'main', 'street', 'minor'],
  landmarks,
  shields,
  source: { repo: lock.repo, commit: lock.commit },
});
writeFileSync(at('data/graph.bin'), bin);
mkdirSync(at('web/src/generated'), { recursive: true });
const gz = gzipSync(bin, { level: 9 });
writeFileSync(at('web/src/generated/graph.bin.gz'), gz);

// Joins near "Under the bridge" spots: a street end snapped onto a road it may really pass under.
const bridges = locs.filter((l) => l.kind === 'bridge');
const review = snaps
  .map((s) => {
    const b = bridges.map((br) => ({ br, d: Math.hypot(br.x - s.x, br.y - s.y) })).sort((a, c) => a.d - c.d)[0];
    return { s, b };
  })
  .filter(({ s, b }) => b && b.d <= 2 && s.fromKind !== s.ontoKind)
  .sort((a, c) => a.b!.d - c.b!.d);

const pct = (n: number) => `${((n / stats.ends) * 100).toFixed(1)}%`;
const report = `# Road graph report

Built by \`pnpm graph\` from fbritoferreira/gta6@${lock.commit.slice(0, 12)} roads.json. Snap radius ${SNAP} units,
geometry simplified to ${SIMPLIFY} units. Lines that only cross mid-segment are never joined.

| | |
| --- | --- |
| Road lines | ${stats.lines} |
| Line ends | ${stats.ends} |
| Ends already shared exactly | ${stats.sharedEnds} (${pct(stats.sharedEnds)}) |
| Snapped to a vertex | ${stats.snappedToVertex} (${pct(stats.snappedToVertex)}) |
| Snapped onto a segment (split it) | ${stats.snappedToSegment} (${pct(stats.snappedToSegment)}) |
| …of those, joined by the careful second pass (≤ ${REACH}, straight ahead, no highways) | ${stats.reached} (${pct(stats.reached)}) |
| Left loose (dead ends) | ${stats.loose} (${pct(stats.loose)}) |
| Left loose by data/no-junction.json | ${stats.vetoed} |
| Nodes / edges | ${stats.nodes} / ${stats.edges} |
| Points in / out | ${stats.pointsIn} / ${stats.pointsOut} |
| Connected pieces | ${stats.components}; the largest holds ${(stats.largestComponentShare * 100).toFixed(1)}% of nodes |
| graph.bin | ${(bin.length / 1024).toFixed(1)} KB, ${(gz.length / 1024).toFixed(1)} KB gzipped |

## Joins to review near "Under the bridge" spots

A loose end joined onto a different kind of road within 2 units of an upstream "Under the bridge" location. Some
of these may be a road passing under another one. Add wrong ones to \`data/no-junction.json\`.

${
  review.length
    ? '| Bridge spot | Distance | Join | At |\n| --- | --- | --- | --- |\n' +
      review
        .map(
          ({ s, b }) =>
            `| ${b!.br.name} (\`${b!.br.id}\`) | ${b!.d.toFixed(2)} | ${s.fromKind} end → ${s.ontoKind} (${s.to}) | ${s.x.toFixed(2)}, ${s.y.toFixed(2)} |`,
        )
        .join('\n')
    : 'None.'
}
`;
writeFileSync(at('data/graph-report.md'), report);

console.log(`Road graph built in ${ms.toFixed(0)} ms`);
console.log(
  `  ends ${stats.ends}: shared ${pct(stats.sharedEnds)}, snapped to vertex ${pct(stats.snappedToVertex)}, ` +
    `onto segment ${pct(stats.snappedToSegment)} (${stats.reached} by the second pass), loose ${pct(stats.loose)}`,
);
console.log(`  ${stats.nodes} nodes, ${stats.edges} edges, ${stats.pointsOut} points (from ${stats.pointsIn})`);
console.log(
  `  ${stats.components} connected pieces, largest ${(stats.largestComponentShare * 100).toFixed(1)}% of nodes`,
);
console.log(
  `  graph.bin ${(bin.length / 1024).toFixed(1)} KB raw, ${(gz.length / 1024).toFixed(1)} KB gz (budget 400)`,
);
console.log(`  ${review.length} joins near bridge spots to review: data/graph-report.md`);
