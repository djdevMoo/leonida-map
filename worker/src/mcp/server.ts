/**
 * The MCP server at /mcp: one stateless server per request (the free plan has no sessions to keep), with the tools
 * from tools.ts. OAuth in front of it (oauth.ts) has already checked the token by the time a request gets here.
 */
import { McpServer, createMcpHandler, type CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { CARD_META, CARD_MIME, CARD_URI } from '../../../shared/card.ts';
import type { Env } from '../index.ts';
import { cardResource } from './card.ts';
import {
  ROAD_ORDER_MAX,
  addNoteTool,
  addPinTool,
  areasTool,
  getLocationTool,
  kindsTool,
  nearbyTool,
  planRouteTool,
  progressTool,
  routeTool,
  searchTool,
  setFoundTool,
  showOnMapTool,
  type Ctx,
  type Out,
} from './tools.ts';

const INSTRUCTIONS = `The user's private map of Leonida (GTA VI): every known collectible, activity and place, their "found" progress, \
his notes and pins, and road routing. Locations have permanent ids such as "flamingo-012"; find them with search or \
nearby, then pass ids to the other tools. Positions are map units from 0 to 1024 (x east, y south). Entries marked \
"community" are unconfirmed reports: say so when you mention them. Every result has a link that opens the map at that \
spot; give the user the link. search, nearby, route, plan_route and show_on_map also show an interactive map card in \
the chat (where the app supports it) on which the user can tap places, mark them found and ask for directions; don't \
repeat every detail the card shows. Distances assume 32 m per map unit and times are estimates. Data: Open GTA 6 Map \
(fbritoferreira), CC BY 4.0.`;

const mode = z
  .enum(['drive', 'drive-no-minor', 'foot'])
  .optional()
  .describe('How the user travels: drive (default), drive-no-minor (avoid minor roads) or foot.');
const kinds = z
  .array(z.string().max(60))
  .max(20)
  .optional()
  .describe('Kinds to include, as keys from kinds() such as "flamingo" or "hoop", or their names.');
const area = z.string().max(80).optional().describe('An area name from areas(), such as "Port Gellhorn".');
const place = (what: string) =>
  z
    .string()
    .min(1)
    .max(200)
    .describe(`${what}: a location id, one of the user's pin ids, "x,y" in map units, or a place name to look up.`);

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** A tool's answer: the text for Claude, and the map card's data in _meta (shown, not read). */
function text(s: string | Out): CallToolResult {
  if (typeof s === 'string') return { content: [{ type: 'text', text: s }] };
  return { content: [{ type: 'text', text: s.text }], ...(s.card ? { _meta: { [CARD_META]: s.card } } : {}) };
}

/** Tools whose answers come with the map card. Older hosts read the flat key. */
const CARD = { ui: { resourceUri: CARD_URI }, 'ui/resourceUri': CARD_URI };

export function buildServer(ctx: Ctx): McpServer {
  const server = new McpServer({ name: 'leonida-map', version: '1.1.0' }, { instructions: INSTRUCTIONS });

  server.registerResource(
    'Leonida map card',
    CARD_URI,
    { mimeType: CARD_MIME, description: 'An interactive map of the places and routes in a tool answer.' },
    async () => cardResource(ctx.origin),
  );

  server.registerTool(
    'search',
    {
      title: 'Search the map',
      description:
        'Find locations by words in their name, type, kind, area or description, best matches first. Also lists ' +
        'everything of some kinds and/or in an area when query is left out (for example every flamingo in Port ' +
        'Gellhorn). Use this to get ids for the other tools.',
      inputSchema: z.object({
        query: z.string().max(200).optional().describe('Words to look for, such as "starlet motel" or "jada card".'),
        kinds,
        area,
        unfound_only: z.boolean().optional().describe('Leave out what the user has already found.'),
        limit: z.number().int().min(1).max(50).optional().describe('How many to list (default 10).'),
      }),
      _meta: CARD,
      annotations: { title: 'Search the map', ...READ },
    },
    async (a) => text(await searchTool(ctx, a)),
  );

  server.registerTool(
    'get_location',
    {
      title: 'Location details',
      description:
        'Everything about one location: name, type, area, confidence, position, the description and facts from the ' +
        "data, the user's own note, and whether they have found it.",
      inputSchema: z.object({ id: z.string().min(1).max(100).describe('The location id, from search or nearby.') }),
      annotations: { title: 'Location details', ...READ },
    },
    async (a) => text(await getLocationTool(ctx, a)),
  );

  server.registerTool(
    'nearby',
    {
      title: 'Nearest by road',
      description:
        'Locations closest to a place, sorted by distance along the roads (not as the crow flies). Use it for "the ' +
        'nearest X to Y". Then call route to get directions to one of them.',
      inputSchema: z.object({
        from: place('Where to measure from'),
        kinds,
        radius_m: z.number().positive().max(100000).optional().describe('Only within this many metres by road.'),
        unfound_only: z.boolean().optional().describe('Leave out what the user has already found.'),
        limit: z.number().int().min(1).max(20).optional().describe('How many to list (default 5).'),
      }),
      _meta: CARD,
      annotations: { title: 'Nearest by road', ...READ },
    },
    async (a) => text(await nearbyTool(ctx, a)),
  );

  server.registerTool(
    'route',
    {
      title: 'Directions',
      description:
        'Road directions from one place to another: distance, estimated time, turn-by-turn steps told by landmarks ' +
        '(the game data has no street names) and a link that draws the route on the map.',
      inputSchema: z.object({ from: place('Start'), to: place('Destination'), mode }),
      _meta: CARD,
      annotations: { title: 'Directions', ...READ },
    },
    async (a) => text(await routeTool(ctx, a)),
  );

  server.registerTool(
    'plan_route',
    {
      title: 'Plan a trip',
      description:
        'Plan a trip through many stops in the quickest order and save it to the map as a route, with a link. Give ' +
        'stops, or kinds and/or an area to visit everything of those (unfound only, unless unfound_only is false), ' +
        `or both. start and end, if given, stay first and last. Up to ${ROAD_ORDER_MAX} stops are ordered over the ` +
        'roads; bigger trips are ordered by straight-line distance and can be refined on the map.',
      inputSchema: z.object({
        stops: z
          .array(z.string().min(1).max(200))
          .max(200)
          .optional()
          .describe('Stops: location ids, pin ids, "x,y" or place names.'),
        kinds,
        area,
        unfound_only: z.boolean().optional().describe('With kinds/area: skip what the user has found (default true).'),
        start: place('Where the trip starts').optional(),
        end: place('Where the trip ends').optional(),
        mode,
        name: z.string().max(80).optional().describe('A name for the saved route.'),
      }),
      _meta: CARD,
      annotations: { title: 'Plan a trip', ...WRITE, idempotentHint: false },
    },
    async (a) => text(await planRouteTool(ctx, a)),
  );

  server.registerTool(
    'set_found',
    {
      title: 'Mark found',
      description:
        'Tick locations off as found (or untick them with found: false). Only when the user says they found them or asks ' +
        'you to. Returns the new counts for those kinds and areas.',
      inputSchema: z.object({
        ids: z.array(z.string().min(1).max(100)).min(1).max(500).describe('Location ids.'),
        found: z.boolean().optional().describe('true to mark found (default), false to mark not found.'),
      }),
      annotations: { title: 'Mark found', ...WRITE },
    },
    async (a) => text(await setFoundTool(ctx, a)),
  );

  server.registerTool(
    'progress',
    {
      title: 'Progress',
      description:
        'How much the user has found, as counts such as "Port Gellhorn Cocaine flamingos: 9/11". Narrow it to kinds ' +
        'and/or an area, or leave both out for everything.',
      inputSchema: z.object({ kinds, area }),
      annotations: { title: 'Progress', ...READ },
    },
    async (a) => text(await progressTool(ctx, a)),
  );

  server.registerTool(
    'add_note',
    {
      title: 'Write a note',
      description:
        "Save the user's note on a location or on one of their pins, replacing any note it had. Empty text removes the note.",
      inputSchema: z.object({
        id: z.string().min(1).max(100).describe('A location id or pin id.'),
        text: z.string().max(4000).describe('The note.'),
      }),
      annotations: { title: 'Write a note', ...WRITE },
    },
    async (a) => text(await addNoteTool(ctx, a)),
  );

  server.registerTool(
    'add_pin',
    {
      title: 'Drop a pin',
      description:
        "Add one of the user's own pins to the map at a position in map units (x 0–1024 east, y 0–1024 south), for " +
        'something the data lacks. Get positions from nearby locations if needed.',
      inputSchema: z.object({
        x: z.number().min(0).max(1024),
        y: z.number().min(0).max(1024),
        label: z.string().min(1).max(80).describe('Short name for the pin.'),
        note: z.string().max(4000).optional(),
      }),
      annotations: { title: 'Drop a pin', ...WRITE, idempotentHint: false },
    },
    async (a) => text(await addPinTool(ctx, a)),
  );

  server.registerTool(
    'show_on_map',
    {
      title: 'Show on the map',
      description:
        'Show some locations, a saved route or a spot on an interactive map card right in the chat, with a link ' +
        'that opens the full map there. Use it when the user asks to see something.',
      inputSchema: z.object({
        ids: z.array(z.string().min(1).max(100)).max(400).optional().describe('Location ids to show.'),
        route_id: z.string().max(40).optional().describe('A saved route id from plan_route.'),
        view: z
          .object({
            x: z.number().min(0).max(1024),
            y: z.number().min(0).max(1024),
            zoom: z.number().min(0).max(6).optional().describe('0 is the whole map, 6 the closest (default 3).'),
          })
          .optional(),
      }),
      _meta: CARD,
      annotations: { title: 'Show on the map', ...READ },
    },
    async (a) => text(await showOnMapTool(ctx, a)),
  );

  server.registerTool(
    'areas',
    {
      title: 'Areas',
      description: 'Every area name you can filter on, with how many locations each has.',
      annotations: { title: 'Areas', ...READ },
    },
    async () => text(areasTool()),
  );

  server.registerTool(
    'kinds',
    {
      title: 'Kinds',
      description: 'Every kind of location (flamingos, hoops, stunt jumps…) with its key and count, by group.',
      annotations: { title: 'Kinds', ...READ },
    },
    async () => text(kindsTool()),
  );

  return server;
}

/** Serves /mcp. A new server per request keeps nothing between calls, which is what a free Worker wants. */
export function serveMcp(request: Request, env: Env): Promise<Response> {
  const origin = new URL(request.url).origin;
  return createMcpHandler(() => buildServer({ env, origin })).fetch(request);
}
