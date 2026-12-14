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

## 3. Cloudflare (free account, no card needed)

1. Sign up at cloudflare.com. Everything here stays on the free Workers plan: no R2, no Zero Trust, no card.
2. When Claude Code asks, run `pnpm --filter worker exec wrangler login` and approve in the browser.
3. Claude Code creates the D1 database (free) and deploys.

## 4. Make the map private (phase 4)

The Worker has its own sign-in page. You choose the passphrase; Claude Code never sees it:

```
pnpm --filter worker exec wrangler secret put LOGIN_PASSPHRASE
```

Type a long passphrase when it asks (four or five random words is good). Claude Code sets the second secret,
`SESSION_KEY`, to a random value. Signing in once on each device keeps you signed in for about six months. To sign
every device out, Claude Code can change `SESSION_KEY`.

## 5. Connect it to Claude (phase 5)

Free on any Claude plan that has custom connectors. Nothing to install.

1. In Claude (the app or claude.ai), open **Settings › Connectors** and choose **Add custom connector**.
2. Name it `Leonida Map` and paste this address: `https://leonida-map.vicemap.workers.dev/mcp`. Leave the advanced
   settings empty, then choose **Add**.
3. Choose **Connect**. A dark "Connect to Leonida Map?" page opens. Check it says the app is Claude and that access
   goes to `claude.ai`, type your map passphrase (the same one as the site) and choose **Allow**.
4. In a new chat, turn the connector on in the tools menu and ask: "Using the Leonida map, find the nearest unfound
   basketball hoop to the Starlet Motel and route me there." You should get the route and a link that opens the map.

The connection stays signed in; Claude refreshes it by itself. To disconnect, remove the connector in Settings.
Five wrong passphrases lock both sign-in pages for 15 minutes.

Claude Code can use it too: `claude mcp add --transport http leonida-map https://leonida-map.vicemap.workers.dev/mcp`,
then `/mcp` in Claude Code to sign in.


### The map inside the chat

When Claude searches, finds the nearest thing, gives directions, plans a trip or shows something, a small map
appears right in the chat (in the Claude app on PC, phone and the web). Tap a place on it to:

- **Mark found**: saved straight away, the same as on the full map.
- **Directions**: asks Claude for a route there.
- **Open ↗**: opens the full map at that spot.

Use **⤢** for full screen and **Open map ↗** for the same view on the full site. If the map doesn't appear, the
app you're in doesn't show connector maps yet; the links in Claude's answer still work.
