import type { District } from '../../shared/geo.ts';
import { decodePins, detailChunk, pinX, pinY, type Pins } from '../../shared/pins.ts';
import categoriesJson from './generated/categories.json';
import districtsUrl from './generated/districts.json?url';
import pinsUrl from './generated/pins.bin.gz?url';

export interface Category {
  key: string;
  name: string;
  colour: string;
  icon: string;
  group: string;
  pinnable: boolean;
}

export const categories = categoriesJson as { groups: string[]; kinds: Category[] };
export const categoryByKey = new Map(categories.kinds.map((k) => [k.key, k]));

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
  sources?: string[];
  note?: string;
}

export interface Data {
  pins: Pins;
  /** Pin index by location id. */
  index: Map<string, number>;
  x: Float32Array;
  y: Float32Array;
}

export async function loadPins(): Promise<Data> {
  const res = await fetch(pinsUrl);
  if (!res.ok) throw new Error(`Could not load pins (${res.status})`);
  // Pre-gzipped at build time. Some servers label .gz files Content-Encoding: gzip and the browser has already
  // unpacked them; others send the bytes as they are. The gzip magic number tells which.
  let raw = new Uint8Array(await res.arrayBuffer());
  if (raw[0] === 0x1f && raw[1] === 0x8b) {
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
    raw = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const pins = decodePins(raw);
  const n = pins.meta.count;
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = pinX(pins, i);
    y[i] = pinY(pins, i);
  }
  return { pins, index: new Map(pins.ids.map((id, i) => [id, i])), x, y };
}

// Detail chunks: Vite emits each with a content hash; this maps chunk name → URL (strings only, no JSON loaded).
const chunkUrls = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('./generated/details/*.json', { query: '?url', import: 'default', eager: true }),
  ).map(([path, url]) => [path.replace(/^.*\/(.+)\.json$/, '$1'), url]),
);
const chunkCache = new Map<string, Promise<Record<string, Detail>>>();

export function loadDetail(data: Data, i: number): Promise<Detail | undefined> {
  // Chunks are keyed by the original coordinates; the quantised ones are within 0.008 units, so check neighbours.
  const size = data.pins.meta.chunk;
  const id = data.pins.ids[i]!;
  const x = data.x[i]!;
  const y = data.y[i]!;
  const keys = new Set([detailChunk(x, y, size)]);
  for (const dx of [-0.01, 0.01]) for (const dy of [-0.01, 0.01]) keys.add(detailChunk(x + dx, y + dy, size));
  return (async () => {
    for (const key of keys) {
      const url = chunkUrls[key];
      if (!url) continue;
      let p = chunkCache.get(key);
      if (!p) {
        p = fetch(url).then((r) => r.json() as Promise<Record<string, Detail>>);
        chunkCache.set(key, p);
      }
      const chunk = await p;
      if (chunk[id]) return chunk[id];
    }
    return undefined;
  })();
}

let districtsPromise: Promise<District[]> | null = null;
export function loadDistricts(): Promise<District[]> {
  districtsPromise ??= fetch(districtsUrl).then((r) => r.json() as Promise<District[]>);
  return districtsPromise;
}
