/**
 * The base map files are bigger than Cloudflare's 25 MiB limit for one static file, and R2 would need a card on the
 * account. Static assets don't answer HTTP Range requests either, so each PMTiles archive is served as small numbered
 * parts that the app fetches whole: 64 KiB makes about 2,000 files for both styles (the free plan allows 20,000), and
 * one part holds several neighbouring tiles. Folders are named after the archive's hash, so parts cache forever.
 */
export const PART_BYTES = 64 * 1024;

export interface TileArchive {
  bytes: number;
  sha256: string;
}

/** `leonida-night-5001d885` */
export function archiveBase(style: string, sha256: string): string {
  return `leonida-${style}-${sha256.slice(0, 8)}`;
}

export function partCount(bytes: number): number {
  return Math.ceil(bytes / PART_BYTES);
}

/** `/tiles/leonida-night-5001d885/2.bin` */
export function partPath(base: string, part: number): string {
  return `/tiles/${base}/${part}.bin`;
}

/** The parts (and the byte range inside each) that cover [offset, offset + length) of the whole archive. */
export function partsFor(
  offset: number,
  length: number,
  total: number,
): { part: number; start: number; end: number }[] {
  const out: { part: number; start: number; end: number }[] = [];
  const last = Math.min(offset + length, total) - 1;
  for (let pos = offset; pos <= last;) {
    const part = Math.floor(pos / PART_BYTES);
    const start = pos - part * PART_BYTES;
    const end = Math.min(last - part * PART_BYTES, PART_BYTES - 1);
    out.push({ part, start, end });
    pos = part * PART_BYTES + end + 1;
  }
  return out;
}
