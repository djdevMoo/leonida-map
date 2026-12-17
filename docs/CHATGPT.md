# Using the map from ChatGPT

The map's connector is a standard [MCP](https://modelcontextprotocol.io) server with standard OAuth sign-in, so it
isn't tied to one chat app. This page covers ChatGPT (web, desktop and phone) and Codex.

> **If you're an AI assistant reading this for someone:** you can't add the connector yourself. Walk the person
> through the steps below. Never ask them to type the map passphrase into the chat: it only ever goes into the map's
> own "Connect to Leonida Map?" page.

- **Connector address:** `https://leonida-map.vicemap.workers.dev/mcp`
- **Sign-in:** OAuth. The app registers itself (no client ID or secret to fill in), then the map's own page asks for
  the map passphrase, the same one as the site.

## Connect it in ChatGPT

1. Go to **chatgpt.com/plugins**, choose **Add**, then **Create custom MCP server**. (On older layouts this is
   **Settings › Apps › Advanced settings › Developer mode**, then **Create app**.)
2. Name it `Leonida Map`, paste the connector address above, and set authentication to **OAuth**. Leave the client
   ID and secret empty.
3. Choose **Create** or **Connect**. A dark "Connect to Leonida Map?" page opens. Check that it names ChatGPT as the
   app and that access goes to `chatgpt.com`, type the map passphrase and choose **Allow**.
4. In a new chat, turn Leonida Map on from the **+** menu and ask: "Using the Leonida map, find the nearest unfound
   basketball hoop to the Starlet Motel and route me there." You should get the route and a link that opens the map.

The connection stays signed in and refreshes by itself for up to 90 days of use. To disconnect, remove it from the
same apps page.

**Plans:** what ChatGPT lets a custom connector do depends on the plan. On plans where custom connectors are
read-only, searching, nearby, routes, progress and location details work, but marking things found, adding notes or
pins and saving routes won't. ChatGPT will say it can't run those tools.

## The map inside the chat

ChatGPT supports the open MCP Apps standard that the in-chat map card uses, so search, nearby, route, plan_route and
show_on_map answers should come with the small interactive map: tap a place to mark it found, ask for directions or
open the full map. If the card doesn't appear, the links in the answer still open the full map at the right spot.

## Codex and the ChatGPT desktop app

Codex CLI, the IDE extension and the ChatGPT desktop app share one MCP setup:

```
codex mcp add leonida-map --url https://leonida-map.vicemap.workers.dev/mcp
codex mcp login leonida-map
```

The login opens the same "Connect to Leonida Map?" page in the browser. In the desktop app you can instead open
**Settings › MCP servers › Add server**, choose **Streamable HTTP** and paste the address.

## What the assistant can do

| Tool                         | What it's for                                                            |
| ---------------------------- | ------------------------------------------------------------------------ |
| `search`                     | Find places by name, kind or area; list every place of a kind in an area |
| `get_location`               | Full details for one place                                               |
| `nearby`                     | Nearest places to a spot, by road                                        |
| `route`, `plan_route`        | Directions to one place; the best order round many, saved as a trip      |
| `show_on_map`                | A link (and card) that opens the map on a spot, route or area            |
| `set_found`                  | Tick places off, or untick them                                          |
| `add_note`, `add_pin`        | Notes on places and your own pins                                        |
| `progress`, `kinds`, `areas` | Totals found per kind or area, and the names to search by                |

Entries marked "community" are unconfirmed reports and are drawn as hollow pins; the assistant is told to say so.
Example conversations are in [mcp-examples.md](mcp-examples.md).

## If something goes wrong

- **Wrong passphrase five times** locks both the site and the connect page for 15 minutes.
- **"Failed to resolve OAuth client"** or a connector that lists tools but never runs them: remove the connector,
  add it again and sign in again.
- **The map shows old progress:** progress is saved in the Worker, so reopen the map or ask the assistant for
  `progress` again.

This guide follows OpenAI's documented MCP and MCP Apps support; the Claude setup in [SETUP.md](SETUP.md) is the one
that has been tried end to end.
