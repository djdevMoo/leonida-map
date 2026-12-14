/**
 * Dev and preview server route for the base map parts (shared/tiles.ts), read straight out of the whole archives in
 * data/tiles/ (pnpm tiles). `pnpm build` writes the real parts into web/dist/tiles/.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connect, Plugin } from 'vite';
import { PART_BYTES } from '../shared/tiles.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TILES = join(ROOT, 'data/tiles');

function serveTiles(req: IncomingMessage, res: ServerResponse, style: string, part: number) {
  const path = join(TILES, `leonida-${style}.pmtiles`);
  if (!existsSync(path)) {
    res.statusCode = 404;
    res.end('Base map tiles missing: run `pnpm tiles`.');
    return;
  }
  const whole = statSync(path).size;
  const from = part * PART_BYTES;
  const size = Math.max(0, Math.min(PART_BYTES, whole - from));
  res.setHeader('accept-ranges', 'bytes');
  res.setHeader('content-type', 'application/octet-stream');
  res.setHeader('cache-control', 'public, max-age=3600');
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  if (m) {
    const start = Number(m[1]);
    const end = Math.min(m[2] ? Number(m[2]) : size - 1, size - 1);
    if (start > end) {
      res.statusCode = 416;
      res.setHeader('content-range', `bytes */${size}`);
      res.end();
      return;
    }
    res.statusCode = 206;
    res.setHeader('content-range', `bytes ${start}-${end}/${size}`);
    res.setHeader('content-length', String(end - start + 1));
    createReadStream(path, { start: from + start, end: from + end }).pipe(res);
    return;
  }
  res.setHeader('content-length', String(size));
  createReadStream(path, { start: from, end: from + size - 1 }).pipe(res);
}

const middleware: Connect.NextHandleFunction = (req, res, next) => {
  const url = (req.url ?? '').split('?')[0]!;
  const tile = /^\/tiles\/leonida-(night|day)-[0-9a-f]{8}\/(\d+)\.bin$/.exec(url);
  if (tile) return serveTiles(req, res, tile[1]!, Number(tile[2]));
  next();
};

export function devMedia(): Plugin {
  return {
    name: 'leonida-dev-media',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}
