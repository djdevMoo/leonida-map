/**
 * Runs after `vite build`: splits each base map archive in data/tiles/ into parts under web/dist/tiles/ (see
 * shared/tiles.ts). Without data/tiles (CI), it says so and writes nothing: the site then has no base map.
 */
import { closeSync, existsSync, mkdirSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PART_BYTES, archiveBase, partCount, partPath } from '../shared/tiles.ts';
import { at, readJson } from './lib/paths.ts';

const lock = readJson<{ files: Record<string, { bytes: number; sha256: string }> }>(at('data/tiles.lock.json'));
const OUT = at('web/dist');
let wrote = 0;
for (const [file, info] of Object.entries(lock.files)) {
  const src = at(`data/tiles/${file}`);
  if (!existsSync(src)) {
    console.warn(`  ${file} missing (run pnpm tiles); the build has no base map`);
    continue;
  }
  const style = /^leonida-(\w+)\.pmtiles$/.exec(file)![1]!;
  const base = archiveBase(style, info.sha256);
  rmSync(join(OUT, 'tiles', base), { recursive: true, force: true });
  mkdirSync(join(OUT, 'tiles', base), { recursive: true });
  const fd = openSync(src, 'r');
  const buf = Buffer.alloc(PART_BYTES);
  for (let p = 0; p < partCount(info.bytes); p++) {
    const n = readSync(fd, buf, 0, PART_BYTES, p * PART_BYTES);
    writeFileSync(join(OUT, partPath(base, p)), buf.subarray(0, n));
    wrote++;
  }
  closeSync(fd);
}
console.log(`Base map split into ${wrote} parts of ${PART_BYTES / 1024} KiB in web/dist/tiles/`);
