# Leonida Map: project brief

## 1. What we're building

A private, good-looking interactive map of Leonida (GTA VI) with:

- **Every known location** from the best open dataset, about 8,800 at the start, in 51 categories. Each can be
  filtered, searched and opened to read its description, with a screenshot where one exists.
- **Real road routing:** routes from A to B along the roads, and best-order routes through a set of stops (for example
  "every unfound flamingo in Port Gellhorn").
- **Saved progress:** mark things found, add notes and add custom pins. This is stored server-side, so it syncs
  between phone, PC and Claude.
- **A Claude connector (MCP server):** The owner can ask Claude "where's the nearest unfound hoop to the Starlet Motel?" in
  the Claude app. Claude calls the map's tools and replies with a link that opens the map at that spot, with the pin
  or route highlighted. If the owner has the map open, it moves there live.

It is for one user. It should feel like a polished app, not a wiki page.

## 2. Data sources

### Main source: Open GTA 6 Map (use this)

- Repo: https://github.com/fbritoferreira/gta6 · Site: https://fbritoferreira.github.io/gta6/
- Licence: **CC BY 4.0** for data, tiles and original material. Credit line: "Map data from Open GTA 6 Map
  (fbritoferreira), CC BY 4.0", linked to the repo and the licence. Rockstar's names, map art and **in-game screenshots
  are not covered**, which is one reason the site stays private.
- At commit `7b56ff30c9e03cff854d1859d23334f6ce675671` (13 Dec 2026), checked by hand:
  - `public/data/locations.json`: 8,792 entries. Fields: `id`, `kind` (51 kinds), `type` (121 labels), `x`, `y` (map
    units), `name`, `description` (its `; Label: value` parts are structured facts), `screenshot`, `area`, `region`,
    `confidence` (`community` = unconfirmed, 3,091 entries), `source_urls`, `edition` (`ultimate` = Ultimate Edition
    only). Largest kinds: loot 910, event 883, vehicle 754, card 599, shop 558, food 464, transport 461, scoop 370,
    weapon 346, meteorite 327, safe 326, package 295, easteregg 238, bridge 202, magazine 186, stunt 130, waink 127,
    flamingo 124, hoop 100.
  - `public/data/roads.json`: GeoJSON, 6,337 LineStrings with `kind` = highway 858 / main 591 / street 3,476 / minor
    1,412 (minor = country roads and tracks). Traced from the in-game map. **There are no street names**, in the data
    or on the in-game map.
  - Also: `places.json` (1,021 named places with real-life counterparts; some duplicate `locations.json`, and
    `same_as` links them), `categories.json` (groups, colours, icons, `pinnable`), `districts.json` (approximate
    outlines), `labels.json`, `land.json` (coastline polygons), `surface.json` (shallow water, park, urban, paved,
    building, sand), `rails.json`, `routes.json` (road number positions such as I-404 and CR-62), `removed.json` (ids
    deliberately removed, with reasons).
  - Base map tiles: `tiles/{night,day}/{z}/{z},{y},{x}.webp`, zooms 0 to 5, each a 1024 px image in a 256 px slot (sharp to
    zoom 7). `tiles-low/` has zooms -1 and -2. These are their own renders from the vector data, not Rockstar art. There
    are also PMTiles files (one per style) on the repo's `tiles` release.
  - `icons/pins/{type}.webp` (56×64, tail at bottom centre), `screenshots/{id}.webp`, and `assets.json` listing every file.
- **Coordinates:** map units run from 0 to 1024 across the whole map at zoom 0, and y increases southwards
  (Leaflet `CRS.Simple` uses lat = -y). Game coordinates convert as `x = (gx + 16384) / 32`, `y = (16384 - gy) / 32`. So 1 map
  unit = 32 game units.
- Known data quirks to handle in `pipeline/check-data.ts`:
  - Duplicates: the same card can appear twice at different spots. Alternate spawns are real, so flag them for review
    rather than deleting.
  - Many entries have no `area`. Assign one by point-in-polygon against `districts.json`, and keep the original value.
  - Some names are generic ("Yellow Loot Box"). Search must also match descriptions and areas.

### Secondary source (optional, phase 4+)

