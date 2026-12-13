# Setup: the steps only the owner can do

Claude Code does everything else. These steps need your accounts, so it will stop and ask you for each one when it
gets there.

## Where to run it: start on your PC

Use **Claude Code on your PC** for the first sessions (phases 0 to 3). Running it locally means:

- you can open the map at `http://localhost:5173` in your browser and see changes instantly
- `wrangler login` (the Cloudflare sign-in) is a single click in the browser
- Claude Code can take screenshots of the map with Playwright and check the look

From phase 4 onwards, Claude Code in the cloud (claude.ai/code, working on the GitHub repo) also works. Add a
Cloudflare API token as a secret so it can deploy. Either way, the finished map runs on Cloudflare, so your PC doesn't
need to be on for you to use it.

## 1. One-time installs on the PC

- **Git**, **Node.js 22 or newer** and **pnpm** (after installing Node, run `corepack enable`).
- **Claude Code**, if you don't already have it.

## 2. GitHub

1. Create a **private** repository called `leonida-map`.
2. Put these starter files in it: `CLAUDE.md` at the top level, and `docs/BRIEF.md` and `docs/SETUP.md`.
3. Clone it to the PC, open a terminal in the folder, run `claude`, and say:
   > Read CLAUDE.md and docs/BRIEF.md, then start phase 0.

## 3. Cloudflare (free account)

1. Sign up at cloudflare.com. The free plan covers everything in the brief.
2. When Claude Code asks, run `pnpm wrangler login` and approve in the browser.
3. Claude Code creates the D1 database, the Durable Object and the deploy itself.

## 4. Make the map private (phase 4)

Claude Code will walk you through this in the Cloudflare dashboard (Zero Trust › Access):

- An Access application on the map's address that allows **only your email** (sign in with a one-time code).
- A bypass for the `/mcp` path only, because that path has its own sign-in for the Claude connector.

## 5. Connect it to Claude (phase 5)

1. In Claude, go to **Settings › Connectors**, choose **Add custom connector** and paste the map's `/mcp` address.
   If you don't see that option, check which plans include custom connectors. Claude Code can still use the map's
   tools either way.
2. Sign in on the approval page that opens.
3. Test it in a chat: "Using the Leonida map, what's the nearest unfound hoop to the Starlet Motel?"

After that, you can ask for things from your phone and get a link that opens the map right there. If the map is
open, it moves there live.
