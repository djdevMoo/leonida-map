/**
 * pnpm tiles            download the base map PMTiles (night + day) into data/tiles/ if missing, verify against
 *                       data/tiles.lock.json
 * pnpm tiles --update   accept upstream's current files and rewrite the lock
 *
 * Upstream rebuilds and replaces these release assets in place, so the lock records size and SHA-256.
 * The files are too big for the repo and for one Worker static asset (25 MiB each), so `pnpm build` splits them
 * into parts (shared/tiles.ts, pipeline/finish-dist.ts).
 */
import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { at, readJson } from './lib/paths.ts';
import { UPSTREAM_REPO } from './lib/upstream.ts';

const STYLES = ['night', 'day'] as const;
const DIR = at('data/tiles');
const LOCK = at('data/tiles.lock.json');

interface TilesLock {
  source: string;
  files: Record<string, { bytes: number; sha256: string; fetched_at: string }>;
}

const { values: args } = parseArgs({ options: { update: { type: 'boolean', default: false } } });

const url = (name: string) => `https://github.com/${UPSTREAM_REPO}/releases/download/tiles/${name}`;

async function hashFile(path: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}

async function download(name: string, dest: string) {
  const res = await fetch(url(name), { headers: { 'user-agent': 'leonida-map-tiles' } });
  if (!res.ok || !res.body) throw new Error(`GET ${url(name)} failed: ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(tmp));
  renameSync(tmp, dest);
}

async function main() {
  mkdirSync(DIR, { recursive: true });
  const lock: TilesLock = existsSync(LOCK)
    ? readJson<TilesLock>(LOCK)
    : { source: `https://github.com/${UPSTREAM_REPO}/releases/tag/tiles`, files: {} };

  for (const style of STYLES) {
    const name = `leonida-${style}.pmtiles`;
    const dest = join(DIR, name);
    if (!existsSync(dest) || args.update) {
      console.log(`Downloading ${name} from ${UPSTREAM_REPO} release "tiles"…`);
      await download(name, dest);
    }
    const bytes = statSync(dest).size;
    const sha256 = await hashFile(dest);
    const want = lock.files[name];
    if (want && !args.update && want.sha256 !== sha256) {
      throw new Error(
        `${name} doesn't match data/tiles.lock.json (upstream replaced it?). Check it, then run \`pnpm tiles --update\`.`,
      );
    }
    if (!want || args.update) lock.files[name] = { bytes, sha256, fetched_at: new Date().toISOString() };
    console.log(`  ${name}  ${(bytes / 1048576).toFixed(1)} MB  sha256 ${sha256.slice(0, 16)}…  ok`);
  }
  writeFileSync(LOCK, JSON.stringify(lock, null, 2) + '\n');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
