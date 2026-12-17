<h1 align="center">Leonida Map</h1>

<p align="center">
  <b>A fast, interactive map of GTA VI's Leonida</b>, with every known location, real road routing, saved progress
  across devices, and a map that lives right inside Claude.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/MapLibre_GL-6-2e7d32" alt="MapLibre GL">
  <img src="https://img.shields.io/badge/Cloudflare-Workers_%2B_D1-f38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers and D1">
  <img src="https://img.shields.io/badge/MCP-connector_%2B_in--chat_map-d97757" alt="MCP connector">
  <img src="https://img.shields.io/badge/runs_on-free_tiers-success" alt="Free tiers">
</p>

<p align="center">
  <img src="docs/images/leonida.jpg" alt="The whole of Leonida with location clusters" width="900">
</p>

> A personal fan project, not affiliated with or endorsed by Rockstar Games or Take-Two Interactive. The site itself
> is private, behind a passphrase. This repository is public to show how it's made.

## What it does

- **8,792 locations in 55 kinds**: cocaine flamingos, collectible cards, stunt jumps, hoops, safehouses and more,
  with instant search by name, kind or area.
- **Confidence shown, not hidden.** Community reports that aren't confirmed in game get hollow pins and say so.
- **Real road routing.** Drive, avoid dirt roads, or walk, with turn-by-turn steps. **Best order** works out the
  quickest way round many stops, for example every flamingo in a district.
- **Progress that follows you.** Mark things found on the phone and they're ticked on the PC. Add notes, your own
  pins and saved routes.
- **Night and day base maps**, drawn from open map data and streamed as small static tiles.
- **Built for phones**: a bottom sheet, big tap targets, and fast on a mid-range phone.

<table>
  <tr>
    <td width="68%"><img src="docs/images/port-gellhorn.jpg" alt="Port Gellhorn up close with location pins"></td>
    <td><img src="docs/images/phone-location.jpg" alt="A location card on a phone"></td>
  </tr>
  <tr>
    <td align="center"><sub>Port Gellhorn up close</sub></td>
    <td align="center"><sub>A location card on a phone</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/route-planner.jpg" alt="The route planner with four stops" width="900"><br>
  <sub>The route planner: drag to reorder, or let Best order do it</sub>
</p>

## Use it from Claude

The map has its own [MCP](https://modelcontextprotocol.io) connector, so Claude can use it while you talk:

> "What's the nearest hoop I haven't found to the Starlet Motel?" · "Plan the shortest route round every flamingo in
> Port Gellhorn." · "I just got the one by the docks, tick it off."

Claude can search, find the nearest things **by road**, give directions, plan and save multi-stop trips, mark things
found, add notes and pins, and send a link that opens the full map in the right spot.

Answers come with an **interactive map inside the chat** ([MCP Apps](https://github.com/modelcontextprotocol/ext-apps)).
It works on PC, phone and the web. Tap a place to mark it found, ask for directions, or open the full map.

<p align="center">
  <img src="docs/images/claude-card.jpg" alt="The map card inside a Claude chat, showing a route" width="560">
</p>

The connector signs in with OAuth against the site's own passphrase, so nobody else can read or change progress.

**Other chat apps:** the connector and the in-chat map follow the open MCP and MCP Apps standards, so they also work
with ChatGPT and Codex. See [docs/CHATGPT.md](docs/CHATGPT.md) for setup. Coding agents working on the repo should
read [AGENTS.md](AGENTS.md).

## How it's built

| Part        | What                                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `web/`      | Vite and vanilla TypeScript with MapLibre GL on a flat map. Pins live in typed arrays and are drawn as vector layers over raster tiles.        |
| `web/card/` | The in-chat map: a 12.7 KB canvas renderer and a hand-written postMessage bridge to the host.                                                  |
| `worker/`   | One Cloudflare Worker: static site, JSON sync API, passphrase sign-in, and the MCP server at `/mcp` with OAuth. Data in D1, OAuth state in KV. |
| `shared/`   | Code that runs on both sides: Dijkstra routing with one-to-many search and 2-opt ordering, search, map projection, sync ops.                   |
| `pipeline/` | Node scripts that sync the pinned upstream data, check it, and build the search index, the 182 KB road graph and the card.                     |

**Efficiency is a requirement, not a polish step.** CI fails the build when any of these goes over budget
(gzipped):

| Budget                    |     Size |  Limit |
| ------------------------- | -------: | -----: |
| App code (excl. MapLibre) |  41.5 KB |  60 KB |
| Pin data on first load    |  63.3 KB | 120 KB |
| Search index              | 138.2 KB | 150 KB |
| Road graph                | 182.2 KB | 400 KB |
| Claude map card           |  12.7 KB |  40 KB |

The map is ready in about 0.4 s on desktop and 0.6 s on a phone profile. It draws nothing and requests nothing while
idle. A one-to-many road search over the 10,946-node graph takes about 3.5 ms.

**Tested:** 88 unit tests (Vitest), including fixed test routes through Port Gellhorn, and 31 browser tests
(Playwright) on desktop and phone. CI runs lint, format, typecheck, tests, build and the size budgets on every push.

```text
pnpm sync      # pull the pinned upstream data and print what changed
pnpm graph     # build the road graph
pnpm dev       # site and Worker locally
pnpm test      # unit tests        ·  pnpm e2e   # browser tests
pnpm build     # everything, then  ·  pnpm run deploy
```

More in [docs/BRIEF.md](docs/BRIEF.md) (the spec) and [docs/DECISIONS.md](docs/DECISIONS.md) (why things are the
way they are).

## Credits

- **Map data and base map tiles** from [Open GTA 6 Map](https://github.com/fbritoferreira/gta6) by fbritoferreira,
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The data is pinned to an exact upstream commit and the
  credit is shown on the map.
- Grand Theft Auto, GTA VI and Leonida are trademarks of Take-Two Interactive. Rockstar's map artwork and in-game
  screenshots aren't used.

## Licence

The code in this repository is **all rights reserved**: you're welcome to read it, but not to reuse it. The upstream
data keeps its own CC BY 4.0 licence. This is a personal project, so issues and pull requests aren't open.
