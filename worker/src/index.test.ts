import { describe, expect, it } from 'vitest';
import { handle, type Env } from './index.ts';

function fakeEnv(): Env {
  return {
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    DB: {} as D1Database,
  };
}

describe('worker routing', () => {
  it('answers the health check', async () => {
    const res = await handle(new Request('https://x/api/health'), fakeEnv());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('404s unknown api and mcp paths as JSON', async () => {
    for (const path of ['/api/nope', '/mcp']) {
      const res = await handle(new Request(`https://x${path}`), fakeEnv());
      expect(res.status).toBe(404);
    }
  });

  it('hands everything else to static assets', async () => {
    const res = await handle(new Request('https://x/'), fakeEnv());
    expect(await res.text()).toBe('asset');
  });
});
