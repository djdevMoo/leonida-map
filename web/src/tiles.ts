/**
 * Reads a base map archive that the server holds as small numbered parts (shared/tiles.ts), so MapLibre's pmtiles
 * protocol sees one file. Parts are fetched whole and kept in a small in-memory cache, since neighbouring tiles
 * usually share a part; the browser's HTTP cache keeps them across visits (they're immutable).
 */
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';
import tilesLock from '../../data/tiles.lock.json';
import { archiveBase, partPath, partsFor } from '../../shared/tiles.ts';

const CACHE_PARTS = 256; // 16 MiB

export class SplitSource implements Source {
  private readonly base: string;
  private readonly total: number;
  /** Site origin for absolute URLs (the Claude card runs on another origin); empty for the site itself. */
  private readonly origin: string;
  /** Insertion-ordered, so the first key is the least recently used. */
  private readonly cache = new Map<number, Promise<Uint8Array>>();

  constructor(base: string, total: number, origin = '') {
    this.base = base;
    this.total = total;
    this.origin = origin;
  }

  getKey(): string {
    return this.base;
  }

  private part(n: number): Promise<Uint8Array> {
    const hit = this.cache.get(n);
    if (hit) {
      this.cache.delete(n);
      this.cache.set(n, hit);
      return hit;
    }
    // Not tied to one tile's AbortSignal: other tiles may be waiting on the same part.
    const p = fetch(this.origin + partPath(this.base, n)).then(async (res) => {
      if (res.status === 401) throw new Error('Signed out: reload to sign in again');
      if (!res.ok) throw new Error(`Base map part ${n}: HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    });
    p.catch(() => this.cache.delete(n));
    this.cache.set(n, p);
    if (this.cache.size > CACHE_PARTS) this.cache.delete(this.cache.keys().next().value!);
    return p;
  }

  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const ranges = partsFor(offset, length, this.total);
    const pieces = await Promise.all(ranges.map((r) => this.part(r.part)));
    const out = new Uint8Array(ranges.reduce((n, r) => n + r.end - r.start + 1, 0));
    let at = 0;
    ranges.forEach((r, i) => {
      out.set(pieces[i]!.subarray(r.start, r.end + 1), at);
      at += r.end - r.start + 1;
    });
    return { data: out.buffer };
  }
}

/** Registers both archives with the protocol and returns the URL MapLibre should use for each style. */
export function tileUrls(protocol: { add(p: PMTiles): void }): Record<'night' | 'day', string> {
  const urls = {} as Record<'night' | 'day', string>;
  for (const style of ['night', 'day'] as const) {
    const info = tilesLock.files[`leonida-${style}.pmtiles`];
    const base = archiveBase(style, info.sha256);
    protocol.add(new PMTiles(new SplitSource(base, info.bytes)));
    urls[style] = `pmtiles://${base}`;
  }
  return urls;
}
