# Decisions

Date, decision, why. Keep it short.

- **2026-12-13: The zip copy of BRIEF.md is the source of truth.** A second copy in Downloads differed in two lines.
  The zip copy has "Routing runs in a Web Worker" (phase 3) and points phase 6 at the section 7 budgets, which matches
  the rest of the brief.
- **2026-12-13: TypeScript 6.0, not 7.** typescript-eslint 8.75 supports TypeScript below 6.1 only.
- **2026-12-13: Pipeline scripts run on Node's built-in TypeScript type stripping** (`node file.ts`). That means no
  tsx or ts-node dependency. Code uses erasable syntax only (`erasableSyntaxOnly`) and imports with `.ts` extensions.
- **2026-12-13: `shared/` holds code used by the pipeline, web and worker**, starting with `coords.ts`. It is imported
  by relative path rather than published as a workspace package.
- **2026-12-13: `pnpm run deploy`, not `pnpm deploy`.** `pnpm deploy` is a built-in pnpm command, so the script must be
  run with `run`.
- **2026-12-13: Size budgets live in `pipeline/check-size.ts`** and run in CI after the build. A budget whose output
  file doesn't exist yet is reported as "not built yet" rather than passing silently.
- **2026-12-13: D1 `database_id` is a placeholder** until phase 4 creates the real database. `wrangler dev` uses a
  local copy, so phases 0 to 3 don't need a Cloudflare account.
- **2026-12-13: The pinned upstream copy is committed** (`data/upstream/`, 9.5 MB, marked `-text` so bytes never
  change). Upstream has rewritten its history before (it has a `.filter-repo-expr.txt`), so a pinned commit could
  disappear. CI checks the copy against the SHA-256 hashes in `upstream.lock.json` without using the network.
- **2026-12-13: Overrides and area assignment happen at load time** (`pipeline/lib/load.ts`), not by editing
  `data/upstream/`. The upstream copy always matches the lock, and every consumer sees the same corrected data.
- **2026-12-13: Missing areas come from `districts.json` only.** 3,575 are filled that way. 2,793 points lie outside all
  10 district outlines (mostly countryside) and stay without an area. Upstream `region` codes such as `grassrivers`
  have no display names to map them to, so they aren't used as areas.
- **2026-12-13: Duplicates are reported, never removed.** Same kind within 0.25 units with the same base name: 18
  pairs, likely real duplicates. Different names at one spot (242 pairs) look like shared spawn points. Kind+name
  groups of 2–4 are possible alternate spawns. Groups of 5 or more are generic names ("Yellow Loot Box").
- **2026-12-13: Generated data is built, not committed.** `pnpm index` writes `pins.bin`, `search.json` and detail
  chunks to `web/src/generated/`, plus `data/index.json` for the Worker. `pnpm build` runs it first. All outputs share
  one order (sorted by id), so a pin index means the same location everywhere.
- **2026-12-13: Detail chunks use a 32-unit grid.** The 64-unit grid's largest chunk (Vice City) was 47 KB gzipped
  per first popup. At 32 units it's 22 KB, across 170 chunks.
- **2026-12-13: The search index holds names plus an inverted index of description words** not already in the name.
  It's 138 KB of the 150 KB budget. If phase 2 needs headroom, binary varint postings are the next step.
- **Open: metres per game unit.** Assumed 1 m (so 1 map unit = 32 m). Confirm in game before trusting distances.
