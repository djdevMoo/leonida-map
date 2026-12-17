# Leonida Map: instructions for coding agents

A private, interactive GTA VI map of Leonida for one person, the owner. It has every known location, real road routing
and saved "found" progress. Its MCP connector lets any MCP chat app (Claude, ChatGPT, Codex and others) search the map,
plan routes, mark things found and send the owner a link that opens the map at the right spot.

- `docs/BRIEF.md`: the full spec, data sources, architecture and acceptance checks. Read it before changing anything
  substantial.
- `docs/SETUP.md`: the steps only the owner can do (accounts, secrets, connecting a chat app).
- `docs/CHATGPT.md`: connecting the map to ChatGPT and Codex.
- `docs/DECISIONS.md`: why things are the way they are. Log every real design choice here (date, decision, why).

## Ground rules

- **Data comes only from open-licensed sources listed in the brief.** The main one is Open GTA 6 Map
  (github.com/fbritoferreira/gta6, CC BY 4.0). Never scrape MetaForge, LibertyCity.net, gtaboss, Dexerto or similar
  sites; their terms forbid it. Never use Rockstar's map artwork as a base map.
- **Keep the credit visible on the map:** "Map data from Open GTA 6 Map (fbritoferreira), CC BY 4.0", linked to the
  repository and the licence.
- **Keep it private.** The site and the connector sit behind the Worker's own passphrase sign-in. Never ask for the
  passphrase or put it in a file, a command line or a chat; the owner sets it with `wrangler secret put`. In-game
  screenshots belong to Rockstar, so don't publish them.
- **Don't copy upstream app code.** Read it for reference, but write our own. Data files are fine under CC BY 4.0.
- **Pin the upstream version.** `data/upstream.lock.json` records the commit SHA. Sync never pulls `main` blindly and
  prints a diff of added, removed and moved ids before anything is replaced.
- **Location ids are permanent keys.** Progress and notes are keyed by upstream `id`. Ids in upstream `removed.json`
  are archived, never silently deleted from progress.
- **Never invent coordinates.** If a location has no reliable position, leave it unplaced and say so.
- **Confidence is shown, not hidden.** Upstream marks unconfirmed entries `"confidence": "community"`; draw them as
  hollow pins and say so in popups and MCP results.
- **Efficiency is a requirement, not a polish step.** Keep to the budgets in `docs/BRIEF.md` section 7 (`pnpm size`
  checks them in CI). Prefer fewer dependencies, smaller payloads, typed arrays and lazy loading. If a feature can't
  fit the budget, say so instead of quietly going over.
- **Stay host-neutral.** The connector and the in-chat map card follow the open MCP and MCP Apps standards. Don't add
  anything that only works in one chat app without a fallback for the others.
- **Ask the owner** before anything that costs money or changes their Cloudflare or GitHub account settings.

## Stack

- TypeScript everywhere. Node 22.19+ and pnpm.
- `web/`: Vite, vanilla TypeScript and MapLibre GL on a flat (non-geographic) map. `web/card/` is the in-chat map card
  (MCP Apps): a small canvas renderer with a hand-written `ui/*` postMessage bridge.
- `worker/`: one Cloudflare Worker serving the built site, a JSON sync API, passphrase sign-in, and the MCP server at
  `/mcp` with OAuth (`@cloudflare/workers-oauth-provider`, dynamic client registration and client ID metadata
  documents). Data in D1, OAuth records in KV.
- `shared/`: code used on both sides: routing, search, map projection, sync ops, card data.
- `pipeline/`: Node scripts that sync upstream data, check it, and build the search index, road graph and card.
- Tests: Vitest (unit) and Playwright (browser). Routing and coordinate code must have unit tests.

## Commands

```
pnpm sync                      # pull the pinned upstream commit into data/upstream and print a diff
pnpm sync --to <sha|latest>    # move the pin, show the diff, ask before writing
pnpm tiles                     # fetch the base map tiles
pnpm graph                     # build the road graph
pnpm dev                       # site and Worker locally (wrangler dev)
pnpm test                      # unit tests; pnpm e2e for browser tests
pnpm lint && pnpm typecheck && pnpm size
pnpm run deploy                # build everything, then wrangler deploy (plain `pnpm deploy` is a pnpm built-in)
```

## Working style

- After any change to the map's look, take a Playwright screenshot of Port Gellhorn at zoom 4 and look at it before
  calling the work done.
- Routing changes need the Port Gellhorn test routes in the brief to still pass.
- Changes to MCP tools: keep descriptions plain and specific about when to use each tool, and check them with the
  MCP Inspector. Tool results stay short text, with card geometry only in `_meta`.
- Keep `docs/DECISIONS.md` short.
