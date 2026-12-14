/**
 * Dev and preview server route for the base map, which never goes into the static build:
 *   /tiles/leonida-{night,day}.pmtiles  from data/tiles/ (pnpm tiles), with HTTP Range support
 * In production the Worker serves it from R2 (phase 4).
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connect, Plugin } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TILES = join(ROOT, 'data/tiles');

function serveTiles(req: IncomingMessage, res: ServerResponse, name: string) {
  const path = join(TILES, name);
  if (!existsSync(path)) {
    res.statusCode = 404;
    res.end('Base map tiles missing: run `pnpm tiles`.');
    return;
  }
  const size = statSync(path).size;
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
    createReadStream(path, { start, end }).pipe(res);
    return;
  }
  res.setHeader('content-length', String(size));
  createReadStream(path).pipe(res);
}

const middleware: Connect.NextHandleFunction = (req, res, next) => {
  const url = (req.url ?? '').split('?')[0]!;
  const tile = /^\/tiles\/(leonida-(?:night|day)\.pmtiles)$/.exec(url);
  if (tile) return serveTiles(req, res, tile[1]!);
  next();
};

export function devMedia(): Plugin {
  return {
    name: 'leonida-dev-media',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}
