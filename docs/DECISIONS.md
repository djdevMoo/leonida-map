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
- **2026-12-13: Base map is upstream's PMTiles, night and day.** `pnpm tiles` downloads the two archives (124 MB)
  from upstream's `tiles` release into `data/tiles/` (gitignored); `data/tiles.lock.json` pins their sha256. In
  dev and `vite preview` a small middleware serves them with Range support. In production they go to R2 (phase 4).
- **2026-12-13: Projection constants come from the PMTiles header**, not upstream's app code: a 8192-unit square
  world, offset 3072, 512 px tiles, app zoom = MapLibre zoom − 4 (`shared/projection.ts`, tested).
- **2026-12-13: Pin filters rebuild the clustered source's data, not layer filters.** The brief asks for layer
  filter expressions, but a clustered source counts every point whatever the layer filter, so cluster numbers
  would include hidden kinds. Rebuilding from the prebuilt feature array is a few ms; found state stays in
  feature-state, so marking found doesn't rebuild anything.
- **2026-12-13: Pin icons are upstream's WebP pins.** Kinds without their own icon use a keyword stand-in
  (card → collectible card), then the most-used icon of their group; 248 pins get a plain coloured badge.
  Community entries get a dashed ring (icons) or a hollow dot (far zoom). Images are drawn on demand.
- **2026-12-13: No screenshots on locations.** Upstream's screenshots are often inaccurate and only some
  locations have one, so the app doesn't show them (the owner's call). Other map sites' images aren't an option: their
  terms forbid scraping. The `screenshot` field stays in `data/upstream/` but isn't built or served; pin flag bit 4
  is free.
- **2026-12-13: `pins.bin` ships pre-gzipped.** Cloudflare doesn't compress `application/octet-stream`, so the raw
  228 KB would go over the wire. The client unpacks it with `DecompressionStream` (64 KB on the wire).
- **2026-12-13: Playwright drives the acceptance checks** (`pnpm e2e`, against `vite preview`). Not in CI yet:
  it needs the 124 MB of tiles. Lighthouse runs through Playwright's Chromium (`pnpm lighthouse`), because its own
  launcher fails on this Windows machine.
- **2026-12-13: Lighthouse mobile ≥ 95 isn't reachable with MapLibre on a first visit.** See the phase 2 report:
  MapLibre's 444 KB (main + worker) and its start-up work set the floor. Our own code is 27 KB with one 90 ms task.
- **2026-12-14: Road joins.** Upstream roads are separate lines that rarely share end points, so `pnpm graph`
  joins a loose end to the nearest vertex or segment within 0.5 units (16 m). Then it takes a second, careful pass
  to 0.75 units: only straight ahead, within 45° of the road's heading, and never onto or off a highway. A plain 0.75
  radius would join 39 streets onto highways that cross over them. Roads that cross without a shared vertex never
  join (bridges). `data/no-junction.json` vetoes bad joins; `data/graph-report.md` logs the stats and the 114 joins
  near "Under the bridge" spots to review.
- **2026-12-14: Routes may start and end with a walk.** A location can sit off the road (a card behind a fence).
  Routing considers every road within 3 units of each end, with walking costed at 5 km/h. Walks over 1 unit are drawn
  dashed and named in the steps. Driving speeds: highway 100, main 80, street 60, minor 40 km/h; "No dirt roads"
  makes minor roads 4× as costly. Best order minimises time, not distance.
- **2026-12-14: `graph.bin`** is our own varint format (`shared/graph.ts`), with geometry simplified to 0.02
  units (0.6 m). It ships pre-gzipped like pins.bin (182 KB gz) and loads only in the route worker, on first use.
- **2026-12-14: Routes are saved in localStorage** until the D1 backend arrives in phase 4. Links use
  `?stops=<id>,p:<x>:<y>&mode=foot`.
