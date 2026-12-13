/**
 * Size budget check (docs/BRIEF.md section 7). Fails with exit code 1 when a budget is exceeded.
 * Budgets for files that don't exist yet (pins, search index, graph) are skipped until they're built.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const KB = 1024;
const root = fileURLToPath(new URL('..', import.meta.url));
const at = (...p: string[]) => join(root, ...p);

interface Budget {
  name: string;
  limit: number;
  files: () => string[];
}

function listDir(dir: string, test: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(test)
    .map((f) => join(dir, f));
}

const isAppCode = (f: string) => /\.(js|css)$/.test(f) && !/maplibre/i.test(f);
const optional = (path: string) => () => (existsSync(path) ? [path] : []);

const budgets: Budget[] = [
  { name: 'App code (excl. MapLibre)', limit: 60 * KB, files: () => listDir(at('web/dist/assets'), isAppCode) },
  { name: 'Pin data on first load', limit: 120 * KB, files: optional(at('web/dist/data/pins.bin')) },
  { name: 'Search index', limit: 150 * KB, files: optional(at('web/dist/data/search.bin')) },
  { name: 'Road graph', limit: 400 * KB, files: optional(at('web/dist/data/graph.bin')) },
];

if (!existsSync(at('web/dist'))) {
  console.error('web/dist is missing: run `pnpm build` first.');
  process.exit(1);
}

let failed = false;
const rows: string[] = [];
for (const b of budgets) {
  const files = b.files();
  if (files.length === 0) {
    rows.push(`  -   ${b.name.padEnd(28)} not built yet`);
    continue;
  }
  const size = files.reduce((sum, f) => sum + gzipSync(readFileSync(f), { level: 9 }).length, 0);
  const ok = size <= b.limit;
  failed ||= !ok;
  const pct = ((size / b.limit) * 100).toFixed(0).padStart(3);
  rows.push(
    `  ${ok ? 'ok ' : 'OVER'} ${b.name.padEnd(28)} ${(size / KB).toFixed(1).padStart(7)} KB / ${b.limit / KB} KB gz (${pct}%)`,
  );
}

console.log('Size budgets (gzipped):');
console.log(rows.join('\n'));
if (failed) {
  console.error('\nA size budget is exceeded. See docs/BRIEF.md section 7.');
  process.exit(1);
}