- **GTADB** (https://github.com/rolux/gtadb.org, https://map.gtadb.org): CC BY 4.0. It has landmark data with
  real-life counterparts, a community base map (YANIS) and its own metre grid. Only add it if it brings something
  `places.json` lacks. It needs its own coordinate fit (record the control points in `docs/DECISIONS.md`). Its
  "in-game day" tiles are Rockstar's art, so don't use them.
- **Leonida Atlas** (github.com/navanem/gta6-leonida-atlas): its data comes from GTADB (CC BY 4.0), and its code is
  AGPL. Use it as a reference only, and don't copy its code.

### Not allowed

MetaForge, LibertyCity.net (its terms ban crawling, scraping and bulk download), gtaboss, Dexerto, PowerPyx and any
other site whose terms don't allow reuse. Rockstar's official map art. The owner can report a fix by hand ("this card is
actually behind the sign"), and that goes in `data/overrides.json`.

### Keeping data fresh

`pnpm sync` copies the pinned upstream commit into `data/upstream/`. `pnpm sync --to latest` shows a diff before
writing: ids added, removed, moved more than 1 unit, and renamed. Progress keyed to removed ids moves to an `archived`
state and is never deleted. Local corrections live in `data/overrides.json` (`{ id: { x?, y?, name?, note? } }`) and are
applied after every sync.

## 3. Architecture

```
Browser (phone / PC)                     Claude app / Claude Code
  web app (MapLibre)                        │ MCP (streamable HTTP + OAuth)
      │  fetch /api/*   ◄── live updates ──┐│
      ▼                                     ▼▼
 Cloudflare Worker ── static assets (web/dist, tiles, data)
   ├─ /api/*   progress, notes, pins, search, route
   ├─ /mcp     MCP server (same logic as /api)
   ├─ Durable Object "LiveView": a WebSocket per open map, so a "show" from Claude moves the open map
   └─ D1: found, notes, custom_pins, saved_routes, settings
```

- **One deploy, all on Cloudflare's free tier.** The site and `/api` sit behind **Cloudflare Access**
  (email one-time code to the owner's address). `/mcp` is excluded from Access and protected by its own OAuth
  (`@cloudflare/workers-oauth-provider`, following Cloudflare's remote-MCP-server template), because the Claude
  connector can't get through Access. Single-user: the OAuth approval screen only lets the owner's email through, checked
  with a one-time code or a passphrase stored as a Worker secret.
- **Tiles:** first try serving upstream tiles from our Worker's static assets. Files are limited to 25 MiB each and
  there's a file-count cap, so if the tile count is a problem, use the PMTiles file from R2 with the `pmtiles`
  protocol. Record which one was chosen in DECISIONS.md. Don't hotlink GitHub Pages from the private site.
- **Performance limits to design around:**
  - **CPU time.** On Cloudflare's free plan, a Worker request gets about 10 ms of CPU time. Do interactive routing
    **in the browser** (load `graph.bin` once and run A* client-side). For MCP `route` and `plan_route` calls, the
    Worker needs a compact pre-indexed graph. Measure CPU per call with `wrangler tail`. If calls regularly exceed
    the limit, tell the owner that Workers Paid ($5/month, 30 s CPU) fixes it, and don't upgrade without their OK.
  - **Static asset count.** Tiles (about 18k files) plus screenshots (about 7.4k) are more than the
    per-deploy asset file limit. Put screenshots in R2 from the start, and serve tiles either as assets or as a
    PMTiles file in R2.
  - **Pins.** Draw them as a MapLibre GeoJSON source with symbol layers and built-in clustering, never as DOM
    markers. 8,800 points is easy for the GPU and impossible as HTML elements.
- **Routing runs in the Worker:** the graph is precomputed by `pnpm graph` into a compact binary (`graph.bin`), and the
  Worker loads it once per isolate. The browser can also load it for instant re-routing while you drag stops.

## 4. Routing (the core feature)

Build the road graph from `roads.json`:

1. **Nodes:** every line's start and end point, plus every vertex shared exactly by two or more lines.
2. **Snapping:** at that commit, only about 20% of line ends are exactly shared, and most of the rest have another
   vertex within 0.5 map units. Snap each loose end to the nearest vertex within 0.5 units, or failing that to the
   nearest point on a segment within 0.5 units (which splits that segment). Record how many ends were snapped and
   how many stayed loose.
3. **Never create a junction where two lines merely cross mid-segment.** In a flat map, crossings are often
   overpasses or bridges. Only endpoints and shared vertices connect. Add `data/no-junction.json` for known
   wrong junctions found during testing. Use upstream `kind: "bridge"` locations (202 "Under the bridge" spots) to flag
   likely overpasses for review.
4. **Edge cost** = length ÷ speed by kind: highway 1.0, main 0.8, street 0.6, minor 0.4. Tune these and log the values
   in DECISIONS.md. Optional toggles: avoid minor roads, or "on foot" (all roads equal, plus walking shortcuts).
5. **Snapping a location to the network:** use the nearest point on any edge. If that's more than 3 units away, the
   route ends with an on-foot leg drawn dashed, labelled with its distance in metres (1 unit = 32 m, assuming game
   units are metres; confirm this and note it in DECISIONS.md).
6. **A→B:** A* with straight-line distance as the guide.
7. **Multi-stop ordering** (up to about 60 stops): nearest-neighbour start, improved with 2-opt over road travel times. Allow a
   fixed start (the owner's current spot or a named place) and an optional fixed end.
8. **Output:** a GeoJSON line, total distance and time, and turn-by-turn steps described by landmarks rather than
   street names, since there are none: "head east on the highway (I-404) for 1.2 km", "turn onto the minor road by
   Starlet Motel". Use `routes.json` shields and nearby named `places.json` entries as landmarks.

**Port Gellhorn test routes (they must pass, and they're unit tests once the graph exists):**

| From | To | Check |
| --- | --- | --- |
| `nightclub-002` Delights (312.8, 400.1) | `safehouse-003` Starlet Motel (344.7, 403.8) | Follows roads, no on-foot leg, length under 2× straight line |
| `nightclub-002` Delights | `stunt-jump-024` Axiom House stunt jump (270.4, 352.1), Draper Island | Passes within 3 units of `landmark-035` Bocamar Bridge (301.7, 369.4) |
| `safehouse-003` Starlet Motel | `collectible-card-029` Jada Watts Gold (347.7, 415.8) | Short and southbound. The card is on a radio tower, so it may end on foot |
| any route along I-404 through Port Gellhorn | | Makes no turn at a place where a street passes under or over it |

Show the owner screenshots of these routes on the map before calling phase 3 done. Routing runs in a Web Worker.

## 5. The web app

- **Look:** dark by default (upstream "night" tiles), with a day toggle. Clean sans-serif type, glassy floating panels,
  smooth fly-to, and pin clustering at low zoom. Pins use upstream icons. Found pins dim to 35% or hide when filtered.
  Unconfirmed (`community`) pins get a hollow ring.
- **Layout:** on a phone, a bottom sheet with search, filters and the route list; on a PC, a side panel. One-handed use
  on a phone matters most.
- **Search:** fuzzy search over name, type, kind, area and description. Results are grouped by district, category and
  location.
- **Filters:** by group or kind, by found or unfound, by confirmed or community, by Ultimate Edition, and by
  district, which you can pick by tapping the map.
- **Popups:** name, type, area, description facts as rows, screenshot, coordinates, confidence, a found toggle, a note
  field, and buttons for "route here" and "add to route".
- **Routes panel:** add stops, drag to reorder, optimise order, toggle on-foot mode, see distance and time, and save
  routes by name. The route line follows the roads, with a casing and arrows.
- **Deep links:** `/?id=<id>`, `/?ids=a,b,c`, `/?route=<saved route id>`, `/?q=<search>`, `/?view=z/x/y`, `/?kinds=…`,
  `/?district=…`. These are how Claude points the owner at things.
- **Live mode:** while the map is open, a WebSocket to the LiveView Durable Object lets Claude's `show_on_map` move it
  to a spot, open a popup or draw a route. A small "Claude moved the map" toast offers an undo.
- **Progress import:** paste or upload a list of names or ids to bulk-mark items found. The owner already has progress
  elsewhere, so this saves re-ticking by hand.
- **Offline-friendly:** a service worker caches tiles and data once loaded.

## 6. MCP tools (in `worker/src/mcp/`)

All results are short structured text. Every result that refers to places includes the deep link, the confidence
flag and the area.

- `search(query, kinds?, area?, unfound_only?, limit?)`: ranked matches.
- `get_location(id)`: everything about one location, including screenshot URL, the owner's note and found state.
- `nearby(from, kinds?, radius_m?, unfound_only?, limit?)`: `from` is an id, a place name or x,y. Results are sorted by road
  distance, not straight-line.
- `route(from, to, mode?)`: distance, time, landmark-based steps and the deep link.
- `plan_route(stops | {kinds, area, unfound_only}, start?, end?, mode?)`: optimised order, saved as a route, with a link.
- `set_found(ids, found)` and `progress(kinds?, area?)`: tick things off, and counts such as "Port Gellhorn flamingos 9/11".
- `add_note(id, text)` and `add_pin(x, y, label, note?)`.
- `show_on_map(ids? | route_id? | view?)`: pushes to the open map (live mode) and also returns the deep link.
- `areas()` and `kinds()`: what can be filtered on, with counts.

Write the tool descriptions for Claude: plain, specific, saying when to use each tool. Test them with the MCP
Inspector, and keep a transcript of a real session in `docs/mcp-examples.md`.

## 7. Efficiency budget (hard rules, checked in CI)

The map must be fast and light on phone battery, data and memory. Treat these as limits, not goals. CI fails the build
when a size budget is exceeded.

**Download size**

| What | Budget (gzipped) | How |
| --- | --- | --- |
| App code (excluding MapLibre) | ≤ 60 KB | Vanilla TypeScript or Preact (no React, no UI kit), tree-shaken, one CSS file |
| MapLibre GL JS | loaded once, cached as immutable | Pin the version, self-host, long cache headers |
| Pin data on first load | ≤ 120 KB | Don't ship the 3.2 MB `locations.json`. Build a compact pin file: id index, kind (uint8) and x/y quantised to uint16 (precise to about 0.016 units, roughly 0.5 m). Fetch descriptions in area chunks only when a popup opens |
| Search index | ≤ 150 KB, lazy | Load on first tap of the search box |
| Road graph | ≤ 400 KB, lazy | Quantised coordinates, delta-encoded edges in a typed-array binary. Load only when a route is first requested |
| First screen in total (code + data + visible tiles) | ≤ 1.5 MB | Measure with Lighthouse on a throttled mobile profile |

**Runtime**

- **Idle means idle.** No animation loops, timers or polling. MapLibre only redraws on interaction. The live-mode
  WebSocket connects only when the map is open and visible (Page Visibility API), and uses the Durable Object
  hibernation API so nothing runs or costs anything while quiet.
- **Memory:** under 150 MB on a phone with every category shown. Keep data in typed arrays, not one object per pin.
- **Pins:** one GeoJSON source with clustering and symbol layers. Filters are layer filter expressions, not rebuilt
  sources.
- **Heavy work off the main thread:** routing and multi-stop ordering run in a Web Worker, so the map never stutters.
- **Images:** WebP for tiles, screenshots and pins. Screenshots load lazily at popup size, with `srcset` for full
  size.
- **Caching:** content-hashed file names with `immutable` cache headers. A service worker caches tiles you've seen
  (with a size cap and least-recently-used eviction, around 200 MB) so revisits use almost no data.

**Server**

- No per-request parsing: graph and index are precomputed binaries loaded once per isolate. D1 tables are indexed on
  `id`. Each API or MCP call should use a few milliseconds of CPU, which keeps everything on the free plan.
- Minimal dependencies: the MCP SDK, the OAuth provider and nothing else server-side.

**Targets to report at the end of each phase:** Lighthouse mobile performance ≥ 95, time to an interactive map
under 2 s on simulated 4G, 60 fps panning on a mid-range phone, and bundle sizes against this table.

## 8. Phases and acceptance checks

**Phase 0: scaffold.** pnpm workspace, TypeScript, Vitest, ESLint, Prettier, Wrangler config, D1 migration, CI (test +
build on push). Check: `pnpm test` and `pnpm build` pass, and `wrangler dev` serves a blank page.

**Phase 1: data.** `pnpm sync` pinned to the commit above, `check-data.ts` (duplicates, missing areas, removed ids,
counts by kind) and `build-index.ts`. Check: the counts match section 2, and the report is in `data/report.md`.

**Phase 2: map.** Base map, pins, clustering, filters, search, popups, deep links and the mobile layout. Check: Playwright
screenshots of all of Leonida, Port Gellhorn at zoom 4 and Vice City downtown at zoom 5, on a phone viewport and a desktop
viewport. They look clean, and the credit is visible.

**Phase 3: routing.** `build-graph.ts`, A*, multi-stop ordering, the route panel and landmark steps. Check: the section 4
tests pass, the snap and loose-end stats are logged, and screenshots of the test routes are shown to the owner.

**Phase 4: backend and privacy.** D1 progress, notes, pins and saved routes, the progress import, the Cloudflare Access
setup (see SETUP.md), and deploy. Check: progress set on the phone shows on the PC, and logged-out visits are blocked.

**Phase 5: MCP connector.** OAuth, the tools, MCP Inspector tests, and adding it to Claude as a custom connector (the owner does
this step). Check: from the Claude app, "find the nearest unfound basketball hoop to the Starlet Motel and route me
there" returns a working link.

**Phase 6: live mode and polish.** The LiveView Durable Object, toast and undo, offline caching, a performance pass
(check every budget in section 7), and an accessibility pass (contrast, tap targets).