- **2026-12-14: Free plans only, no card on the Cloudflare account** (the owner's call). So no R2 and no Cloudflare
  Access (Zero Trust may ask for a card at sign-up).
- **2026-12-14: Sign-in is built into the Worker.** A passphrase (secret `LOGIN_PASSPHRASE`) gives a signed,
  HttpOnly session cookie for 180 days (HMAC with secret `SESSION_KEY`; changing it signs every device out). Five
  wrong tries lock sign-in for 15 minutes. Without the secrets the Worker serves only localhost and refuses
  everything else. `/mcp` will get its own OAuth in phase 5.
- **2026-12-14: Base map tiles are static files in 64 KiB parts** (`pipeline/finish-dist.ts`, `shared/tiles.ts`).
  Workers static assets ignore HTTP Range requests (tried locally; Workers SDK issue #8967), and one file can't
  pass 25 MiB. The app fetches whole parts and reads the archive across them; 1,993 files, well under the free
  plan's 20,000. Tiles skip the Worker (`run_worker_first` excludes `/tiles/*`): they're upstream's public CC BY
  tiles, and skipping keeps them fast and off the 100k requests/day count. Everything else needs sign-in.
- **2026-12-14: Sync is one state read plus a queue of writes.** `GET /api/state` (ETag = a revision counter, so
  "anything new?" is a 304) and `POST /api/ops` (batched, all or nothing). The app applies changes at once,
  keeps unsent ones in localStorage and sends them when online. It syncs on change, on coming back online and
  when the tab is shown again: no polling. Last write wins. Phase 2–3 progress on a device is sent up once.
- **2026-12-14: Progress import matches exact names** (after tidying case, accents and punctuation) or ids. A
  name shared by several places is listed, not guessed.
- **2026-12-14: Worker tests run the real SQL** on Node's built-in SQLite (`worker/test/d1.ts`), so no extra
  test dependency.
- **2026-12-14: MCP connector is stateless, on the MCP SDK v2** (`@modelcontextprotocol/server`,
  `createMcpHandler`): a new server per request, so the free plan needs no Durable Object for it. Older clients get
  the SDK's stateless fallback.
- **2026-12-14: Connector sign-in is OAuth with the site passphrase** (`@cloudflare/workers-oauth-provider`). Its
  records live in a free KV namespace (`OAUTH_KV`); the /authorize page shows which app asks and where access goes,
  and needs the passphrase (same lockout as the site). Claude registers itself (dynamic registration or a Client ID
  Metadata Document). Access tokens last an hour, refresh tokens 90 days.
- **2026-12-14: The Worker bundles raw pins, search index and road graph** (`data/worker/`, `data/graph.bin`, about
  1 MB raw) and decodes each once per isolate; descriptions come from the static detail chunks
  (`web/dist/data/details/`) through the assets binding. The 3 MB `data/index.json` is too big to load per isolate.
- **2026-12-14: "Nearest" means nearest along the roads.** One road search from the start measures many targets
  (`Router.costsFrom`), widening from the nearest by straight line until nothing further could beat them. Visiting
  orders now cost one search per stop instead of one per pair (for the map too).
- **2026-12-14: Trips of up to 25 stops are ordered over the roads in the Worker; bigger ones by straight lines**, to
  stay near the free plan's CPU limit. The link opens the saved route, and the map's "Best order" refines it.
- **Open: metres per game unit.** Assumed 1 m (so 1 map unit = 32 m). Confirm in game before trusting distances.

## 2026-12-14: The map shows inside Claude as an MCP Apps card, instead of live mode

Tools that show places (search, nearby, route, plan_route, show_on_map) attach a map card that Claude draws in the
chat, where the owner can tap a place, mark it found, ask for directions or open the full map. This replaces Phase 6's
live mode (a Durable Object pushing to an open map tab): staying inside Claude was what the owner wanted.

- The card is our own small page (12.7 KB gz) with a hand-written postMessage bridge. The official
  `@modelcontextprotocol/ext-apps` helper is ~130 KB gz alone.
- It draws on a plain canvas, not MapLibre: the host's sandbox may refuse MapLibre's web workers, and the card
  needs only tiles, pins and lines.
- It reads the public base map parts from this site, so `/tiles/*` now sends `Access-Control-Allow-Origin: *`.
  Tiles were already public (served before sign-in). Progress, notes and everything else still need sign-in; the
  card changes them only through the connector's own tools, which need the OAuth token.
