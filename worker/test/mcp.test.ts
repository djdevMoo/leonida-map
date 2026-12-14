import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Env } from '../src/index.ts';
import {
  getLocationTool,
  nearbyTool,
  planRouteTool,
  progressTool,
  resolvePlace,
  routeTool,
  searchTool,
  setFoundTool,
} from '../src/mcp/tools.ts';
import { fakeD1 } from './d1.ts';

const ORIGIN = 'https://map.example.workers.dev';
const DETAILS = new URL('../../web/src/generated/details/', import.meta.url);

function ctx() {
  const env = {
    DB: fakeD1(),
    ASSETS: {
      fetch: async (r: Request) => {
        const name = new URL(r.url).pathname.replace('/data/details/', '');
        try {
          return new Response(readFileSync(new URL(name, DETAILS)), {
            headers: { 'content-type': 'application/json' },
          });
        } catch {
          return new Response('<html>', { headers: { 'content-type': 'text/html' } });
        }
      },
    },
  } as unknown as Env;
  return { env, origin: ORIGIN };
}

describe('MCP tools', () => {
  it('finds the Starlet Motel by name, id or coordinates', async () => {
    const c = ctx();
    const byName = await resolvePlace(c, 'Starlet Motel');
    expect(typeof byName === 'object' && byName.name).toBe('Starlet Motel');
    const byXY = await resolvePlace(c, '344.7, 403.8');
    expect(typeof byXY === 'object' && byXY.x).toBeCloseTo(344.7);
    expect(await resolvePlace(c, '2000,5')).toMatch(/off the map/);
  });

  it('phase 5 check: nearest unfound hoop to the Starlet Motel, then a route there with a link', async () => {
    const c = ctx();
    const near = await nearbyTool(c, { from: 'Starlet Motel', kinds: ['hoop'], unfound_only: true, limit: 1 });
    const id = /id (\S+) ·/.exec(near)?.[1];
    expect(id).toBeTruthy();
    expect(near).toMatch(/by road/);
    expect(near).toMatch(/Port Gellhorn/);
    expect(near).toMatch(/community entry, unconfirmed|confirmed/);
    const route = await routeTool(c, { from: 'Starlet Motel', to: id! });
    expect(route).toMatch(/km|m, about/);
    expect(route).toContain(`${ORIGIN}/?stops=safehouse-003,${id}&mode=drive`);
  });

  it('nearby really sorts by road distance', async () => {
    const out = await nearbyTool(ctx(), { from: '330,400', kinds: ['flamingo'], limit: 5 });
    const metres = [...out.matchAll(/\(([\d.]+) (k?m) by road/g)].map((m) => Number(m[1]) * (m[2] === 'km' ? 1000 : 1));
    expect(metres.length).toBe(5);
    expect([...metres].sort((a, b) => a - b)).toEqual(metres);
  });

  it('search filters by kind and area and gives links', async () => {
    const out = await searchTool(ctx(), { kinds: ['Cocaine flamingos'], area: 'port gellhorn', limit: 50 });
    expect(out).toMatch(/^11 matches/);
    expect(out).toContain(`${ORIGIN}/?id=`);
    expect(await searchTool(ctx(), { kinds: ['unicorns'] })).toMatch(/Unknown kind/);
  });

  it('marking found updates progress, and plans skip found stops', async () => {
    const c = ctx();
    const list = await searchTool(c, { kinds: ['flamingo'], area: 'Port Gellhorn', limit: 50 });
    const ids = [...list.matchAll(/id (\S+) ·/g)].map((m) => m[1]!);
    const done = await setFoundTool(c, { ids: ids.slice(0, 2) });
    expect(done).toMatch(/Port Gellhorn cocaine flamingos 2\/11/);
    expect(await progressTool(c, { kinds: ['flamingo'], area: 'Port Gellhorn' })).toMatch(/2\/11/);
    const plan = await planRouteTool(c, { kinds: ['flamingo'], area: 'Port Gellhorn', start: 'Starlet Motel' });
    expect(plan).toMatch(/10 stops|11 stops/); // the start plus the 9 unfound
    expect(plan).toMatch(/over the roads/);
    expect(plan).toMatch(new RegExp(`${ORIGIN}/\\?route=route-[a-z0-9]+`));
    expect(plan).not.toContain(ids[0]!);
    const saved = await c.env.DB.prepare('SELECT stops FROM saved_routes').first<{ stops: string }>();
    expect(JSON.parse(saved!.stops)[0].id).toBe('safehouse-003');
  });

  it('get_location includes description, note and found state', async () => {
    const out = await getLocationTool(ctx(), { id: 'cocaine-flamingo-015' });
    expect(out).toMatch(/Confidence: /);
    expect(out).toMatch(/Found: no/);
    expect(out).toMatch(/User's note: \(none\)/);
    expect(await getLocationTool(ctx(), { id: 'nope' })).toMatch(/No location/);
  });
});
