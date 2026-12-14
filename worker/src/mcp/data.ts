/**
 * The map data the MCP tools read: pins, search index and road graph, bundled into the Worker (data/worker/ and
 * data/graph.bin, built by `pnpm index` and `pnpm graph`). Each is decoded on first use and kept for the life of the
 * isolate. Popup details (descriptions, facts) are read from the static files through the assets binding.
 */
import { decodeGraph } from '../../../shared/graph.ts';
import { decodePins, detailChunk, pinX, pinY, type Pins } from '../../../shared/pins.ts';
import { Router } from '../../../shared/route.ts';
import { buildIndex, type Index, type SearchFile } from '../../../shared/search.ts';
import categoriesJson from '../../../web/src/generated/categories.json';
import graphBin from '../../../data/graph.bin';
import pinsBin from '../../../data/worker/pins.bin';
import searchText from '../../../data/worker/search.txt';

export interface Kind {
  key: string;
  name: string;
  group: string;
  colour: string;
}

export interface Detail {
  name: string;
  type: string;
  kind: string;
  x: number;
  y: number;
  area: string | null;
  area_guessed?: boolean;
  summary?: string;
  facts?: [string, string][];
  confidence?: string;
  edition?: string;
  note?: string;
}

export const kinds = (categoriesJson as { kinds: Kind[] }).kinds;
export const kindByKey = new Map(kinds.map((k) => [k.key, k]));

export interface MapData {
  pins: Pins;
  byId: Map<string, number>;
  x: Float32Array;
  y: Float32Array;
}

let data: MapData | null = null;
let index: Index | null = null;
let router: Router | null = null;

export function mapData(): MapData {
  if (!data) {
    const pins = decodePins(new Uint8Array(pinsBin));
    const n = pins.meta.count;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = pinX(pins, i);
      y[i] = pinY(pins, i);
    }
    data = { pins, byId: new Map(pins.ids.map((id, i) => [id, i])), x, y };
  }
  return data;
}

export function searchIndex(): Index {
  index ??= buildIndex(JSON.parse(searchText) as SearchFile, mapData().pins, (k) => kindByKey.get(k)?.name ?? '');
  return index;
}

export function roads(): Router {
  router ??= new Router(decodeGraph(new Uint8Array(graphBin)));
  return router;
}

/** One location's full record, from its detail chunk (web/dist/data/details/, see pipeline/finish-dist.ts). */
export async function loadDetail(assets: Fetcher, origin: string, i: number): Promise<Detail | undefined> {
  const d = mapData();
  const id = d.pins.ids[i]!;
  const size = d.pins.meta.chunk;
  // Chunks are keyed by the original coordinates; the stored ones are within 0.008 units, so check neighbours.
  const keys = new Set([detailChunk(d.x[i]!, d.y[i]!, size)]);
  for (const dx of [-0.01, 0.01])
    for (const dy of [-0.01, 0.01]) keys.add(detailChunk(d.x[i]! + dx, d.y[i]! + dy, size));
  for (const key of keys) {
    const res = await assets.fetch(new Request(`${origin}/data/details/${key}.json`));
    // A missing file comes back as the app's page (single-page fallback), not a 404.
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) continue;
    const chunk = (await res.json()) as Record<string, Detail>;
    if (chunk[id]) return chunk[id];
  }
  return undefined;
}
