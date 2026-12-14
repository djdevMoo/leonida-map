/**
 * pnpm index: builds everything the app and the Worker read from the pinned data (+ overrides).
 *
 *   data/index.json                     full enriched records, for the Worker (MCP, API) and debugging
 *   web/src/generated/pins.bin.gz       compact pins for first paint (see shared/pins.ts), pre-gzipped because
 *                                       Cloudflare doesn't compress application/octet-stream
 *   web/src/generated/search.json       lazy search index: names, description terms, named places
 *   data/worker/pins.bin, search.txt     raw copies of the two above for the Worker's MCP tools
 *   web/src/generated/details/<c>.json  popup details by 32-unit grid cell, fetched when a popup opens
 *   web/src/generated/categories.json   kinds, groups and colours; districts.json outlines (lazy)
 *   web/public/icons/                   pin icons and their licence, copied from data/upstream/icons/
 *
 * Generated files are rebuilt on every `pnpm build` and are not committed.
 */
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { PinFlag, detailChunk, encodePins } from '../shared/pins.ts';
import { tokens } from '../shared/text.ts';
import { pickIcons } from './lib/icons.ts';
import { loadAll, readUpstream, type Entry } from './lib/load.ts';
import { at, readJson } from './lib/paths.ts';
import type { UpstreamLock } from './lib/upstream.ts';

const CHUNK = 32;
const OUT = at('web/src/generated');
const ICONS_IN = at('data/upstream/icons');
const ICONS_OUT = at('web/public/icons');
const OWN_ICONS = at('data/icons');

const lock = readJson<UpstreamLock>(at('data/upstream.lock.json'));
const { entries, places, categories } = loadAll();

// Stable order shared by every output: pin index i means the same location everywhere.
const sorted = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

const flagsOf = (e: Entry) =>
  (e.confidence === 'community' ? PinFlag.community : 0) |
  (e.edition === 'ultimate' ? PinFlag.ultimate : 0) |
  (e.overridden ? PinFlag.overridden : 0);

// --- icons
const available = new Set(readdirSync(join(ICONS_IN, 'pins')).map((f) => f.replace(/\.webp$/, '')));
const iconPick = pickIcons(sorted, available);

// --- pins.bin
const pins = encodePins(
  sorted.map((e, i) => ({
    id: e.id,
    x: e.x,
    y: e.y,
    kind: e.kind,
    type: e.type,
    area: e.area_resolved,
    icon: iconPick.icons[i] ?? null,
    flags: flagsOf(e),
  })),
  CHUNK,
);

// --- search.json: names aligned to pin order, plus an inverted index of description words not already in the name.
const termPostings = new Map<string, number[]>();
sorted.forEach((e, i) => {
  const inName = new Set(tokens(e.name));
  const text = [e.summary, ...e.facts.map((f) => `${f.label} ${f.value}`)].join(' ');
  for (const t of tokens(text)) {
    if (inName.has(t)) continue;
    const list = termPostings.get(t);
    if (list) list.push(i);
    else termPostings.set(t, [i]);
  }
});
const terms = [...termPostings.keys()].sort();
const search = {
  v: 1,
  names: sorted.map((e) => e.name),
  terms,
  // Ascending pin indexes, delta-encoded (first value absolute) to keep the numbers small.
  postings: terms.map((t) => termPostings.get(t)!.map((v, j, a) => (j === 0 ? v : v - a[j - 1]!))),
  // Named places (real-life counterparts) for "from <place>" lookups. Ones linked to a location are skipped.
  places: places
    .filter((p) => !p.same_as)
    .map((p) => ({ n: p.name, k: p.kind, a: p.area, x: p.x, y: p.y, ...(p.confidence ? { c: p.confidence } : {}) })),
};

// --- detail chunks
const chunks = new Map<string, Record<string, unknown>>();
for (const e of sorted) {
  const key = detailChunk(e.x, e.y, CHUNK);
  const chunk = chunks.get(key) ?? {};
  chunk[e.id] = {
    name: e.name,
    type: e.type,
    kind: e.kind,
    x: e.x,
    y: e.y,
    area: e.area_resolved,
    ...(e.area_source === 'district' ? { area_guessed: true } : {}),
    ...(e.summary ? { summary: e.summary } : {}),
    ...(e.facts.length ? { facts: e.facts.map((f) => [f.label, f.value]) } : {}),
    ...(e.confidence ? { confidence: e.confidence } : {}),
    ...(e.edition ? { edition: e.edition } : {}),
    ...(e.source_urls?.length ? { sources: e.source_urls } : {}),
    ...(e.override_note ? { note: e.override_note } : {}),
  };
  chunks.set(key, chunk);
}

// --- write
// Only clear what this script writes; graph.bin.gz in the same folder comes from `pnpm graph`.
rmSync(join(OUT, 'details'), { recursive: true, force: true });
mkdirSync(join(OUT, 'details'), { recursive: true });
writeFileSync(join(OUT, 'pins.bin.gz'), gzipSync(pins, { level: 9 }));
// The Worker's MCP tools bundle raw copies (data/worker/, git-ignored); the app gets the gzipped pins.
mkdirSync(at('data/worker'), { recursive: true });
writeFileSync(at('data/worker/pins.bin'), pins);
const searchJson = JSON.stringify(search);
writeFileSync(join(OUT, 'search.json'), searchJson);
writeFileSync(at('data/worker/search.txt'), searchJson);
writeFileSync(join(OUT, 'categories.json'), JSON.stringify(categories));
writeFileSync(join(OUT, 'districts.json'), JSON.stringify(readUpstream('districts.json')));
rmSync(ICONS_OUT, { recursive: true, force: true });
cpSync(ICONS_IN, ICONS_OUT, { recursive: true });
// Our own replacements go on top (see data/icons/README.md).
cpSync(OWN_ICONS, ICONS_OUT, { recursive: true });
let detailRaw = 0;
let detailGzMax = 0;
for (const [key, chunk] of chunks) {
  const s = JSON.stringify(chunk);
  detailRaw += s.length;
  detailGzMax = Math.max(detailGzMax, gzipSync(s).length);
  writeFileSync(join(OUT, 'details', `${key}.json`), s);
}

const index = {
  source: { repo: lock.repo, commit: lock.commit, committed_at: lock.committed_at },
  credit: 'Map data from Open GTA 6 Map (fbritoferreira), CC BY 4.0',
  count: sorted.length,
  // Screenshots aren't used anywhere (docs/DECISIONS.md), so the Worker doesn't get them either.
  locations: sorted.map((e) => {
    const copy = { ...e };
    delete copy.screenshot;
    return copy;
  }),
};
writeFileSync(at('data/index.json'), JSON.stringify(index));

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const gz = (b: Uint8Array | string) => kb(gzipSync(b, { level: 9 }).length);
console.log(`Built from ${lock.repo}@${lock.commit.slice(0, 12)}: ${sorted.length} locations`);
console.log(`  pins.bin        ${kb(pins.length)} raw, ${gz(pins)} gz   (budget 120 KB gz)`);
console.log(`  search.json     ${kb(searchJson.length)} raw, ${gz(searchJson)} gz   (budget 150 KB gz)`);
console.log(`                  ${terms.length} description terms, ${search.places.length} named places`);
console.log(
  `  icons           ${iconPick.direct} own, ${iconPick.standIn} stand-in, ${iconPick.byKind} kind's usual, ${iconPick.none} badge only`,
);
console.log(`  details/        ${chunks.size} chunks, ${kb(detailRaw)} raw in total, largest ${kb(detailGzMax)} gz`);
console.log(`  data/index.json ${sorted.length} records for the Worker`);
